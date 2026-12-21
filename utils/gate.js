// 页面门禁：本应用必须登录后才能使用。
// 每个页面 onShow 第一件事就是 gate.ensure()，没登录就整页重定向到登录页（不留半截可用界面）。
// 加时间窗去抖，避免 tab 切换时多个页面同时触发重复 reLaunch。
const auth = require('./auth');

const LOGIN_ROUTE = '/pages/login/login';
const DEBOUNCE_MS = 1200;
const REDIRECT_KEY = 'login_redirect_v1';
const REDIRECT_TTL = 30 * 60 * 1000; // 转发链接回跳只在半小时内有效
const HOME_ROUTE = '/pages/index/index';

let lastAt = 0;

function ensure() {
    if (auth.isLoggedIn()) {
        return true;
    }
    const now = Date.now();
    if (now - lastAt < DEBOUNCE_MS) {
        return false;
    }
    lastAt = now;
    wx.reLaunch({ url: LOGIN_ROUTE });
    return false;
}

// 会话失效（接口返回无权限）时调用：清掉本机登录态再回登录页
function toLogin() {
    auth.clear();
    lastAt = Date.now();
    wx.reLaunch({ url: LOGIN_ROUTE });
}

// ---------- 转发链接回跳 ----------
// 别人点开公开行程时如果还没登录，会先被送到登录页；登录成功后要回到那份行程，
// 而不是丢掉 id 回到首页。只记带参数的非 tab 页面，半小时内有效。
function remember(path) {
    const url = String(path || '');
    if (!url || url.indexOf(LOGIN_ROUTE) > -1) {
        return;
    }
    try {
        wx.setStorageSync(REDIRECT_KEY, { path: url, at: Date.now() });
    } catch (error) {
        // 存不下就按默认回首页处理
    }
}

function takeRedirect() {
    let saved = null;
    try {
        saved = wx.getStorageSync(REDIRECT_KEY);
        wx.removeStorageSync(REDIRECT_KEY);
    } catch (error) {
        return '';
    }
    if (!saved || typeof saved !== 'object' || !saved.path) {
        return '';
    }
    if (Date.now() - Number(saved.at || 0) > REDIRECT_TTL) {
        return '';
    }
    return String(saved.path).slice(0, 300);
}

function goAfterLogin() {
    const path = takeRedirect();
    if (path) {
        wx.reLaunch({ url: path });
        return;
    }
    wx.switchTab({ url: HOME_ROUTE });
}

module.exports = {
    LOGIN_ROUTE: LOGIN_ROUTE,
    REDIRECT_KEY: REDIRECT_KEY,
    ensure: ensure,
    toLogin: toLogin,
    remember: remember,
    takeRedirect: takeRedirect,
    goAfterLogin: goAfterLogin,
};
