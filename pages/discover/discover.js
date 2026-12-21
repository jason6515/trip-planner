// 发现：14 条精选目的地底稿，按主题筛选 / 关键词搜索 / 收藏，点开进入详情。
const spots = require('../../utils/spots');
const prefs = require('../../utils/prefs');
const social = require('../../utils/social');
const gate = require('../../utils/gate');

// 分享卡片封面主题色，按列表顺序循环取色，与下方推荐卡片的封面语言一致
const SHARED_THEMES = ['t1', 't2', 't3', 't4', 't5', 't6'];

const ALL_CARDS = spots.list().map(function (item) {
    return {
        id: item.id,
        name: item.name,
        en: item.en,
        sub: item.sub,
        emoji: item.emoji,
        theme: item.theme || 't1',
        topic: item.topic,
        topicText: spots.topicLabel(item.topic),
        days: item.days,
        budgetText: '¥' + item.budget,
        budget: item.budget,
        seasonText: item.seasonText,
        blurb: item.blurb,
        hay: (item.name + ' ' + item.en + ' ' + item.sub + ' ' + item.region + ' ' + item.blurb).toLowerCase(),
    };
});

Page({
    data: {
        topics: spots.TOPICS,
        topicKey: 'all',
        keyword: '',
        favOnly: false,
        favCount: 0,
        shown: [],
        total: ALL_CARDS.length,
        focusing: false,
        sharedRows: [],
        sharedLoading: true,
        sharedError: '',
    },

    onLoad() {
        this.apply();
    },

    onShow() {
        if (!gate.ensure()) {
            return;
        }
        const favs = prefs.favList();
        this.setData({
            favCount: favs.length,
            favOnly: this.data.favOnly && favs.length === 0 ? false : this.data.favOnly,
        });
        this.apply();
        this.loadShared();
    },

    // 所有用户公开分享的行程，发布者本人的头像与昵称来自 profiles 快照
    async loadShared() {
        this.setData({ sharedLoading: true, sharedError: '' });
        const result = await social.listPublic();
        if (result.error) {
            this.setData({ sharedLoading: false, sharedError: result.error.message });
            return;
        }
        const cards = await social.decorateCards(result.data);
        this.setData({
            sharedLoading: false,
            sharedError: '',
            sharedRows: cards.map(function (row, i) {
                return Object.assign({}, row, {
                    initial: (row.authorName || '旅').slice(0, 1),
                    transport: row.transport || '',
                    destination: row.destination || '',
                    theme: SHARED_THEMES[i % SHARED_THEMES.length],
                });
            }),
        });
    },

    onSharedRefresh() {
        this.loadShared();
    },

    openShared(event) {
        const id = Number(event.currentTarget.dataset.id) || 0;
        if (!id) {
            return;
        }
        wx.navigateTo({ url: '/pages/shared/shared?id=' + id });
    },

    apply() {
        const favs = prefs.favList();
        const key = this.data.topicKey;
        const kw = this.data.keyword.trim().toLowerCase();
        const favOnly = this.data.favOnly;
        const listed = ALL_CARDS.filter(function (item) {
            if (favOnly && favs.indexOf(item.id) < 0) {
                return false;
            }
            if (key !== 'all' && item.topic !== key) {
                return false;
            }
            if (kw && item.hay.indexOf(kw) < 0) {
                return false;
            }
            return true;
        }).map(function (item) {
            const copy = {};
            for (const k in item) {
                if (Object.prototype.hasOwnProperty.call(item, k)) {
                    copy[k] = item[k];
                }
            }
            copy.fav = favs.indexOf(item.id) > -1;
            return copy;
        });
        this.setData({ shown: listed });
    },

    onTopicTap(event) {
        const key = event.currentTarget.dataset.key;
        if (key === this.data.topicKey) {
            return;
        }
        this.setData({ topicKey: key }, () => this.apply());
    },

    onKeywordInput(event) {
        this.setData({ keyword: event.detail.value }, () => this.apply());
    },

    onKeywordFocus() {
        this.setData({ focusing: true });
    },

    onKeywordBlur() {
        this.setData({ focusing: false });
    },

    clearKeyword() {
        this.setData({ keyword: '' }, () => this.apply());
    },

    onFavFilter() {
        if (!this.data.favOnly && prefs.favList().length === 0) {
            wx.showToast({ title: '还没有收藏的目的地', icon: 'none' });
            return;
        }
        this.setData({ favOnly: !this.data.favOnly }, () => this.apply());
    },

    onFavTap(event) {
        const id = event.currentTarget.dataset.id;
        const on = prefs.toggleFav(id);
        wx.showToast({ title: on ? '已收藏' : '已取消收藏', icon: 'none' });
        this.setData({ favCount: prefs.favList().length });
        this.apply();
    },

    openSpot(event) {
        const id = event.currentTarget.dataset.id;
        wx.navigateTo({ url: '/pages/dest/dest?id=' + id });
    },

    noop() {},
});
