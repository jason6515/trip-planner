// 登录态缓存。
// SDK 的 getSession 是异步的，网络不好时会等 7 秒；页面门禁不能每次都等它。
// 所以登录成功后把用户信息写在本机，门禁只读缓存。真正的权限仍然由云端会话与数据库 RLS 决定，
// 接口返回无权限时会把缓存清掉，重新走登录。
const KEY = 'auth_user_v1';

function read() {
    try {
        const raw = wx.getStorageSync(KEY);
        if (!raw || typeof raw !== 'object') {
            return null;
        }
        const email = String(raw.email || '');
        const name = String(raw.name || '');
        const method = String(raw.method || '');
        if (!email && !name) {
            return null;
        }
        // 老版本缓存没有这个字段：用密码登录过的账号视为已有密码，
        // 只走验证码快速登录的账号保守视为「未设置」，引导去补设而不是逼填旧密码。
        const hasPassword = typeof raw.hasPassword === 'boolean'
            ? raw.hasPassword
            : (method === 'password');
        return {
            email: email,
            name: name,
            method: method,
            hasPassword: hasPassword,
            at: Number(raw.at) || 0,
        };
    } catch (error) {
        return null;
    }
}

function set(user) {
    const source = user || {};
    const email = String(source.email || '').trim();
    const name = String(source.name || '').trim();
    const method = String(source.method || '');
    if (!email && !name) {
        return null;
    }
    const prev = read();
    const sameAccount = prev && prev.email === email;
    let hasPassword = source.hasPassword;
    if (typeof hasPassword !== 'boolean') {
        hasPassword = sameAccount && typeof prev.hasPassword === 'boolean'
            ? prev.hasPassword
            : (method === 'password');
    }
    const payload = {
        email: email,
        name: name,
        method: method,
        hasPassword: hasPassword,
        at: Date.now(),
    };
    try {
        wx.setStorageSync(KEY, payload);
    } catch (error) {
        // 存不进去就让门禁回退到异步会话，不影响登录本身
    }
    return payload;
}

function clear() {
    try {
        wx.removeStorageSync(KEY);
    } catch (error) {
        // 忽略
    }
}

function isLoggedIn() {
    return !!read();
}

// 当前账号是否设置过登录密码；页面据此决定「改密要旧密码」还是「验证码直接设密码」
function hasPassword() {
    const user = read();
    return !!(user && user.hasPassword);
}

function markPassword(value) {
    const user = read();
    if (!user) {
        return null;
    }
    return set({
        email: user.email,
        name: user.name,
        method: user.method,
        hasPassword: !!value,
    });
}

// 展示名：优先昵称，其次邮箱前缀
function displayName() {
    const user = read();
    if (!user) {
        return '';
    }
    if (user.name) {
        return user.name;
    }
    const at = user.email.indexOf('@');
    return at > 0 ? user.email.slice(0, at) : user.email;
}

function maskMail(mail) {
    const text = String(mail || '');
    const at = text.indexOf('@');
    if (at <= 1) {
        return text;
    }
    return text.slice(0, 1) + '***' + text.slice(at);
}

module.exports = {
    read: read,
    set: set,
    clear: clear,
    isLoggedIn: isLoggedIn,
    hasPassword: hasPassword,
    markPassword: markPassword,
    displayName: displayName,
    maskMail: maskMail,
};
