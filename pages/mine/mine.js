// 我的：账号、个人额度、出行偏好、收藏与行程、条款与关于。
// 界面只展示用户自己的额度；服务侧的全局闸门由后台控制，不向用户暴露数值。
// 登录是强制的，所以这里不再放登录表单；退出后直接回登录页。
const { listTrips, signOut } = require('../../utils/trip-service');
const { read: readUsage, reset: resetUsage, thousands } = require('../../utils/usage');
const guard = require('../../utils/guard');
const quota = require('../../utils/quota');
const recent = require('../../utils/recent');
const prefs = require('../../utils/prefs');
const auth = require('../../utils/auth');
const gate = require('../../utils/gate');
const modelSettings = require('../../utils/model-settings');
const social = require('../../utils/social');
const media = require('../../utils/media');

const VERSION = '2.0.0';

function prefsSummary(p) {
    const tags = Array.isArray(p.tags) ? p.tags : [];
    return {
        transport: p.transport || '飞机',
        budgetLevel: p.budgetLevel || '舒适',
        tagCount: tags.length,
        tagsText: tags.length ? tags.join(' · ') : '还没选，点右边挑几个',
    };
}

Page({
    data: {
        userName: '',
        mailMasked: '',
        loginMethodText: '',
        passwordText: '',
        modelLabel: '',
        initial: '旅',
        avatarUrl: '',
        userBio: '',
        quota: {
            remain: quota.USER_LIMIT,
            limit: quota.USER_LIMIT,
            used: 0,
            percent: 0,
            low: false,
        },
        usage: { count: 0, tokensText: '0' },
        prefsSummary: prefsSummary(prefs.readPrefs()),
        favCount: 0,
        tripCount: -1,
        version: VERSION,
        sheet: null,
    },

    onShow() {
        if (!gate.ensure()) {
            return;
        }
        this.renderUser();
        this.refreshProfile();
        this.loadQuota();
        this.loadTripCount();
    },

    // 点头像进资料页；这里只负责把云端资料与头像 URL 同步到卡片上
    refreshProfile() {
        const self = this;
        social.loadProfile().then(async function (result) {
            const p = result.data || social.readLocalProfile();
            let url = '';
            if (p.avatar_path) {
                const urls = await media.signMany([{ path: p.avatar_path }]);
                url = urls[p.avatar_path] || '';
            }
            const name = p.nickname || auth.displayName() || '旅行者';
            self.setData({
                userName: name,
                initial: name.slice(0, 1) || '旅',
                avatarUrl: url,
                userBio: p.bio,
            });
        }).catch(function () { /* 网络失败时保留本机资料 */ });
    },

    goProfile() {
        wx.navigateTo({ url: '/pages/profile/profile' });
    },

    renderUser() {
        const name = social.displayName();
        const user = auth.read() || {};
        const usage = readUsage();
        const p = prefs.readPrefs();
        this.setData({
            userName: name,
            mailMasked: auth.maskMail(user.email),
            passwordText: auth.hasPassword() ? '已设置' : '未设置',
            loginMethodText: user.method === 'otp'
                ? '验证码快速登录'
                : (user.method === 'password' ? '密码登录' : '邮箱账号'),
            initial: name.slice(0, 1) || '旅',
            modelLabel: modelSettings.label(),
            usage: { count: usage.count, tokensText: thousands(usage.tokens) },
            prefsSummary: prefsSummary(p),
            favCount: prefs.favList().length,
        });
    },

    async loadQuota() {
        const status = await quota.status();
        this.applyQuota(status);
    },

    applyQuota(status) {
        if (!status) {
            return;
        }
        const limit = Number(status.limit) || quota.USER_LIMIT;
        const used = Math.min(limit, Number(status.used) || 0);
        this.setData({
            quota: {
                remain: Number(status.remain) || 0,
                limit: limit,
                used: used,
                low: Number(status.remain) <= 2,
                percent: Math.round((used / limit) * 100),
            },
        });
    },

    async loadTripCount() {
        const result = await listTrips();
        if (result.error) {
            return;
        }
        this.setData({ tripCount: (result.data || []).length });
    },

    // ---------- 弹层 ----------
    openSheet(sheet, onConfirm) {
        this.sheetConfirm = onConfirm || null;
        // 收起系统底部标签栏，避免弹层被原生 tabBar 横穿
        wx.hideTabBar && wx.hideTabBar({ fail() {} });
        this.setData({ sheet: sheet });
    },

    closeSheet() {
        this.sheetConfirm = null;
        this.setData({ sheet: null });
        wx.showTabBar && wx.showTabBar({ fail() {} });
    },

    onSheetConfirm() {
        const confirm = this.sheetConfirm;
        this.sheetConfirm = null;
        this.setData({ sheet: null });
        wx.showTabBar && wx.showTabBar({ fail() {} });
        if (confirm) {
            confirm();
        }
    },

    noop() {},

    // ---------- 跳转 ----------
    goHome() {
        wx.switchTab({ url: '/pages/index/index' });
    },

    goDiscover() {
        wx.switchTab({ url: '/pages/discover/discover' });
    },

    goHistory() {
        wx.switchTab({ url: '/pages/history/history' });
    },

    goEditor() {
        wx.navigateTo({ url: '/pages/editor/editor' });
    },

    goPrefs() {
        wx.navigateTo({ url: '/pages/prefs/prefs' });
    },

    goSecurity() {
        wx.navigateTo({ url: '/pages/login/login?view=security' });
    },

    goModel() {
        wx.navigateTo({ url: '/pages/model/model' });
    },

    goFav() {
        wx.switchTab({ url: '/pages/discover/discover' });
    },

    goLegal(event) {
        const doc = event.currentTarget.dataset.doc;
        wx.navigateTo({ url: '/pages/legal/legal?doc=' + (doc || 'terms') });
    },

    // ---------- 说明 ----------
    onQuotaRule() {
        this.openSheet({
            kicker: '额度规则',
            title: '生成次数怎么算',
            lead: '生成要调用云端模型，成本由开发者承担，所以每个账号每天有固定次数。',
            items: [
                { t: '每个账号每天 ' + quota.USER_LIMIT + ' 次', d: '登录后按账号计数，次日 0 点恢复。' },
                { t: '两次之间隔 20 秒', d: '防止误触连点把次数刷掉。' },
                { t: '失败不扣，手排与打卡也不占', d: '网络中断、取消或自己排路线、上传打卡，都不消耗次数。' },
                { t: '对接自有模型 API 不占', d: '在「生成模型」里填自己的密钥时由你计费，不走这 5 次。' },
            ],
            cancelText: '',
            confirmText: '明白了',
        });
    },

    onLoginMethod() {
        this.openSheet({
            kicker: '登录方式',
            title: '两种登录方式',
            lead: '进入的是同一个账号，行程与额度完全一致。',
            items: [
                { t: '密码登录', d: '邮箱 + 密码，适合常用设备。' },
                { t: '验证码快速登录', d: '收一封邮件验证码即可，未注册邮箱会自动建号。' },
            ],
            cancelText: '',
            confirmText: '知道了',
        });
    },

    onAbout() {
        this.openSheet({
            kicker: '关于',
            title: '关于行程规划',
            lead: '一个帮你安排行程的小工具，路线结合了智能生成与人工整理的内容，出行前请以实际信息为准。',
            items: [
                { t: '当前版本 v' + VERSION, d: '首页、发现、自己排与历史，外加资料、打卡与分享等页面。' },
                { t: '数据来源', d: '地图与导航由腾讯地图提供，行程由应用内置模型按模板生成，也可对接自有 API。' },
                { t: '反馈', d: '右上角「···」-「反馈与投诉」提交，注明账号邮箱与问题描述。' },
            ],
            cancelText: '',
            confirmText: '知道了',
        });
    },

    onClearCache() {
        const self = this;
        this.openSheet({
            kicker: '清除缓存',
            title: '清除本机缓存？',
            lead: '只会清掉这台手机上的本地数据，云端行程与账号额度不受影响。',
            items: [
                { t: '清掉什么', d: '生成冷却、本机次数、结果缓存、用量统计。' },
                { t: '不会动什么', d: '云端已保存的行程、打卡、个人资料、收藏与默认偏好都会保留。' },
            ],
            cancelText: '先不清',
            confirmText: '确认清除',
            tone: 'warn',
        }, function () {
            guard.reset();
            resetUsage();
            self.renderUser();
            wx.showToast({ title: '已清除本机缓存', icon: 'none' });
        });
    },

    onSignOut() {
        const self = this;
        this.openSheet({
            kicker: '退出登录',
            title: '退出登录？',
            lead: '退出后会回到登录页，行程仍然留在云端，重新登录即可恢复。',
            items: [
                { t: '行程按账号保存', d: '不会因为退出而删除。' },
                { t: '次数按账号计算', d: '重新登录后继续使用该账号当天的次数。' },
            ],
            cancelText: '先不退',
            confirmText: '退出登录',
            tone: 'warn',
        }, async function () {
            await signOut();
            auth.clear();
            recent.clear();
            guard.reset();
            self.setData({ sheet: null });
            wx.reLaunch({ url: gate.LOGIN_ROUTE });
        });
    },
});
