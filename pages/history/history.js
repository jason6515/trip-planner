// 历史行程：只列出当前账号保存的路线（登录是强制的，进不来就说明未登录）。
// 支持按来源筛选、下拉刷新、长按删除。
const { listTrips, removeTrip, getSession } = require('../../utils/trip-service');
const recent = require('../../utils/recent');
const gate = require('../../utils/gate');

const SOURCE_NAME = { ai: '智能生成', custom: '自己排', mixed: '混合' };

const FILTERS = [
    { key: 'all', name: '全部' },
    { key: 'ai', name: '智能生成' },
    { key: 'custom', name: '自己排' },
    { key: 'mixed', name: '混合' },
];

function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
}

function formatDate(value) {
    if (!value) {
        return '';
    }
    const text = String(value);
    const date = new Date(text);
    if (isNaN(date.getTime())) {
        return text.slice(0, 10);
    }
    const m = date.getMonth() + 1;
    const d = date.getDate();
    return date.getFullYear() + '.' + pad2(m) + '.' + pad2(d);
}

function maskMail(mail) {
    const text = String(mail || '');
    const at = text.indexOf('@');
    if (at <= 1) {
        return text;
    }
    return text.slice(0, 1) + '***' + text.slice(at);
}

Page({
    data: {
        loading: true,
        loggedIn: true,
        account: '',
        trips: [],
        groups: [],
        filters: FILTERS,
        filterKey: 'all',
        stats: { count: 0, days: 0, points: 0 },
        errorMessage: '',
        deleteSheet: null,
        deleting: false,
    },

    onShow() {
        if (!gate.ensure()) {
            return;
        }
        this.refresh();
    },

    async refresh() {
        this.setData({ loading: true, errorMessage: '' });
        const session = await getSession();
        if (!session) {
            this.setData({ loading: false, errorMessage: '登录状态读取失败，可能是网络不稳定。' });
            return;
        }
        const user = session.user || {};
        const mail = (user.email || '').trim();
        this.setData({ account: mail ? '已登录 ' + maskMail(mail) : '已登录' });

        const result = await listTrips();
        if (result.error) {
            this.setData({ loading: false, errorMessage: result.error.message });
            return;
        }
        const trips = (result.data || []).map(function (row) {
            const created = row.created_at ? new Date(row.created_at).getTime() : 0;
            return {
                id: row.id,
                title: row.title,
                destination: row.destination || '',
                meta: row.people + ' 人 · ' + (row.poi_count || 0) + ' 个点位',
                date: formatDate(row.created_at),
                ts: isNaN(created) ? 0 : created,
                transport: row.transport || '',
                days: row.days,
                points: Number(row.poi_count) || 0,
                source: row.source || 'ai',
                sourceName: SOURCE_NAME[row.source] || '智能生成',
            };
        });
        const stats = { count: trips.length, days: 0, points: 0 };
        trips.forEach(function (item) {
            stats.days += Number(item.days) || 0;
            stats.points += item.points;
        });
        this.setData({ loading: false, trips: trips, stats: stats });
        this.applyFilter(this.data.filterKey);
    },

    // 按「最近一周 / 更早」分组，列表更有层次
    buildGroups(shown) {
        const now = Date.now();
        const week = 7 * 24 * 3600 * 1000;
        const fresh = [];
        const past = [];
        shown.forEach(function (item) {
            if (item.ts && now - item.ts < week) {
                fresh.push(item);
            } else {
                past.push(item);
            }
        });
        const groups = [];
        if (fresh.length) {
            groups.push({ key: 'fresh', title: '最近一周', items: fresh });
        }
        if (past.length) {
            groups.push({ key: 'past', title: '更早', items: past });
        }
        return groups;
    },

    applyFilter(key) {
        const shown = key === 'all'
            ? this.data.trips
            : this.data.trips.filter(function (item) { return item.source === key; });
        this.setData({ filterKey: key, groups: this.buildGroups(shown) });
    },

    onFilterTap(event) {
        this.applyFilter(event.currentTarget.dataset.key);
    },

    onPullDownRefresh() {
        this.refresh().then(function () {
            wx.stopPullDownRefresh();
        });
    },

    // 会话失效时重新登录：清掉本机登录态回登录页
    goLogin() {
        gate.toLogin();
    },

    openTrip(event) {
        const id = event.currentTarget.dataset.id;
        wx.navigateTo({ url: '/pages/result/result?id=' + id });
    },

    // 可见的删除按钮 + 长按，统一走页面内确认弹层（不依赖系统弹窗）
    onDeleteTap(event) {
        // 收起系统底部标签栏，避免确认弹层被原生 tabBar 横穿
        wx.hideTabBar && wx.hideTabBar({ fail() {} });
        this.setData({
            deleteSheet: {
                id: event.currentTarget.dataset.id,
                title: event.currentTarget.dataset.title || '这份行程',
            },
        });
    },

    onLongPress(event) {
        this.onDeleteTap(event);
    },

    closeDelete() {
        if (this.data.deleting) {
            return;
        }
        this.setData({ deleteSheet: null });
        wx.showTabBar && wx.showTabBar({ fail() {} });
    },

    async confirmDelete() {
        const target = this.data.deleteSheet;
        if (!target || this.data.deleting) {
            return;
        }
        this.setData({ deleteSheet: null, deleting: true });
        wx.showTabBar && wx.showTabBar({ fail() {} });
        const result = await removeTrip(target.id);
        this.setData({ deleting: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const last = recent.read();
        if (last && String(last.id) === String(target.id)) {
            recent.clear();
        }
        wx.showToast({ title: '已删除', icon: 'none' });
        this.refresh();
    },

    goHome() {
        wx.switchTab({ url: '/pages/index/index' });
    },

    goEditor() {
        wx.navigateTo({ url: '/pages/editor/editor' });
    },

    noop() {},
});
