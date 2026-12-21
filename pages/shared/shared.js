// 公开行程详情：作者把行程发布到「发现」后，所有已登录用户都能打开这一页，
// 逐天看路线与作者的真实打卡（照片、视频、评价、注意事项、避坑）。
// 这里只读别人的行程，不提供编辑；喜欢可以整份存到自己的行程里。
const social = require('../../utils/social');
const media = require('../../utils/media');
const { saveTrip } = require('../../utils/trip-service');
const gate = require('../../utils/gate');

const CATEGORY_LABEL = { sight: '景点', food: '美食', culture: '文化', shop: '购物' };

function maxSpanScale(latSpan, lngSpan, lat) {
    const cos = Math.cos((Math.abs(lat) || 35) * Math.PI / 180) || 0.82;
    const span = Math.max(lngSpan * cos, latSpan, 0.0016);
    const scale = 3 + Math.log(360 / (span * 1.45)) / Math.LN2;
    return Math.min(16, Math.max(8, Math.round(scale * 10) / 10));
}

function starText(rating) {
    const n = Math.max(0, Math.min(5, Number(rating) || 0));
    if (!n) {
        return '未评分';
    }
    const list = [];
    for (let i = 0; i < n; i += 1) {
        list.push('★');
    }
    return list.join('');
}

Page({
    data: {
        loading: true,
        loadError: '',
        tripId: 0,
        plan: null,
        dayTabs: [],
        dayIndex: 0,
        curDay: null,
        curPois: [],
        title: '',
        summary: '',
        authorName: '',
        avatarUrl: '',
        initial: '旅',
        metaText: '',
        totalBudget: '',
        highlights: [],
        markers: [],
        polyline: [],
        hasMap: false,
        mapCenter: { latitude: 35, longitude: 105 },
        mapScale: 11,
        checkinCount: 0,
        saving: false,
        shareHint: '',
    },

    async onLoad(options) {
        const id = Number(options && options.id) || 0;
        // 未登录时被送到登录页，登录成功后要回到这一份分享，而不是丢掉 id
        if (id) {
            gate.remember('/pages/shared/shared?id=' + id);
        }
        if (!gate.ensure()) {
            return;
        }
        this.setData({ tripId: id });
        if (!id) {
            this.setData({ loading: false, loadError: '分享链接缺少行程编号' });
            return;
        }
        const result = await social.getPublic(id);
        if (result.error) {
            this.setData({ loading: false, loadError: result.error.message });
            return;
        }
        const row = result.data;
        const plan = row.plan || null;
        if (!plan || !Array.isArray(plan.days) || !plan.days.length) {
            this.setData({ loading: false, loadError: '这份行程的内容已经损坏' });
            return;
        }
        this.row = row;
        this.plan = plan;
        const name = row.owner_nickname || row.owner_name || '旅行者';
        let avatarUrl = '';
        if (row.owner_avatar) {
            const urls = await media.signMany([{ path: row.owner_avatar }]);
            avatarUrl = urls[row.owner_avatar] || '';
        }
        const checkins = await social.listCheckins(id);
        const map = {};
        (checkins.data || []).forEach(function (item) {
            map[String(item.day_index) + ':' + String(item.poi_index)] = Object.assign({}, item, {
                starText: starText(item.rating),
            });
        });
        this.checkins = map;
        this.setData({
            loading: false,
            plan: plan,
            dayTabs: plan.days.map(function (day, i) {
                return { label: 'DAY ' + (i + 1), sub: day.date || '', city: day.city || '' };
            }),
            title: plan.title || row.title || '分享的行程',
            summary: plan.summary || '',
            authorName: name,
            avatarUrl: avatarUrl,
            initial: name.slice(0, 1) || '旅',
            metaText: (Number(row.days) || plan.days.length) + ' 天 · ' + (Number(row.people) || 1) + ' 人'
                + (row.transport ? ' · ' + row.transport : ''),
            totalBudget: plan.totalBudget || '',
            highlights: Array.isArray(plan.highlights) ? plan.highlights : [],
            checkinCount: Object.keys(map).length,
        });
        this.applyDay(0);
    },

    applyDay(index) {
        const plan = this.plan;
        if (!plan || !plan.days[index]) {
            return;
        }
        const day = plan.days[index];
        const self = this;
        const pois = (day.pois || []).map(function (poi, i) {
            const checkin = self.checkins[String(index) + ':' + String(i)] || null;
            return {
                no: i + 1,
                time: poi.time || '',
                name: poi.name || '',
                desc: poi.desc || '',
                duration: poi.duration || '',
                price: poi.price || '',
                category: poi.category || 'sight',
                cls: 'cat-' + (poi.category || 'sight'),
                tagText: CATEGORY_LABEL[poi.category] || '景点',
                valid: !!(poi.lat && poi.lng),
                lat: poi.lat || 0,
                lng: poi.lng || 0,
                checkin: checkin,
            };
        });
        const valid = pois.filter(function (poi) { return poi.valid; });
        let markers = [];
        let polyline = [];
        let center = { latitude: 35, longitude: 105 };
        let scale = 11;
        if (valid.length) {
            markers = valid.map(function (poi) {
                return {
                    id: poi.no,
                    latitude: poi.lat,
                    longitude: poi.lng,
                    iconPath: '/assets/pin-' + poi.category + '-' + Math.min(poi.no, 9) + '.png',
                    width: 34,
                    height: 34,
                    anchor: { x: 0.5, y: 0.5 },
                };
            });
            polyline = [{
                points: valid.map(function (poi) { return { latitude: poi.lat, longitude: poi.lng }; }),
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
            center = { latitude: (minLat + maxLat) / 2, longitude: (minLng + maxLng) / 2 };
            scale = maxSpanScale(maxLat - minLat, maxLng - minLng, center.latitude);
        }
        this.setData({
            dayIndex: index,
            curDay: day,
            curPois: pois,
            hasMap: valid.length > 0,
            markers: markers,
            polyline: polyline,
            mapCenter: center,
            mapScale: scale,
        });
    },

    onTabTap(event) {
        const index = Number(event.currentTarget.dataset.index);
        if (index !== this.data.dayIndex) {
            this.applyDay(index);
        }
    },

    onNavigate(event) {
        const index = Number(event.currentTarget.dataset.index);
        const poi = this.data.curPois[index];
        if (!poi || !poi.valid) {
            wx.showToast({ title: '这个点位缺少坐标，无法导航', icon: 'none' });
            return;
        }
        wx.openLocation({
            latitude: Number(poi.lat),
            longitude: Number(poi.lng),
            scale: 18,
            name: poi.name,
            address: (this.data.curDay && this.data.curDay.city ? this.data.curDay.city + ' · ' : '') + '坐标来自分享行程，请以实际位置为准',
            fail: function () { wx.showToast({ title: '打开地图失败', icon: 'none' }); },
        });
    },

    onMediaTap(event) {
        const poiIndex = Number(event.currentTarget.dataset.poi);
        const index = Number(event.currentTarget.dataset.index);
        const poi = this.data.curPois[poiIndex];
        const record = poi && poi.checkin;
        const item = record && record.media && record.media[index];
        if (!item) {
            return;
        }
        if (item.type === 'video') {
            if (typeof wx.previewMedia === 'function') {
                wx.previewMedia({
                    current: 0,
                    sources: [{ url: item.url, type: 'video' }],
                    fail: function () { wx.showToast({ title: '视频暂时打不开', icon: 'none' }); },
                });
            }
            return;
        }
        const images = record.media.filter(function (m) { return m.type !== 'video' && m.url; })
            .map(function (m) { return m.url; });
        if (images.length) {
            wx.previewImage({ urls: images, current: item.url });
        }
    },

    async onSaveMine() {
        if (this.data.saving) {
            return;
        }
        const row = this.row;
        if (!row || !this.plan) {
            return;
        }
        this.setData({ saving: true });
        const form = {
            destination: row.destination || '',
            origin: row.origin || '',
            startDate: row.start_date || '',
            days: Number(row.days) || this.plan.days.length,
            people: Number(row.people) || 1,
            transport: row.transport || '',
            budgetLevel: row.budget_level || '',
            tags: Array.isArray(row.tags) ? row.tags : [],
        };
        const result = await saveTrip(form, this.plan, { source: 'mixed', tokens: 0 });
        this.setData({ saving: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '已存到我的行程', icon: 'none' });
    },

    onForwardHint() {
        this.setData({ shareHint: '点右上角「···」→ 转发给朋友，对方打开就能看到这份公开行程。' });
    },

    onShareAppMessage() {
        return {
            title: this.data.title || '有人分享了一份行程',
            path: '/pages/shared/shared?id=' + this.data.tripId,
        };
    },

    goDiscover() {
        wx.switchTab({ url: '/pages/discover/discover' });
    },

    noop() {},
});
