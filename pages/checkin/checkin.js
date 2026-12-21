// 旅行打卡：按行程里的每一个计划节点，记录真实到访的照片/视频、评分评价、
// 注意事项与避坑提示。打卡随行程保存在云端；行程公开后，别人也能看到这份实录。
const social = require('../../utils/social');
const media = require('../../utils/media');
const { getSession } = require('../../utils/trip-service');
const gate = require('../../utils/gate');

const MAX_MEDIA = 6;

function stars(rating) {
    return [1, 2, 3, 4, 5].map(function (v) {
        return { v: v, on: v <= rating };
    });
}

Page({
    data: {
        tripId: 0,
        dayIndex: 0,
        poiIndex: 0,
        poiName: '',
        rating: 0,
        ratingRows: stars(0),
        comment: '',
        notes: '',
        pitfalls: '',
        media: [],
        checkinId: 0,
        saving: false,
        uploading: false,
        loading: true,
        sheet: null,
    },

    onLoad(options) {
        if (!gate.ensure()) {
            return;
        }
        const tripId = Number(options && options.tripId) || 0;
        const dayIndex = Number(options && options.day) || 0;
        const poiIndex = Number(options && options.poi) || 0;
        const poiName = decodeURIComponent(String((options && options.name) || '这个点位'));
        this.setData({ tripId: tripId, dayIndex: dayIndex, poiIndex: poiIndex, poiName: poiName });
        if (!tripId) {
            this.setData({ loading: false });
            wx.showToast({ title: '请先保存行程再打卡', icon: 'none' });
            return;
        }
        this.load(tripId, dayIndex, poiIndex);
    },

    async load(tripId, dayIndex, poiIndex) {
        const result = await social.listCheckins(tripId);
        if (result.error) {
            this.setData({ loading: false });
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const session = await getSession();
        const uid = session && session.user ? String(session.user.id || '') : '';
        const found = (result.data || []).filter(function (row) {
            return row.day_index === dayIndex && row.poi_index === poiIndex
                && (!uid || row.owner_id === uid);
        })[0];
        if (!found) {
            this.setData({ loading: false });
            return;
        }
        this.setData({
            loading: false,
            checkinId: Number(found.id) || 0,
            rating: found.rating || 0,
            ratingRows: stars(found.rating || 0),
            comment: found.comment || '',
            notes: found.notes || '',
            pitfalls: found.pitfalls || '',
            media: found.media || [],
        });
    },

    onRateTap(event) {
        const value = Number(event.currentTarget.dataset.v) || 0;
        // 再点一次当前分数可以取消评分
        const next = value === this.data.rating ? 0 : value;
        this.setData({ rating: next, ratingRows: stars(next) });
    },

    onCommentInput(event) {
        this.setData({ comment: event.detail.value });
    },

    onNotesInput(event) {
        this.setData({ notes: event.detail.value });
    },

    onPitfallsInput(event) {
        this.setData({ pitfalls: event.detail.value });
    },

    async onAddMedia() {
        if (this.data.uploading) {
            return;
        }
        const remain = MAX_MEDIA - this.data.media.length;
        if (remain <= 0) {
            wx.showToast({ title: '一个点位最多放 6 个文件', icon: 'none' });
            return;
        }
        if (typeof wx.chooseMedia !== 'function') {
            wx.showToast({ title: '当前环境不支持选图', icon: 'none' });
            return;
        }
        const self = this;
        wx.chooseMedia({
            count: remain,
            mediaType: ['image', 'video'],
            sourceType: ['album', 'camera'],
            sizeType: ['compressed'],
            maxDuration: 30,
            success: async function (res) {
                const files = (res && res.tempFiles) || [];
                if (!files.length) {
                    return;
                }
                self.setData({ uploading: true });
                const list = self.data.media.slice();
                let failed = 0;
                for (let i = 0; i < files.length && list.length < MAX_MEDIA; i += 1) {
                    const file = files[i];
                    const kind = file.fileType === 'video' || /video/i.test(String(file.fileType || '')) ? 'video' : 'image';
                    const uploaded = await media.uploadTemp(file.tempFilePath, kind);
                    if (uploaded.error) {
                        failed += 1;
                        continue;
                    }
                    list.push(Object.assign({}, uploaded.data, { url: file.tempFilePath }));
                }
                self.setData({ media: list, uploading: false });
                if (failed) {
                    wx.showToast({ title: failed + ' 个文件没传上去，可再试', icon: 'none' });
                } else {
                    wx.showToast({ title: '已添加，记得点保存', icon: 'none' });
                }
            },
            fail: function () {
                wx.showToast({ title: '没有选到文件', icon: 'none' });
            },
        });
    },

    onMediaTap(event) {
        const index = Number(event.currentTarget.dataset.index);
        const items = this.data.media;
        const item = items[index];
        if (!item) {
            return;
        }
        if (item.type === 'video') {
            if (typeof wx.previewMedia === 'function') {
                wx.previewMedia({
                    current: 0,
                    sources: [{ url: item.url || '', type: 'video' }],
                    fail: function () { wx.showToast({ title: '视频暂时打不开', icon: 'none' }); },
                });
            } else {
                wx.showToast({ title: '当前环境不支持预览视频', icon: 'none' });
            }
            return;
        }
        const images = items.filter(function (m) { return m.type !== 'video' && (m.url || m.path); })
            .map(function (m) { return m.url || m.path; });
        if (!images.length) {
            return;
        }
        wx.previewImage({ urls: images, current: item.url || 0 });
    },

    onRemoveMedia(event) {
        const index = Number(event.currentTarget.dataset.index);
        const list = this.data.media.slice();
        if (index < 0 || index >= list.length) {
            return;
        }
        list.splice(index, 1);
        this.setData({ media: list });
        wx.showToast({ title: '已移除，记得点保存', icon: 'none' });
    },

    async onSave() {
        if (this.data.saving) {
            return;
        }
        if (!this.data.rating && !this.data.comment.trim() && !this.data.notes.trim()
            && !this.data.pitfalls.trim() && !this.data.media.length) {
            wx.showToast({ title: '写点什么或传张照片再保存', icon: 'none' });
            return;
        }
        this.setData({ saving: true });
        const result = await social.saveCheckin({
            trip_id: this.data.tripId,
            day_index: this.data.dayIndex,
            poi_index: this.data.poiIndex,
            rating: this.data.rating,
            comment: this.data.comment,
            notes: this.data.notes,
            pitfalls: this.data.pitfalls,
            media: this.data.media,
        });
        this.setData({ saving: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        this.setData({ checkinId: Number(result.data.id) || this.data.checkinId });
        wx.showToast({ title: '打卡已保存', icon: 'none' });
        setTimeout(function () {
            wx.navigateBack();
        }, 500);
    },

    onDelete() {
        if (!this.data.checkinId) {
            wx.showToast({ title: '这条打卡还没保存', icon: 'none' });
            return;
        }
        const self = this;
        this.openSheet({
            kicker: '删除打卡',
            title: '删掉这条打卡记录？',
            lead: '照片、视频、评价、注意事项与避坑提示都会一起删掉，无法恢复。',
            items: [
                { t: '只删这个点位', d: '同一份行程里其它点位的打卡不受影响。' },
            ],
            cancelText: '先不删',
            confirmText: '确认删除',
            tone: 'warn',
        }, async function () {
            const result = await social.removeCheckin(self.data.checkinId);
            if (result.error) {
                wx.showToast({ title: result.error.message, icon: 'none' });
                return;
            }
            wx.showToast({ title: '打卡已删除', icon: 'none' });
            setTimeout(function () {
                wx.navigateBack();
            }, 500);
        });
    },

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
});
