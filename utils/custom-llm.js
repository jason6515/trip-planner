// 自有模型 API 通道：给已经购买大模型 API 的用户，用他们自己的 Key 生成行程。
// 不配置时应用走内置模型网关自动选择，用户不需要、也不会看到「选哪个模型」。
// 这里仍然使用应用内置的那套 SYSTEM_PROMPT / JSON 结构 / 点位归一化，
// 只把「谁来计算」换成用户自己的接口，所以换模型不会换掉行程模板。
//
// 前提（界面里也如实写明）：
//   1) 接口需兼容 OpenAI /chat/completions；
//   2) 小程序后台要把该域名加入 request 合法域名；开发/体验版可关闭域名校验；
//   3) API Key 只存在本机，属于用户自己的凭据，请填只用于本小程序的密钥。

function normalizeEndpoint(raw) {
    let url = String(raw || '').trim().replace(/\/+$/, '');
    if (!url) {
        return '';
    }
    if (/\/chat\/completions$/i.test(url)) {
        return url;
    }
    return url + '/chat/completions';
}

function validateBaseUrl(raw) {
    const url = String(raw || '').trim();
    if (url.length < 10 || url.length > 200) {
        return false;
    }
    if (!/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?(\/[^\s]*)?$/.test(url)) {
        return false;
    }
    return true;
}

function apiMessage(data) {
    if (!data) {
        return '';
    }
    if (typeof data === 'string') {
        return data.slice(0, 160);
    }
    const err = data.error || data;
    const text = (err && (err.message || err.msg)) || data.message || '';
    return String(text).slice(0, 160);
}

function post(endpoint, apiKey, payload) {
    return new Promise(function (resolve, reject) {
        if (typeof wx === 'undefined' || typeof wx.request !== 'function') {
            reject(new Error('当前环境不支持网络请求'));
            return;
        }
        wx.request({
            url: endpoint,
            method: 'POST',
            timeout: 180000,
            header: {
                'content-type': 'application/json',
                authorization: 'Bearer ' + apiKey,
            },
            data: payload,
            success: resolve,
            fail: reject,
        });
    });
}

function pickContent(data) {
    const choice = data && Array.isArray(data.choices) && data.choices[0];
    let text = choice && choice.message && choice.message.content;
    if (Array.isArray(text)) {
        text = text.map(function (part) { return part && part.text ? part.text : ''; }).join('');
    }
    return typeof text === 'string' ? text : '';
}

async function callOnce(form, setting, deps, withJsonMode) {
    const endpoint = normalizeEndpoint(setting.baseUrl);
    const payload = {
        model: String(setting.modelId || '').trim(),
        messages: [
            { role: 'system', content: deps.systemPrompt },
            { role: 'user', content: deps.buildUserPrompt(form, deps.styleLines) },
        ],
        stream: false,
        temperature: Number(deps.temperature) > 0 ? Number(deps.temperature) : 0.75,
        max_tokens: Math.min(7000, 1800 + (Number(form.days) || 5) * 900),
    };
    if (withJsonMode) {
        payload.response_format = { type: 'json_object' };
    }
    let response;
    try {
        response = await post(endpoint, String(setting.apiKey || '').trim(), payload);
    } catch (error) {
        const err = deps.makeError('NETWORK', '连不上你填的模型地址，检查域名白名单、网络与接口路径', {
            rawCode: 'custom_network_error',
            model: payload.model,
        });
        err.canRetry = true;
        throw err;
    }
    const status = Number(response && response.statusCode) || 0;
    const body = response && response.data;
    if (status < 200 || status >= 300) {
        const reason = apiMessage(body);
        const meta = { rawCode: 'custom_http_' + status, status: status, model: payload.model, rawMessage: reason };
        let err;
        if (status === 401 || status === 403) {
            err = deps.makeError('AUTH', '自有 API 密钥未被接受，请检查 Key、余额与接口权限', meta);
        } else if (status === 429) {
            err = deps.makeError('QUOTA_RATE', '自有 API 触发限流或额度不足，稍后再试', meta);
            err.canRetry = true;
        } else if (status === 400 && /response_format|json_object/i.test(reason)) {
            const retry = new Error('JSON_MODE_UNSUPPORTED');
            retry.code = 'JSON_MODE_UNSUPPORTED';
            throw retry;
        } else if (status === 400) {
            err = deps.makeError('REQUEST', '自有 API 没有接受这次请求：' + (reason || '参数或模型 ID 可能有误'), meta);
        } else {
            err = deps.makeError('GATEWAY', '自有 API 返回异常（HTTP ' + status + '），稍后再试', meta);
            err.canRetry = true;
        }
        throw err;
    }
    return { text: pickContent(body), usage: (body && body.usage) || {} };
}

async function generate(form, onTick, setting, deps) {
    let result;
    try {
        result = await callOnce(form, setting, deps, true);
    } catch (error) {
        if (error && error.code === 'JSON_MODE_UNSUPPORTED') {
            // 部分国产模型不支持 response_format，去掉后再试一次
            result = await callOnce(form, setting, deps, false);
        } else {
            throw error;
        }
    }
    if (typeof onTick === 'function') {
        onTick(result.text.length);
    }
    const raw = deps.extractJson(result.text);
    if (!raw) {
        const err = deps.makeError('BAD_JSON', '自有模型没有返回规范的 JSON 行程，换一个模型 ID 再试', {
            rawCode: 'custom_bad_json', model: String(setting.modelId || ''),
        });
        err.canRetry = true;
        throw err;
    }
    const plan = deps.normalizePlan(raw, form);
    return {
        plan: plan,
        usage: {
            promptTokens: Number(result.usage.prompt_tokens) || 0,
            completionTokens: Number(result.usage.completion_tokens) || 0,
            totalTokens: Number(result.usage.total_tokens) || 0,
            credit: 0,
        },
    };
}

// 测试连通性：只问一个字，避免测试本身消耗太多额度
async function ping(setting) {
    const endpoint = normalizeEndpoint(setting.baseUrl);
    try {
        const response = await post(endpoint, String(setting.apiKey || '').trim(), {
            model: String(setting.modelId || '').trim(),
            messages: [{ role: 'user', content: '只回复一个字：好' }],
            stream: false,
            max_tokens: 16,
        });
        const status = Number(response && response.statusCode) || 0;
        if (status >= 200 && status < 300) {
            return { ok: true, text: '连接成功 · ' + String(setting.modelId || '') + ' 已返回结果' };
        }
        return { ok: false, text: 'HTTP ' + status + ' · ' + (apiMessage(response && response.data) || '接口未接受请求') };
    } catch (error) {
        return { ok: false, text: '连不上 · 检查域名白名单、Base URL 与网络' };
    }
}

module.exports = {
    normalizeEndpoint: normalizeEndpoint,
    validateBaseUrl: validateBaseUrl,
    generate: generate,
    ping: ping,
};
