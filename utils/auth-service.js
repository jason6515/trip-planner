// 认证服务层：把登录相关的 SDK 调用集中一处，统一超时与错误结构。
// 页面不直接碰 cloud.auth，方便回归测试替换本模块的 exports。
// 密码相关能力：signInWithPassword / verifyOtp(password) / resetPasswordForEmail / resetPasswordForOld。
const { cloud } = require('./cloud');
const { withTimeout, isTimeout } = require('./timeout');

const AUTH_TIMEOUT = 15000;

// 所有方法都返回 { data, error }，error.message 一定可直接展示给用户。
async function call(task, fallback) {
    let result;
    try {
        result = await withTimeout(task, AUTH_TIMEOUT);
    } catch (error) {
        const message = isTimeout(error)
            ? '请求超时，请检查网络后重试'
            : (fallback || '操作失败，请重试');
        return { data: null, error: { message: message } };
    }
    if (!result || result.error) {
        const raw = (result && result.error && result.error.message) || '';
        // 超时/网络类提示直接透出；其余技术性错误交给页面换成友好文案
        const message = raw.indexOf('超时') > -1 || raw.indexOf('网络') > -1 ? raw : (fallback || raw || '操作失败，请重试');
        return { data: null, error: { message: message } };
    }
    return { data: result.data, error: null };
}

// 发登录/注册验证码（快速登录与注册共用）
function sendLoginCode(email) {
    return call(function () {
        return cloud.auth.sendOtp({ email: email });
    }, '验证码发送失败，请重试');
}

// 校验验证码并建立会话；password 只在「新用户注册」时传入。
// 已有账号走 signin，SDK 会忽略 password，页面必须据此给出正确提示。
function verifyLoginCode(challenge, token, password) {
    const payload = {
        email: challenge.email,
        verificationId: challenge.verificationId,
        isExistingUser: challenge.isExistingUser,
        token: token,
    };
    if (password) {
        payload.password = password;
    }
    return call(function () {
        return cloud.auth.verifyOtp(payload);
    }, '验证码不正确或已过期，请重新获取');
}

function signInWithPassword(email, password) {
    return call(function () {
        return cloud.auth.signInWithPassword({ email: email, password: password });
    }, '邮箱或密码不正确');
}

// 忘记密码 / 给验证码注册的账号补设密码：发送 PASSWORD_RESET 邮件，
// 成功后 data.updateUser({ nonce, password }) 会设置新密码并直接登录。
function startPasswordReset(email) {
    return call(function () {
        return cloud.auth.resetPasswordForEmail(email);
    }, '验证邮件发送失败，请重试');
}

function applyPasswordReset(updater, code, password) {
    return call(function () {
        return updater({ nonce: code, password: password });
    }, '密码设置失败，请重新获取验证码');
}

// 已登录且记得旧密码时直接修改
function changePassword(oldPassword, newPassword) {
    return call(function () {
        return cloud.auth.resetPasswordForOld({
            oldPassword: oldPassword,
            newPassword: newPassword,
        });
    }, '旧密码不正确，或暂时无法修改密码');
}

module.exports = {
    sendLoginCode: sendLoginCode,
    verifyLoginCode: verifyLoginCode,
    signInWithPassword: signInWithPassword,
    startPasswordReset: startPasswordReset,
    applyPasswordReset: applyPasswordReset,
    changePassword: changePassword,
};
