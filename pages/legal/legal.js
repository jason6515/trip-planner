// 条款阅读页：用户协议 / 隐私保护 / 免责声明 三份文本共用一个页面，顶部可切换。
const legal = require('../../utils/legal');

Page({
    data: {
        docs: legal.list(),
        key: 'terms',
        doc: null,
    },

    onLoad(options) {
        this.apply((options && options.doc) || 'terms');
    },

    apply(key) {
        const doc = legal.get(key) || legal.get('terms');
        if (!doc) {
            return;
        }
        this.setData({ key: doc.key, doc: doc });
        wx.setNavigationBarTitle({ title: doc.title });
    },

    onDocTap(event) {
        const key = event.currentTarget.dataset.doc;
        if (!key || key === this.data.key || !legal.get(key)) {
            return;
        }
        this.apply(key);
        wx.pageScrollTo({ scrollTop: 0, duration: 180 });
    },

    goBack() {
        wx.navigateBack();
    },
});
