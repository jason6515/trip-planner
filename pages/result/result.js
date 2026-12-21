const { getTrip, saveTrip, getSession } = require('../../utils/trip-service');
const { thousands } = require('../../utils/usage');
const recent = require('../../utils/recent');
const social = require('../../utils/social');
const gate = require('../../utils/gate');

const CATEGORY_LABEL = { sight: '景点', food: '美食', culture: '文化', shop: '购物' };
const SOURCE_LABEL = { ai: '智能生成', custom: '自定义路线', mixed: '智能 + 自选点位' };

function sourceText(source) {
    return SOURCE_LABEL[source] || SOURCE_LABEL.ai;
}

// 自定义行程里可以设出发日期/时间/出发地，结果页要把这些信息显示出来
function starText(rating) {
    const n = Math.max(0, Math.min(5, Number(rating) || 0));
    if (!n) {
        return '';
    }
    const list = [];
    for (let i = 0; i < n; i += 1) {
        list.push('★');
    }
    return list.join('');
}

// 时间线里只显示打卡摘要，完整内容在打卡页 / 分享详情页
function checkinView(row) {
    return {
        starText: starText(row.rating),
        summary: row.comment || row.notes || row.pitfalls || '已记录实地情况',
        mediaCount: (row.media || []).length,
    };
}

function departText(form, plan) {
    const date = String((form && form.startDate) || (plan && plan.startDate) || '').trim();
    const time = String((plan && plan.startTime) || '').trim();
    const origin = String((form && form.origin) || (plan && plan.origin) || '').trim();
    const when = date ? date + (time ? ' ' + time : '') : time;
    if (when && origin) {
        return when + ' · 从 ' + origin + ' 出发';
    }
    if (when) {
        return when + ' 出发';
    }
    if (origin) {
        return '从 ' + origin + ' 出发';
    }
    return '';
}

function maxSpanScale(latSpan, lngSpan, lat) {
    const cos = Math.cos((Math.abs(lat) || 35) * Math.PI / 180) || 0.82;
    const span = Math.max(lngSpan * cos, latSpan, 0.0016);
    const scale = 3 + Math.log(360 / (span * 1.45)) / Math.LN2;
    return Math.min(16, Math.max(8, Math.round(scale * 10) / 10));
}

Page({
    data: {
        loading: true,
        loadError: '',
        plan: null,
        form: null,
        dayIndex: 0,
        curDay: null,
        curPois: [],
        markers: [],
        polyline: [],
        mapCenter: { latitude: 35, longitude: 105 },
        mapScale: 11,
        hasMap: false,
        selected: -1,
        mapSel: -1,
        mapSelPoi: null,
        savedId: 0,
        saving: false,
        privacyOpen: false,
        privacyMode: 'private',
        isPublic: false,
        publishing: false,
        checkinEnabled: false,
        checkins: {},
        mapTop: 0,
        sourceText: 'AI 生成',
        usageText: '',
        departText: '',
    },

    async onLoad(options) {
        if (!gate.ensure()) {
            return;
        }
        if (options && options.id) {
            await this.loadFromCloud(options.id);
        } else {
            this.loadFromPending();
        }
    },

    onReady() {
        this.measureMap();
    },

    onShow() {
        if (!gate.ensure()) {
            return;
        }
        // 从打卡页返回时刷新节点上的打卡摘要
        if (this.data.savedId && this.data.checkinEnabled) {
            this.loadCheckins(this.data.savedId);
        }
    },

    loadFromPending() {
        const app = getApp();
        const plan = app.globalData.pendingPlan;
        const form = app.globalData.pendingForm;
        if (!plan || !plan.days || !plan.days.length) {
            this.setData({ loading: false, loadError: '行程数据已失效，请回到首页重新生成' });
            return;
        }
        this.form = form || {};
        this.plan = plan;
        const usage = plan.usage || null;
        let usageText = '';
        if (plan.reused) {
            usageText = '复用此前生成结果，本次未消耗额度';
        } else if (usage && usage.totalTokens) {
            usageText = '本次生成消耗 ' + thousands(usage.totalTokens) + ' tokens';
        }
        this.setData({
            loading: false,
            plan: plan,
            form: this.form,
            sourceText: '智能生成',
            usageText: usageText,
            departText: departText(this.form, plan),
        });
        this.applyDay(0, false);
        this.setData({ savedId: 0 });
        this.autoSave();
    },

    async loadFromCloud(id) {
        this.setData({ loading: true, loadError: '' });
        const result = await getTrip(id);
        if (result.error) {
            this.setData({ loading: false, loadError: result.error.message });
            return;
        }
        const row = result.data;
        const plan = row.plan || null;
        if (!plan || !plan.days || !plan.days.length) {
            this.setData({ loading: false, loadError: '这份行程的内容已损坏，请重新生成' });
            return;
        }
        this.form = {
            destination: row.destination,
            origin: row.origin,
            startDate: row.start_date,
            days: row.days,
            people: row.people,
            transport: row.transport,
            budgetLevel: row.budget_level,
            tags: row.tags || [],
        };
        this.plan = plan;
        this.setData({
            loading: false,
            plan: plan,
            form: this.form,
            savedId: Number(row.id) || 0,
            isPublic: row.is_public === true,
            privacyMode: row.is_public === true ? 'public' : 'private',
            checkinEnabled: true,
            sourceText: sourceText(row.source),
            usageText: Number(row.tokens) > 0 ? '生成这份行程消耗 ' + thousands(row.tokens) + ' tokens' : '',
            departText: departText(this.form, plan),
        });
        recent.write({ id: row.id, title: row.title, days: row.days, destination: row.destination });
        this.applyDay(0, false);
        this.loadCheckins(Number(row.id));
    },

    async loadCheckins(tripId) {
        if (!tripId) {
            return;
        }
        const result = await social.listCheckins(tripId);
        if (result.error) {
            return;
        }
        const map = {};
        (result.data || []).forEach(function (row) {
            const key = String(row.day_index) + ':' + String(row.poi_index);
            // 同一个点位有多条（多人）时保留最新一条摘要
            map[key] = checkinView(row);
        });
        this.setData({ checkins: map }, () => this.applyDay(this.data.dayIndex, false));
    },

    async autoSave(explicit) {
        if (!this.plan || this.data.savedId || this.data.saving) {
            return;
        }
        const session = await getSession();
        if (!session) {
            // 会话失效：不再弹半个登录框，直接回登录页重来
            if (explicit) {
                gate.toLogin();
            }
            return;
        }
        this.setData({ saving: true });
        const usage = this.plan.usage || {};
        const result = await saveTrip(this.form || {}, this.plan, {
            source: 'ai',
            tokens: this.plan.reused ? 0 : Number(usage.totalTokens) || 0,
        });
        this.setData({ saving: false });
        if (result.error) {
            if (explicit) {
                wx.showToast({ title: result.error.message, icon: 'none' });
            }
            return;
        }
        const savedId = Number(result.data.id) || 0;
        this.setData({ savedId: savedId, checkinEnabled: true });
        recent.write({ id: savedId, title: this.plan.title, days: this.data.plan.dayCount, destination: this.form && this.form.destination });
        wx.showToast({ title: '已保存到我的行程', icon: 'none' });
    },

    applyDay(index, animate) {
        const plan = this.plan;
        if (!plan) {
            return;
        }
        const self = this;
        const day = plan.days[index];
        if (!day) {
            return;
        }
        // 兼容历史数据：早期行程可能把点位放在 spots 字段
        const rawPois = day.pois || day.spots || [];
        const pois = rawPois.map(function (poi, i) {
            return {
                no: i + 1,
                noText: (i + 1) < 10 ? '0' + (i + 1) : String(i + 1),
                time: poi.time,
                name: poi.name,
                desc: poi.desc,
                duration: poi.duration,
                price: poi.price,
                night: poi.night,
                category: poi.category,
                cls: 'cat-' + poi.category,
                tagText: CATEGORY_LABEL[poi.category] || '景点',
                valid: poi.valid,
                lat: poi.lat,
                lng: poi.lng,
                checkin: self.data.checkins[String(index) + ':' + String(i)] || null,
            };
        });
        const valid = rawPois.filter(function (poi) { return poi.valid; });

        let markers = [];
        let polyline = [];
        let hasMap = valid.length > 0;
        let center = this.data.mapCenter;
        let scale = this.data.mapScale;

        if (hasMap) {
            markers = valid.map(function (poi) {
                const order = rawPois.indexOf(poi) + 1;
                // 图标只准备了 1-9 号，超过 9 个点位时复用 9 号图，避免出现空图标。
                const pinNo = Math.min(order, 9);
                return {
                    id: order,
                    latitude: poi.lat,
                    longitude: poi.lng,
                    iconPath: '/assets/pin-' + poi.category + '-' + pinNo + '.png',
                    width: 34,
                    height: 34,
                    anchor: { x: 0.5, y: 0.5 },
                    zIndex: 10,
                };
            });
            polyline = [{
                points: valid.map(function (poi) {
                    return { latitude: poi.lat, longitude: poi.lng };
                }),
                color: '#1b4b63',
                width: 4,
                dottedLine: false,
                arrowLine: true,
                borderColor: '#FFFFFF',
                borderWidth: 1,
            }];

            let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
            valid.forEach(function (poi) {
                minLat = Math.min(minLat, poi.lat);
                maxLat = Math.max(maxLat, poi.lat);
                minLng = Math.min(minLng, poi.lng);
                maxLng = Math.max(maxLng, poi.lng);
            });
            center = {
                latitude: (minLat + maxLat) / 2,
                longitude: (minLng + maxLng) / 2,
            };
            scale = maxSpanScale(maxLat - minLat, maxLng - minLng, center.latitude);
        }

        this.setData({
            dayIndex: index,
            curDay: day,
            curPois: pois,
            markers: markers,
            polyline: polyline,
            hasMap: hasMap,
            mapCenter: center,
            mapScale: scale,
            selected: -1,
            mapSel: -1,
            mapSelPoi: null,
        }, function () {
            if (animate) {
                wx.pageScrollTo({ scrollTop: 0, duration: 260 });
            }
        });
        setTimeout(function () {
            self.measureMap();
        }, 80);
    },

    onTabTap(event) {
        const index = Number(event.currentTarget.dataset.index);
        if (index === this.data.dayIndex) {
            return;
        }
        this.applyDay(index, true);
        this.measureMap();
    },

    onPoiTap(event) {
        const index = Number(event.currentTarget.dataset.index);
        const poi = this.data.curPois[index];
        if (!poi) {
            return;
        }
        const patch = { selected: index, mapSel: index, mapSelPoi: poi };
        if (poi.valid) {
            patch.mapCenter = { latitude: poi.lat, longitude: poi.lng };
            patch.mapScale = 15;
        }
        this.setData(patch);
        if (poi.valid && this.data.mapTop > 0) {
            wx.pageScrollTo({ scrollTop: Math.max(0, this.data.mapTop - 12), duration: 300 });
        }
    },

    onMarkerTap(event) {
        const markerId = Number(event.detail.markerId);
        const index = markerId - 1;
        const poi = this.data.curPois[index];
        if (!poi) {
            return;
        }
        this.setData({ selected: index, mapSel: index, mapSelPoi: poi });
    },

    onClosePick() {
        this.setData({ mapSel: -1, mapSelPoi: null });
    },

    onPickDetail() {
        const index = this.data.mapSel;
        if (index < 0) {
            return;
        }
        if (typeof wx.createSelectorQuery !== 'function') {
            return;
        }
        const query = wx.createSelectorQuery();
        query.select('#poi-' + index).boundingClientRect();
        query.selectViewport().scrollOffset();
        query.exec(function (res) {
            if (!res || !res[0]) {
                return;
            }
            const scrollTop = res[0].top + (res[1] ? res[1].scrollTop : 0) - 140;
            wx.pageScrollTo({ scrollTop: Math.max(0, scrollTop), duration: 300 });
        });
    },

    onNavigate(event) {
        const index = Number(event.currentTarget.dataset.index);
        this.openNavigation(this.data.curPois[index]);
    },

    onNavigatePick() {
        this.openNavigation(this.data.mapSelPoi);
    },

    openNavigation(poi) {
        if (!poi) {
            return;
        }
        const lat = Number(poi.lat);
        const lng = Number(poi.lng);
        if (!poi.valid || !isFinite(lat) || !isFinite(lng)) {
            wx.showToast({ title: '这个点位缺少坐标，无法导航', icon: 'none' });
            return;
        }
        const city = (this.data.curDay && this.data.curDay.city) || '';
        wx.openLocation({
            latitude: lat,
            longitude: lng,
            scale: 18,
            name: poi.name,
            address: (city ? city + ' · ' : '') + '坐标由系统生成，请以实际位置为准',
            fail: function () {
                wx.showToast({ title: '打开地图失败，请稍后重试', icon: 'none' });
            },
        });
    },

    measureMap() {
        const self = this;
        if (typeof wx.createSelectorQuery !== 'function') {
            return;
        }
        const query = wx.createSelectorQuery();
        query.select('#mapAnchor').boundingClientRect();
        query.selectViewport().scrollOffset();
        query.exec(function (res) {
            if (!res || !res[0]) {
                return;
            }
            const top = res[0].top + (res[1] ? res[1].scrollTop : 0);
            self.setData({ mapTop: top });
        });
    },

    onSaveTap() {
        if (this.data.savedId) {
            wx.switchTab({ url: '/pages/history/history' });
            return;
        }
        this.autoSave(true);
    },

    onEdit() {
        if (this.data.savedId) {
            wx.navigateTo({ url: '/pages/editor/editor?id=' + this.data.savedId });
            return;
        }
        const app = getApp();
        app.globalData.editorSeed = { plan: this.plan, form: this.form };
        wx.navigateTo({ url: '/pages/editor/editor?seed=1' });
    },

    onCopyDay() {
        const day = this.data.curDay;
        if (!day) {
            return;
        }
        const lines = [
            this.data.plan.title,
            'DAY ' + (this.data.dayIndex + 1) + (day.date ? ' · ' + day.date : '') + (day.city ? ' · ' + day.city : ''),
            day.title,
        ];
        this.data.curPois.forEach(function (poi) {
            const extra = poi.duration ? '（' + poi.duration + '）' : '';
            lines.push((poi.time ? poi.time + '  ' : '· ') + poi.name + extra);
        });
        wx.setClipboardData({
            data: lines.join('\n'),
            success: function () {
                wx.showToast({ title: '当天行程已复制', icon: 'none' });
            },
        });
    },

    // 完整行程文本，方便贴到群里或备忘录
    buildFullText() {
        const plan = this.plan;
        if (!plan) {
            return '';
        }
        const lines = [plan.title];
        if (plan.summary) {
            lines.push(plan.summary);
        }
        plan.days.forEach(function (day, index) {
            lines.push('');
            lines.push('DAY ' + (index + 1) + (day.date ? ' · ' + day.date : '') + (day.city ? ' · ' + day.city : ''));
            lines.push(day.title);
            day.pois.forEach(function (poi) {
                const extra = poi.duration ? '（' + poi.duration + '）' : '';
                lines.push('  ' + (poi.time ? poi.time + '  ' : '· ') + poi.name + extra);
            });
        });
        return lines.join('\n');
    },

    onCopyAll() {
        const text = this.buildFullText();
        if (!text) {
            return;
        }
        wx.setClipboardData({
            data: text,
            success: function () {
                wx.showToast({ title: '完整行程已复制', icon: 'none' });
            },
        });
    },

    // 逐点位打卡：行程存到云端后，才能把照片/视频与评价挂到具体节点上
    onCheckinTap(event) {
        if (!this.data.savedId || !this.data.checkinEnabled) {
            wx.showToast({ title: '先把这份行程存下来，才能打卡', icon: 'none' });
            return;
        }
        const index = Number(event.currentTarget.dataset.index);
        const poi = this.data.curPois[index];
        if (!poi) {
            return;
        }
        wx.navigateTo({
            url: '/pages/checkin/checkin?tripId=' + this.data.savedId
                + '&day=' + this.data.dayIndex + '&poi=' + index
                + '&name=' + encodeURIComponent(poi.name),
        });
    },

    // 可见范围：私密（默认，仅自己）/ 公开（所有人可见，出现在发现页）
    onPrivacyOpen() {
        if (!this.data.savedId) {
            wx.showToast({ title: '先把这份行程保存下来', icon: 'none' });
            return;
        }
        this.setData({
            privacyOpen: true,
            privacyMode: this.data.isPublic ? 'public' : 'private',
        });
    },

    onPrivacyClose() {
        this.setData({ privacyOpen: false });
    },

    onPrivacyChange(event) {
        this.setData({ privacyMode: event.currentTarget.dataset.mode });
    },

    async onPrivacySave() {
        if (this.data.publishing) {
            return;
        }
        const wantPublic = this.data.privacyMode === 'public';
        if (wantPublic === this.data.isPublic) {
            this.setData({ privacyOpen: false });
            return;
        }
        this.setData({ publishing: true });
        const result = wantPublic
            ? await social.publishTrip(this.data.savedId, social.readLocalProfile())
            : await social.unpublishTrip(this.data.savedId);
        this.setData({ publishing: false, privacyOpen: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        this.setData({ isPublic: wantPublic });
        wx.showToast({ title: wantPublic ? '已公开，所有人可见' : '已转为私密', icon: 'none' });
    },

    onCopyText() {
        this.setData({ privacyOpen: false });
        this.onCopyAll();
    },

    onShareAppMessage() {
        const plan = this.data.plan || {};
        const path = this.data.isPublic && this.data.savedId
            ? '/pages/shared/shared?id=' + this.data.savedId
            : '/pages/index/index';
        return {
            title: plan.title ? plan.title : '排一份行程',
            path: path,
        };
    },

    goMine() {
        wx.switchTab({ url: '/pages/history/history' });
    },

    goHome() {
        wx.switchTab({ url: '/pages/index/index' });
    },

    noop() {},
});
