const { generatePlan } = require('../../utils/planner');
const { add: addUsage } = require('../../utils/usage');
const guard = require('../../utils/guard');
const quota = require('../../utils/quota');
const recent = require('../../utils/recent');
const prefs = require('../../utils/prefs');
const spots = require('../../utils/spots');
const gate = require('../../utils/gate');
const picker = require('../../utils/picker-sheet');
const modelSettings = require('../../utils/model-settings');

// 打包生成参数。默认只用应用内置模型（自动选择，用户不需要挑具体模型）；
// 仅当已购买大模型 API 的用户填好了自有接口，才切换到自己的模型。
// planner 不直接读设置，方便单独替换模型目录做验证。
function buildGenOptions() {
    const s = modelSettings.read();
    return {
        modelPref: {
            mode: 'auto',
            styleLines: modelSettings.styleHint(s.style),
            temperature: modelSettings.temperature(s.style),
        },
        customApi: modelSettings.customConfig(s),
    };
}

const TIPS = [
    '正在拆解你的偏好…',
    '检索沿途的馆子与小店…',
    '把点位按时间排成一条线…',
    '计算每天的移动距离…',
    '补上夜晚的落脚点…',
    '最后检查一遍路线是否顺路…',
];

function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
}

function formatDate(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

const TAG_NAMES = ['历史人文', '自然风光', '美食探店', '夜生活', '亲子', '摄影出片', '小众冷门'];

function buildTagOptions(selected) {
    return TAG_NAMES.map(function (name) {
        return { name: name, on: selected.indexOf(name) > -1 };
    });
}

// 兼容开发工具/低版本基础库：没有 hideLoading 时静默跳过
function hideLoading() {
    if (typeof wx !== 'undefined' && typeof wx.hideLoading === 'function') {
        wx.hideLoading();
    }
}

function quotaView(status) {
    const remain = Number(status && status.remain) || 0;
    return {
        remain: remain,
        limit: Number(status && status.limit) || quota.USER_LIMIT,
        low: remain <= 2,
        coolingText: Number(status && status.coolingText) || 0,
        scopeText: (status && status.scopeText) || '本机',
    };
}

Page({
    data: {
        destination: '',
        origin: '',
        startDate: '',
        minDate: '',
        maxDate: '',
        days: 5,
        people: 2,
        daysText: '5',
        peopleText: '2',
        transport: '飞机',
        transports: ['飞机', '高铁', '自驾', '包车', '公共交通'],
        budgetLevel: '舒适',
        budgets: ['经济', '舒适', '品质'],
        tags: [],
        tagOptions: buildTagOptions([]),
        focusKey: '',
        generating: false,
        preparing: false,
        ownModel: false,
        canStop: false,
        chars: 0,
        tip: TIPS[0],
        quota: { remain: quota.USER_LIMIT, limit: quota.USER_LIMIT, low: false, coolingText: 0, scopeText: '本机' },
        sheet: null,
        recent: null,
        picker: {
            open: false,
            type: 'date',
            field: 'startDate',
            title: '选择出发日期',
            monthLabel: '',
            weekdays: [],
            shortcuts: [],
            cells: [],
            selectedIso: '',
            selectedText: '',
        },
        inspire: spots.list().slice(0, 6).map(function (item) {
            return {
                id: item.id,
                name: item.name,
                emoji: item.emoji,
                theme: item.theme,
                days: item.days,
                budgetText: '¥' + item.budget,
            };
        }),
        spotTotal: spots.list().length,
    },

    onLoad() {
        if (!gate.ensure()) {
            return;
        }
        const now = new Date();
        const start = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
        const defaults = prefs.readPrefs();
        this.setData({
            minDate: formatDate(now),
            maxDate: formatDate(new Date(now.getTime() + 730 * 24 * 3600 * 1000)),
            startDate: formatDate(start),
            transport: defaults.transport,
            budgetLevel: defaults.budgetLevel,
            tags: defaults.tags,
            tagOptions: buildTagOptions(defaults.tags),
        });
        this.refreshQuota();
    },

    onShow() {
        if (!gate.ensure()) {
            return;
        }
        // 上一次流程被中断时，清掉可能残留的 loading 与生成遮罩，避免整页点不动
        hideLoading();
        if (this.data.preparing) {
            this.setData({ preparing: false });
        }
        if (this.data.generating && !this.running) {
            if (this.retryTimer) {
                clearTimeout(this.retryTimer);
                this.retryTimer = null;
            }
            this.setData({ generating: false, canStop: false });
            this.toggleTabBar(true);
            this.stopTipTimer();
        }
        this.refreshQuota();
        this.syncModelMode();
        this.setData({ recent: recent.read() });
        this.syncPrefs();
        this.applyPrefill();
    },

    // 使用自有模型 API 时，费用由用户自己的密钥承担，不占应用每日 5 次
    syncModelMode() {
        const gen = buildGenOptions();
        this.genOptions = gen;
        this.setData({ ownModel: !!gen.customApi });
        return gen;
    },

    // 用户还没手动动过这几项时，跟随设置页里的默认偏好
    syncPrefs() {
        if (this.dirty) {
            return;
        }
        const p = prefs.readPrefs();
        if (p.transport === this.data.transport && p.budgetLevel === this.data.budgetLevel && p.tags.join('/') === this.data.tags.join('/')) {
            return;
        }
        this.setData({
            transport: p.transport,
            budgetLevel: p.budgetLevel,
            tags: p.tags,
            tagOptions: buildTagOptions(p.tags),
        });
    },

    // 从「目的地详情」带回来的表单预填，读一次就清掉
    applyPrefill() {
        const pre = prefs.takePrefill();
        if (!pre || !pre.destination) {
            return;
        }
        const patch = { destination: pre.destination };
        if (pre.days >= 1 && pre.days <= 12) {
            patch.days = pre.days;
            patch.daysText = String(pre.days);
        }
        if (pre.tags && pre.tags.length) {
            patch.tags = pre.tags;
            patch.tagOptions = buildTagOptions(pre.tags);
            this.dirty = true;
        }
        this.setData(patch);
        wx.showToast({ title: '已按「' + pre.destination + '」填好', icon: 'none' });
    },

    onUnload() {
        this.stopTipTimer();
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
    },

    refreshQuota() {
        const self = this;
        return quota.status().then(function (status) {
            self.setData({ quota: quotaView(status) });
        });
    },

    onDestinationInput(event) {
        this.setData({ destination: event.detail.value });
    },

    onOriginInput(event) {
        this.setData({ origin: event.detail.value });
    },

    onDateChange(event) {
        this.setData({ startDate: event.detail.value });
    },

    // ---------- 出发日期：页面内日历弹层（不依赖原生 picker） ----------
    onOpenDatePicker(event) {
        const field = event.currentTarget.dataset.field || 'startDate';
        picker.openDate(this, field, this.data.startDate, {
            min: this.data.minDate,
            max: this.data.maxDate,
            title: '选择出发日期',
        });
    },

    onPickClose() {
        picker.close(this);
    },

    onPickMonth(event) {
        picker.shiftMonth(this, event.currentTarget.dataset.delta);
    },

    onPickDay(event) {
        picker.tapDate(this, event.currentTarget.dataset.iso);
    },

    onPickShortcut(event) {
        picker.tapDate(this, event.currentTarget.dataset.iso);
    },

    onPickConfirm() {
        picker.confirm(this);
    },

    applyPickerValue(field, value) {
        if (field === 'startDate') {
            this.setData({ startDate: value });
        }
    },

    onStep(event) {
        const key = event.currentTarget.dataset.key;
        const delta = Number(event.currentTarget.dataset.delta);
        const limit = key === 'days' ? { min: 1, max: 12 } : { min: 1, max: 99 };
        const next = Math.min(limit.max, Math.max(limit.min, this.data[key] + delta));
        const patch = {};
        patch[key] = next;
        patch[key + 'Text'] = String(next);
        this.setData(patch);
    },

    // 天数 / 人数都直接输入，不用加减号。输入过程中保留用户原始文本，
    // 数值同步裁剪到合法区间供计算；失焦后再把文本规范成数字，避免打断输入。
    onNumberInput(event) {
        const key = event.currentTarget.dataset.key;
        if (key !== 'days' && key !== 'people') {
            return;
        }
        const raw = String(event.detail.value || '').replace(/[^\d]/g, '').slice(0, 3);
        const max = key === 'days' ? 12 : 99;
        const num = Math.max(1, Math.min(max, Number(raw) || 1));
        const patch = {};
        patch[key + 'Text'] = raw;
        patch[key] = num;
        this.setData(patch);
        this.dirty = true;
    },

    onNumberBlur(event) {
        const key = event.currentTarget.dataset.key;
        if (key !== 'days' && key !== 'people') {
            return;
        }
        const patch = {};
        patch[key + 'Text'] = String(this.data[key]);
        this.setData(patch);
    },

    onTransportTap(event) {
        this.dirty = true;
        this.setData({ transport: event.currentTarget.dataset.value });
    },

    onBudgetTap(event) {
        this.dirty = true;
        this.setData({ budgetLevel: event.currentTarget.dataset.value });
    },

    onTagTap(event) {
        this.dirty = true;
        const value = event.currentTarget.dataset.value;
        const tags = this.data.tags.slice();
        const index = tags.indexOf(value);
        if (index > -1) {
            tags.splice(index, 1);
        } else {
            if (tags.length >= 4) {
                wx.showToast({ title: '最多选 4 个偏好', icon: 'none' });
                return;
            }
            tags.push(value);
        }
        this.setData({ tags: tags, tagOptions: buildTagOptions(tags) });
    },

    onFieldFocus(event) {
        this.setData({ focusKey: event.currentTarget.dataset.key });
    },

    onFieldBlur() {
        this.setData({ focusKey: '' });
    },

    goEditor() {
        wx.navigateTo({ url: '/pages/editor/editor' });
    },

    goDiscover() {
        wx.switchTab({ url: '/pages/discover/discover' });
    },

    openSpot(event) {
        const id = event.currentTarget.dataset.id;
        wx.navigateTo({ url: '/pages/dest/dest?id=' + id });
    },

    goHistory() {
        wx.switchTab({ url: '/pages/history/history' });
    },

    goRecent() {
        const item = this.data.recent;
        if (!item || !item.id) {
            wx.switchTab({ url: '/pages/history/history' });
            return;
        }
        wx.navigateTo({ url: '/pages/result/result?id=' + item.id });
    },

    noop() {},

    toggleTabBar(visible) {
        const action = visible ? 'showTabBar' : 'hideTabBar';
        if (typeof wx[action] !== 'function') {
            return;
        }
        wx[action]({ animation: true, fail() {} });
    },

    startTipTimer() {
        this.stopTipTimer();
        let index = 0;
        this.tipTimer = setInterval(() => {
            index = (index + 1) % TIPS.length;
            this.setData({ tip: TIPS[index] });
        }, 2400);
    },

    stopTipTimer() {
        if (this.tipTimer) {
            clearInterval(this.tipTimer);
            this.tipTimer = null;
        }
    },

    // 收集表单
    collectForm() {
        return {
            destination: (this.data.destination || '').trim(),
            origin: (this.data.origin || '').trim(),
            startDate: this.data.startDate,
            days: this.data.days,
            people: this.data.people,
            transport: this.data.transport,
            budgetLevel: this.data.budgetLevel,
            tags: this.data.tags.slice(),
        };
    },

    onGenerate() {
        if (this.data.generating || this.data.preparing) {
            return;
        }
        const form = this.collectForm();
        if (!form.destination) {
            wx.showToast({ title: '请先填写目的地', icon: 'none' });
            return;
        }
        this.prepare(form).catch(function (error) {
            wx.showToast({ title: (error && error.message) || '没能开始生成，请再点一次', icon: 'none' });
        });
    },

    async prepare(form) {
        const self = this;
        if (this.data.preparing) {
            return;
        }
        // 不再用会盖住整页的全局加载提示：额度检查要联网，弱网时会把页面锁住，
        // 造成「日期点不动、按钮没反应」。改成按钮自身的准备态，并且无论如何都复位。
        const gen = this.syncModelMode();
        this.setData({ preparing: true });
        try {
            // 自有模型 API 由用户自己的密钥计费，不走应用的账号额度闸门
            if (!gen.customApi) {
                let verdict;
                try {
                    verdict = await quota.check();
                } catch (error) {
                    wx.showToast({ title: '检查额度失败，请重试', icon: 'none' });
                    return;
                }
                if (verdict.status) {
                    this.setData({ quota: quotaView(verdict.status) });
                }
                if (!verdict.ok) {
                    if (verdict.reason === 'COOLDOWN') {
                        wx.showToast({ title: verdict.message, icon: 'none' });
                        return;
                    }
                    this.openSheet({
                        tone: 'warn',
                        kicker: '生成额度',
                        title: '今天先到这',
                        lead: verdict.message,
                        items: [
                            { t: '每个账号每天 ' + quota.USER_LIMIT + ' 次', d: '登录后按账号计数，次日 0 点恢复。' },
                            { t: '手排不消耗额度', d: '自己排路线、看灵感、改已保存的行程都不占次数。' },
                        ],
                        cancelText: '知道了',
                        confirmText: '去手排',
                    }, function () {
                        self.goEditor();
                    });
                    return;
                }
            }

            const cached = guard.getCached(form);
            if (cached) {
                const minutes = Math.round((Date.now() - cached.at) / 60000);
                const when = minutes < 1 ? '刚刚' : minutes < 60 ? minutes + ' 分钟前' : Math.round(minutes / 60) + ' 小时前';
                this.openSheet({
                    kicker: '已有结果',
                    title: '同样的需求已经排过了',
                    lead: when + '生成过「' + form.destination + ' ' + form.days + ' 天」的行程。',
                    items: [
                        { t: '直接查看', d: '复用上次结果，不占用今天的次数。' },
                        { t: '重新生成', d: '让模型再排一版，会消耗 1 次。' },
                    ],
                    cancelText: '直接查看',
                    confirmText: '重新生成',
                    lock: true,
                }, function () {
                    self.runGenerate(form);
                }, function () {
                    self.openPlan(cached.plan, form, true);
                });
                return;
            }

            this.runGenerate(form).catch(function () {
                wx.showToast({ title: '生成没能启动，请重试', icon: 'none' });
            });
        } finally {
            // 关键：任何分支（含异常）都要解除准备态，绝不能把页面锁死
            this.setData({ preparing: false });
            hideLoading();
        }
    },

    // ---------- 弹层 ----------
    openSheet(sheet, onConfirm, onCancel) {
        this.sheetConfirm = onConfirm || null;
        this.sheetCancel = onCancel || null;
        // 弹层出现时收起系统底部标签栏，避免被原生 tabBar 横穿遮挡
        this.toggleTabBar(false);
        this.setData({ sheet: sheet });
    },

    closeSheet() {
        const cancel = this.sheetCancel;
        this.sheetConfirm = null;
        this.sheetCancel = null;
        this.setData({ sheet: null });
        this.toggleTabBar(true);
        if (cancel) {
            cancel();
        }
    },

    onSheetConfirm() {
        const confirm = this.sheetConfirm;
        this.sheetConfirm = null;
        this.sheetCancel = null;
        this.setData({ sheet: null });
        this.toggleTabBar(true);
        if (confirm) {
            confirm();
        }
    },

    onSheetMask() {
        if (this.data.sheet && this.data.sheet.lock) {
            return;
        }
        this.closeSheet();
    },

    async runGenerate(form) {
        this.running = true;
        this.controller = typeof AbortController === 'function' ? new AbortController() : null;
        this.setData({ generating: true, canStop: !!this.controller, chars: 0, tip: TIPS[0] });
        this.toggleTabBar(false);
        this.startTipTimer();

        const gen = this.genOptions || this.syncModelMode();
        const ownModel = !!gen.customApi;
        // 先记账再请求：失败/中断的调用同样消耗了模型额度，必须计入次数，避免被反复重试刷空。
        // 用自有 API 时花的是用户自己的密钥，不记应用账号的账。
        if (!ownModel) {
            const used = await quota.consume().catch(function () { return null; });
            if (used) {
                this.setData({ quota: quotaView(used) });
            }
        }

        let lastTick = 0;
        const onTick = (length) => {
            const now = Date.now();
            if (now - lastTick < 220) {
                return;
            }
            lastTick = now;
            this.setData({ chars: length });
        };

        try {
            const genOptions = this.controller ? { signal: this.controller.signal } : {};
            genOptions.modelPref = gen.modelPref;
            if (gen.customApi) {
                genOptions.customApi = gen.customApi;
            }
            const result = await generatePlan(form, onTick, genOptions);
            const plan = result.plan;
            const usage = result.usage || null;
            addUsage(usage);
            guard.putCache(form, plan);
            plan.usage = usage;
            plan.reused = false;
            this.controller = null;
            this.running = false;
            this.setData({ generating: false, canStop: false });
            this.toggleTabBar(true);
            this.stopTipTimer();
            this.openPlan(plan, form, false);
        } catch (error) {
            this.controller = null;
            this.running = false;
            const code = (error && error.code) || '';
            if (code === 'ABORTED') {
                if (!ownModel) {
                    await quota.refundUser().catch(function () { return null; });
                }
                this.running = false;
                this.setData({ generating: false, canStop: false });
                this.toggleTabBar(true);
                this.stopTipTimer();
                this.refreshQuota();
                wx.showToast({ title: '已停止生成，本次不扣次数', icon: 'none' });
                return;
            }
            // 没有产出可用行程就不占用户的每日次数：
            // AUTH/REQUEST 连请求都没到模型，两个账本都退；其余失败只退账号额度。
            // 自有 API 模式本来就没记账，不需要退还。
            if (!ownModel) {
                if (code === 'AUTH' || code === 'REQUEST') {
                    await quota.refund().catch(function () { return null; });
                } else {
                    await quota.refundUser().catch(function () { return null; });
                }
            }
            this.setData({ generating: false, canStop: false });
            this.toggleTabBar(true);
            this.stopTipTimer();
            this.refreshQuota();
            this.showError(error, form);
        }
    },

    onStop() {
        if (this.controller) {
            this.controller.abort();
        }
        this.running = false;
        this.setData({ generating: false, canStop: false });
        this.toggleTabBar(true);
        this.stopTipTimer();
    },

    showError(error, form) {
        const code = (error && error.code) || 'UNKNOWN';
        const message = (error && error.userMessage) || '网络或服务异常，请稍后重试';
        const canRetry = !!(error && error.canRetry) && !this.data.generating;
        const self = this;
        const HINTS = {
            NETWORK: { t: '网络或请求超时', d: '行程是流式生成、耗时较久，请切换网络后重试。' },
            GATEWAY: { t: '云端网关暂时异常', d: '稍等几秒再试，会自动换模型重试。' },
            MODEL_BUSY: { t: '云端模型临时繁忙', d: '稍等几秒再试。' },
            INTERRUPTED: { t: '生成中途断开', d: '已自动换模型重试；再试一次通常就好，也可把天数减到 3-4 天。' },
            INTERNAL: { t: '服务内部异常', d: '把诊断码发给作者即可定位。' },
            QUOTA_RATE: { t: '触发了云端限流', d: '短时间请求太多，等提示的秒数后再试。' },
            QUOTA_EMPTY: { t: '应用侧模型额度用完', d: '可以先自己排一条路线，或等额度恢复。' },
            AUTH: { t: '需要应用作者配置', d: '检查小程序后台的 request 合法域名与云服务白名单。' },
            REQUEST: { t: '需求参数没被接受', d: '试着减少天数或去掉特殊符号后重新生成。' },
            TRUNCATED: { t: '结果太长被截断', d: '把天数减到 3-4 天，或去掉部分偏好。' },
            BAD_JSON: { t: '模型返回格式异常', d: '再试一次；连续出现就发诊断码给作者。' },
            BAD_PLAN: { t: '没解析出可用点位', d: '再试一次，或换成更常见的目的地。' },
        };
        if (this.genOptions && this.genOptions.customApi) {
            HINTS.AUTH = { t: '自有 API 密钥或域名有问题', d: '检查 API Key、模型 ID 与 request 合法域名。' };
            HINTS.REQUEST = { t: '自有 API 没接受请求', d: '确认模型 ID 正确、接口兼容 OpenAI /chat/completions。' };
            HINTS.QUOTA_EMPTY = { t: '自有 API 额度用完', d: '到你的模型服务商后台查看余额与限流。' };
        }
        const hint = HINTS[code] || { t: '可以再试一次', d: '稍等几秒后重试；也可以先自己排一条路线。' };
        const detail = [
            '错误码 ' + ((error && error.rawCode) || code),
            error && error.model ? '模型 ' + error.model : '',
            error && error.status ? 'HTTP ' + error.status : '',
            error && error.requestId ? 'ID ' + String(error.requestId).slice(0, 18) : '',
        ].filter(Boolean).join(' · ');
        // 原始诊断信息只给开发者看（控制台），不要直接暴露给普通用户
        if (typeof console !== 'undefined' && console.error) {
            console.error('[生成失败] ' + detail, error);
        }
        this.openSheet({
            kicker: '生成失败',
            title: '没有生成成功',
            lead: message,
            items: [
                { t: '本次不扣次数', d: '没生成成功，不占用你今天的次数，可以直接重试。' },
                hint,
            ],
            cancelText: canRetry ? '取消' : '',
            confirmText: canRetry ? '重试' : '知道了',
            lock: true,
        }, function () {
            if (!canRetry) {
                return;
            }
            const wait = Number(error && error.waitSeconds) || 0;
            if (wait > 0 && wait <= 20) {
                self.setData({ generating: true, chars: 0, tip: '稍等 ' + wait + ' 秒，自动重试…' });
                self.toggleTabBar(false);
                self.retryTimer = setTimeout(function () {
                    self.retryTimer = null;
                    self.setData({ generating: false, canStop: false });
                    self.toggleTabBar(true);
                    self.retry(form);
                }, wait * 1000);
                return;
            }
            self.retry(form);
        });
    },

    // 重试必须重新过一遍额度 / 冷却 / 缓存闸门，不能直接再发一次请求
    retry(form) {
        this.prepare(form).catch(function () {
            wx.showToast({ title: '重试没能启动，请再点一次', icon: 'none' });
        });
    },

    openPlan(plan, form, reused) {
        plan.reused = !!reused;
        const app = getApp();
        app.globalData.pendingPlan = plan;
        app.globalData.pendingForm = form;
        wx.navigateTo({ url: '/pages/result/result' });
    },
});
