// 出行偏好：新建行程时的默认值。改完立即生效，首页仍然可以临时改。
const prefs = require('../../utils/prefs');
const gate = require('../../utils/gate');

const TAG_NAMES = ['历史人文', '自然风光', '美食探店', '夜生活', '亲子', '摄影出片', '小众冷门'];
const TRANSPORTS = ['飞机', '高铁', '自驾', '包车', '公共交通'];
const BUDGETS = ['经济', '舒适', '品质'];

function buildTagOptions(selected) {
    const list = Array.isArray(selected) ? selected : [];
    return TAG_NAMES.map(function (name) {
        return { name: name, on: list.indexOf(name) > -1 };
    });
}

Page({
    data: {
        transports: TRANSPORTS,
        budgets: BUDGETS,
        tagOptions: buildTagOptions([]),
        transport: '飞机',
        budgetLevel: '舒适',
        tags: [],
        savedTip: false,
        sheet: null,
    },

    onShow() {
        if (!gate.ensure()) {
            return;
        }
        this.refresh();
    },

    onUnload() {
        if (this.tipTimer) {
            clearTimeout(this.tipTimer);
            this.tipTimer = null;
        }
    },

    refresh() {
        const p = prefs.readPrefs();
        this.setData({
            transport: p.transport,
            budgetLevel: p.budgetLevel,
            tags: p.tags,
            tagOptions: buildTagOptions(p.tags),
        });
    },

    // ---------- 弹层 ----------
    openSheet(sheet, onConfirm) {
        this.sheetConfirm = onConfirm || null;
        this.setData({ sheet: sheet });
    },

    closeSheet() {
        this.sheetConfirm = null;
        this.setData({ sheet: null });
    },

    onSheetConfirm() {
        const confirm = this.sheetConfirm;
        this.sheetConfirm = null;
        this.setData({ sheet: null });
        if (confirm) {
            confirm();
        }
    },

    noop() {},

    flagSaved() {
        if (this.tipTimer) {
            clearTimeout(this.tipTimer);
        }
        this.setData({ savedTip: true });
        this.tipTimer = setTimeout(() => {
            this.setData({ savedTip: false });
        }, 1600);
    },

    onTransportTap(event) {
        const value = event.currentTarget.dataset.value;
        if (value === this.data.transport) {
            return;
        }
        prefs.writePrefs({ transport: value });
        this.setData({ transport: value });
        this.flagSaved();
    },

    onBudgetTap(event) {
        const value = event.currentTarget.dataset.value;
        if (value === this.data.budgetLevel) {
            return;
        }
        prefs.writePrefs({ budgetLevel: value });
        this.setData({ budgetLevel: value });
        this.flagSaved();
    },

    onTagTap(event) {
        const value = event.currentTarget.dataset.value;
        const tags = this.data.tags.slice();
        const index = tags.indexOf(value);
        if (index > -1) {
            tags.splice(index, 1);
        } else {
            if (tags.length >= 4) {
                wx.showToast({ title: '最多默认 4 个偏好', icon: 'none' });
                return;
            }
            tags.push(value);
        }
        prefs.writePrefs({ tags: tags });
        this.setData({ tags: tags, tagOptions: buildTagOptions(tags) });
        this.flagSaved();
    },

    onReset() {
        const self = this;
        this.openSheet({
            kicker: '恢复默认',
            title: '恢复默认偏好？',
            lead: '交通方式、预算档位和偏好会回到初始状态，不影响已保存的行程。',
            cancelText: '先不改',
            confirmText: '恢复默认',
            tone: 'warn',
        }, function () {
            prefs.resetPrefs();
            self.refresh();
            wx.showToast({ title: '已恢复默认', icon: 'none' });
        });
    },
});
