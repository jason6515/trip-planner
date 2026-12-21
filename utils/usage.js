// 本地用量统计：模型调用由应用额度承担，这里只记录当前设备发起过多少次、约消耗多少 token。
const KEY = 'usage_summary_v1';

function empty() {
    return { count: 0, tokens: 0, credits: 0 };
}

function read() {
    try {
        const raw = wx.getStorageSync(KEY);
        if (!raw || typeof raw !== 'object') {
            return empty();
        }
        return {
            count: Number(raw.count) || 0,
            tokens: Number(raw.tokens) || 0,
            credits: Number(raw.credits) || 0,
        };
    } catch (error) {
        return empty();
    }
}

function add(usage) {
    const current = read();
    const next = {
        count: current.count + 1,
        tokens: current.tokens + (Number(usage && usage.totalTokens) || 0),
        credits: current.credits + (Number(usage && usage.credit) || 0),
    };
    try {
        wx.setStorageSync(KEY, next);
    } catch (error) {
        // 存储失败不影响主流程
    }
    return next;
}

function thousands(value) {
    const n = Number(value) || 0;
    if (n < 1000) {
        return String(n);
    }
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function reset() {
    try {
        wx.removeStorageSync(KEY);
    } catch (error) {
        // 忽略
    }
    return empty();
}

module.exports = { read, add, thousands, reset };
