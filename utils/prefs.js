// 用户偏好、灵感收藏与「从目的地详情带回首页」的一次性预填。
// 全部是本机 storage，不需要登录，也不会上传。
const PREFS_KEY = 'prefs_v1';
const FAV_KEY = 'fav_spots_v1';
const PREFILL_KEY = 'prefill_v1';

const DEFAULT_PREFS = {
    transport: '飞机',
    budgetLevel: '舒适',
    tags: [],
};

function safeGet(key, fallback) {
    try {
        const raw = wx.getStorageSync(key);
        return raw === '' || raw === null || raw === undefined ? fallback : raw;
    } catch (error) {
        return fallback;
    }
}

function safeSet(key, value) {
    try {
        wx.setStorageSync(key, value);
        return true;
    } catch (error) {
        return false;
    }
}

function safeRemove(key) {
    try {
        wx.removeStorageSync(key);
    } catch (error) {
        // 忽略
    }
}

function readPrefs() {
    const raw = safeGet(PREFS_KEY, null);
    if (!raw || typeof raw !== 'object') {
        return {
            transport: DEFAULT_PREFS.transport,
            budgetLevel: DEFAULT_PREFS.budgetLevel,
            tags: [],
        };
    }
    return {
        transport: typeof raw.transport === 'string' && raw.transport ? raw.transport : DEFAULT_PREFS.transport,
        budgetLevel: typeof raw.budgetLevel === 'string' && raw.budgetLevel ? raw.budgetLevel : DEFAULT_PREFS.budgetLevel,
        tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 4) : [],
    };
}

function writePrefs(patch) {
    const next = readPrefs();
    const source = patch || {};
    if (typeof source.transport === 'string') {
        next.transport = source.transport;
    }
    if (typeof source.budgetLevel === 'string') {
        next.budgetLevel = source.budgetLevel;
    }
    if (Array.isArray(source.tags)) {
        next.tags = source.tags.slice(0, 4);
    }
    safeSet(PREFS_KEY, next);
    return next;
}

function resetPrefs() {
    safeRemove(PREFS_KEY);
    return readPrefs();
}

function favList() {
    const raw = safeGet(FAV_KEY, []);
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.filter(function (id) {
        return typeof id === 'string' && id;
    });
}

function isFav(id) {
    return favList().indexOf(String(id)) > -1;
}

// 返回切换后的状态：true 表示现在已收藏
function toggleFav(id) {
    const key = String(id || '');
    if (!key) {
        return false;
    }
    const list = favList();
    const index = list.indexOf(key);
    if (index > -1) {
        list.splice(index, 1);
        safeSet(FAV_KEY, list);
        return false;
    }
    list.unshift(key);
    safeSet(FAV_KEY, list.slice(0, 60));
    return true;
}

function clearFav() {
    safeRemove(FAV_KEY);
    return [];
}

// 详情页 → 首页的一次性表单预填
function setPrefill(form) {
    const source = form || {};
    const payload = {
        destination: String(source.destination || ''),
        days: Number(source.days) || 0,
        tags: Array.isArray(source.tags) ? source.tags.slice(0, 4) : [],
        at: Date.now(),
    };
    if (!payload.destination) {
        return false;
    }
    return safeSet(PREFILL_KEY, payload);
}

// 读一次就清掉，避免每次回首页都被覆盖
function takePrefill() {
    const raw = safeGet(PREFILL_KEY, null);
    if (!raw || typeof raw !== 'object' || !raw.destination) {
        return null;
    }
    safeRemove(PREFILL_KEY);
    return {
        destination: String(raw.destination),
        days: Number(raw.days) || 0,
        tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 4) : [],
    };
}

module.exports = {
    DEFAULT_PREFS: DEFAULT_PREFS,
    readPrefs: readPrefs,
    writePrefs: writePrefs,
    resetPrefs: resetPrefs,
    favList: favList,
    isFav: isFav,
    toggleFav: toggleFav,
    clearFav: clearFav,
    setPrefill: setPrefill,
    takePrefill: takePrefill,
};
