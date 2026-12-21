// 生成额度：每个账号每天 USER_LIMIT 次（按 owner_id 隔离，换手机、清缓存都不多出次数）。
// 本机 guard 负责 20 秒冷却与断网兜底（本机计数与账号口径一致，换账号登录会重置本机计数）。
const { cloud } = require('./cloud');
const guard = require('./guard');
const { getSession } = require('./trip-service');
const { withTimeout } = require('./timeout');

const USER_LIMIT = 5; // 每个账号每天可生成次数
const TABLE = 'quota_daily';
// 额度只是辅助信息，读不到就走本机计数，绝不能让首页按钮卡住
const REMOTE_TIMEOUT = 6000;

function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
}

function today() {
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

async function loggedIn() {
    const session = await getSession();
    return !!session;
}

// 读一行：{ ok, row }。ok=false 表示网络/权限失败，调用方据此回落本机；
// ok=true 且 row=null 表示当天还没有记录（已用 0）。
async function selectOne(columns, key, value) {
    try {
        const result = await withTimeout(function () {
            return cloud.database.from(TABLE).select(columns).eq(key, value).maybeSingle();
        }, REMOTE_TIMEOUT);
        if (!result || result.error) {
            return { ok: false, row: null };
        }
        return { ok: true, row: result.data || null };
    } catch (error) {
        return { ok: false, row: null };
    }
}

async function fetchUsed(isIn) {
    if (!isIn) {
        return null;
    }
    const result = await selectOne('id,used', 'day', today());
    if (!result.ok) {
        return null;
    }
    return result.row ? Number(result.row.used) || 0 : 0;
}

// delta 为 +1（用掉一次）或 -1（退还）
async function bumpRemote(delta) {
    const found = await selectOne('id,used', 'day', today());
    if (!found.ok) {
        return null;
    }
    const row = found.row;
    try {
        if (!row) {
            if (delta <= 0) {
                return null;
            }
            const created = await withTimeout(function () {
                return cloud.database.from(TABLE).insert({ day: today(), used: 1 }).select('id,used');
            }, REMOTE_TIMEOUT);
            if (created.error) {
                return null;
            }
            return 1;
        }
        const next = Math.max(0, (Number(row.used) || 0) + delta);
        const updated = await withTimeout(function () {
            return cloud.database
                .from(TABLE)
                .update({ used: next, updated_at: new Date().toISOString() })
                .eq('id', row.id)
                .select('used');
        }, REMOTE_TIMEOUT);
        if (updated.error) {
            return null;
        }
        return next;
    } catch (error) {
        return null;
    }
}

function clampUsed(used) {
    const value = Number(used) || 0;
    return Math.max(0, Math.min(USER_LIMIT, value));
}

// 展示态只含用户自己的账号额度。
function view(scope) {
    const s = guard.status();
    const used = clampUsed(s.used);
    return {
        limit: USER_LIMIT,
        used: used,
        remain: Math.max(0, USER_LIMIT - used),
        cooling: s.cooling,
        coolingText: s.coolingText,
        low: USER_LIMIT - used <= 2,
        scope: scope || 'device',
        scopeText: scope === 'account' ? '本账号' : '本机',
    };
}

// 页面展示用：只返回用户自己的账号额度。
async function status() {
    const isIn = await loggedIn();
    const userUsed = await fetchUsed(isIn);
    if (userUsed !== null) {
        guard.absorb(userUsed);
        return view('account');
    }
    return view('device');
}

// 生成前检查：冷却 → 账号次数
async function check() {
    const local = guard.check();
    if (!local.ok) {
        return { ok: false, reason: local.reason, message: local.message, status: local.status };
    }
    const isIn = await loggedIn();
    const userUsed = await fetchUsed(isIn);
    let scope = 'device';
    if (userUsed !== null) {
        guard.absorb(userUsed);
        scope = 'account';
    }
    const s = view(scope);
    if (s.remain <= 0) {
        return {
            ok: false,
            reason: 'DAILY_LIMIT',
            message: '你这个账号今天已经用掉 ' + USER_LIMIT + ' 次生成机会了，明天再来；也可以先自己排一条。',
            status: s,
        };
    }
    return { ok: true, reason: '', message: '', status: s };
}

// 记账：本机先记（保证冷却与断网也能兜住），再同步云端账号账本
async function consume() {
    guard.record();
    const userUsed = await bumpRemote(1);
    if (userUsed !== null) {
        guard.absorb(userUsed);
        return view('account');
    }
    return view('device');
}

// 请求在到达模型前就被拒（域名未授权、参数不合法）：账号账本退，本次完全不算
async function refund() {
    guard.refund();
    const userUsed = await bumpRemote(-1);
    if (userUsed !== null) {
        guard.absorb(userUsed);
        return view('account');
    }
    return view('device');
}

// 请求到了模型但没产出行程（超时、断流、繁忙、解析失败、用户主动停止）：
// 退还账号每日额度并解除冷却。
async function refundUser() {
    guard.refund(true);
    const userUsed = await bumpRemote(-1);
    if (userUsed !== null) {
        guard.absorb(userUsed);
        return view('account');
    }
    return view('device');
}

module.exports = {
    USER_LIMIT: USER_LIMIT,
    LIMIT: USER_LIMIT,
    status: status,
    check: check,
    consume: consume,
    refund: refund,
    refundUser: refundUser,
};
