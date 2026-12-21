// 登录页（全站唯一入口）：以「邮箱 + 密码」为主，验证码是快速登录。
// 同一页内还提供：注册密码账号、忘记/首次设置密码、已登录后的账号与密码管理。
// 不新增页面，避免和登录页内容重复；所有云调用走 utils/auth-service，统一超时与错误文案。
const authApi = require('../../utils/auth-service');
const guard = require('../../utils/guard');
const auth = require('../../utils/auth');
const legal = require('../../utils/legal');
const gate = require('../../utils/gate');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COUNTDOWN_SECONDS = 60;

// 每个视图只声明自己需要哪些输入，WXML 按 ui.* 渲染，避免页面上堆一屏重复表单。
const VIEWS = {
    password: {
        title: '密码登录', tag: '账号密码', desc: '用已设置的邮箱密码登录，不用等邮件。',
        submitText: '登录', tabs: true, email: true, code: false, password: true,
        oldPassword: false, newPassword: false, confirm: false,
        agree: true, links: true, back: false, emailReadonly: false,
    },
    quick: {
        title: '验证码快速登录', tag: '免密码 · 快速登录', desc: '没设密码或不想输密码时用；没注册过的邮箱会自动创建账号。',
        submitText: '快速登录 / 注册', tabs: true, email: true, code: true, password: false,
        oldPassword: false, newPassword: false, confirm: false,
        agree: true, links: true, back: false, emailReadonly: false,
    },
    register: {
        title: '注册密码账号', tag: '邮箱验证', desc: '先收一封验证码，再设置 8–32 位、含字母和数字的密码。',
        submitText: '注册并登录', tabs: false, email: true, code: true, password: false,
        oldPassword: false, newPassword: true, confirm: true,
        agree: true, links: true, back: true, emailReadonly: false,
    },
    reset: {
        title: '重设 / 设置密码', tag: '邮箱验证', desc: '收一封验证码即可设置新密码；原本只用验证码登录的账号也能补设。',
        submitText: '设置密码', tabs: false, email: true, code: true, password: false,
        oldPassword: false, newPassword: true, confirm: true,
        agree: false, links: true, back: true, emailReadonly: false,
    },
    security: {
        title: '账号与密码', tag: '已登录', desc: '修改当前账号的登录密码；忘记旧密码可改用邮箱验证码重设。',
        submitText: '保存新密码', tabs: false, email: false, code: false, password: false,
        oldPassword: true, newPassword: true, confirm: true,
        agree: false, links: true, back: true, emailReadonly: false, noPassword: false,
    },
};

const HERO = {
    sign: { slogan: '登录后开始排你的路线', desc: '逐日行程、点位标在地图、存到云端换手机也能看。' },
    security: { slogan: '把登录方式管理好', desc: '密码登录适合常用设备，验证码快速登录适合临时换设备。' },
};

function passwordProblem(value) {
    const text = String(value || '');
    if (text.length < 8 || text.length > 32) {
        return '密码需 8–32 位';
    }
    if (!/[a-zA-Z]/.test(text) || !/[0-9]/.test(text)) {
        return '密码需同时包含字母和数字';
    }
    return '';
}

function friendly(message, fallback) {
    const text = String(message || '');
    if (text.indexOf('超时') > -1 || text.indexOf('网络') > -1) {
        return text;
    }
    return fallback || text || '操作失败，请重试';
}

// 保留同一账号已缓存的昵称，避免换个登录方式就把「我的」页展示名清掉。
// hasPassword 传 true/false 时显式覆盖；不传则由 auth.set 按「同账号保留、换账号重置」处理。
function rememberLogin(email, method, hasPassword) {
    const prev = auth.read();
    const name = prev && prev.email === email ? String(prev.name || '') : '';
    const payload = { email: email, name: name, method: method };
    if (typeof hasPassword === 'boolean') {
        payload.hasPassword = hasPassword;
    }
    auth.set(payload);
}

// 只有换了账号才重置本机冷却/计数；同一账号改密码、重设密码都不该刷出次数
function resetForNewAccount(email) {
    const prev = auth.read();
    if (!prev || prev.email !== email) {
        guard.reset();
    }
}

Page({
    data: {
        view: 'password',
        ui: VIEWS.password,
        secure: false,
        heroSlogan: HERO.sign.slogan,
        heroDesc: HERO.sign.desc,
        email: '',
        code: '',
        password: '',
        oldPassword: '',
        newPassword: '',
        confirmPassword: '',
        showPassword: false,
        showNewPassword: false,
        sending: false,
        submitting: false,
        countdown: 0,
        tip: '',
        error: '',
        agreed: false,
        docs: legal.list(),
        year: new Date().getFullYear(),
    },

    onLoad(options) {
        const fromSecurity = !!(options && options.view === 'security') && auth.isLoggedIn();
        this.fromSecurity = fromSecurity;
        this.secure = fromSecurity;
        if (fromSecurity) {
            const user = auth.read() || {};
            wx.setNavigationBarTitle({ title: '账号与密码' });
            this.setData({ email: user.email || '' });
            this.switchView('security');
            return;
        }
        if (auth.isLoggedIn()) {
            gate.goAfterLogin();
            return;
        }
        this.switchView('password');
    },

    onUnload() {
        this.stopCountdown();
    },

    // ---------- 视图切换 ----------
    switchView(name) {
        const base = VIEWS[name] || VIEWS.password;
        const ui = Object.assign({}, base, {
            // 从「我的」进来时邮箱固定为当前账号，避免给别的邮箱发验证邮件
            emailReadonly: !!(this.secure && name === 'reset'),
            // 未登录状态下「设置密码」完成后会自动登录，同样要先同意协议
            agree: base.agree || (name === 'reset' && !this.secure),
        });
        // 验证码快速登录创建的账号没有密码：不能要求填「当前密码」，
        // 直接给一条「邮箱验证码设置密码」的路，旧密码框根本不出现。
        if (name === 'security') {
            const hasPwd = auth.hasPassword();
            ui.noPassword = !hasPwd;
            ui.oldPassword = hasPwd;
            ui.newPassword = hasPwd;
            ui.confirm = hasPwd;
            ui.tag = hasPwd ? '已登录' : '未设置密码';
            ui.submitText = hasPwd ? '保存新密码' : '用邮箱验证码设置密码';
            ui.desc = hasPwd
                ? '修改当前账号的登录密码；忘记旧密码可改用邮箱验证码重设。'
                : '这个账号是邮箱验证码快速登录创建的，还没有登录密码。不需要旧密码，收一封邮件验证码就能设置。';
        }
        const hero = this.secure ? HERO.security : HERO.sign;
        this.clearPending();
        this.setData({
            view: name,
            ui: ui,
            secure: !!this.secure,
            heroSlogan: hero.slogan,
            heroDesc: hero.desc,
            code: '',
            password: '',
            oldPassword: '',
            newPassword: '',
            confirmPassword: '',
            showPassword: false,
            showNewPassword: false,
            sending: false,
            submitting: false,
            countdown: 0,
            tip: '',
            error: '',
        });
    },

    clearPending() {
        this.challenge = null;
        this.resetUpdater = null;
        this.stopCountdown();
    },

    onTab(event) {
        const name = event.currentTarget.dataset.view;
        if (name !== 'password' && name !== 'quick') {
            return;
        }
        this.switchView(name);
    },

    onLink(event) {
        const name = event.currentTarget.dataset.view;
        if (!VIEWS[name]) {
            return;
        }
        this.switchView(name);
    },

    onBack() {
        const view = this.data.view;
        if (this.fromSecurity) {
            if (view === 'security') {
                wx.navigateBack();
            } else {
                this.switchView('security');
            }
            return;
        }
        if (auth.isLoggedIn()) {
            // 注册时补设密码但中途放弃：账号其实已经登录，直接进主页或转发来的行程
            gate.goAfterLogin();
            return;
        }
        if (view === 'register' || view === 'reset') {
            this.switchView('password');
        }
    },

    // ---------- 输入 ----------
    onEmailInput(event) {
        this.setData({ email: event.detail.value, error: '' });
    },

    onCodeInput(event) {
        this.setData({ code: event.detail.value, error: '' });
    },

    onPasswordInput(event) {
        this.setData({ password: event.detail.value, error: '' });
    },

    onOldPasswordInput(event) {
        this.setData({ oldPassword: event.detail.value, error: '' });
    },

    onNewPasswordInput(event) {
        this.setData({ newPassword: event.detail.value, error: '' });
    },

    onConfirmInput(event) {
        this.setData({ confirmPassword: event.detail.value, error: '' });
    },

    togglePassword() {
        this.setData({ showPassword: !this.data.showPassword });
    },

    toggleNewPassword() {
        this.setData({ showNewPassword: !this.data.showNewPassword });
    },

    toggleAgree() {
        this.setData({ agreed: !this.data.agreed, error: '' });
    },

    openDoc(event) {
        const doc = event.currentTarget.dataset.doc;
        if (!doc) {
            return;
        }
        wx.navigateTo({ url: '/pages/legal/legal?doc=' + doc });
    },

    // ---------- 发送验证码 ----------
    async sendCode() {
        if (this.data.sending || this.data.countdown > 0) {
            return;
        }
        const view = this.data.view;
        const email = (this.data.email || '').trim();
        if (!EMAIL_RE.test(email)) {
            this.setData({ error: '请输入正确的邮箱地址' });
            return;
        }
        this.setData({ sending: true, error: '', tip: '' });
        let result;
        if (view === 'reset') {
            result = await authApi.startPasswordReset(email);
            if (result.error || !result.data || typeof result.data.updateUser !== 'function') {
                this.setData({
                    sending: false,
                    error: (result && result.error && result.error.message) || '验证邮件发送失败，请重试',
                });
                return;
            }
            this.resetUpdater = result.data.updateUser;
        } else {
            result = await authApi.sendLoginCode(email);
            if (result.error || !result.data || !result.data.verificationId) {
                this.setData({
                    sending: false,
                    error: (result && result.error && result.error.message) || '验证码发送失败，请重试',
                });
                return;
            }
            this.challenge = {
                email: email,
                verificationId: result.data.verificationId,
                isExistingUser: !!result.data.isExistingUser,
            };
        }
        if (this.data.view !== view) {
            return;
        }
        this.setData({
            sending: false,
            tip: view === 'reset' ? '验证邮件已发送，请查收后设置新密码' : '验证码已发送，请查收邮件',
            countdown: COUNTDOWN_SECONDS,
        });
        this.startCountdown();
    },

    // ---------- 主提交：按视图分派 ----------
    async submit() {
        if (this.data.submitting) {
            return;
        }
        const view = this.data.view;
        const ui = this.data.ui;
        const email = (this.data.email || '').trim();
        const code = (this.data.code || '').trim();

        if (ui.agree && !this.data.agreed) {
            this.setData({ error: '请先阅读并同意《用户协议》与《隐私保护》' });
            return;
        }
        if (ui.email && !EMAIL_RE.test(email)) {
            this.setData({ error: '请输入正确的邮箱地址' });
            return;
        }
        if (ui.code && code === '') {
            this.setData({ error: '请输入邮箱收到的验证码' });
            return;
        }
        if (view === 'password' && !this.data.password) {
            this.setData({ error: '请输入登录密码' });
            return;
        }
        if (view === 'security' && ui.oldPassword && !this.data.oldPassword) {
            this.setData({ error: '请输入当前密码' });
            return;
        }
        if (ui.newPassword) {
            const problem = passwordProblem(this.data.newPassword);
            if (problem) {
                this.setData({ error: problem });
                return;
            }
            if (this.data.newPassword !== this.data.confirmPassword) {
                this.setData({ error: '两次输入的新密码不一致' });
                return;
            }
        }

        this.setData({ submitting: true, error: '', tip: '' });
        let result = null;
        let method = 'password';
        let toast = '登录成功';
        let resetGuard = !this.secure;
        let hasPassword = null;

        if (view === 'password') {
            hasPassword = true;
            result = await authApi.signInWithPassword(email, this.data.password);
            if (result.error) {
                const text = friendly(result.error.message, '');
                this.setData({
                    submitting: false,
                    error: text.indexOf('超时') > -1 || text.indexOf('网络') > -1
                        ? text
                        : '邮箱或密码不正确。验证码注册的账号请先「设置密码」，或切到快速登录。',
                });
                return;
            }
        } else if (view === 'quick') {
            const pending = this.challenge;
            if (!pending || pending.email !== email) {
                this.setData({ submitting: false, error: '请先获取当前邮箱的验证码' });
                return;
            }
            result = await authApi.verifyLoginCode(pending, code);
            method = 'otp';
        } else if (view === 'register') {
            const pending = this.challenge;
            if (!pending || pending.email !== email) {
                this.setData({ submitting: false, error: '请先获取当前邮箱的验证码' });
                return;
            }
            const existed = pending.isExistingUser;
            result = await authApi.verifyLoginCode(pending, code, this.data.newPassword);
            if (existed && !result.error) {
                // SDK 对已有账号走 signin，不会写入密码。这里如实说明并接着补设密码，
                // 绝不让用户在「注册」表单里以为密码已经设置好了。
                resetForNewAccount(email);
                rememberLogin(email, 'otp', false);
                this.setData({ submitting: false });
                this.switchView('reset');
                this.setData({ tip: '邮箱已验证并登录。再收一封验证码，就能给这个账号设置密码。' });
                return;
            }
            toast = '注册成功';
            hasPassword = true;
        } else if (view === 'reset') {
            hasPassword = true;
            if (typeof this.resetUpdater !== 'function') {
                this.setData({ submitting: false, error: '请先获取邮箱验证码' });
                return;
            }
            result = await authApi.applyPasswordReset(this.resetUpdater, code, this.data.newPassword);
            toast = '密码已设置';
            resetGuard = !this.fromSecurity;
        } else if (view === 'security') {
            hasPassword = true;
            if (ui.noPassword) {
                // 未设置过密码：直接进「邮箱验证码设置密码」，不碰旧密码接口
                this.setData({ submitting: false });
                this.switchView('reset');
                this.setData({ tip: '邮箱已填好，点「获取验证码」即可设置登录密码。' });
                return;
            }
            result = await authApi.changePassword(this.data.oldPassword, this.data.newPassword);
            toast = '密码已更新';
            resetGuard = false;
        }

        if (!result || result.error) {
            const message = friendly(result && result.error && result.error.message, '');
            const fallback = view === 'quick' || view === 'register'
                ? '验证码不正确或已过期，请重新获取'
                : (view === 'reset' ? '密码设置失败，请重新获取验证码' : '操作失败，请重试');
            this.setData({ submitting: false, error: message || fallback });
            return;
        }
        if (!result.data) {
            this.setData({ submitting: false, error: '登录未完成，请重试' });
            return;
        }
        this.finishLogin(email, method, toast, resetGuard, hasPassword);
    },

    finishLogin(email, method, toast, resetGuard, hasPassword) {
        this.clearPending();
        if (resetGuard) {
            resetForNewAccount(email);
        }
        rememberLogin(email, method, hasPassword);
        this.setData({
            submitting: false,
            code: '',
            password: '',
            oldPassword: '',
            newPassword: '',
            confirmPassword: '',
            error: '',
            tip: '',
        });
        wx.showToast({ title: toast, icon: 'none' });
        if (this.fromSecurity) {
            gate.takeRedirect();
            wx.navigateBack();
        } else {
            gate.goAfterLogin();
        }
    },

    // ---------- 倒计时 ----------
    startCountdown() {
        this.stopCountdown();
        this.countdownTimer = setInterval(() => {
            const next = this.data.countdown - 1;
            if (next <= 0) {
                this.stopCountdown();
                this.setData({ countdown: 0 });
                return;
            }
            this.setData({ countdown: next });
        }, 1000);
    },

    stopCountdown() {
        if (this.countdownTimer) {
            clearInterval(this.countdownTimer);
            this.countdownTimer = null;
        }
    },

    noop() {},
});
