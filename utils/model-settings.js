// 生成模型设置。
// 默认（也是绝大多数用户用的）：应用自己的模型网关自动选择模型，用户无需指定任何模型。
// 可选：已购买大模型 API 的用户填入自己的 Base URL / API Key / 模型 ID，
//       由 utils/custom-llm.js 走自己的接口，行程模板、字段结构、地图打点仍沿用应用内置的一套。
// 用户不需要、也不会在界面里挑「具体用哪个模型」。
const KEY = 'model_settings_v2';

const STYLES = [
    { key: 'balanced', name: '标准', note: '每天 4-5 个点位，节奏均衡' },
    { key: 'compact', name: '精简', note: '每天 3-4 个点位，少赶路，生成更快' },
    { key: 'detailed', name: '详尽', note: '描述更细，会多花一些生成时间' },
];

const DEFAULTS = {
    useCustom: false,  // 是否启用自有模型 API
    baseUrl: '',       // OpenAI 兼容服务地址，例如 https://api.example.com/v1
    apiKey: '',        // 只存本机的用户自有密钥
    modelId: '',       // 自有服务上的模型 ID
    style: 'balanced', // 内置模板的风格变体
};

function trim(value, max) {
    return String(value === undefined || value === null ? '' : value).trim().slice(0, max);
}

function sanitize(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const style = STYLES.some(function (item) { return item.key === source.style; })
        ? source.style : DEFAULTS.style;
    return {
        useCustom: source.useCustom === true,
        baseUrl: trim(source.baseUrl, 200),
        apiKey: trim(source.apiKey, 200),
        modelId: trim(source.modelId, 80),
        style: style,
    };
}

function read() {
    let stored = null;
    try {
        stored = wx.getStorageSync(KEY);
    } catch (error) {
        stored = null;
    }
    return sanitize(stored);
}

function save(patch) {
    const next = sanitize(Object.assign({}, read(), patch || {}));
    try {
        wx.setStorageSync(KEY, next);
    } catch (error) {
        // 存储失败时仍返回内存里的值，不让设置页卡住
    }
    return next;
}

function reset() {
    try {
        wx.removeStorageSync(KEY);
        // 旧版本（可以手选模型 ID）的设置不再迁移，避免残留数据干扰默认自动
        wx.removeStorageSync('model_settings_v1');
    } catch (error) {
        // ignore
    }
    return sanitize(DEFAULTS);
}

// 地址必须是 https（小程序 request 合法域名要求），不接受协议外的空白与奇怪字符
function validateBaseUrl(value) {
    const custom = require('./custom-llm');
    return custom.validateBaseUrl(value);
}

// 模型 ID 允许字母、数字、点、下划线、连字符、冒号、斜杠、@；不允许空白与控制字符
function validateId(value) {
    const text = String(value || '').trim();
    if (text.length < 2 || text.length > 80) {
        return false;
    }
    return /^[A-Za-z0-9._:/@-]+$/.test(text);
}

function ready(setting) {
    const s = sanitize(setting || read());
    return !!(s.useCustom && validateBaseUrl(s.baseUrl) && s.apiKey && validateId(s.modelId));
}

// 生成时交给 planner 的自有 API 配置；未启用时返回 null
function customConfig(setting) {
    const s = sanitize(setting || read());
    if (!ready(s)) {
        return null;
    }
    return {
        enabled: true,
        baseUrl: s.baseUrl,
        apiKey: s.apiKey,
        modelId: s.modelId,
    };
}

function label(setting) {
    const s = sanitize(setting || read());
    if (ready(s)) {
        return '自有 API · ' + s.modelId;
    }
    return '应用模型 · 自动';
}

function sourceText(setting) {
    const s = sanitize(setting || read());
    return ready(s) ? '使用你自己的大模型 API，费用由你的密钥承担' : '使用应用内置模型，自动选择，无需设置';
}

function styles() {
    return STYLES.map(function (item) { return Object.assign({}, item); });
}

// 生成时追加到内置模板的硬性要求，模板结构本身不变
function styleHint(style) {
    if (style === 'compact') {
        return ['10. 采用精简节奏：每天 3-4 个点位，desc 控制在 20-30 字，优先同一片区少赶路。'];
    }
    if (style === 'detailed') {
        return ['10. 采用详尽节奏：每天 5-6 个点位，desc 写到 40-55 字，并在 sub 里写清相邻点位之间的交通衔接与耗时。'];
    }
    return [];
}

function temperature(style) {
    if (style === 'compact') {
        return 0.7;
    }
    if (style === 'detailed') {
        return 0.8;
    }
    return 0.75;
}

function styleName(style) {
    const found = STYLES.filter(function (item) { return item.key === style; })[0];
    return found ? found.name : '标准';
}

module.exports = {
    KEY: KEY,
    DEFAULTS: DEFAULTS,
    read: read,
    save: save,
    reset: reset,
    validateId: validateId,
    validateBaseUrl: validateBaseUrl,
    ready: ready,
    customConfig: customConfig,
    label: label,
    sourceText: sourceText,
    styles: styles,
    styleHint: styleHint,
    temperature: temperature,
    styleName: styleName,
};
