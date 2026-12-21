// 行程数据层：云端 trips 表的保存、更新、列表、详情与删除。owner_id 由数据库默认值填写，前端不传。
const { cloud } = require('./cloud');
const { withTimeout, isTimeout } = require('./timeout');

const LIST_COLUMNS = 'id,title,destination,origin,days,people,transport,poi_count,source,created_at';

const SOURCES = ['ai', 'custom', 'mixed'];

// 会话读取 7 秒、列表 12 秒、写入 15 秒；超时按失败处理，避免界面无限转圈
const SESSION_TIMEOUT = 7000;
const READ_TIMEOUT = 12000;
const WRITE_TIMEOUT = 15000;

function fail(code, message) {
    return { data: null, error: { code: code, message: message } };
}

async function getSession() {
    let result;
    try {
        result = await withTimeout(function () {
            return cloud.auth.getSession();
        }, SESSION_TIMEOUT);
    } catch (error) {
        // 超时/异常：保持原有登录标记不变，交给页面给出重试
        return null;
    }
    if (result && result.error) {
        return null;
    }
    return (result && result.data) || null;
}

// 云端调用统一套超时；返回 { data, error }（error 结构与 SDK 一致，只补一个 TIMEOUT code）
async function call(task) {
    try {
        return await withTimeout(task, READ_TIMEOUT);
    } catch (error) {
        if (isTimeout(error)) {
            return { data: null, error: { code: 'TIMEOUT', message: '加载超时，请检查网络后重试' } };
        }
        return { data: null, error: { code: 'NETWORK', message: '网络异常，请稍后重试' } };
    }
}

async function write(task) {
    try {
        return await withTimeout(task, WRITE_TIMEOUT);
    } catch (error) {
        if (isTimeout(error)) {
            return { data: null, error: { code: 'TIMEOUT', message: '提交超时，请检查网络后重试' } };
        }
        return { data: null, error: { code: 'NETWORK', message: '网络异常，请稍后重试' } };
    }
}

function sessionName(session) {
    const user = session && session.user;
    const name = user && typeof user.name === 'string' ? user.name.trim() : '';
    return name ? name.slice(0, 40) : null;
}

function sessionUid(session) {
    const user = session && session.user;
    return user ? String(user.id || '') : '';
}

function normalizeSource(value) {
    return SOURCES.indexOf(value) > -1 ? value : 'ai';
}

// 只包含行程内容本身，更新时不会覆盖用量与创建时间。
function buildContent(form, plan, source) {
    const safeForm = form || {};
    return {
        title: plan.title,
        destination: safeForm.destination || plan.destination || '',
        origin: safeForm.origin || '',
        start_date: plan.days && plan.days.length ? plan.days[0].iso || '' : safeForm.startDate || '',
        days: plan.days ? plan.days.length : 0,
        people: Number(safeForm.people) || 1,
        transport: safeForm.transport || '',
        budget_level: safeForm.budgetLevel || '',
        tags: Array.isArray(safeForm.tags) ? safeForm.tags : [],
        plan: plan,
        poi_count: plan.poiCount || 0,
        source: normalizeSource(source),
    };
}

async function saveTrip(form, plan, meta) {
    const session = await getSession();
    if (!session) {
        return fail('NO_SESSION', '登录后才能保存行程');
    }
    const options = meta || {};
    const payload = buildContent(form, plan, options.source);
    payload.owner_name = sessionName(session);
    payload.tokens = Number(options.tokens) || 0;

    const result = await write(function () {
        return cloud.database.from('trips').insert(payload).select();
    });
    if (result.error) {
        const code = result.error.code || '';
        if (code === 'TIMEOUT') {
            return fail('TIMEOUT', '保存超时，请检查网络后重试');
        }
        if (code === 'NETWORK') {
            return fail('NETWORK', '网络异常，行程未能保存');
        }
        if (code === '42501') {
            return fail('FORBIDDEN', '没有保存权限，请重新登录');
        }
        if (code === '42P01') {
            return fail('NO_TABLE', '数据服务尚未就绪，请稍后再试');
        }
        return fail('INSERT_FAILED', result.error.message || '保存失败，请重试');
    }
    const rows = Array.isArray(result.data) ? result.data : [];
    if (!rows.length) {
        return fail('FORBIDDEN', '保存失败，请确认已登录后重试');
    }
    return { data: rows[0], error: null };
}

async function updateTrip(id, form, plan, meta) {
    const session = await getSession();
    if (!session) {
        return fail('NO_SESSION', '登录后才能更新行程');
    }
    const numericId = Number(id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return fail('INVALID_ID', '行程编号无效');
    }
    const options = meta || {};
    const payload = buildContent(form, plan, options.source);
    payload.updated_at = new Date().toISOString();

    const result = await write(function () {
        return cloud.database
            .from('trips')
            .update(payload)
            .eq('id', numericId)
            .select('id');
    });
    if (result.error) {
        const code = result.error.code || '';
        if (code === 'TIMEOUT') {
            return fail('TIMEOUT', '提交超时，请检查网络后重试');
        }
        if (code === 'NETWORK') {
            return fail('NETWORK', '网络异常，更新未能提交');
        }
        if (code === '42501') {
            return fail('FORBIDDEN', '没有修改权限，请重新登录');
        }
        return fail('UPDATE_FAILED', result.error.message || '更新失败，请重试');
    }
    const rows = Array.isArray(result.data) ? result.data : [];
    if (!rows.length) {
        return fail('NOT_FOUND', '行程不存在或无权修改');
    }
    return { data: rows[0], error: null };
}

async function listTrips() {
    const session = await getSession();
    if (!session) {
        return fail('NO_SESSION', '登录后查看我的行程');
    }
    // trips 的读策略允许公开行程被所有人读到，所以「我的行程」必须显式按账号过滤，
    // 否则别人发布后会出现在自己的历史列表里。
    const uid = sessionUid(session);
    if (!uid) {
        return fail('NO_SESSION', '登录后查看我的行程');
    }
    const result = await call(function () {
        return cloud.database
            .from('trips')
            .select(LIST_COLUMNS)
            .eq('owner_id', uid)
            .order('created_at', { ascending: false })
            .limit(50);
    });
    if (result.error) {
        const code = result.error.code || '';
        if (code === 'TIMEOUT' || code === 'NETWORK') {
            return fail(code, result.error.message);
        }
        return fail('QUERY_FAILED', result.error.message || '加载失败，请重试');
    }
    return { data: Array.isArray(result.data) ? result.data : [], error: null };
}

async function getTrip(id) {
    const session = await getSession();
    if (!session) {
        return fail('NO_SESSION', '登录后查看行程');
    }
    const uid = sessionUid(session);
    if (!uid) {
        return fail('NO_SESSION', '登录后查看行程');
    }
    const numericId = Number(id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return fail('INVALID_ID', '行程编号无效');
    }
    const result = await call(function () {
        return cloud.database.from('trips').select('*')
            .eq('id', numericId).eq('owner_id', uid).maybeSingle();
    });
    if (result.error) {
        const code = result.error.code || '';
        if (code === 'TIMEOUT' || code === 'NETWORK') {
            return fail(code, result.error.message);
        }
        return fail('QUERY_FAILED', result.error.message || '加载失败，请重试');
    }
    if (!result.data) {
        return fail('NOT_FOUND', '行程不存在或无权访问');
    }
    return { data: result.data, error: null };
}

async function removeTrip(id) {
    const session = await getSession();
    if (!session) {
        return fail('NO_SESSION', '登录后才能删除行程');
    }
    const numericId = Number(id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return fail('INVALID_ID', '行程编号无效');
    }
    const result = await write(function () {
        return cloud.database.from('trips').delete().eq('id', numericId).select('id');
    });
    if (result.error) {
        const code = result.error.code || '';
        if (code === 'TIMEOUT') {
            return fail('TIMEOUT', '删除超时，请检查网络后重试');
        }
        if (code === 'NETWORK') {
            return fail('NETWORK', '网络异常，请稍后重试');
        }
        return fail('DELETE_FAILED', result.error.message || '删除失败，请重试');
    }
    const rows = Array.isArray(result.data) ? result.data : [];
    if (!rows.length) {
        return fail('NOT_FOUND', '行程不存在或无权删除');
    }
    return { data: true, error: null };
}

async function signOut() {
    try {
        await withTimeout(function () {
            return cloud.auth.signOut();
        }, SESSION_TIMEOUT);
        // 本机登录态由页面统一清（auth.clear()），这里只负责云端会话
        return { data: true, error: null };
    } catch (error) {
        // 超时说明本地会话多半已清掉，界面按未登录处理，避免卡在「退出中」
        if (isTimeout(error)) {
            return { data: true, error: null };
        }
        return fail('SIGNOUT_FAILED', '退出失败，请重试');
    }
}

module.exports = {
    getSession: getSession,
    saveTrip: saveTrip,
    updateTrip: updateTrip,
    listTrips: listTrips,
    getTrip: getTrip,
    removeTrip: removeTrip,
    signOut: signOut,
};
