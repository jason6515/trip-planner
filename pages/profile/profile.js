// 个人资料：点头像进入，可设置头像、昵称、个性签名。
// 昵称与头像会随公开分享的行程一起展示，资料存在云端 profiles 表，换设备也能看到。
const social = require('../../utils/social');
const media = require('../../utils/media');
const auth = require('../../utils/auth');
const gate = require('../../utils/gate');

Page({
    data: {
        nickname: '',
        bio: '',
        avatarPath: '',
        avatarUrl: '',
        initial: '旅',
        mailText: '',
        saving: false,
        uploading: false,
        loadError: '',
        sheet: null,
    },

    onLoad() {
        if (!gate.ensure()) {
            return;
        }
        const user = auth.read() || {};
        this.setData({ mailText: auth.maskMail(user.email) || '已登录' });
        this.load();
    },

    async load() {
        const result = await social.loadProfile();
        const p = result.data || social.readLocalProfile();
        let url = '';
        if (p.avatar_path) {
            const urls = await media.signMany([{ path: p.avatar_path }]);
            url = urls[p.avatar_path] || '';
        }
        const name = p.nickname || auth.displayName() || '旅行者';
        this.setData({
            nickname: p.nickname,
            bio: p.bio,
            avatarPath: p.avatar_path,
            avatarUrl: url,
            initial: name.slice(0, 1) || '旅',
            loadError: result.error ? result.error.message : '',
        });
    },

    onNicknameInput(event) {
        this.setData({ nickname: event.detail.value });
    },

    onBioInput(event) {
        this.setData({ bio: event.detail.value });
    },

    async onChooseAvatar() {
        if (this.data.uploading) {
            return;
        }
        const self = this;
        if (typeof wx.chooseMedia !== 'function') {
            wx.showToast({ title: '当前环境不支持选图', icon: 'none' });
            return;
        }
        wx.chooseMedia({
            count: 1,
            mediaType: ['image'],
            sizeType: ['compressed'],
            sourceType: ['album', 'camera'],
            success: async function (res) {
                const file = res && res.tempFiles && res.tempFiles[0];
                if (!file || !file.tempFilePath) {
                    return;
                }
                self.setData({ uploading: true });
                const uploaded = await media.uploadTemp(file.tempFilePath, 'image');
                self.setData({ uploading: false });
                if (uploaded.error) {
                    wx.showToast({ title: uploaded.error.message, icon: 'none' });
                    return;
                }
                self.setData({
                    avatarPath: uploaded.data.path,
                    avatarUrl: file.tempFilePath,
                    initial: (self.data.nickname || auth.displayName() || '旅').slice(0, 1),
                });
                wx.showToast({ title: '头像已上传，记得点保存', icon: 'none' });
            },
            fail: function () {
                wx.showToast({ title: '没有选到图片', icon: 'none' });
            },
        });
    },

    onRemoveAvatar() {
        const self = this;
        this.openSheet({
            kicker: '头像',
            title: '移除当前头像？',
            lead: '会回到用昵称首字显示的默认头像，保存后生效。',
            items: [
                { t: '只是移除头像', d: '昵称与签名都会保留。' },
            ],
            cancelText: '先不移除',
            confirmText: '移除头像',
            tone: 'warn',
        }, function () {
            self.setData({ avatarPath: '', avatarUrl: '' });
        });
    },

    async onSave() {
        if (this.data.saving) {
            return;
        }
        this.setData({ saving: true });
        const result = await social.saveProfile({
            nickname: this.data.nickname,
            avatar_path: this.data.avatarPath,
            bio: this.data.bio,
        });
        this.setData({ saving: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '资料已保存', icon: 'none' });
        setTimeout(function () {
            wx.navigateBack();
        }, 500);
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
});
