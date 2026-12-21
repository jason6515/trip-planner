// 目的地详情：亮点、必去点位（可直接导航）、推荐节奏，以及「用它去生成」。
const spots = require('../../utils/spots');
const prefs = require('../../utils/prefs');
const gate = require('../../utils/gate');

const CAT_LABEL = { sight: '景点', food: '美食', culture: '文化', shop: '购物' };

const TOPIC_TAGS = {
    nature: ['自然风光'],
    culture: ['历史人文'],
    food: ['美食探店'],
    quiet: ['小众冷门'],
    snow: ['自然风光'],
};

Page({
    data: {
        loading: true,
        spot: null,
        pois: [],
        rhythm: [],
        fav: false,
        catLabel: CAT_LABEL,
    },

    onLoad(options) {
        if (!gate.ensure()) {
            return;
        }
        const spot = spots.get(options && options.id);
        if (!spot) {
            this.setData({ loading: false });
            return;
        }
        const pois = (spot.pois || []).map(function (poi, index) {
            return {
                no: index + 1,
                noText: index + 1 < 10 ? '0' + (index + 1) : String(index + 1),
                name: poi.name,
                note: poi.note,
                cat: poi.cat || 'sight',
                catText: CAT_LABEL[poi.cat] || '景点',
                lat: poi.lat,
                lng: poi.lng,
            };
        });
        this.spot = spot;
        this.setData({
            loading: false,
            spot: spot,
            pois: pois,
            rhythm: spot.rhythm || [],
            fav: prefs.isFav(spot.id),
        });
        wx.setNavigationBarTitle({ title: spot.name });
    },

    onFavTap() {
        const on = prefs.toggleFav(this.spot.id);
        this.setData({ fav: on });
        wx.showToast({ title: on ? '已收藏，回发现页能筛出来' : '已取消收藏', icon: 'none' });
    },

    onNavigate(event) {
        const index = Number(event.currentTarget.dataset.index);
        const poi = this.data.pois[index];
        if (!poi) {
            return;
        }
        const spot = this.data.spot;
        wx.openLocation({
            latitude: Number(poi.lat),
            longitude: Number(poi.lng),
            scale: 15,
            name: poi.name,
            address: (spot ? spot.name + ' · ' : '') + '参考坐标，请以实际位置为准',
            fail() {
                wx.showToast({ title: '打开地图失败，请稍后重试', icon: 'none' });
            },
        });
    },

    onUse() {
        const spot = this.data.spot;
        if (!spot) {
            return;
        }
        prefs.setPrefill({
            destination: spot.name,
            days: spot.days,
            tags: TOPIC_TAGS[spot.topic] || [],
        });
        wx.switchTab({ url: '/pages/index/index' });
    },

    onCopy() {
        const spot = this.data.spot;
        if (!spot) {
            return;
        }
        const lines = [spot.name + ' · ' + spot.sub, spot.days + ' 天 / 人均 ' + spot.budget + ' 元 / ' + spot.best, ''];
        this.data.pois.forEach(function (poi) {
            lines.push(poi.noText + ' ' + poi.name + ' — ' + poi.note);
        });
        lines.push('');
        this.data.rhythm.forEach(function (item) {
            lines.push(item.span + '  ' + item.text);
        });
        wx.setClipboardData({
            data: lines.join('\n'),
            success() {
                wx.showToast({ title: '路线已复制', icon: 'none' });
            },
        });
    },

    goDiscover() {
        wx.switchTab({ url: '/pages/discover/discover' });
    },

    goHome() {
        wx.switchTab({ url: '/pages/index/index' });
    },

    noop() {},
});
