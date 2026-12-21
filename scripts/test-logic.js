// 逻辑回归：灵感数据完整性、偏好/收藏/预填、发现页筛选、目的地页、历史分组、首页预填。
const path = require('path');
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const storage = new Map();
// 页面门禁要求登录，清 storage 时保留登录态；要模拟未登录用 auth.clear()
const rawClear = storage.clear.bind(storage);
storage.clear = function () {
    const keep = storage.get('auth_user_v1');
    rawClear();
    if (keep) {
        storage.set('auth_user_v1', keep);
    }
};
const calls = [];
let sheetIndex = 0;

global.wx = {
    getStorageSync(key) { return storage.has(key) ? storage.get(key) : ''; },
    setStorageSync(key, value) { storage.set(key, value); },
    removeStorageSync(key) { storage.delete(key); },
    showToast(opt) { calls.push({ api: 'toast', title: opt && opt.title }); },
    showModal(opt) { calls.push({ api: 'modal', title: opt && opt.title }); if (opt && opt.success) opt.success({ confirm: true }); },
    showActionSheet(opt) { calls.push({ api: 'sheet' }); if (opt && opt.success) opt.success({ tapIndex: sheetIndex }); },
    navigateTo(opt) { calls.push({ api: 'navigateTo', url: opt.url }); },
    navigateBack() { calls.push({ api: 'navigateBack' }); },
    switchTab(opt) { calls.push({ api: 'switchTab', url: opt.url }); if (opt && opt.success) opt.success(); },
    reLaunch(opt) { calls.push({ api: 'reLaunch', url: opt.url }); if (opt && opt.success) opt.success(); },
    showLoading(opt) { calls.push({ api: 'showLoading', title: opt && opt.title }); },
    hideLoading() { calls.push({ api: 'hideLoading' }); },
    setNavigationBarTitle(opt) { calls.push({ api: 'title', title: opt.title }); },
    openLocation(opt) { calls.push({ api: 'openLocation', name: opt.name }); },
    chooseLocation(opt) {
        calls.push({ api: 'chooseLocation' });
        if (opt && opt.success) {
            opt.success({ latitude: 43.82, longitude: 87.61, name: '新疆博物馆', address: '乌鲁木齐市' });
        }
    },
    setClipboardData(opt) { calls.push({ api: 'clipboard' }); if (opt && opt.success) opt.success(); },
    stopPullDownRefresh() {},
    pageScrollTo() {},
};
global.getApp = function () {
    return { globalData: {} };
};

const auth = require(path.join(ROOT, 'utils/auth.js'));
function signIn() {
    auth.set({ email: 'tester@example.com', name: '测试' });
}
signIn();

function loadPage(rel) {
    const file = path.join(ROOT, rel);
    delete require.cache[require.resolve(file)];
    let captured = null;
    global.Page = function (config) { captured = config; };
    require(file);
    assert(captured, '页面未注册: ' + rel);
    return captured;
}

function instanceOf(config) {
    const inst = Object.assign({}, config);
    inst.data = JSON.parse(JSON.stringify(config.data || {}));
    inst.setData = function (patch, cb) {
        Object.keys(patch || {}).forEach(function (key) {
            // 小程序支持 'form.address' 这类路径写法，沙箱要跟上，否则测不到真实行为
            if (key.indexOf('.') > -1) {
                const parts = key.split('.');
                let obj = this.data;
                for (let i = 0; i < parts.length - 1; i += 1) {
                    if (!obj[parts[i]] || typeof obj[parts[i]] !== 'object') {
                        obj[parts[i]] = {};
                    }
                    obj = obj[parts[i]];
                }
                obj[parts[parts.length - 1]] = patch[key];
            } else {
                this.data[key] = patch[key];
            }
        }, this);
        if (typeof cb === 'function') {
            cb.call(this);
        }
    };
    return inst;
}

// 让首页可以脱离云 SDK 运行
const plannerPath = require.resolve(path.join(ROOT, 'utils/planner.js'));
require.cache[plannerPath] = {
    id: plannerPath,
    filename: plannerPath,
    loaded: true,
    exports: { generatePlan: async function () { return { plan: null, usage: null }; } },
};

const passed = [];
function ok(name, fn) {
    try {
        fn();
        passed.push(name);
    } catch (error) {
        console.log('FAIL ' + name + ' :: ' + error.message);
        process.exitCode = 1;
    }
}

// ---------- 1. 灵感数据 ----------
const spots = require(path.join(ROOT, 'utils/spots.js'));

ok('灵感库数量与唯一 id', function () {
    const list = spots.list();
    assert(list.length >= 12, '目的地太少');
    const ids = list.map(function (item) { return item.id; });
    assert.strictEqual(new Set(ids).size, ids.length, '存在重复 id');
});

ok('灵感库字段与坐标范围', function () {
    spots.list().forEach(function (item) {
        ['name', 'en', 'sub', 'emoji', 'theme', 'topic', 'region', 'best', 'seasonText', 'blurb', 'tips'].forEach(function (key) {
            assert(typeof item[key] === 'string' && item[key].length > 0, item.id + ' 缺少 ' + key);
        });
        assert(item.days >= 1 && item.days <= 12, item.id + ' 天数异常');
        assert(item.budget > 500, item.id + ' 预算异常');
        assert(item.highlights.length >= 3, item.id + ' 亮点不足');
        assert(item.pois.length >= 4, item.id + ' 点位不足');
        assert(item.rhythm.length >= 3, item.id + ' 节奏不足');
        item.pois.forEach(function (poi) {
            assert(poi.name && poi.note, item.id + ' 点位缺字段');
            assert(poi.lat > 15 && poi.lat < 55, item.id + '/' + poi.name + ' 纬度越界 ' + poi.lat);
            assert(poi.lng > 70 && poi.lng < 140, item.id + '/' + poi.name + ' 经度越界 ' + poi.lng);
            assert(['sight', 'food', 'culture', 'shop'].indexOf(poi.cat) > -1, item.id + ' 类别异常');
        });
    });
});

ok('主题筛选与搜索', function () {
    const nature = spots.byTopic('nature');
    assert(nature.length > 0);
    assert(nature.every(function (item) { return item.topic === 'nature'; }));
    assert(spots.byTopic('all').length === spots.list().length);
    assert(spots.search('新疆').length === 1, '搜索新疆应命中 1 条');
    assert(spots.search('草原').length >= 1);
    assert(spots.search('不存在的关键词').length === 0);
    assert(spots.search('').length === spots.list().length);
});

ok('详情取用与卡片视图模型', function () {
    const first = spots.list()[0];
    assert(spots.get(first.id).name === first.name);
    assert.strictEqual(spots.get('nope'), null);
    const card = spots.cards('all')[0];
    assert(card.budgetText.indexOf('¥') === 0);
    assert(card.topicText.length > 0);
});

// ---------- 2. 偏好 / 收藏 / 预填 ----------
const prefs = require(path.join(ROOT, 'utils/prefs.js'));

ok('偏好默认值与写入', function () {
    storage.clear();
    const def = prefs.readPrefs();
    assert.strictEqual(def.transport, '飞机');
    assert.strictEqual(def.budgetLevel, '舒适');
    assert.deepStrictEqual(def.tags, []);
    prefs.writePrefs({ transport: '自驾', budgetLevel: '经济', tags: ['自然风光', '美食探店'] });
    const saved = prefs.readPrefs();
    assert.strictEqual(saved.transport, '自驾');
    assert.strictEqual(saved.budgetLevel, '经济');
    assert.deepStrictEqual(saved.tags, ['自然风光', '美食探店']);
    prefs.writePrefs({ tags: ['a', 'b', 'c', 'd', 'e', 'f'] });
    assert.strictEqual(prefs.readPrefs().tags.length, 4, '偏好应被截断到 4 个');
    prefs.resetPrefs();
    assert.strictEqual(prefs.readPrefs().transport, '飞机');
});

ok('收藏切换', function () {
    storage.clear();
    assert.strictEqual(prefs.isFav('dali'), false);
    assert.strictEqual(prefs.toggleFav('dali'), true);
    assert.strictEqual(prefs.isFav('dali'), true);
    assert.strictEqual(prefs.toggleFav('dali'), false);
    assert.strictEqual(prefs.isFav('dali'), false);
    prefs.toggleFav('xian');
    prefs.toggleFav('dali');
    assert.deepStrictEqual(prefs.favList(), ['dali', 'xian'], '新收藏应在最前');
    assert.strictEqual(prefs.toggleFav(''), false, '空 id 不应写入');
});

ok('预填只消费一次', function () {
    storage.clear();
    assert.strictEqual(prefs.takePrefill(), null);
    assert.strictEqual(prefs.setPrefill({ destination: '', days: 3 }), false, '空目的地不写入');
    prefs.setPrefill({ destination: '新疆', days: 7, tags: ['自然风光'] });
    const first = prefs.takePrefill();
    assert.strictEqual(first.destination, '新疆');
    assert.strictEqual(first.days, 7);
    assert.deepStrictEqual(first.tags, ['自然风光']);
    assert.strictEqual(prefs.takePrefill(), null, '第二次应为空');
});

// ---------- 3. 发现页 ----------
const discoverConfig = loadPage('pages/discover/discover.js');

ok('发现页初始展示全部', function () {
    storage.clear();
    const page = instanceOf(discoverConfig);
    page.onLoad();
    assert.strictEqual(page.data.shown.length, spots.list().length);
    assert.strictEqual(page.data.total, spots.list().length);
});

ok('发现页主题筛选与搜索', function () {
    const page = instanceOf(discoverConfig);
    page.onLoad();
    page.onTopicTap({ currentTarget: { dataset: { key: 'nature' } } });
    assert(page.data.shown.length > 0);
    assert(page.data.shown.every(function (item) { return item.topic === 'nature'; }));
    page.onTopicTap({ currentTarget: { dataset: { key: 'all' } } });
    page.onKeywordInput({ detail: { value: '哈尔滨' } });
    assert.strictEqual(page.data.shown.length, 1);
    assert.strictEqual(page.data.shown[0].id, 'harbin');
    page.clearKeyword();
    assert.strictEqual(page.data.shown.length, spots.list().length);
});

ok('发现页收藏与只看收藏', function () {
    storage.clear();
    const page = instanceOf(discoverConfig);
    page.onLoad();
    page.onFavTap({ currentTarget: { dataset: { id: 'dunhuang' } } });
    assert.strictEqual(prefs.isFav('dunhuang'), true);
    assert.strictEqual(page.data.favCount, 1);
    const target = page.data.shown.filter(function (item) { return item.id === 'dunhuang'; })[0];
    assert(target.fav, '卡片应标记收藏');
    page.onFavFilter();
    assert.strictEqual(page.data.favOnly, true);
    assert.strictEqual(page.data.shown.length, 1);
    assert.strictEqual(page.data.shown[0].id, 'dunhuang');
    page.onFavTap({ currentTarget: { dataset: { id: 'dunhuang' } } });
    assert.strictEqual(page.data.shown.length, 0, '取消收藏后该筛选下应为空');
});

ok('发现页无收藏时提示且不切换', function () {
    storage.clear();
    const page = instanceOf(discoverConfig);
    page.onLoad();
    calls.length = 0;
    page.onFavFilter();
    assert.strictEqual(page.data.favOnly, false);
    assert(calls.some(function (c) { return c.api === 'toast'; }), '应提示没有收藏');
});

ok('发现页跳转详情', function () {
    const page = instanceOf(discoverConfig);
    page.onLoad();
    calls.length = 0;
    page.openSpot({ currentTarget: { dataset: { id: 'xian' } } });
    assert.strictEqual(calls[0].url, '/pages/dest/dest?id=xian');
});

// ---------- 4. 目的地详情 ----------
const destConfig = loadPage('pages/dest/dest.js');

ok('详情页加载与点位映射', function () {
    storage.clear();
    const page = instanceOf(destConfig);
    page.onLoad({ id: 'xinjiang' });
    assert.strictEqual(page.data.loading, false);
    assert.strictEqual(page.data.spot.id, 'xinjiang');
    assert(page.data.pois.length >= 4);
    assert.strictEqual(page.data.pois[0].noText, '01');
    assert(page.data.pois[0].catText.length > 0);
    assert(page.data.rhythm.length >= 3);
});

ok('详情页导航与收藏', function () {
    const page = instanceOf(destConfig);
    page.onLoad({ id: 'dali' });
    calls.length = 0;
    page.onNavigate({ currentTarget: { dataset: { index: 0 } } });
    assert(calls.some(function (c) { return c.api === 'openLocation'; }), '应调用地图导航');
    page.onFavTap();
    assert.strictEqual(page.data.fav, true);
    assert.strictEqual(prefs.isFav('dali'), true);
});

ok('详情页「用它生成」写入预填并回首页', function () {
    storage.clear();
    const page = instanceOf(destConfig);
    page.onLoad({ id: 'harbin' });
    calls.length = 0;
    page.onUse();
    assert(calls.some(function (c) { return c.api === 'switchTab' && c.url === '/pages/index/index'; }));
    const pre = prefs.takePrefill();
    assert.strictEqual(pre.destination, '哈尔滨');
    assert.strictEqual(pre.days, 4);
});

ok('详情页非法 id 走兜底', function () {
    const page = instanceOf(destConfig);
    calls.length = 0;
    page.onLoad({ id: 'not-exist' });
    assert.strictEqual(page.data.loading, false);
    assert.strictEqual(page.data.spot, null);
    // 页面内已有「没找到」空状态，不再叠加系统弹窗
    assert(!calls.some(function (c) { return c.api === 'modal'; }));
});

// ---------- 5. 首页预填 ----------
const indexConfig = loadPage('pages/index/index.js');

ok('首页读取默认偏好', function () {
    storage.clear();
    prefs.writePrefs({ transport: '自驾', budgetLevel: '品质', tags: ['摄影出片'] });
    const page = instanceOf(indexConfig);
    page.onLoad();
    assert.strictEqual(page.data.transport, '自驾');
    assert.strictEqual(page.data.budgetLevel, '品质');
    assert.deepStrictEqual(page.data.tags, ['摄影出片']);
    const on = page.data.tagOptions.filter(function (item) { return item.on; });
    assert.strictEqual(on.length, 1);
    assert.strictEqual(on[0].name, '摄影出片');
});

ok('首页跟随设置页偏好，动过表单后不覆盖', function () {
    storage.clear();
    const page = instanceOf(indexConfig);
    page.onLoad();
    assert.strictEqual(page.data.transport, '飞机');
    prefs.writePrefs({ transport: '自驾', budgetLevel: '品质', tags: ['亲子'] });
    page.onShow();
    assert.strictEqual(page.data.transport, '自驾');
    assert.strictEqual(page.data.budgetLevel, '品质');
    assert.deepStrictEqual(page.data.tags, ['亲子']);
    page.onTransportTap({ currentTarget: { dataset: { value: '高铁' } } });
    prefs.writePrefs({ transport: '包车' });
    page.onShow();
    assert.strictEqual(page.data.transport, '高铁', '用户已手选，不应被默认值覆盖');
});

ok('首页应用预填并清空', function () {
    storage.clear();
    prefs.setPrefill({ destination: '泉州', days: 3, tags: ['历史人文'] });
    const page = instanceOf(indexConfig);
    page.onLoad();
    page.onShow();
    assert.strictEqual(page.data.destination, '泉州');
    assert.strictEqual(page.data.days, 3);
    assert.deepStrictEqual(page.data.tags, ['历史人文']);
    assert.strictEqual(storage.has('prefill_v1'), false, '预填应被消费');
    const again = page.data.destination;
    page.onShow();
    assert.strictEqual(page.data.destination, again, '第二次 onShow 不应覆盖');
});

ok('首页预填越界天数被忽略', function () {
    storage.clear();
    prefs.setPrefill({ destination: '三亚', days: 30, tags: [] });
    const page = instanceOf(indexConfig);
    page.onLoad();
    const before = page.data.days;
    page.onShow();
    assert.strictEqual(page.data.destination, '三亚');
    assert.strictEqual(page.data.days, before, '越界天数应保持原值');
});

ok('首页灵感列表与入口', function () {
    const page = instanceOf(indexConfig);
    page.onLoad();
    assert.strictEqual(page.data.inspire.length, 6);
    assert.strictEqual(page.data.spotTotal, spots.list().length);
    calls.length = 0;
    page.openSpot({ currentTarget: { dataset: { id: 'guilin' } } });
    assert.strictEqual(calls[0].url, '/pages/dest/dest?id=guilin');
    calls.length = 0;
    page.goDiscover();
    assert.strictEqual(calls[0].url, '/pages/discover/discover');
});

// ---------- 6. 历史分组 ----------
const historyConfig = loadPage('pages/history/history.js');

ok('历史按一周分组', function () {
    const page = instanceOf(historyConfig);
    const now = Date.now();
    const day = 24 * 3600 * 1000;
    const items = [
        { id: 1, ts: now - 1 * day },
        { id: 2, ts: now - 3 * day },
        { id: 3, ts: now - 10 * day },
        { id: 4, ts: 0 },
    ];
    const groups = page.buildGroups(items);
    assert.strictEqual(groups.length, 2);
    assert.strictEqual(groups[0].title, '最近一周');
    assert.strictEqual(groups[0].items.length, 2);
    assert.strictEqual(groups[1].title, '更早');
    assert.strictEqual(groups[1].items.length, 2);
});

ok('历史分组空数据', function () {
    const page = instanceOf(historyConfig);
    assert.deepStrictEqual(page.buildGroups([]), []);
});

// ---------- 7. 登录态 / 门禁 / 条款 ----------
const gate = require(path.join(ROOT, 'utils/gate.js'));
const legal = require(path.join(ROOT, 'utils/legal.js'));

ok('登录态缓存读写与展示名', function () {
    storage.clear();
    auth.clear();
    assert.strictEqual(auth.isLoggedIn(), false);
    auth.set({ email: 'zhang@example.com', name: '' });
    assert.strictEqual(auth.isLoggedIn(), true);
    assert.strictEqual(auth.displayName(), 'zhang');
    assert.strictEqual(auth.maskMail('zhang@example.com'), 'z***@example.com');
    auth.set({ email: 'zhang@example.com', name: '阿璋' });
    assert.strictEqual(auth.displayName(), '阿璋');
    signIn();
});

ok('门禁：未登录跳登录页，已登录放行', function () {
    auth.clear();
    calls.length = 0;
    assert.strictEqual(gate.ensure(), false);
    assert(calls.some(function (c) { return c.api === 'reLaunch' && c.url === '/pages/login/login'; }));
    signIn();
    assert.strictEqual(gate.ensure(), true);
});

ok('三份条款都有正文，关键承诺写得清楚', function () {
    const list = legal.list();
    assert.deepStrictEqual(list.map(function (d) { return d.title; }), ['用户协议', '隐私保护', '免责声明']);
    list.forEach(function (item) {
        const doc = legal.get(item.key);
        assert(doc.sections.length >= 5, item.title + ' 段落太少');
        doc.sections.forEach(function (sec) {
            assert(sec.h && sec.ps.length > 0, item.title + ' 有空段落');
        });
    });
    const termsText = legal.get('terms').sections.map(function (sec) { return sec.ps.join(''); }).join('');
    assert(termsText.indexOf('每天 5 次') > -1, '协议要写清账号次数');
    assert(termsText.indexOf('120 次') === -1, '协议不向用户暴露全应用总量数字');
    const privacyText = legal.get('privacy').sections.map(function (sec) { return sec.ps.join(''); }).join('');
    assert(privacyText.indexOf('行级权限') > -1, '隐私要说明行级权限');
    assert(privacyText.indexOf('删除') > -1 && privacyText.indexOf('导出') > -1, '隐私要写清用户权利');
    const disText = legal.get('disclaimer').sections.map(function (sec) { return sec.h + sec.ps.join(''); }).join('');
    assert(disText.indexOf('AI') > -1 && disText.indexOf('核实') > -1, '免责要提醒自行核实');
});

// ---------- 7b. 出行偏好页 ----------
const prefsPageConfig = loadPage('pages/prefs/prefs.js');

ok('偏好页读写与 4 个上限', function () {
    storage.clear();
    const page = instanceOf(prefsPageConfig);
    page.onShow();
    page.onTransportTap({ currentTarget: { dataset: { value: '高铁' } } });
    assert.strictEqual(prefs.readPrefs().transport, '高铁');
    page.onBudgetTap({ currentTarget: { dataset: { value: '品质' } } });
    assert.strictEqual(prefs.readPrefs().budgetLevel, '品质');
    ['历史人文', '自然风光', '美食探店', '夜生活', '亲子'].forEach(function (name) {
        page.onTagTap({ currentTarget: { dataset: { value: name } } });
    });
    assert.strictEqual(prefs.readPrefs().tags.length, 4, '最多 4 个');
    page.onTagTap({ currentTarget: { dataset: { value: '历史人文' } } });
    assert.deepStrictEqual(prefs.readPrefs().tags, ['自然风光', '美食探店', '夜生活']);
});

ok('偏好页恢复默认需确认', function () {
    storage.clear();
    prefs.writePrefs({ transport: '自驾' });
    const page = instanceOf(prefsPageConfig);
    page.onShow();
    page.onReset();
    assert.strictEqual(page.data.sheet.tone, 'warn');
    assert.strictEqual(prefs.readPrefs().transport, '自驾', '弹层打开时不应立刻重置');
    page.onSheetConfirm();
    assert.strictEqual(prefs.readPrefs().transport, '飞机');
});

// ---------- 7c. 登录页与条款页 ----------
// 认证服务是页面与 SDK 之间唯一的边界，用假的 exports 验证调用链，不发真实请求。
const authApiPath = require.resolve(path.join(ROOT, 'utils/auth-service.js'));
const apiCalls = [];
let existingUser = false;
const mockApi = {
    sendLoginCode: async function (email) {
        apiCalls.push({ fn: 'sendLoginCode', email: email });
        return { data: { verificationId: 'vid-test', isExistingUser: existingUser }, error: null };
    },
    verifyLoginCode: async function (challenge, token, password) {
        apiCalls.push({ fn: 'verifyLoginCode', token: token, password: password });
        return { data: { user: { email: challenge.email } }, error: null };
    },
    signInWithPassword: async function (email, password) {
        apiCalls.push({ fn: 'signInWithPassword', email: email, password: password });
        return { data: { user: { email: email } }, error: null };
    },
    startPasswordReset: async function (email) {
        apiCalls.push({ fn: 'startPasswordReset', email: email });
        return {
            data: {
                updateUser: async function (opt) {
                    apiCalls.push({ fn: 'updateUser', opt: opt });
                    return { data: { user: { email: email } }, error: null };
                },
            },
            error: null,
        };
    },
    applyPasswordReset: async function (updater, code, password) {
        apiCalls.push({ fn: 'applyPasswordReset', code: code, password: password });
        return updater({ nonce: code, password: password });
    },
    changePassword: async function (oldPassword, newPassword) {
        apiCalls.push({ fn: 'changePassword', oldPassword: oldPassword, newPassword: newPassword });
        return { data: { user: {} }, error: null };
    },
};
require.cache[authApiPath] = {
    id: authApiPath,
    filename: authApiPath,
    loaded: true,
    exports: mockApi,
};
const loginConfig = loadPage('pages/login/login.js');
const legalConfig = loadPage('pages/legal/legal.js');

ok('登录页必须先勾选同意协议', function () {
    const page = instanceOf(loginConfig);
    page.onEmailInput({ detail: { value: 'a@b.com' } });
    page.onCodeInput({ detail: { value: '123456' } });
    page.challenge = { email: 'a@b.com', verificationId: 'v1', isExistingUser: false };
    page.submit();
    assert(page.data.error.indexOf('同意') > -1, '未勾选时应拦下');
    page.toggleAgree();
    assert.strictEqual(page.data.agreed, true);
    assert.strictEqual(page.data.error, '');
});

ok('登录页送达验证码链接到条款页', function () {
    const page = instanceOf(loginConfig);
    calls.length = 0;
    page.openDoc({ currentTarget: { dataset: { doc: 'terms' } } });
    assert.strictEqual(calls[0].url, '/pages/legal/legal?doc=terms');
});

ok('条款页按参数加载并可切换', function () {
    const page = instanceOf(legalConfig);
    calls.length = 0;
    page.onLoad({ doc: 'disclaimer' });
    assert.strictEqual(page.data.key, 'disclaimer');
    assert.strictEqual(page.data.doc.title, '免责声明');
    assert(calls.some(function (c) { return c.api === 'title' && c.title === '免责声明'; }));
    page.onDocTap({ currentTarget: { dataset: { doc: 'privacy' } } });
    assert.strictEqual(page.data.doc.title, '隐私保护');
    page.onDocTap({ currentTarget: { dataset: { doc: 'unknown' } } });
    assert.strictEqual(page.data.key, 'privacy', '非法参数应保持当前文档');
});

ok('条款页非法参数回落到用户协议', function () {
    const page = instanceOf(legalConfig);
    page.onLoad({ doc: 'hack' });
    assert.strictEqual(page.data.key, 'terms');
});

// ---------- 7d. 密码登录 / 验证码快速登录 ----------
ok('登录页默认密码登录，验证码标注为快速登录', function () {
    auth.clear();
    const page = instanceOf(loginConfig);
    page.onLoad();
    assert.strictEqual(page.data.view, 'password');
    assert.strictEqual(page.data.ui.title, '密码登录');
    assert.strictEqual(page.data.ui.password, true);
    assert.strictEqual(page.data.ui.code, false);
    page.onTab({ currentTarget: { dataset: { view: 'quick' } } });
    assert.strictEqual(page.data.view, 'quick');
    assert(page.data.ui.tag.indexOf('快速登录') > -1);
    assert.strictEqual(page.data.ui.code, true);
    assert.strictEqual(page.data.ui.password, false);
    page.onTab({ currentTarget: { dataset: { view: 'hack' } } });
    assert.strictEqual(page.data.view, 'quick', '非法切换应被忽略');
    signIn();
});

ok('注册 / 设置密码 / 账号安全是互不重复的独立视图', function () {
    const page = instanceOf(loginConfig);
    page.onLink({ currentTarget: { dataset: { view: 'register' } } });
    assert.strictEqual(page.data.ui.code, true);
    assert.strictEqual(page.data.ui.newPassword, true);
    assert.strictEqual(page.data.ui.confirm, true);
    assert.strictEqual(page.data.ui.tabs, false);
    assert.strictEqual(page.data.ui.back, true);
    page.onLink({ currentTarget: { dataset: { view: 'reset' } } });
    assert.strictEqual(page.data.ui.title, '重设 / 设置密码');
    // 从未登录状态「设置密码并登录」也要先同意协议；已登录的账号安全页则不用
    assert.strictEqual(page.data.ui.agree, true);
    // 设过密码的账号：出现旧密码框
    auth.markPassword(true);
    page.onLink({ currentTarget: { dataset: { view: 'security' } } });
    assert.strictEqual(page.data.ui.oldPassword, true);
    assert.strictEqual(page.data.ui.noPassword, false);
    assert.strictEqual(page.data.ui.email, false);
    assert.strictEqual(page.data.ui.code, false);
    // 验证码快速登录创建的账号：绝不能再要求旧密码
    auth.markPassword(false);
    page.onLink({ currentTarget: { dataset: { view: 'security' } } });
    assert.strictEqual(page.data.ui.oldPassword, false);
    assert.strictEqual(page.data.ui.newPassword, false);
    assert.strictEqual(page.data.ui.noPassword, true);
    assert.strictEqual(page.data.ui.submitText, '用邮箱验证码设置密码');
    auth.markPassword(true);
    page.onLink({ currentTarget: { dataset: { view: 'nope' } } });
    assert.strictEqual(page.data.view, 'security');
});

ok('登录页校验密码强度与两次输入一致', function () {
    const page = instanceOf(loginConfig);
    page.onLink({ currentTarget: { dataset: { view: 'register' } } });
    page.onEmailInput({ detail: { value: 'a@b.com' } });
    page.onCodeInput({ detail: { value: '123456' } });
    page.toggleAgree();
    page.onNewPasswordInput({ detail: { value: '123' } });
    page.onConfirmInput({ detail: { value: '123' } });
    page.submit();
    assert(page.data.error.indexOf('8–32') > -1);
    page.onNewPasswordInput({ detail: { value: 'abcdefgh' } });
    page.onConfirmInput({ detail: { value: 'abcdefgh' } });
    page.submit();
    assert(page.data.error.indexOf('字母和数字') > -1);
    page.onNewPasswordInput({ detail: { value: 'abc12345' } });
    page.onConfirmInput({ detail: { value: 'abc12346' } });
    page.submit();
    assert(page.data.error.indexOf('不一致') > -1);
});

ok('登录态记录本次登录方式', function () {
    auth.set({ email: 'me@example.com', method: 'password' });
    assert.strictEqual(auth.read().method, 'password');
    auth.set({ email: 'me@example.com', method: 'otp' });
    assert.strictEqual(auth.read().method, 'otp');
    signIn();
});

ok('条款同步说明密码登录与验证码快速登录', function () {
    const terms = legal.get('terms').sections.map(function (s) { return s.ps.join(''); }).join('');
    assert(terms.indexOf('密码登录') > -1 && terms.indexOf('验证码快速登录') > -1);
    const privacy = legal.get('privacy').sections.map(function (s) { return s.ps.join(''); }).join('');
    assert(privacy.indexOf('不可逆') > -1);
    assert(privacy.indexOf('不保存密码明文') > -1);
});

// 异步调用链统一放到文件末尾的 IIFE 里执行，保证只打印一次 PASS 汇总。
const asyncLoginTests = [
    {
        name: '密码登录调用 signInWithPassword 且不发验证码',
        fn: async function () {
            auth.clear();
            existingUser = false;
            apiCalls.length = 0;
            calls.length = 0;
            const page = instanceOf(loginConfig);
            page.onLoad();
            page.onEmailInput({ detail: { value: 'me@example.com' } });
            page.onPasswordInput({ detail: { value: 'abc12345' } });
            page.toggleAgree();
            await page.submit();
            assert(apiCalls.some(function (c) { return c.fn === 'signInWithPassword' && c.password === 'abc12345'; }));
            assert(!apiCalls.some(function (c) { return c.fn === 'sendLoginCode'; }));
            assert.strictEqual(auth.read().method, 'password');
            assert(calls.some(function (c) { return c.api === 'switchTab' && c.url === '/pages/index/index'; }));
            signIn();
        },
    },
    {
        name: '验证码快速登录走 verifyOtp 且不带密码',
        fn: async function () {
            auth.clear();
            apiCalls.length = 0;
            const page = instanceOf(loginConfig);
            page.onLoad();
            page.onEmailInput({ detail: { value: 'me@example.com' } });
            page.toggleAgree();
            page.onTab({ currentTarget: { dataset: { view: 'quick' } } });
            await page.sendCode();
            assert.strictEqual(page.data.countdown, 60);
            assert.strictEqual(page.challenge.email, 'me@example.com');
            page.onCodeInput({ detail: { value: '654321' } });
            await page.submit();
            assert(apiCalls.some(function (c) { return c.fn === 'sendLoginCode'; }));
            assert(apiCalls.some(function (c) { return c.fn === 'verifyLoginCode' && c.token === '654321' && c.password === undefined; }));
            assert.strictEqual(auth.read().method, 'otp');
            page.onUnload();
            signIn();
        },
    },
    {
        name: '注册密码账号把真实密码交给 verifyOtp',
        fn: async function () {
            auth.clear();
            existingUser = false;
            apiCalls.length = 0;
            const page = instanceOf(loginConfig);
            page.onLoad();
            page.onEmailInput({ detail: { value: 'new@example.com' } });
            page.onLink({ currentTarget: { dataset: { view: 'register' } } });
            page.toggleAgree();
            await page.sendCode();
            page.onCodeInput({ detail: { value: '111111' } });
            page.onNewPasswordInput({ detail: { value: 'abc12345' } });
            page.onConfirmInput({ detail: { value: 'abc12345' } });
            await page.submit();
            assert(apiCalls.some(function (c) { return c.fn === 'verifyLoginCode' && c.password === 'abc12345'; }));
            assert.strictEqual(auth.read().method, 'password');
            page.onUnload();
            signIn();
        },
    },
    {
        name: '已有邮箱注册不会假称设了密码，改为引导补设',
        fn: async function () {
            auth.clear();
            existingUser = true;
            apiCalls.length = 0;
            const page = instanceOf(loginConfig);
            page.onLoad();
            page.onEmailInput({ detail: { value: 'old@example.com' } });
            page.onLink({ currentTarget: { dataset: { view: 'register' } } });
            page.toggleAgree();
            await page.sendCode();
            page.onCodeInput({ detail: { value: '222222' } });
            page.onNewPasswordInput({ detail: { value: 'abc12345' } });
            page.onConfirmInput({ detail: { value: 'abc12345' } });
            await page.submit();
            assert.strictEqual(page.data.view, 'reset');
            assert(page.data.tip.indexOf('设置密码') > -1);
            assert.strictEqual(auth.read().method, 'otp');
            page.onUnload();
            existingUser = false;
            signIn();
        },
    },
    {
        name: '账号安全页可用邮箱验证码重设密码并返回',
        fn: async function () {
            auth.set({ email: 'me@example.com', method: 'otp' });
            apiCalls.length = 0;
            calls.length = 0;
            const page = instanceOf(loginConfig);
            page.onLoad({ view: 'security' });
            assert.strictEqual(page.data.view, 'security');
            assert.strictEqual(page.data.email, 'me@example.com');
            page.onLink({ currentTarget: { dataset: { view: 'reset' } } });
            assert.strictEqual(page.data.ui.emailReadonly, true, '安全上下文里邮箱应固定');
            await page.sendCode();
            assert(apiCalls.some(function (c) { return c.fn === 'startPasswordReset'; }));
            page.onCodeInput({ detail: { value: '333333' } });
            page.onNewPasswordInput({ detail: { value: 'new12345' } });
            page.onConfirmInput({ detail: { value: 'new12345' } });
            await page.submit();
            assert(apiCalls.some(function (c) { return c.fn === 'updateUser' && c.opt.password === 'new12345'; }));
            assert.strictEqual(auth.read().method, 'password');
            assert(calls.some(function (c) { return c.api === 'navigateBack'; }));
            page.onUnload();
            signIn();
        },
    },
    {
        name: '账号安全页可用旧密码修改密码',
        fn: async function () {
            auth.set({ email: 'me@example.com', method: 'password' });
            apiCalls.length = 0;
            calls.length = 0;
            const page = instanceOf(loginConfig);
            page.onLoad({ view: 'security' });
            page.onOldPasswordInput({ detail: { value: 'old12345' } });
            page.onNewPasswordInput({ detail: { value: 'new12345' } });
            page.onConfirmInput({ detail: { value: 'new12345' } });
            await page.submit();
            assert(apiCalls.some(function (c) {
                return c.fn === 'changePassword' && c.oldPassword === 'old12345' && c.newPassword === 'new12345';
            }));
            assert(calls.some(function (c) { return c.api === 'navigateBack'; }));
            signIn();
        },
    },
    {
        name: '密码错误给出可操作提示且不写入登录态',
        fn: async function () {
            auth.clear();
            const original = mockApi.signInWithPassword;
            mockApi.signInWithPassword = async function () {
                return { data: null, error: { message: '邮箱或密码不正确' } };
            };
            const page = instanceOf(loginConfig);
            page.onLoad();
            page.onEmailInput({ detail: { value: 'me@example.com' } });
            page.onPasswordInput({ detail: { value: 'wrong123' } });
            page.toggleAgree();
            await page.submit();
            assert(page.data.error.indexOf('设置密码') > -1);
            assert.strictEqual(auth.isLoggedIn(), false);
            assert.strictEqual(page.data.submitting, false);
            mockApi.signInWithPassword = original;
            signIn();
        },
    },
];

// ---------- 8. 结果页分享 ----------
const cloudPath = require.resolve(path.join(ROOT, 'utils/cloud.js'));
require.cache[cloudPath] = { id: cloudPath, filename: cloudPath, loaded: true, exports: { cloud: {} } };
const resultConfig = loadPage('pages/result/result.js');

function fakeResultPage() {
    const page = instanceOf(resultConfig);
    page.plan = {
        title: '新疆 7 天北疆环线',
        summary: '雪山草原与戈壁',
        days: [
            {
                date: '12.06',
                city: '乌鲁木齐',
                title: '抵达与市区',
                pois: [
                    { time: '10:00', name: '天山天池', duration: '3 小时' },
                    { time: '19:00', name: '大巴扎', duration: '' },
                ],
            },
            {
                date: '12.07',
                city: '伊宁',
                title: '赛里木湖',
                pois: [{ time: '09:00', name: '赛里木湖', duration: '整天' }],
            },
        ],
    };
    page.setData({ plan: page.plan, curDay: page.plan.days[0], dayIndex: 0 });
    return page;
}

ok('结果页完整文本拼接', function () {
    const page = fakeResultPage();
    const text = page.buildFullText();
    assert(text.indexOf('新疆 7 天北疆环线') === 0);
    assert(text.indexOf('DAY 1 · 12.06 · 乌鲁木齐') > -1);
    assert(text.indexOf('DAY 2 · 12.07 · 伊宁') > -1);
    assert(text.indexOf('赛里木湖（整天）') > -1, '时长应带括号');
    assert(text.indexOf('  10:00  天山天池（3 小时）') > -1);
});

ok('结果页可见范围：打开面板并复制行程文本', function () {
    const page = fakeResultPage();
    calls.length = 0;
    page.setData({ savedId: 12, isPublic: false });
    page.onPrivacyOpen();
    assert.strictEqual(page.data.privacyOpen, true, '可见范围弹层应打开');
    assert.strictEqual(page.data.privacyMode, 'private', '默认私密');
    page.onCopyText();
    assert.strictEqual(page.data.privacyOpen, false, '复制后要关掉弹层');
    assert(calls.some(function (c) { return c.api === 'clipboard'; }), '应写入剪贴板');
    assert(calls.some(function (c) { return c.api === 'toast' && c.title === '完整行程已复制'; }));
});

ok('结果页可见范围：切换公开/私密，状态一致时直接关闭不调云端', function () {
    const page = fakeResultPage();
    page.setData({ savedId: 12, isPublic: true, privacyMode: 'public' });
    page.onPrivacyOpen();
    page.onPrivacyChange({ currentTarget: { dataset: { mode: 'private' } } });
    assert.strictEqual(page.data.privacyMode, 'private');
    page.onPrivacyChange({ currentTarget: { dataset: { mode: 'public' } } });
    page.onPrivacySave();
    assert.strictEqual(page.data.privacyOpen, false, '与当前一致应直接关闭');
});

ok('结果页 onShareAppMessage', function () {
    const page = fakeResultPage();
    const share = page.onShareAppMessage();
    assert(share.path === '/pages/index/index');
    assert(share.title.indexOf('新疆') > -1);
});

// ---------- 9. 编辑器：日期可选 / 时间可空 ----------
const editorConfig = loadPage('pages/editor/editor.js');

function addPoi(ed, name, time) {
    ed.onAddPoi();
    ed.data.form = { name: name, category: 'sight', time: time, duration: '', desc: '', lat: null, lng: null };
    ed.onSheetSave();
}

ok('编辑器默认不排日期', function () {
    storage.clear();
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.startBlank();
    assert.strictEqual(ed.data.dateMode, 'free');
    assert.strictEqual(ed.data.days.length, 3);
    assert(ed.data.days.every(function (day) { return day.iso === ''; }), '不排日期不应有 iso');
    assert.strictEqual(ed.data.days[0].dateText, '第 1 天');
});

ok('编辑器可切到按日期并顺延', function () {
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.startBlank();
    ed.onDateModeTap({ currentTarget: { dataset: { mode: 'date' } } });
    assert.strictEqual(ed.data.dateMode, 'date');
    assert.strictEqual(ed.data.days[0].iso, '2026-12-01');
    assert.strictEqual(ed.data.days[2].iso, '2026-12-03');
    assert.strictEqual(ed.data.days[0].dateText, '12-01');

    ed.onStartDateChange({ detail: { value: '2027-01-10' } });
    assert.strictEqual(ed.data.days[1].iso, '2027-01-11');
    assert.strictEqual(ed.data.days[1].dateText, '01-11');

    ed.onDateModeTap({ currentTarget: { dataset: { mode: 'free' } } });
    assert(ed.data.days.every(function (day) { return day.iso === ''; }), '切回不排日期应清掉 iso');
    assert.strictEqual(ed.data.days[1].dateText, '第 2 天');
});

ok('编辑器空时间排在最后且顺序稳定', function () {
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.startBlank();
    addPoi(ed, '早餐', '');
    addPoi(ed, '夜景', '20:00');
    addPoi(ed, '博物馆', '10:00');
    const names = ed.data.curPois.map(function (poi) { return poi.name; });
    assert.deepStrictEqual(names, ['博物馆', '夜景', '早餐']);

    addPoi(ed, '咖啡', '');
    const after = ed.data.curPois.map(function (poi) { return poi.name; });
    assert.deepStrictEqual(after, ['博物馆', '夜景', '早餐', '咖啡'], '空时间保持添加顺序');
});

ok('编辑器中移动空时间点位换位置', function () {
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.startBlank();
    addPoi(ed, 'A', '');
    addPoi(ed, 'B', '');
    ed.onMovePoi({ currentTarget: { dataset: { index: 1, delta: -1 } } });
    const names = ed.data.curPois.map(function (poi) { return poi.name; });
    assert.deepStrictEqual(names, ['B', 'A']);
    assert(ed.data.curPois.every(function (poi) { return poi.time === ''; }), '不应凭空写入时间');
});

ok('编辑器不排日期保存时清空日期字段', function () {
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.startBlank();
    ed.data.destination = '测试城';
    addPoi(ed, '一个点位', '');
    const plan = ed.buildPlan();
    assert.strictEqual(plan.dateMode, 'free');
    assert(plan.days.every(function (day) { return day.iso === '' && day.date === ''; }), '不应带日期');
    assert.strictEqual(plan.poiCount, 1);
    assert.strictEqual(plan.days[0].pois[0].time, '');
});

// ---------- 9b. 生成遮罩自愈 / 编辑器表单 / 地图 / 历史删除 ----------
ok('首页 onShow 清掉残留的准备态与生成遮罩', function () {
    const page = instanceOf(indexConfig);
    page.refreshQuota = function () {};
    page.data.preparing = true;
    page.data.generating = true;
    page.running = false;
    page.onShow();
    assert.strictEqual(page.data.preparing, false, '准备态必须复位');
    assert.strictEqual(page.data.generating, false, '残留遮罩必须清掉');
});

ok('首页出发日期可改且有上限保护', function () {
    const page = instanceOf(indexConfig);
    assert.strictEqual(typeof page.onDateChange, 'function');
    page.onDateChange({ detail: { value: '2027-03-01' } });
    assert.strictEqual(page.data.startDate, '2027-03-01');
    page.onLoad();
    assert(page.data.maxDate > page.data.minDate, '应有可选结束日期');
});

ok('编辑器出发日期/时间随时可改且不强制切日期模式', function () {
    storage.clear();
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.startBlank();
    assert.strictEqual(ed.data.dateMode, 'free');
    ed.onStartDateChange({ detail: { value: '2027-01-10' } });
    assert.strictEqual(ed.data.startDate, '2027-01-10');
    assert.strictEqual(ed.data.dateMode, 'free', '不排日期时改出发日不应切模式');
    assert(ed.data.days.every(function (d) { return d.iso === ''; }), '每天仍不应带日期');
    ed.onStartTimeChange({ detail: { value: '14:30' } });
    assert.strictEqual(ed.data.startTime, '14:30');
});

ok('人数直接输入：首页与编辑器控件一致，数值随保存贯通', function () {
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.startBlank();
    assert.strictEqual(ed.data.people, 2);
    assert.strictEqual(ed.data.peopleText, '2');
    ed.onPeopleInput({ detail: { value: '8' } });
    assert.strictEqual(ed.data.people, 8);
    assert.strictEqual(ed.data.peopleText, '8');
    ed.onPeopleInput({ detail: { value: '' } });
    assert.strictEqual(ed.data.people, 1, '输入暂时为空时数值兜底为 1');
    ed.onPeopleInput({ detail: { value: '250' } });
    assert.strictEqual(ed.data.people, 99, '上限 99');
    ed.onPeopleBlur();
    assert.strictEqual(ed.data.peopleText, '99');

    const home = instanceOf(indexConfig);
    home.onNumberInput({ currentTarget: { dataset: { key: 'people' } }, detail: { value: '12' } });
    assert.strictEqual(home.data.people, 12);
    assert.strictEqual(home.data.peopleText, '12');
    home.onNumberBlur({ currentTarget: { dataset: { key: 'people' } } });
    home.onNumberInput({ currentTarget: { dataset: { key: 'days' } }, detail: { value: '99' } });
    assert.strictEqual(home.data.days, 12, '天数上限 12');
    assert.strictEqual(home.collectForm().people, 12, '表单拿到的是输入后的数值');

    const editorWxml = readProject('pages/editor/editor.wxml');
    const homeWxml = readProject('pages/index/index.wxml');
    assert(editorWxml.indexOf('meta-step') === -1 && editorWxml.indexOf('onPeopleStep') === -1, '编辑器不再用加减号');
    assert(editorWxml.indexOf('onPeopleInput') > -1, '编辑器人数直接输入');
    assert(homeWxml.indexOf('stepper') === -1 && homeWxml.indexOf('onNumberInput') > -1, '首页人数与天数都直接输入');

    ed.onOriginInput({ detail: { value: '上海' } });
    ed.onTransportTap({ currentTarget: { dataset: { value: '自驾' } } });
    ed.onStartTimeChange({ detail: { value: '08:15' } });
    ed.data.destination = '乌鲁木齐';
    const plan = ed.buildPlan();
    assert.strictEqual(plan.origin, '上海');
    assert.strictEqual(plan.transport, '自驾');
    assert.strictEqual(plan.startTime, '08:15');
    assert.strictEqual(plan.people, 99);
    const form = ed.buildForm(plan);
    assert.strictEqual(form.origin, '上海');
    assert.strictEqual(form.transport, '自驾');
    assert.strictEqual(form.people, 99);
});

ok('编辑器选点在地图上标注并生成当天路线', function () {
    storage.clear();
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.startBlank();
    ed.onAddPoi();
    ed.onPickLocation();
    assert.strictEqual(ed.data.form.address, '乌鲁木齐市');
    assert.strictEqual(ed.data.previewMarkers.length, 1, '选点弹层应有地图标记');
    assert.strictEqual(ed.data.previewMarkers[0].latitude, 43.82);
    ed.onSheetSave();
    assert.strictEqual(ed.data.mapCount, 1, '当天地图应标出 1 个点');
    assert.strictEqual(ed.data.mapMarkers[0].title, '新疆博物馆');
    assert(ed.data.mapMarkers[0].callout.content.indexOf('新疆博物馆') > -1, '标记要带名称');
    assert.strictEqual(ed.data.mapPolyline.length, 0, '单点不连线');

    // 再选一个不同坐标，应当出现连线
    global.wx.chooseLocation = function (opt) {
        opt.success({ latitude: 43.79, longitude: 87.60, name: '红山公园', address: '乌鲁木齐市红山' });
    };
    ed.onAddPoi();
    ed.onPickLocation();
    ed.onSheetSave();
    assert.strictEqual(ed.data.mapCount, 2);
    assert.strictEqual(ed.data.mapPolyline.length, 1, '两个点要连成线');
    assert.strictEqual(ed.data.mapPolyline[0].points.length, 2);

    calls.length = 0;
    ed.onLocatePoi({ currentTarget: { dataset: { index: 0 } } });
    assert(calls.some(function (c) { return c.api === 'openLocation'; }), '已上图应可导航');
    ed.onClearLocation && ed.onClearLocation();
});

ok('历史行程有可见删除入口与页面内确认弹层', function () {
    const page = instanceOf(historyConfig);
    page.onDeleteTap({ currentTarget: { dataset: { id: 7, title: '新疆 7 日' } } });
    assert.strictEqual(page.data.deleteSheet.id, 7);
    assert.strictEqual(page.data.deleteSheet.title, '新疆 7 日');
    page.closeDelete();
    assert.strictEqual(page.data.deleteSheet, null);
    page.onLongPress({ currentTarget: { dataset: { id: 8, title: '长按的行程' } } });
    assert.strictEqual(page.data.deleteSheet.id, 8, '长按走同一个弹层');
    page.closeDelete();
    calls.length = 0;
    assert(!calls.some(function (c) { return c.api === 'modal'; }), '不应再依赖系统弹窗');
});

// ---------- 9b. 页面内日期 / 时间选择弹层 ----------
const pickLib = require(path.join(ROOT, 'utils/picker-sheet.js'));

ok('日历是 6×7 且超范围日期不可点', function () {
    const cells = pickLib.monthCells(2026, 11, '2026-11-09', '2026-11-30', '2026-11-16');
    assert.strictEqual(cells.length, 42);
    const chosen = cells.filter(function (c) { return c.iso === '2026-11-16'; })[0];
    assert.strictEqual(chosen.enabled, true);
    assert(chosen.cls.indexOf('is-on') > -1);
    const early = cells.filter(function (c) { return c.iso === '2026-11-08'; })[0];
    assert.strictEqual(early.enabled, false);
    const nextMonth = cells.filter(function (c) { return c.iso === '2026-12-01'; })[0];
    assert.strictEqual(nextMonth.enabled, false, '补位格不属于本月');
});

ok('首页出发日期点一下就能改', function () {
    storage.clear();
    signIn();
    const page = instanceOf(indexConfig);
    page.onLoad();
    const before = page.data.startDate;
    page.onOpenDatePicker({ currentTarget: { dataset: { field: 'startDate' } } });
    assert.strictEqual(page.data.picker.open, true);
    assert.strictEqual(page.data.picker.cells.length, 42);
    const target = page.data.picker.cells.filter(function (c) { return c.enabled && c.iso !== before; })[0];
    assert(target, '应有可选日期');
    page.onPickDay({ currentTarget: { dataset: { iso: target.iso } } });
    assert.strictEqual(page.data.startDate, target.iso);
    assert.strictEqual(page.data.picker.open, false, '选完要关掉弹层');
});

ok('首页日期快捷项生效且月份切换不越界', function () {
    const page = instanceOf(indexConfig);
    page.onLoad();
    page.onOpenDatePicker({ currentTarget: { dataset: { field: 'startDate' } } });
    for (let i = 0; i < 20; i += 1) {
        page.onPickMonth({ currentTarget: { dataset: { delta: -1 } } });
    }
    const min = page.data.picker.minIso.split('-');
    assert.strictEqual(page.data.picker.monthLabel, Number(min[0]) + ' 年 ' + Number(min[1]) + ' 月');
    const shortcut = page.data.picker.shortcuts[1];
    page.onPickShortcut({ currentTarget: { dataset: { iso: shortcut.iso } } });
    assert.strictEqual(page.data.startDate, shortcut.iso);
    assert.strictEqual(page.data.picker.open, false);
});

ok('编辑器不排日期时改出发日不强制切成日期', function () {
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.data.minDate = '2026-11-01';
    ed.data.maxDate = '2028-12-31';
    ed.startBlank();
    assert.strictEqual(ed.data.dateMode, 'free');
    ed.onOpenDatePicker({ currentTarget: { dataset: { field: 'startDate' } } });
    const cell = ed.data.picker.cells.filter(function (c) { return c.enabled; })[0];
    ed.onPickDay({ currentTarget: { dataset: { iso: cell.iso } } });
    assert.strictEqual(ed.data.startDate, cell.iso);
    assert.strictEqual(ed.data.dateMode, 'free');
    assert.strictEqual(ed.data.days[0].iso, '');
});

ok('编辑器按日期模式改出发日会顺延每一天', function () {
    const ed = instanceOf(editorConfig);
    ed.data.startDate = '2026-12-01';
    ed.data.minDate = '2026-11-01';
    ed.data.maxDate = '2028-12-31';
    ed.startBlank();
    ed.onDateModeTap({ currentTarget: { dataset: { mode: 'date' } } });
    assert.strictEqual(ed.data.days[0].iso, '2026-12-01');
    ed.onOpenDatePicker({ currentTarget: { dataset: { field: 'startDate' } } });
    ed.onPickDay({ currentTarget: { dataset: { iso: '2026-12-05' } } });
    assert.strictEqual(ed.data.days[0].iso, '2026-12-05');
    assert.strictEqual(ed.data.days[1].iso, '2026-12-06');
    assert.strictEqual(ed.data.days[2].iso, '2026-12-07');
});

ok('编辑器出发时间可用小时分钟网格修改', function () {
    const ed = instanceOf(editorConfig);
    ed.onOpenTimePicker({ currentTarget: { dataset: { field: 'startTime' } } });
    assert.strictEqual(ed.data.picker.type, 'time');
    assert.strictEqual(ed.data.picker.allowClear, false);
    assert.strictEqual(ed.data.picker.hours.length, 24);
    ed.onPickHour({ currentTarget: { dataset: { value: 14 } } });
    ed.onPickMinute({ currentTarget: { dataset: { value: 30 } } });
    assert.strictEqual(ed.data.picker.preview, '14:30');
    ed.onPickConfirm();
    assert.strictEqual(ed.data.startTime, '14:30');
    assert.strictEqual(ed.data.picker.open, false);
});

ok('编辑器点位时间可快捷设置也可清空', function () {
    const ed = instanceOf(editorConfig);
    ed.onAddPoi();
    ed.onOpenTimePicker({ currentTarget: { dataset: { field: 'poiTime' } } });
    assert.strictEqual(ed.data.picker.allowClear, true);
    ed.onPickQuickTime({ currentTarget: { dataset: { value: '19:00' } } });
    assert.strictEqual(ed.data.form.time, '19:00');
    assert.strictEqual(ed.data.picker.open, false);
    ed.onOpenTimePicker({ currentTarget: { dataset: { field: 'poiTime' } } });
    ed.onPickClear();
    assert.strictEqual(ed.data.form.time, '');
});

ok('编辑器保存方式改成页面内弹层且可覆盖/另存', function () {
    const ed = instanceOf(editorConfig);
    ed.data.fromTripId = 12;
    ed.data.destination = '新疆';
    ed.data.saving = false;
    let committed = null;
    ed.commit = function (plan, mode) { committed = { plan: plan, mode: mode }; };
    ed.setData({ saveChoiceOpen: true });
    ed.onSaveOverwrite();
    assert.strictEqual(ed.data.saveChoiceOpen, false);
    assert.strictEqual(committed.mode, 'overwrite');
    ed.setData({ saveChoiceOpen: true });
    ed.onSaveAsNew();
    assert.strictEqual(committed.mode, 'new');
    assert.strictEqual(committed.plan.startTime, ed.data.startTime);
    ed.setData({ saveChoiceOpen: true });
    ed.onSaveChoiceClose();
    assert.strictEqual(ed.data.saveChoiceOpen, false);
});

ok('登录态记录是否设过密码且同账号保留', function () {
    storage.clear();
    auth.set({ email: 'p@example.com', method: 'password', hasPassword: true });
    assert.strictEqual(auth.hasPassword(), true);
    auth.set({ email: 'p@example.com', method: 'otp' });
    assert.strictEqual(auth.hasPassword(), true, '同账号换登录方式不应丢密码状态');
    auth.set({ email: 'q@example.com', method: 'otp' });
    assert.strictEqual(auth.hasPassword(), false, '换账号应重置');
    auth.markPassword(true);
    assert.strictEqual(auth.hasPassword(), true);
    signIn();
});

ok('验证码账号改密不要求旧密码，直接进邮箱验证码设置', function () {
    auth.set({ email: 'otp@example.com', method: 'otp', hasPassword: false });
    const page = instanceOf(loginConfig);
    page.secure = true;
    page.fromSecurity = true;
    page.setData({ email: 'otp@example.com' });
    page.onLink({ currentTarget: { dataset: { view: 'security' } } });
    assert.strictEqual(page.data.ui.noPassword, true);
    assert.strictEqual(page.data.ui.oldPassword, false);
    apiCalls.length = 0;
    page.submit();
    assert.strictEqual(page.data.view, 'reset', '应跳到邮箱验证码设置密码');
    assert.strictEqual(page.data.ui.emailReadonly, true, '邮箱应锁定为当前账号');
    assert(!apiCalls.some(function (c) { return c.fn === 'changePassword'; }), '不该调用需要旧密码的接口');
    assert.strictEqual(page.data.submitting, false);
    auth.set({ email: 'tester@example.com', name: '测试', method: 'password', hasPassword: true });
});

ok('全站不再有原生 picker / 系统菜单 / 横滑', function () {
    const fsx = require('fs');
    const pathx = require('path');
    const appx = JSON.parse(fsx.readFileSync(pathx.join(ROOT, 'app.json'), 'utf8'));
    const bad = [];
    appx.pages.forEach(function (p) {
        const w = fsx.readFileSync(pathx.join(ROOT, p + '.wxml'), 'utf8');
        const j = fsx.readFileSync(pathx.join(ROOT, p + '.js'), 'utf8');
        if (w.indexOf('<picker') > -1) { bad.push(p + ': picker'); }
        if (w.indexOf('scroll-x') > -1) { bad.push(p + ': 横滑'); }
        if (/\bwx\.(showModal|showActionSheet)\s*\(/.test(j)) { bad.push(p + ': 系统弹层'); }
    });
    assert.strictEqual(bad.length, 0, bad.join(', '));
});

// ---------- 10. 我的：账号 / 偏好摘要 / 条款入口 ----------
const quotaLib = require(path.join(ROOT, 'utils/quota.js'));
const mineConfig = loadPage('pages/mine/mine.js');

ok('我的页展示账号、偏好摘要与收藏数', function () {
    storage.clear();
    auth.set({ email: 'zhang@example.com', name: '阿璋' });
    prefs.writePrefs({ transport: '自驾', budgetLevel: '品质', tags: ['亲子', '摄影出片'] });
    prefs.toggleFav('dali');
    const page = instanceOf(mineConfig);
    page.onShow();
    assert.strictEqual(page.data.userName, '阿璋');
    assert.strictEqual(page.data.initial, '阿');
    assert.strictEqual(page.data.mailMasked, 'z***@example.com');
    assert.strictEqual(page.data.prefsSummary.transport, '自驾');
    assert.strictEqual(page.data.prefsSummary.tagCount, 2);
    assert.strictEqual(page.data.favCount, 1);
});

ok('我的页额度规则只讲用户自己的次数', function () {
    const page = instanceOf(mineConfig);
    page.onQuotaRule();
    const lead = page.data.sheet.lead;
    assert(lead.indexOf('每个账号') > -1, '要以账号为口径说明');
    const text = page.data.sheet.items.map(function (i) { return i.t + i.d; }).join(' ');
    assert(text.indexOf(String(quotaLib.USER_LIMIT)) > -1, '要写账号次数');
    assert(text.indexOf(String(quotaLib.APP_LIMIT)) === -1, '不再暴露全应用总量数字');
    assert(text.indexOf('失败不扣') > -1, '要说明失败退还');
    page.onSheetConfirm();
    assert.strictEqual(page.data.sheet, null);
});

ok('我的页账号与密码入口指向登录页安全视图', function () {
    const page = instanceOf(mineConfig);
    calls.length = 0;
    page.goSecurity();
    assert.strictEqual(calls[0].url, '/pages/login/login?view=security');
});

ok('我的页登录方式说明可点开', function () {
    const page = instanceOf(mineConfig);
    page.onLoginMethod();
    assert.strictEqual(page.data.sheet.title, '两种登录方式');
    assert(page.data.sheet.items.length >= 2);
    page.closeSheet();
    assert.strictEqual(page.data.sheet, null);
});

ok('我的页条款入口与关于弹层', function () {
    storage.clear();
    signIn();
    const page = instanceOf(mineConfig);
    calls.length = 0;
    page.goLegal({ currentTarget: { dataset: { doc: 'privacy' } } });
    assert.strictEqual(calls[0].url, '/pages/legal/legal?doc=privacy');
    page.onAbout();
    assert(page.data.sheet.items.length >= 3);
    page.closeSheet();
    assert.strictEqual(page.data.sheet, null);
});

ok('我的页清除本机缓存需二次确认', function () {
    storage.clear();
    signIn();
    const page = instanceOf(mineConfig);
    page.onClearCache();
    assert.strictEqual(page.data.sheet.tone, 'warn');
    page.onSheetConfirm();
    assert(calls.some(function (c) { return c.api === 'toast' && c.title === '已清除本机缓存'; }));
});

ok('历史页会话失效时可重新登录', function () {
    calls.length = 0;
    const page = instanceOf(historyConfig);
    page.goLogin();
    assert(calls.some(function (c) { return c.api === 'reLaunch' && c.url === '/pages/login/login'; }));
    signIn();
});

// ---------- 10b. 生成失败：超时、诊断信息、额度 ----------
ok('长行程流式生成放宽到 3 分钟超时', function () {
    const fsx = require('fs');
    const appx = JSON.parse(fsx.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
    assert.strictEqual(appx.networkTimeout.request, 180000, '微信默认 60 秒会掐断 5 天行程');
    const { createDiagnosticWx } = require(path.join(ROOT, 'utils/workbuddy-cloud-diagnostics.js'));
    let seen = null;
    const fakeWx = {
        request(options) { seen = options; },
        getStorageSync() { return ''; },
        setStorageSync() {},
        removeStorageSync() {},
    };
    const diag = createDiagnosticWx(fakeWx);
    diag.request({ url: 'https://x/.cloud/llm/chat/completions', method: 'POST', enableChunked: true, data: '{}' });
    assert.strictEqual(seen.timeout, 180000, '流式请求必须带 3 分钟超时');
    diag.request({ url: 'https://x/.cloud/database/rest/trips', method: 'GET', data: '{}' });
    assert.strictEqual(seen.timeout, undefined, '普通请求不改动');
});

ok('失败弹层给真实原因、诊断码与可重试入口', function () {
    storage.clear();
    signIn();
    const page = instanceOf(indexConfig);
    page.onLoad();
    const err = Object.assign(new Error('Network error'), {
        code: 'NETWORK', userMessage: '连接模型服务的网络中断了', canRetry: true,
        rawCode: 'gateway_network_error', model: 'auto', status: 0, requestId: 'abc-123-def',
    });
    let retried = null;
    page.retry = function (form) { retried = form; };
    page.showError(err, { destination: '新疆', days: 5 });
    const sheet = page.data.sheet;
    assert.strictEqual(sheet.kicker, '生成失败');
    assert.strictEqual(sheet.items[0].t, '本次不扣次数', '失败不该再扣账号额度');
    assert(sheet.items[1].d.indexOf('切换网络') > -1, '网络失败要说明超时原因');
    assert.strictEqual(sheet.confirmText, '重试');
    assert.strictEqual(sheet.tone, undefined, '重试按钮不该是警告红');
    page.onSheetConfirm();
    assert.strictEqual(retried.destination, '新疆', '重试必须走 prepare 闸门');
});

ok('额度耗尽错误不出现误导性的重试按钮', function () {
    const page = instanceOf(indexConfig);
    const err = Object.assign(new Error('x'), {
        code: 'QUOTA_EMPTY', userMessage: '应用侧的模型额度暂时用完了',
        canRetry: false, rawCode: 'quota_exhausted',
    });
    page.showError(err, { destination: '新疆' });
    assert.strictEqual(page.data.sheet.confirmText, '知道了');
    assert.strictEqual(page.data.sheet.items[0].t, '本次不扣次数');
});

// ---------- 10b. 额度展示口径与全站视觉约束 ----------
function readProject(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

ok('界面只展示用户自己的额度，不暴露全应用总量', function () {
    const mine = readProject('pages/mine/mine.wxml');
    const home = readProject('pages/index/index.wxml');
    assert(mine.indexOf('全应用') === -1, '我的页不应出现全应用字样');
    assert(home.indexOf('全应用') === -1, '首页不应出现全应用字样');
    assert(mine.indexOf('appRemain') === -1 && home.indexOf('appRemain') === -1, '不应再绑定全应用余量');
    assert(mine.indexOf('qc-note') > -1, '额度卡底部改为个人口径说明');
    assert(readProject('pages/mine/mine.js').indexOf('appRemain') === -1, '我的页不再读取全应用余量');
    assert(readProject('utils/quota.js').indexOf('return view(\'account\')') > -1, '展示态只读账号账本');
});

ok('我的页提供生成模型入口且页面已注册', function () {
    const mine = readProject('pages/mine/mine.wxml');
    assert(mine.indexOf('生成模型') > -1 && mine.indexOf('goModel') > -1);
    assert(readProject('pages/mine/mine.js').indexOf('/pages/model/model') > -1);
    const app = JSON.parse(readProject('app.json'));
    assert(app.pages.indexOf('pages/model/model') > -1);
    assert(app.pages.indexOf('pages/profile/profile') > -1);
    assert(app.pages.indexOf('pages/shared/shared') > -1);
    assert(app.pages.indexOf('pages/checkin/checkin') > -1);
    assert.strictEqual(app.pages.length, 14);
    assert.strictEqual(app.tabBar.list.length, 4);
});

ok('额度弹层彻底不出现全应用 120 次', function () {
    const files = [
        'pages/index/index.js', 'pages/mine/mine.js', 'pages/index/index.wxml',
        'pages/mine/mine.wxml', 'utils/legal.js',
    ];
    files.forEach(function (file) {
        const text = readProject(file);
        assert(text.indexOf('全应用每天') === -1 && text.indexOf('120 次') === -1,
            file + ' 不应出现全应用额度说明');
    });
    const quotaSource = readProject('utils/quota.js');
    assert(quotaSource.indexOf('appLimit:') === -1 && quotaSource.indexOf('appRemain:') === -1,
        '展示态不再返回全应用字段');
    assert(quotaSource.indexOf('const APP_LIMIT') === -1, '已彻底移除全应用闸门常量');
    assert(quotaSource.indexOf('const USER_LIMIT = 5') > -1, '每个账号每天 5 次的开关仍在');
});

ok('个人资料页：点头像可编辑昵称、头像与签名', function () {
    const mine = readProject('pages/mine/mine.wxml');
    assert(mine.indexOf('goProfile') > -1 && mine.indexOf('avatarUrl') > -1, '我的页头像可点');
    const wxml = readProject('pages/profile/profile.wxml');
    assert(wxml.indexOf('onChooseAvatar') > -1);
    assert(wxml.indexOf('onNicknameInput') > -1 && wxml.indexOf('onBioInput') > -1);
    const js = readProject('pages/profile/profile.js');
    assert(js.indexOf('social.saveProfile') > -1 && js.indexOf('media.uploadTemp') > -1);
});

ok('公开分享：发布后所有人可见，转发指向公开详情', function () {
    const resultWxml = readProject('pages/result/result.wxml');
    assert(resultWxml.indexOf('onPrivacyChange') > -1 && resultWxml.indexOf('onPrivacySave') > -1);
    const resultJs = readProject('pages/result/result.js');
    assert(resultJs.indexOf('social.publishTrip') > -1 && resultJs.indexOf('social.unpublishTrip') > -1);
    assert(resultJs.indexOf('/pages/shared/shared?id=') > -1, '转发路径指向公开详情');
    const discover = readProject('pages/discover/discover.js');
    assert(discover.indexOf('social.listPublic') > -1 && discover.indexOf('openShared') > -1);
    const shared = readProject('pages/shared/shared.js');
    assert(shared.indexOf('social.getPublic') > -1 && shared.indexOf('social.listCheckins') > -1);
    const socialJs = readProject('utils/social.js');
    assert(socialJs.indexOf('is_public') > -1 && socialJs.indexOf('profiles') > -1);
});

ok('旅行打卡：逐节点照片视频与四类文字都能保存', function () {
    const wxml = readProject('pages/checkin/checkin.wxml');
    ['onRateTap', 'onAddMedia', 'onCommentInput', 'onNotesInput', 'onPitfallsInput', 'onSave'].forEach(function (h) {
        assert(wxml.indexOf(h) > -1, '打卡页缺少 ' + h);
    });
    const js = readProject('pages/checkin/checkin.js');
    assert(js.indexOf('media.uploadTemp') > -1 && js.indexOf('social.saveCheckin') > -1);
    assert(readProject('pages/result/result.wxml').indexOf('onCheckinTap') > -1, '每个点位都有打卡入口');
    const shared = readProject('pages/shared/shared.wxml');
    assert(shared.indexOf('避坑提醒') > -1 && shared.indexOf('注意事项') > -1);
});

ok('模型设置默认自动，用户不必选择具体模型', function () {
    const wxml = readProject('pages/model/model.wxml');
    assert(wxml.indexOf('应用内置模型 · 自动') > -1);
    assert(wxml.indexOf('对接我自己的模型 API') > -1);
    assert(wxml.indexOf('baseUrl') > -1 && wxml.indexOf('apiKey') > -1 && wxml.indexOf('modelId') > -1);
    assert(wxml.indexOf('指定模型') === -1 && wxml.indexOf('自定义模型 ID') === -1, '不再让用户挑具体模型');
    const index = readProject('pages/index/index.js');
    assert(index.indexOf("mode: 'auto'") > -1 && index.indexOf('customApi') > -1);
    assert(readProject('utils/planner.js').indexOf("require('./custom-llm')") > -1);
});

ok('转发链接未登录时记住目标，登录后回跳到那份行程', function () {
    const gateLib = require(path.join(ROOT, 'utils/gate.js'));
    gateLib.takeRedirect();
    gateLib.remember('/pages/shared/shared?id=42');
    assert.strictEqual(gateLib.takeRedirect(), '/pages/shared/shared?id=42');
    assert.strictEqual(gateLib.takeRedirect(), '', '回跳只生效一次');
    calls.length = 0;
    gateLib.goAfterLogin();
    assert(calls.some(function (c) { return c.api === 'switchTab' && c.url === '/pages/index/index'; }));
    gateLib.remember('/pages/shared/shared?id=42');
    calls.length = 0;
    gateLib.goAfterLogin();
    assert(calls.some(function (c) { return c.api === 'reLaunch' && c.url === '/pages/shared/shared?id=42'; }));
    assert(readProject('pages/shared/shared.js').indexOf('gate.remember') > -1);
    assert(readProject('pages/login/login.js').indexOf('gate.goAfterLogin') > -1);
});

ok('历史行程仍只列自己的行程，预填天数与输入一致', function () {
    const tripJs = readProject('utils/trip-service.js');
    assert(tripJs.indexOf(".eq('owner_id', uid)") > -1, '公开读策略放开后必须按账号过滤');
    const indexJs = readProject('pages/index/index.js');
    assert(indexJs.indexOf('patch.daysText = String(pre.days)') > -1, '目的地预填天数要同步到输入框');
    assert(readProject('pages/index/index.wxss').indexOf('.stepper') === -1);
    assert(readProject('pages/editor/editor.wxss').indexOf('.meta-step') === -1);
    const app = JSON.parse(readProject('app.json'));
    app.pages.forEach(function (page) {
        const wxml = readProject(page + '.wxml');
        assert(wxml.indexOf('全应用') === -1, page + ' 不应出现全应用字样');
        assert(wxml.indexOf('scroll-x') === -1, page + ' 不应横滑');
    });
});

ok('隐私声明与条款同步新增的资料、分享、打卡与自有 API', function () {
    const legal = readProject('utils/legal.js');
    ['公开', '打卡', '头像', '自有模型 API', '相册/相机'].forEach(function (word) {
        assert(legal.indexOf(word) > -1, '条款缺少 ' + word);
    });
    const privacy = JSON.parse(readProject('.wbapp_ZA2prF2W0IBCrsHg1CSL7v.privacy.json'));
    const keys = privacy.map(function (item) { return Object.keys(item)[0]; });
    assert(keys.indexOf('Album') > -1 && keys.indexOf('Camera') > -1, '隐私清单补充相册与相机');
});

ok('全站视觉：单一色板、无渐变光晕、导航配色一致', function () {
    const app = JSON.parse(readProject('app.json'));
    assert.strictEqual(app.tabBar.selectedColor, '#1b4b63');
    assert.strictEqual(app.window.backgroundColor, '#f6f6f3');
    const global = readProject('app.wxss');
    assert(global.indexOf('--brand: #1b4b63') > -1, '主色令牌');
    assert(global.indexOf('--accent:') > -1 && global.indexOf('--brand-soft:') > -1, '辅助色令牌');
    const gradients = ['linear-gradient', 'conic-gradient', 'radial-gradient'];
    gradients.forEach(function (k) {
        assert(global.indexOf(k) === -1, '全局样式不应再有渐变 ' + k);
    });
    app.pages.forEach(function (p) {
        const wxss = readProject(p + '.wxss');
        const wxml = readProject(p + '.wxml');
        gradients.forEach(function (k) {
            assert(wxss.indexOf(k) === -1, p + ' 仍有渐变 ' + k);
        });
        assert(wxml.indexOf('class="hero-glow"') === -1 && wxml.indexOf('class="head-glow"') === -1,
            p + ' 仍有光晕装饰层');
        assert(wxml.indexOf('scroll-x') === -1, p + ' 不应横滑');
    });
});

// ---------- 11. 额度：账号口径 + 服务侧闸门 ----------
(async function () {
    const quota = quotaLib;
    const names = [];
    try {
        storage.clear();
        auth.clear();
        for (const test of asyncLoginTests) {
            try {
                await test.fn();
                names.push(test.name);
            } catch (error) {
                console.log('FAIL ' + test.name + ' :: ' + error.message);
                process.exitCode = 1;
            }
        }
        storage.clear();
        auth.clear();
        const st = await quota.status();
        assert.strictEqual(st.limit, 5, '每个账号每天 5 次');
        assert.strictEqual(st.remain, 5);
        assert.strictEqual(st.appLimit, undefined, '展示态不暴露全应用总量');
        assert.strictEqual(st.appRemain, undefined, '展示态不暴露全应用余量');
        assert.strictEqual(quota.APP_LIMIT, undefined, '已彻底移除全应用闸门常量');

        const verdict = await quota.check();
        assert.strictEqual(verdict.ok, true);

        const after = await quota.consume();
        assert.strictEqual(after.used, 1, '记账后已用 +1');
        assert.strictEqual(after.remain, 4);

        const refunded = await quota.refund();
        assert.strictEqual(refunded.used, 0, '退还后已用 -1');
        names.push('额度两层口径与本机兜底记账退还');

        // 退出登录：二次确认后清账号并回登录页
        storage.clear();
        signIn();
        calls.length = 0;
        const minePage = instanceOf(mineConfig);
        minePage.onSignOut();
        assert.strictEqual(minePage.data.sheet.tone, 'warn', '退出前要确认');
        minePage.onSheetConfirm();
        await new Promise(function (resolve) { setTimeout(resolve, 10); });
        assert.strictEqual(auth.isLoggedIn(), false, '退出后应清掉本机登录态');
        assert(calls.some(function (c) { return c.api === 'reLaunch' && c.url === '/pages/login/login'; }));
        names.push('退出登录清账号并回登录页');

        // 生成失败：退账号额度 + 解除冷却，但保留全应用调用计数
        const quotaMod2 = require(path.join(ROOT, 'utils/quota.js'));
        const guardMod = require(path.join(ROOT, 'utils/guard.js'));
        storage.clear();
        auth.clear();
        const used = await quotaMod2.consume();
        assert.strictEqual(used.used, 1, '记账后已用 1 次');
        assert(guardMod.status().cooling > 0, '记账后应有 20 秒冷却');
        const back = await quotaMod2.refundUser();
        assert.strictEqual(back.used, 0, '失败要退还账号额度');
        assert.strictEqual(guardMod.status().cooling, 0, '冷却解除才能立刻重试');
        const again = await quotaMod2.check();
        assert.strictEqual(again.ok, true, '失败后应能直接重试');
        names.push('生成失败退还账号额度并解除冷却');

        // 网关超时错误映射 + 首字未出自动换模型重试
        const fsx = require('fs');
        const vm = require('vm');
        const src = fsx.readFileSync(path.join(ROOT, 'utils/planner.js'), 'utf8');
        const modelList = async () => [
            { id: 'auto', enabled: true },
            { id: 'fast-model', enabled: true },
            { id: 'kling-video-v3', enabled: true },
        ];
        const goodPlan = {
            title: '测试行程', summary: '测试', highlights: [], totalBudget: '¥100',
            days: [{ city: '北京', title: '第一天', sub: '城市walk', distance: '5 km', budget: '¥100',
                pois: [{ time: '09:00', name: '故宫', category: 'sight', desc: '看点', duration: '2 小时', price: '¥60', night: false, lat: 39.9, lng: 116.4 }] }],
        };
        function plannerWith(create) {
            const cloudStub = { cloud: { llm: { models: { list: modelList }, chat: { completions: { create: create } } } } };
            const box = {
                module: { exports: {} },
                require: function (name) { return name === './cloud' ? cloudStub : require(name); },
                console, Date, Number, String, Array, JSON, Math, Error, Object, Promise, setTimeout, RegExp,
            };
            vm.runInNewContext(src, box);
            return box.module.exports;
        }
        function networkError() {
            const e = new Error('Network error: timeout');
            e.error = { code: 'gateway_network_error' };
            e.requestId = 'req-1';
            throw e;
        }
        const attempts = [];
        const switching = plannerWith(function (payload) {
            attempts.push(payload.model);
            assert.strictEqual(payload.stream, true);
            assert(payload.max_tokens > 0, '应按天数限制输出长度');
            if (attempts.length === 1) {
                networkError();
            }
            return (async function* () {
                yield { choices: [{ delta: { content: JSON.stringify(goodPlan) }, finish_reason: 'stop' }] };
            })();
        });
        const switched = await switching.generatePlan({ destination: '北京', days: 1, startDate: '2026-12-01' }, null, {});
        assert.strictEqual(attempts.length, 2, '首字未出应自动换模型重试一次');
        assert.strictEqual(attempts[0], 'auto');
        assert.strictEqual(attempts[1], 'fast-model');
        assert.strictEqual(switched.plan.days.length, 1);
        names.push('网关瞬时故障自动换模型重试');

        const alwaysBad = plannerWith(function () { networkError(); });
        let mapped = null;
        try {
            await alwaysBad.generatePlan({ destination: '北京', days: 1, startDate: '2026-12-01' }, null, {});
        } catch (error) {
            mapped = error;
        }
        assert(mapped, '连续失败应抛出错误');
        assert.strictEqual(mapped.code, 'NETWORK', 'gateway_network_error 应翻译成网络/超时');
        assert.strictEqual(mapped.rawCode, 'gateway_network_error');
        assert.strictEqual(mapped.requestId, 'req-1');
        assert.strictEqual(mapped.canRetry, true);
        assert.strictEqual(mapped.gotContent, false);
        names.push('网关超时错误保留原始诊断码并允许重试');

        // 额度检查抛异常时，prepare 必须解除准备态，页面不能锁死
        const quotaMod = require(path.join(ROOT, 'utils/quota.js'));
        const origCheck = quotaMod.check;
        quotaMod.check = async function () { throw new Error('boom'); };
        const idxPage = instanceOf(indexConfig);
        idxPage.data.destination = '新疆';
        await idxPage.prepare(idxPage.collectForm());
        assert.strictEqual(idxPage.data.preparing, false, '异常后准备态必须复位');
        assert.strictEqual(idxPage.data.generating, false);
        quotaMod.check = origCheck;
        names.push('首页额度检查异常不会锁死页面');

        // 历史页确认删除：页面是解构引入 removeTrip，需在模块加载前替换 exports
        const tsPath = require.resolve(path.join(ROOT, 'utils/trip-service.js'));
        const tsMod = require.cache[tsPath];
        const origExports = tsMod.exports;
        let removedId = null;
        tsMod.exports = Object.assign({}, origExports, {
            getSession: async function () { return { user: { email: 'tester@example.com' } }; },
            listTrips: async function () { return { data: [], error: null }; },
            removeTrip: async function (id) { removedId = id; return { data: true, error: null }; },
        });
        const mockedHistory = loadPage('pages/history/history.js');
        tsMod.exports = origExports;
        const hPage = instanceOf(mockedHistory);
        hPage.onDeleteTap({ currentTarget: { dataset: { id: 9, title: '待删行程' } } });
        await hPage.confirmDelete();
        assert.strictEqual(removedId, 9, '应调用云端删除');
        assert.strictEqual(hPage.data.deleteSheet, null);
        assert.strictEqual(hPage.data.deleting, false);
        names.push('历史行程确认删除走云端并复位弹层');
    } catch (error) {
        console.log('FAIL 额度两层口径与本机兜底记账退还 :: ' + error.message);
        process.exitCode = 1;
    }

    // ---------- 12. 生成模型：设置读写、模板风格、候选链与回退 ----------
    signIn();
    const modelTests = [];
    function modelOk(name, fn) { modelTests.push({ name: name, fn: fn }); }
    const ms = require(path.join(ROOT, 'utils/model-settings.js'));

    modelOk('模型设置默认自动、自有 API 开关与地址校验', function () {
        const d = ms.reset();
        assert.strictEqual(d.useCustom, false, '默认走应用内置模型');
        assert.strictEqual(d.style, 'balanced');
        assert.strictEqual(ms.label(), '应用模型 · 自动');
        assert.strictEqual(ms.customConfig(), null, '默认不启用自有 API');
        assert.strictEqual(ms.validateBaseUrl('https://api.example.com/v1'), true);
        assert.strictEqual(ms.validateBaseUrl('http://api.example.com/v1'), false, '必须 https');
        assert.strictEqual(ms.validateBaseUrl('not a url'), false);
        assert.strictEqual(ms.validateId('deepseek-chat'), true);
        assert.strictEqual(ms.validateId('a b'), false);
        assert.strictEqual(ms.validateId('x'), false);
        ms.save({ useCustom: true, baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', modelId: 'my-model' });
        assert.strictEqual(ms.ready(), true);
        assert.strictEqual(ms.customConfig().enabled, true);
        assert(ms.label().indexOf('自有 API') > -1);
        ms.save({ apiKey: '' });
        assert.strictEqual(ms.customConfig(), null, '配置不全时自动回落到应用模型');
        ms.reset();
    });

    modelOk('模板风格只改附加要求与温度', function () {
        assert(ms.styleHint('compact').join('').indexOf('精简节奏') > -1);
        assert(ms.styleHint('detailed').join('').indexOf('详尽节奏') > -1);
        assert.deepStrictEqual(ms.styleHint('balanced'), []);
        assert(ms.temperature('compact') < ms.temperature('detailed'));
        assert.strictEqual(ms.styleName('detailed'), '详尽');
        assert.strictEqual(ms.styles().length, 3);
    });

    modelOk('自有 API 通道复用内置模板且错误可诊断', async function () {
        const custom = require(path.join(ROOT, 'utils/custom-llm.js'));
        assert.strictEqual(custom.validateBaseUrl('https://a.example.com/v1'), true);
        assert.strictEqual(custom.normalizeEndpoint('https://a.example.com/v1'),
            'https://a.example.com/v1/chat/completions');
        assert.strictEqual(custom.normalizeEndpoint('https://a.example.com/v1/chat/completions'),
            'https://a.example.com/v1/chat/completions');
        const source = readProject('utils/custom-llm.js');
        assert(source.indexOf('deps.buildUserPrompt') > -1 && source.indexOf('deps.normalizePlan') > -1,
            '自有 API 仍使用应用内置模板与归一化');
    });

    const GOOD_PLAN = JSON.stringify({
        title: '北京一日', summary: '轻松走走', highlights: ['故宫'], totalBudget: '¥300/人',
        days: [{
            city: '北京', title: '城内', sub: '慢慢走', distance: '5 km', budget: '¥300/人',
            pois: [{
                time: '09:00', name: '故宫', category: 'sight', desc: '看点',
                duration: '2 小时', price: '¥60', night: false, lat: 39.916, lng: 116.397,
            }],
        }],
    });
    const CATALOG = [
        { id: 'auto' }, { id: 'fast-model' }, { id: 'deepseek-v4.1-flash' },
        { id: 'image-gen' }, { id: 'tts-1' },
    ];

    function loadPlanner(badModel) {
        const src = readProject('utils/planner.js')
            + '\nmodule.exports.pickModels = pickModels; module.exports.buildUserPrompt = buildUserPrompt;';
        const calls = [];
        const cloudStub = {
            cloud: {
                llm: {
                    models: { list: async function () { return CATALOG; } },
                    chat: {
                        completions: {
                            create: function (payload) {
                                calls.push(payload);
                                return (async function* () {
                                    if (badModel && payload.model === badModel) {
                                        throw { error: { code: 'gateway_network_error' }, message: 'net', status: 502 };
                                    }
                                    yield { choices: [{ delta: { content: GOOD_PLAN } }] };
                                    yield { choices: [{ delta: {}, finish_reason: 'stop' }] };
                                    yield { usage: { total_tokens: 100, credit: 1 } };
                                })();
                            },
                        },
                    },
                },
            },
        };
        const box = {
            module: { exports: {} },
            require: function (n) { return n === './cloud' ? cloudStub : require(n); },
            console: console, Date: Date, Number: Number, String: String, Array: Array,
            JSON: JSON, Math: Math, Error: Error, Object: Object, Promise: Promise,
            setTimeout: setTimeout, RegExp: RegExp,
        };
        vm.runInNewContext(src, box);
        return { planner: box.module.exports, calls: calls };
    }

    modelOk('自动模式给出有序候选链并过滤非文本模型', async function () {
        const m = await loadPlanner().planner.pickModels(null);
        assert.deepStrictEqual(Array.from(m), ['auto', 'fast-model']);
    });

    modelOk('指定 / 自定义模型排在首位，回退开关生效', async function () {
        const pinned = await loadPlanner().planner.pickModels({
            mode: 'pinned', pinned: 'deepseek-v4.1-flash', fallback: true,
        });
        assert.strictEqual(pinned[0], 'deepseek-v4.1-flash');
        const chain = Array.from(await loadPlanner().planner.pickModels({
            mode: 'custom', customId: 'my-own-model', fallback: true,
        }));
        assert.strictEqual(chain[0], 'my-own-model');
        assert(chain.length >= 2, '应保留自动回退候选');
        const only = Array.from(await loadPlanner().planner.pickModels({
            mode: 'custom', customId: 'my-own-model', fallback: false,
        }));
        assert.deepStrictEqual(only, ['my-own-model']);
    });

    modelOk('换模型不改模板：风格与温度透传到提示词', async function () {
        const ctx = loadPlanner();
        const pref = {
            mode: 'pinned', pinned: 'fast-model', fallback: true,
            styleLines: ms.styleHint('compact'), temperature: ms.temperature('compact'),
        };
        const r = await ctx.planner.generatePlan(
            { destination: '北京', days: 1, people: 2, startDate: '2026-12-01' },
            null, { modelPref: pref }
        );
        assert.strictEqual(ctx.calls[0].model, 'fast-model');
        assert(ctx.calls[0].messages[1].content.indexOf('精简节奏') > -1, '附加要求应进入模板');
        assert(ctx.calls[0].messages[1].content.indexOf('输出 JSON 必须严格符合') > -1, '内置模板结构保留');
        assert.strictEqual(ctx.calls[0].temperature, 0.7);
        assert.strictEqual(r.plan.dayCount, 1);
    });

    modelOk('自定义模型不被网关接受时自动回退并成功产出', async function () {
        const ctx = loadPlanner('my-own-model');
        const pref = {
            mode: 'custom', customId: 'my-own-model', fallback: true,
            styleLines: [], temperature: 0.75,
        };
        const r = await ctx.planner.generatePlan(
            { destination: '北京', days: 1, people: 2, startDate: '2026-12-01' },
            null, { modelPref: pref }
        );
        assert.strictEqual(ctx.calls[0].model, 'my-own-model', '先试用户自己的模型');
        assert(ctx.calls.length >= 2, '失败后应换下一个候选');
        assert.strictEqual(r.plan.dayCount, 1, '回退后仍要产出行程');
    });

    modelOk('生成模型页：默认自动，可切换到自有 API 并保存配置', function () {
        ms.reset();
        const page = instanceOf(loadPage('pages/model/model.js'));
        page.onLoad();
        assert.strictEqual(page.data.useCustom, false);
        assert.strictEqual(page.data.currentLabel, '应用模型 · 自动');
        page.onSourceTap({ currentTarget: { dataset: { source: 'custom' } } });
        assert.strictEqual(page.data.useCustom, true);
        page.onBaseInput({ detail: { value: 'https://api.example.com/v1' } });
        page.onKeyInput({ detail: { value: 'sk-test' } });
        page.onModelInput({ detail: { value: 'my-model' } });
        page.onBaseBlur();
        page.onKeyBlur();
        page.onModelBlur();
        assert.strictEqual(ms.read().baseUrl, 'https://api.example.com/v1');
        assert.strictEqual(ms.read().apiKey, 'sk-test');
        assert.strictEqual(ms.ready(), true);
        assert.strictEqual(page.data.effective, true);
        page.onToggleKey();
        assert.strictEqual(page.data.showKey, true);
        page.onStyleTap({ currentTarget: { dataset: { key: 'detailed' } } });
        assert.strictEqual(ms.read().style, 'detailed');
        page.onBaseInput({ detail: { value: 'http://bad' } });
        page.onBaseBlur();
        assert.strictEqual(page.validate(), false);
        assert(page.data.urlError.length > 0, '非法地址要给提示');
        page.onSourceTap({ currentTarget: { dataset: { source: 'builtin' } } });
        assert.strictEqual(ms.read().useCustom, false);
        ms.reset();
    });

    modelOk('首页在自有 API 模式下跳过账号额度闸门', function () {
        ms.reset();
        const page = instanceOf(indexConfig);
        const gen = page.syncModelMode();
        assert.strictEqual(gen.customApi, null);
        assert.strictEqual(page.data.ownModel, false);
        ms.save({ useCustom: true, baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', modelId: 'my-model' });
        const gen2 = page.syncModelMode();
        assert.strictEqual(gen2.customApi.enabled, true);
        assert.strictEqual(page.data.ownModel, true);
        ms.reset();
    });

    for (const t of modelTests) {
        try {
            await t.fn();
            names.push(t.name);
        } catch (error) {
            console.log('FAIL ' + t.name + ' :: ' + error.message + '\n' + (error.stack || ''));
            process.exitCode = 1;
        }
    }

    signIn();
    names.forEach(function (name) { passed.push(name); });
    console.log('PASS ' + passed.length + ' 项');
    passed.forEach(function (name) { console.log('  ✓ ' + name); });
})();
