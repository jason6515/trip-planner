// 社区数据层：个人资料、公开分享的行程、逐点位旅行打卡。
// 三张表都靠 owner_id + RLS 隔离；公开行程与它的打卡对所有已登录用户可读。
// 页面只调这里，不直接写表名，方便统一处理超时与错误码。
const { cloud } = require('./cloud');
const { withTimeout } = require('./timeout');
const media = require('./media');
const auth = require('./auth');

const READ_TIMEOUT = 12000;
const WRITE_TIMEOUT = 20000;
const PROFILE_KEY = 'profile_v1';
const PUBLIC_COLUMNS = 'id,title,destination,origin,start_date,days,people,transport,poi_count,source,created_at,published_at,owner_name,owner_nickname,owner_avatar,is_public';

function fail(code, message) {
    return { data: null, error: { code: code, message: message } };
}

async function call(task) {
    try {
        return await withTimeout(task, READ_TIMEOUT);
    } catch (error) {
        return fail('TIMEOUT', '加载超时，请检查网络后重试');
    }
}

async function write(task) {
    try {
        return await withTimeout(task, WRITE_TIMEOUT);
    } catch (error) {
        return fail('TIMEOUT', '提交超时，请检查网络后重试');
    }
}

function errorMessage(result, fallback) {
    if (!result || !result.error) {
        return '';
    }
    const code = String(result.error.code || '');
    if (code === '42501') {
        return '没有操作权限，请重新登录后再试';
    }
    if (code === '42P01') {
        return '数据服务尚未就绪，请稍后再试';
    }
    return result.error.message || fallback;
}

async function currentUid() {
    const { getSession } = require('./trip-service');
    const session = await getSession();
    const user = session && session.user;
    return user ? String(user.id || '') : '';
}

function cleanText(value, max) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, max);
}

// ---------- 个人资料 ----------
function sanitizeProfile(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
        nickname: cleanText(source.nickname, 24),
        avatar_path: cleanText(source.avatar_path, 200),
        bio: cleanText(source.bio, 80),
    };
}

function readLocalProfile() {
    let raw = null;
    try {
        raw = wx.getStorageSync(PROFILE_KEY);
    } catch (error) {
        raw = null;
    }
    return sanitizeProfile(raw);
}

function writeLocalProfile(profile) {
    const next = sanitizeProfile(profile);
    try {
        wx.setStorageSync(PROFILE_KEY, next);
    } catch (error) {
        // 缓存失败不影响云端保存
    }
    return next;
}

async function fetchProfile() {
    const uid = await currentUid();
    if (!uid) {
        return fail('NO_SESSION', '登录后才能查看个人资料');
    }
    const result = await call(function () {
        return cloud.database.from('profiles').select('owner_id,nickname,avatar_path,bio,updated_at')
            .eq('owner_id', uid).maybeSingle();
    });
    if (result.error) {
        return fail('QUERY_FAILED', errorMessage(result, '资料加载失败'));
    }
    return { data: sanitizeProfile(result.data || {}), error: null };
}

// 先给本机缓存，再拉云端覆盖，离线也能显示上次的资料
async function loadProfile() {
    const local = readLocalProfile();
    const remote = await fetchProfile();
    if (remote.error) {
        return { data: local, error: remote.error };
    }
    const merged = sanitizeProfile({
        nickname: remote.data.nickname || local.nickname,
        avatar_path: remote.data.avatar_path || local.avatar_path,
        bio: remote.data.bio || local.bio,
    });
    writeLocalProfile(merged);
    return { data: merged, error: null };
}

async function saveProfile(profile) {
    const uid = await currentUid();
    if (!uid) {
        return fail('NO_SESSION', '登录后才能保存个人资料');
    }
    const payload = sanitizeProfile(profile);
    payload.updated_at = new Date().toISOString();
    let result;
    const found = await call(function () {
        return cloud.database.from('profiles').select('owner_id').eq('owner_id', uid).maybeSingle();
    });
    if (found.error) {
        return fail('QUERY_FAILED', errorMessage(found, '资料保存失败'));
    }
    if (found.data) {
        result = await write(function () {
            return cloud.database.from('profiles').update(payload).eq('owner_id', uid).select('owner_id');
        });
    } else {
        result = await write(function () {
            return cloud.database.from('profiles').insert(payload).select('owner_id');
        });
    }
    if (result.error) {
        return fail('SAVE_FAILED', errorMessage(result, '资料保存失败'));
    }
    return { data: writeLocalProfile(payload), error: null };
}

function displayName(profile) {
    const own = sanitizeProfile(profile || readLocalProfile());
    return own.nickname || auth.displayName() || '旅行者';
}

// ---------- 公开分享 ----------
async function publishTrip(id, profile) {
    const numericId = Number(id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return fail('INVALID_ID', '请先保存这份行程');
    }
    const own = sanitizeProfile(profile || readLocalProfile());
    const result = await write(function () {
        return cloud.database.from('trips').update({
            is_public: true,
            published_at: new Date().toISOString(),
            owner_nickname: own.nickname,
            owner_avatar: own.avatar_path,
        }).eq('id', numericId).select('id,is_public');
    });
    if (result.error) {
        return fail('PUBLISH_FAILED', errorMessage(result, '发布失败，请重试'));
    }
    if (!Array.isArray(result.data) || !result.data.length) {
        return fail('NOT_FOUND', '只有行程作者可以发布');
    }
    return { data: true, error: null };
}

async function unpublishTrip(id) {
    const numericId = Number(id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return fail('INVALID_ID', '行程编号无效');
    }
    const result = await write(function () {
        return cloud.database.from('trips').update({
            is_public: false,
            published_at: null,
        }).eq('id', numericId).select('id,is_public');
    });
    if (result.error) {
        return fail('PUBLISH_FAILED', errorMessage(result, '取消分享失败，请重试'));
    }
    if (!Array.isArray(result.data) || !result.data.length) {
        return fail('NOT_FOUND', '只有行程作者可以取消分享');
    }
    return { data: true, error: null };
}

async function listPublic() {
    const result = await call(function () {
        return cloud.database.from('trips').select(PUBLIC_COLUMNS)
            .eq('is_public', true)
            .order('published_at', { ascending: false })
            .limit(30);
    });
    if (result.error) {
        return fail('QUERY_FAILED', errorMessage(result, '分享列表加载失败'));
    }
    return { data: Array.isArray(result.data) ? result.data : [], error: null };
}

async function getPublic(id) {
    const numericId = Number(id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return fail('INVALID_ID', '分享编号无效');
    }
    const result = await call(function () {
        return cloud.database.from('trips').select('*')
            .eq('id', numericId).eq('is_public', true).maybeSingle();
    });
    if (result.error) {
        return fail('QUERY_FAILED', errorMessage(result, '这份分享打不开'));
    }
    if (!result.data) {
        return fail('NOT_FOUND', '这份行程已经取消分享了');
    }
    return { data: result.data, error: null };
}

// 把列表里的头像路径换成可读 URL
async function decorateCards(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const probe = list.map(function (row) { return { path: row.owner_avatar || '' }; });
    const urls = await media.signMany(probe);
    return list.map(function (row) {
        return Object.assign({}, row, {
            avatarUrl: row.owner_avatar ? (urls[row.owner_avatar] || '') : '',
            authorName: row.owner_nickname || row.owner_name || '旅行者',
            dayText: (Number(row.days) || 0) + ' 天',
            poiText: (Number(row.poi_count) || 0) + ' 个点位',
        });
    });
}

// ---------- 旅行打卡 ----------
function sanitizeMedia(list) {
    if (!Array.isArray(list)) {
        return [];
    }
    return list.slice(0, 6).map(function (item) {
        return {
            path: cleanText(item && item.path, 200),
            type: item && item.type === 'video' ? 'video' : 'image',
            name: cleanText(item && item.name, 80),
            contentType: cleanText(item && item.contentType, 60),
        };
    }).filter(function (item) { return !!item.path; });
}

async function listCheckins(tripId) {
    const numericId = Number(tripId);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return { data: [], error: null };
    }
    const result = await call(function () {
        return cloud.database.from('checkins').select('*')
            .eq('trip_id', numericId)
            .order('created_at', { ascending: true })
            .limit(200);
    });
    if (result.error) {
        return fail('QUERY_FAILED', errorMessage(result, '打卡记录加载失败'));
    }
    const rows = Array.isArray(result.data) ? result.data : [];
    const all = [];
    rows.forEach(function (row) {
        sanitizeMedia(row.media).forEach(function (item) { all.push(item); });
    });
    const urls = await media.signMany(all);
    return {
        data: rows.map(function (row) {
            return {
                id: row.id,
                owner_id: row.owner_id,
                trip_id: row.trip_id,
                day_index: Number(row.day_index) || 0,
                poi_index: Number(row.poi_index) || 0,
                rating: Math.max(0, Math.min(5, Number(row.rating) || 0)),
                comment: cleanText(row.comment, 300),
                notes: cleanText(row.notes, 200),
                pitfalls: cleanText(row.pitfalls, 200),
                created_at: row.created_at,
                media: sanitizeMedia(row.media).map(function (item) {
                    return Object.assign({}, item, { url: urls[item.path] || '' });
                }),
            };
        }),
        error: null,
    };
}

function keyOf(row) {
    return String(row.day_index) + ':' + String(row.poi_index);
}

async function saveCheckin(payload) {
    const numericId = Number(payload && payload.trip_id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return fail('INVALID_ID', '请先保存这份行程再打卡');
    }
    const uid = await currentUid();
    if (!uid) {
        return fail('NO_SESSION', '登录后才能保存打卡');
    }
    const body = {
        trip_id: numericId,
        day_index: Math.max(0, Number(payload.day_index) || 0),
        poi_index: Math.max(0, Number(payload.poi_index) || 0),
        rating: Math.max(0, Math.min(5, Number(payload.rating) || 0)),
        comment: cleanText(payload.comment, 300),
        notes: cleanText(payload.notes, 200),
        pitfalls: cleanText(payload.pitfalls, 200),
        media: sanitizeMedia(payload.media),
        updated_at: new Date().toISOString(),
    };
    const found = await call(function () {
        return cloud.database.from('checkins').select('id')
            .eq('trip_id', numericId)
            .eq('day_index', body.day_index)
            .eq('poi_index', body.poi_index)
            .eq('owner_id', uid)
            .maybeSingle();
    });
    if (found.error) {
        return fail('QUERY_FAILED', errorMessage(found, '打卡保存失败'));
    }
    let result;
    if (found.data && found.data.id) {
        result = await write(function () {
            return cloud.database.from('checkins').update(body).eq('id', found.data.id).select('id');
        });
    } else {
        result = await write(function () {
            return cloud.database.from('checkins').insert(body).select('id');
        });
    }
    if (result.error) {
        return fail('SAVE_FAILED', errorMessage(result, '打卡保存失败'));
    }
    return { data: (Array.isArray(result.data) && result.data[0]) || {}, error: null };
}

async function removeCheckin(id) {
    const numericId = Number(id);
    if (!Number.isFinite(numericId) || numericId <= 0) {
        return fail('INVALID_ID', '打卡编号无效');
    }
    const result = await write(function () {
        return cloud.database.from('checkins').delete().eq('id', numericId).select('id');
    });
    if (result.error) {
        return fail('DELETE_FAILED', errorMessage(result, '删除打卡失败'));
    }
    if (!Array.isArray(result.data) || !result.data.length) {
        return fail('NOT_FOUND', '只能删除自己的打卡');
    }
    return { data: true, error: null };
}

module.exports = {
    PROFILE_KEY: PROFILE_KEY,
    readLocalProfile: readLocalProfile,
    writeLocalProfile: writeLocalProfile,
    loadProfile: loadProfile,
    saveProfile: saveProfile,
    displayName: displayName,
    publishTrip: publishTrip,
    unpublishTrip: unpublishTrip,
    listPublic: listPublic,
    getPublic: getPublic,
    decorateCards: decorateCards,
    listCheckins: listCheckins,
    saveCheckin: saveCheckin,
    removeCheckin: removeCheckin,
    keyOf: keyOf,
};
