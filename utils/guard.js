// 本机额度账本。
// 模型调用消耗的是应用（作者）的额度，不是终端用户的。真正记账在 utils/quota.js：
//   账号维度 quota_daily：每个账号每天固定次数。
// 这一层只认「这台设备」，负责两件云端做不了的事：
//   1) 20 秒冷却  2) 断网/接口不可用时的兜底计数  3) 相同需求直接复用上次结果（不消耗额度）
const STATE_KEY = 'gen_state_v1';
const CACHE_KEY = 'gen_cache_v1';

const DAILY_LIMIT = 5; // 单台设备每天上限，与账号口径一致；换账号登录会重置本机计数
const COOLDOWN_MS = 20 * 1000; // 两次生成最小间隔
const CACHE_TTL = 12 * 60 * 60 * 1000; // 相同需求结果可复用时长
const CACHE_MAX = 2; // 最多留几份缓存（避免把 storage 撑爆）
const CACHE_MAX_CHARS = 120000; // 单份缓存上限

function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
}

function today() {
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function readState() {
    let raw = null;
    try {
        raw = wx.getStorageSync(STATE_KEY);
    } catch (error) {
        raw = null;
    }
    const day = today();
    if (!raw || typeof raw !== 'object' || raw.day !== day) {
        return { day: day, count: 0, lastAt: 0 };
    }
    return {
        day: day,
        count: Number(raw.count) || 0,
        lastAt: Number(raw.lastAt) || 0,
    };
}

function writeState(state) {
    try {
        wx.setStorageSync(STATE_KEY, state);
    } catch (error) {
        // 存储失败不阻塞主流程
    }
}

// 当前额度状态，供页面展示
function status() {
    const state = readState();
    const cooling = Math.max(0, COOLDOWN_MS - (Date.now() - state.lastAt));
    return {
        limit: DAILY_LIMIT,
        used: state.count,
        remain: Math.max(0, DAILY_LIMIT - state.count),
        cooling: cooling,
        coolingText: cooling > 0 ? Math.ceil(cooling / 1000) : 0,
    };
}

// 生成前检查
function check() {
    const s = status();
    if (s.cooling > 0) {
        return {
            ok: false,
            reason: 'COOLDOWN',
            message: '刚生成过一次，' + s.coolingText + ' 秒后可以再来',
            status: s,
        };
    }
    if (s.remain <= 0) {
        return {
            ok: false,
            reason: 'DAILY_LIMIT',
            message: '今天已经生成 ' + s.limit + ' 次了，明天再试；也可以先自己排一条',
            status: s,
        };
    }
    return { ok: true, reason: '', message: '', status: s };
}

// 生成成功后记账
function record() {
    const state = readState();
    const next = {
        day: state.day,
        count: state.count + 1,
        lastAt: Date.now(),
    };
    writeState(next);
    return status();
}

// 没有产出可用行程时退还次数。
// clearCooldown=true 连 20 秒冷却一起解除，让弹层上的「再试一次」能立刻生效。
function refund(clearCooldown) {
    const state = readState();
    writeState({
        day: state.day,
        count: Math.max(0, state.count - 1),
        lastAt: clearCooldown ? 0 : state.lastAt,
    });
    return status();
}

function fingerprint(form) {
    const source = [
        String(form.destination || '').trim(),
        String(form.origin || '').trim(),
        String(form.startDate || ''),
        Number(form.days) || 0,
        Number(form.people) || 0,
        String(form.transport || ''),
        String(form.budgetLevel || ''),
        (Array.isArray(form.tags) ? form.tags : []).join('/'),
    ].join('|');
    let hash = 5381;
    for (let i = 0; i < source.length; i++) {
        hash = ((hash << 5) + hash + source.charCodeAt(i)) & 0x7fffffff;
    }
    return String(hash) + ':' + (Number(form.days) || 0);
}

function readCache() {
    try {
        const raw = wx.getStorageSync(CACHE_KEY);
        return Array.isArray(raw) ? raw : [];
    } catch (error) {
        return [];
    }
}

function writeCache(list) {
    try {
        wx.setStorageSync(CACHE_KEY, list);
    } catch (error) {
        // 存储失败只是少了复用机会
    }
}

function getCached(form) {
    const key = fingerprint(form);
    const now = Date.now();
    const list = readCache().filter(function (item) {
        return item && item.key === key && now - Number(item.at) < CACHE_TTL;
    });
    if (!list.length) {
        return null;
    }
    return { plan: list[0].plan, at: Number(list[0].at) };
}

function putCache(form, plan) {
    if (!plan) {
        return;
    }
    const key = fingerprint(form);
    let size = 0;
    try {
        size = JSON.stringify(plan).length;
    } catch (error) {
        return;
    }
    if (size > CACHE_MAX_CHARS) {
        return;
    }
    const now = Date.now();
    const list = readCache().filter(function (item) {
        return item && item.key !== key && now - Number(item.at) < CACHE_TTL;
    });
    list.unshift({ key: key, at: now, plan: plan });
    writeCache(list.slice(0, CACHE_MAX));
}

// 把云端（账号维度）的已用次数并进本机记录，只增不减，避免换设备绕过
function absorb(count) {
    const state = readState();
    const remote = Math.max(0, Number(count) || 0);
    if (remote <= state.count) {
        return status();
    }
    writeState({ day: state.day, count: remote, lastAt: state.lastAt });
    return status();
}

// 清空本机的额度记录与结果缓存（调试或换人使用时用）
function reset() {
    try {
        wx.removeStorageSync(STATE_KEY);
        wx.removeStorageSync(CACHE_KEY);
    } catch (error) {
        // 忽略
    }
}

module.exports = {
    DAILY_LIMIT: DAILY_LIMIT,
    status: status,
    check: check,
    record: record,
    refund: refund,
    absorb: absorb,
    getCached: getCached,
    putCache: putCache,
    reset: reset,
};
