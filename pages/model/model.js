// 生成模型设置：默认「应用内置模型 · 自动选择」，用户不需要挑具体模型。
// 已购买大模型 API 的用户可以打开「对接自有 API」，填自己的地址、密钥与模型 ID；
// 无论用哪个来源，行程模板、字段结构、地图打点都由 utils/planner.js 统一提供。
const settings = require('../../utils/model-settings');
const customLlm = require('../../utils/custom-llm');
const gate = require('../../utils/gate');

Page({
    data: {
        useCustom: false,
        baseUrl: '',
        apiKey: '',
        modelId: '',
        showKey: false,
        style: 'balanced',
        styleRows: [],
        currentLabel: '',
        sourceDesc: '',
        effective: false,
        urlError: '',
        keyError: '',
        modelError: '',
        testing: false,
        testText: '',
        testOk: false,
        sheet: null,
    },

    onLoad() {
        if (!gate.ensure()) {
            return;
        }
        this.applyState(settings.read());
    },

    onUnload() {
        // 填完直接点返回也要留住配置；这里只写存储，不再触发页面渲染
        settings.save({
            baseUrl: this.data.baseUrl,
            apiKey: this.data.apiKey,
            modelId: this.data.modelId,
        });
    },

    applyState(s) {
        this.setData({
            useCustom: s.useCustom,
            baseUrl: s.baseUrl,
            apiKey: s.apiKey,
            modelId: s.modelId,
            style: s.style,
            styleRows: settings.styles().map(function (item) {
                return Object.assign({}, item, { on: item.key === s.style });
            }),
            currentLabel: settings.label(s),
            sourceDesc: settings.sourceText(s),
            effective: settings.ready(s),
            urlError: '',
            keyError: '',
            modelError: '',
            testText: '',
        });
    },

    commit(patch) {
        this.applyState(settings.save(patch || {}));
    },

    // ---------- 来源 ----------
    onSourceTap(event) {
        const source = event.currentTarget.dataset.source;
        if (source !== 'builtin' && source !== 'custom') {
            return;
        }
        this.commit({ useCustom: source === 'custom' });
    },

    // ---------- 自有 API 配置 ----------
    // 每输入一次就写入本机存储（不重新渲染，避免把其它还没失焦的字段回滚）。
    // 三个字段的失焦顺序是不确定的，必须各自独立持久化。
    onBaseInput(event) {
        const value = event.detail.value;
        settings.save({ baseUrl: value });
        this.setData({ baseUrl: value, urlError: '', testText: '' });
    },

    onBaseBlur() {
        this.syncStatus();
    },

    onKeyInput(event) {
        const value = event.detail.value;
        settings.save({ apiKey: value });
        this.setData({ apiKey: value, keyError: '', testText: '' });
    },

    onKeyBlur() {
        this.syncStatus();
    },

    onModelInput(event) {
        const value = event.detail.value;
        settings.save({ modelId: value });
        this.setData({ modelId: value, modelError: '', testText: '' });
    },

    onModelBlur() {
        this.syncStatus();
    },

    syncStatus() {
        const s = settings.read();
        this.setData({
            currentLabel: settings.label(s),
            sourceDesc: settings.sourceText(s),
            effective: settings.ready(s),
        });
    },

    onToggleKey() {
        this.setData({ showKey: !this.data.showKey });
    },

    validate() {
        const urlOk = settings.validateBaseUrl(this.data.baseUrl);
        const keyOk = String(this.data.apiKey || '').trim().length > 0;
        const modelOk = settings.validateId(this.data.modelId);
        this.setData({
            urlError: urlOk ? '' : '请填 https 开头的服务地址，例如 https://api.example.com/v1',
            keyError: keyOk ? '' : '请填你自己的 API Key',
            modelError: modelOk ? '' : '模型 ID 只能含字母、数字、点、下划线、连字符、冒号、斜杠',
        });
        return urlOk && keyOk && modelOk;
    },

    async onTest() {
        if (this.data.testing) {
            return;
        }
        if (!this.validate()) {
            this.setData({ testText: '先把三项配置填完整再测试', testOk: false });
            return;
        }
        this.commit({});
        this.setData({ testing: true, testText: '正在连接你自己的模型…', testOk: false });
        const result = await customLlm.ping({
            baseUrl: this.data.baseUrl,
            apiKey: this.data.apiKey,
            modelId: this.data.modelId,
        });
        this.setData({
            testing: false,
            testOk: result.ok,
            testText: result.ok
                ? '可用 · ' + result.text + '。生成时会优先使用这个接口。'
                : '不可用 · ' + result.text + '。请检查密钥、模型 ID 与小程序后台的 request 合法域名。',
        });
    },

    // ---------- 模板风格 ----------
    onStyleTap(event) {
        const key = event.currentTarget.dataset.key;
        if (!key) {
            return;
        }
        this.commit({ style: key });
    },

    // ---------- 恢复默认 ----------
    onReset() {
        const self = this;
        this.openSheet({
            kicker: '生成模型',
            title: '恢复默认设置？',
            lead: '回到应用内置模型自动选择 + 标准模板；已填的自有 API 配置会一并清除。',
            items: [
                { t: '默认自动选择模型', d: '不需要用户指定具体模型，失败时自动换可用模型重试。' },
                { t: '标准模板', d: '每天 4-5 个点位，节奏均衡；已保存的行程不受影响。' },
            ],
            cancelText: '先不改',
            confirmText: '恢复默认',
        }, function () {
            self.applyState(settings.reset());
            self.setData({ showKey: false, testText: '' });
        });
    },

    // ---------- 弹层 ----------
    openSheet(sheet, onConfirm) {
        this.sheetConfirm = onConfirm || null;
        this.setData({ sheet: sheet });
    },

    closeSheet() {
        this.sheetConfirm = null;
        this.setData({ sheet: null });
    },

    onSheetConfirm() {
        const confirm = this.sheetConfirm;
        this.sheetConfirm = null;
        this.setData({ sheet: null });
        if (confirm) {
            confirm();
        }
    },

    noop() {},
});
