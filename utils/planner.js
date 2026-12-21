// 行程生成：调用云端大模型，输出结构化行程并做归一化校验。
const { cloud } = require('./cloud');

const CATEGORY_KEYS = ['sight', 'food', 'culture', 'shop'];

const SYSTEM_PROMPT = [
    '你是一位深耕中国境内自由行的资深旅行规划师，擅长把历史文化、自然风光、市井美食与夜生活编织成一条顺路、不折腾的路线。',
    '你只输出一个合法的 JSON 对象，不要输出任何解释文字、前后缀或 Markdown 代码块标记。',
    '所有坐标必须是你确信真实存在的 GCJ-02 火星坐标；不确定时也要给出该点位所在街区的最接近估算值，不要编造到海里或境外。',
].join('\n');

const SCHEMA_HINT = `{
  "title": "行程标题，6-12 字，有画面感",
  "summary": "整体说明，50-80 字，讲清楚这条线路的节奏与亮点",
  "highlights": ["亮点一（12 字内）", "亮点二", "亮点三"],
  "totalBudget": "人均总预算，例如 ¥6,800/人",
  "days": [
    {
      "city": "当日主要城市或区域",
      "title": "当日主题，4-8 字",
      "sub": "当日一句话说明，30-50 字",
      "distance": "当日移动里程，例如 18 km",
      "budget": "当日人均花费，例如 ¥380/人",
      "pois": [
        {
          "time": "15:00",
          "name": "点位名称",
          "category": "sight | food | culture | shop 四选一",
          "desc": "28-45 字，具体、有画面感，说明为什么值得在这个时间点去",
          "duration": "2 小时",
          "price": "¥60 或 免费",
          "night": false,
          "lat": 43.7928,
          "lng": 87.6251
        }
      ]
    }
  ]
}`;

function clean(value, maxLength) {
    if (typeof value !== 'string') {
        return '';
    }
    return value
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLength);
}

function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
}

function dayLabel(dateStr, offset) {
    const parts = String(dateStr || '').split('-');
    let year = Number(parts[0]);
    let month = Number(parts[1]);
    let day = Number(parts[2]);
    const now = new Date();
    if (!year || !month || !day) {
        year = now.getFullYear();
        month = now.getMonth() + 1;
        day = now.getDate();
    }
    const dt = new Date(year, month - 1, day);
    dt.setDate(dt.getDate() + (offset || 0));
    const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dt.getDay()];
    return {
        text: (dt.getMonth() + 1) + '.' + pad2(dt.getDate()) + ' ' + week,
        iso: dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()),
    };
}

// extraLines：用户在「生成模型」里选的模板风格，作为附加硬性要求拼到内置模板后面。
// 模板主体（字段结构、点位顺序、坐标口径）始终由应用提供，不随模型改变。
function buildUserPrompt(form, extraLines) {
    const brief = {
        出发地: clean(form.origin, 20) || '未指定',
        目的地: clean(form.destination, 20),
        出发日期: clean(form.startDate, 12),
        天数: Number(form.days) || 5,
        出行人数: Number(form.people) || 2,
        主要交通方式: clean(form.transport, 10),
        预算档位: clean(form.budgetLevel, 10),
        偏好标签: Array.isArray(form.tags) ? form.tags.map(function (t) { return clean(t, 8); }).slice(0, 6) : [],
    };

    return [
        '请根据下面的需求生成一份可直接执行的逐日行程：',
        JSON.stringify(brief, null, 2),
        '',
        '硬性要求：',
        '1. 天数必须与「天数」完全一致，每天 4-5 个点位，按时间先后排列，时间范围 07:00-23:00。',
        '2. category 只能取 sight（景点）、food（美食）、culture（文化）、shop（购物）之一。',
        '3. 七天以内的行程里，四类都要出现，并且至少安排 2 个夜间点位（night 为 true，category 用 food 或 shop），体现夜生活。',
        '4. 路线必须顺路：同一天的点位在地理上要接近，不要在一天里横跨几百公里；跨城移动放在当天第一个点位之前，并在 sub 里说明交通方式与耗时。',
        '5. 点位必须是真实存在、可以到访的地方（景区、街区、老字号餐厅、博物馆、夜市、市集），不要编造店名。',
        '6. desc 要写清楚「为什么在这个时间去、去了看什么/吃什么」，不要写空泛的推介词。',
        '7. 所有文本使用简体中文，不要出现英文店名以外的外语。',
        '8. 严禁把机场、火车站、汽车站、高速服务区作为点位。出发与返程的航班/车次时刻只写在当天 sub 里（例如「16:30 落地，行李寄存后开始行程」「次日 14:00 的航班，上午只安排市区点位」），点位从落地后真正能玩的地方开始。',
        '9. 第一天不要安排出发地的任何点位；最后一天必须留出返程时间，点位不要排到机场。',
    ].concat(Array.isArray(extraLines) ? extraLines : [], [
        '',
        '输出 JSON 必须严格符合以下结构（不要增加或删减字段名）：',
        SCHEMA_HINT,
    ]).join('\n');
}

// 模型目录里混有图片/视频模型；auto 会动态路由，偶尔落到繁忙的后端。
// 给出一个有序候选链，第一个字都没返回就自动换下一个模型再试一次。
const PREFERRED_MODELS = ['auto', 'fast-model', 'deepseek-v4.1-flash'];
let cachedModels = null;
let cachedKey = '';

function autoChain(ids) {
    const ordered = [];
    PREFERRED_MODELS.forEach(function (id) {
        if (ids.indexOf(id) > -1 && ordered.indexOf(id) === -1) {
            ordered.push(id);
        }
    });
    ids.forEach(function (id) {
        if (ordered.length < 2 && ordered.indexOf(id) === -1) {
            ordered.push(id);
        }
    });
    return ordered.slice(0, 2);
}

// pref 由首页从 utils/model-settings 读入后透传，planner 不直接依赖设置模块，
// 方便在沙箱里替换模型目录、单独验证候选链。
//   auto    → 内置候选链（最多 2 个）
//   pinned  → 用户指定的模型优先，失败按 fallback 回退
//   custom  → 用户手填的模型 ID 优先（允许目录外的 ID 试一次），失败按 fallback 回退
async function pickModels(pref) {
    const setting = pref && typeof pref === 'object' ? pref : null;
    const key = setting
        ? [setting.mode, setting.pinned, setting.customId, setting.fallback].join('|')
        : 'auto';
    if (cachedModels && cachedModels.length && cachedKey === key) {
        return cachedModels;
    }
    let result;
    try {
        result = await cloud.llm.models.list();
    } catch (error) {
        const offline = makeError('MODEL_LIST_FAILED', '暂时无法连接模型服务，请稍后重试');
        offline.canRetry = true;
        throw offline;
    }
    const list = Array.isArray(result) ? result : (result && Array.isArray(result.data) ? result.data : []);
    const available = list.filter(function (item) {
        return item && item.id && item.enabled !== false && item.disabled !== true
            && !/video|image|tts|embedding/i.test(String(item.id));
    });
    if (!available.length) {
        const none = makeError('NO_MODEL', '当前没有可用的模型，请稍后再试');
        none.canRetry = true;
        throw none;
    }
    const ids = available.map(function (item) { return String(item.id); });
    const base = autoChain(ids);
    let chain = base;
    if (setting && setting.mode !== 'auto') {
        const primary = String(setting.mode === 'pinned' ? setting.pinned : (setting.customId || '')).trim();
        if (primary) {
            chain = [primary];
            if (setting.fallback !== false) {
                base.forEach(function (id) {
                    if (chain.indexOf(id) === -1 && chain.length < 3) {
                        chain.push(id);
                    }
                });
            }
        }
    }
    cachedKey = key;
    cachedModels = chain;
    return chain;
}

function makeError(code, message, meta) {
    const error = new Error(message);
    error.code = code;
    error.userMessage = message;
    error.canRetry = false;
    if (meta) {
        Object.assign(error, meta);
    }
    return error;
}

// 解析/截断类失败没有云端错误码，但用户重试是有意义的，别把弹层做成死路
function retryableError(code, message) {
    const error = makeError(code, message);
    error.canRetry = true;
    return error;
}

function extractJson(text) {
    let body = String(text || '').trim();
    body = body.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
        return null;
    }
    const slice = body.slice(start, end + 1);
    try {
        return JSON.parse(slice);
    } catch (error) {
        return null;
    }
}

function toNumber(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
}

function normalizeCategory(raw) {
    const text = String(raw || '').toLowerCase();
    if (CATEGORY_KEYS.indexOf(text) !== -1) {
        return text;
    }
    if (text.indexOf('景') !== -1 || text.indexOf('自然') !== -1) {
        return 'sight';
    }
    if (text.indexOf('食') !== -1 || text.indexOf('餐') !== -1) {
        return 'food';
    }
    if (text.indexOf('文化') !== -1 || text.indexOf('历史') !== -1 || text.indexOf('博物') !== -1) {
        return 'culture';
    }
    if (text.indexOf('购') !== -1 || text.indexOf('市') !== -1) {
        return 'shop';
    }
    return 'sight';
}

function normalizePoi(raw) {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const name = clean(raw.name, 30);
    if (!name) {
        return null;
    }
    const lat = toNumber(raw.lat);
    const lng = toNumber(raw.lng);
    const valid = Number.isFinite(lat) && Number.isFinite(lng) && lat > 15 && lat < 55 && lng > 70 && lng < 140;
    return {
        time: clean(raw.time, 8) || '09:00',
        name: name,
        category: normalizeCategory(raw.category),
        desc: clean(raw.desc, 160),
        duration: clean(raw.duration, 12),
        price: clean(raw.price, 16),
        night: raw.night === true,
        lat: valid ? Number(lat.toFixed(6)) : 0,
        lng: valid ? Number(lng.toFixed(6)) : 0,
        valid: valid,
    };
}

function normalizePlan(raw, form) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.days) || !raw.days.length) {
        throw retryableError('BAD_PLAN', '行程解析失败，请重新生成');
    }
    const days = [];
    raw.days.slice(0, Number(form.days) || 6).forEach(function (dayRaw, index) {
        if (!dayRaw || typeof dayRaw !== 'object') {
            return;
        }
        const pois = [];
        const list = Array.isArray(dayRaw.pois) ? dayRaw.pois : [];
        list.slice(0, 8).forEach(function (poiRaw) {
            const poi = normalizePoi(poiRaw);
            if (poi) {
                pois.push(poi);
            }
        });
        if (!pois.length) {
            return;
        }
        const stamp = dayLabel(form.startDate, index);
        days.push({
            label: 'DAY ' + (index + 1),
            date: stamp.text,
            iso: stamp.iso,
            city: clean(dayRaw.city, 20) || clean(form.destination, 20),
            title: clean(dayRaw.title, 16) || '第 ' + (index + 1) + ' 天',
            sub: clean(dayRaw.sub, 70),
            distance: clean(dayRaw.distance, 12),
            budget: clean(dayRaw.budget, 16),
            pois: pois,
        });
    });

    if (!days.length) {
        throw retryableError('BAD_PLAN', '没有解析到有效的行程点位，请重新生成');
    }

    const highlights = (Array.isArray(raw.highlights) ? raw.highlights : [])
        .map(function (item) { return clean(item, 16); })
        .filter(Boolean)
        .slice(0, 3);

    let poiCount = 0;
    days.forEach(function (day) { poiCount += day.pois.length; });

    return {
        title: clean(raw.title, 24) || (clean(form.destination, 20) + ' ' + days.length + ' 日'),
        summary: clean(raw.summary, 200),
        highlights: highlights,
        totalBudget: clean(raw.totalBudget, 20),
        days: days,
        poiCount: poiCount,
        dayCount: days.length,
        generatedAt: Date.now(),
    };
}

// 只在「一个字都没收到」且属于瞬时故障时换模型重试，避免重复消耗长输出。
// 限流是按模型算的，换一个模型常常就能直接成功。
const TRANSIENT_CODES = ['NETWORK', 'GATEWAY', 'MODEL_BUSY', 'INTERRUPTED', 'INTERNAL', 'QUOTA_RATE', 'UNKNOWN'];

function delay(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

// 把 SDK 的 CloudOpenAIError 翻译成能看懂的原因，同时保留排查用的原始字段
function classify(error, model, textLength) {
    const raw = (error && error.error) || {};
    const code = String(raw.code || '');
    const requestId = (error && error.requestId) || '';
    const status = Number(error && error.status) || 0;
    const retryAfterMs = Number(error && error.retryAfterMs) || 0;
    const waitSeconds = retryAfterMs > 0 ? Math.ceil(retryAfterMs / 1000) : 0;
    const meta = {
        rawCode: code || 'unknown',
        rawMessage: (error && error.message) || '',
        requestId: requestId,
        status: status,
        model: model,
        gotContent: textLength > 0,
    };

    if (code === 'quota_rate_limited') {
        const limited = makeError('QUOTA_RATE',
            waitSeconds > 0 ? '生成太频繁了，' + waitSeconds + ' 秒后再试' : '生成太频繁了，稍后再试', meta);
        limited.waitSeconds = waitSeconds;
        limited.canRetry = true;
        return limited;
    }
    // 额度耗尽是应用侧模型额度，不是用户登录问题
    if (code.indexOf('quota_') === 0) {
        return makeError('QUOTA_EMPTY', '应用侧的模型额度暂时用完了，可以先自己排一条路线', meta);
    }
    // 鉴权 / 域名白名单问题：与终端用户无关，不要让用户去登录
    if (code.indexOf('auth_') === 0) {
        return makeError('AUTH', '云服务未授权当前小程序域名，需要应用作者在后台确认配置', meta);
    }
    if (code.indexOf('request_') === 0) {
        return makeError('REQUEST', '需求参数不被接受，试着减少天数或去掉特殊符号', meta);
    }
    // 最常见：长行程流式生成被微信默认 60 秒请求超时掐断
    if (code === 'gateway_network_error') {
        const err = makeError('NETWORK', '连接模型服务的网络中断了（长行程生成时间较久时容易出现），检查网络后再试', meta);
        err.canRetry = true;
        return err;
    }
    if (code === 'gateway_invalid_response') {
        const err = makeError('GATEWAY', '模型网关返回了异常内容，稍等几秒再试', meta);
        err.canRetry = true;
        return err;
    }
    if (code === 'gateway_stream_interrupted') {
        const err = makeError('INTERRUPTED', '生成中途断开，再试一次通常就好了', meta);
        err.canRetry = true;
        return err;
    }
    if (code.indexOf('gateway_') === 0 || code.indexOf('model_') === 0) {
        const err = makeError('MODEL_BUSY', '模型服务繁忙，再试一次', meta);
        err.canRetry = true;
        return err;
    }
    if (code.indexOf('internal_') === 0) {
        const err = makeError('INTERNAL', '服务内部异常' + (requestId ? '（' + requestId + '）' : '') + '，请重试', meta);
        err.canRetry = true;
        return err;
    }
    const unknown = makeError('UNKNOWN', (error && error.message) || '生成失败，请重试', meta);
    unknown.canRetry = true;
    return unknown;
}

async function generateOnce(form, onTick, options, model, extraLines, temp) {
    const signal = (options && options.signal) || null;
    const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildUserPrompt(form, extraLines) },
    ];

    let text = '';
    let finishReason = '';
    let usage = null;
    try {
        const payload = {
            model: model,
            messages: messages,
            stream: true,
            stream_options: { include_usage: true },
            temperature: Number(temp) > 0 ? Number(temp) : 0.75,
            response_format: { type: 'json_object' },
            // 按天数给出输出上限，防止模型无限展开把流式请求拖到网关超时
            max_tokens: Math.min(7000, 1800 + (Number(form.days) || 5) * 900),
        };
        if (signal) {
            payload.signal = signal;
        }
        const stream = cloud.llm.chat.completions.create(payload);
        for await (const chunk of stream) {
            const choice = chunk && chunk.choices && chunk.choices[0];
            if (choice && choice.delta && choice.delta.content) {
                text += choice.delta.content;
                if (typeof onTick === 'function') {
                    onTick(text.length);
                }
            }
            if (choice && choice.finish_reason) {
                finishReason = choice.finish_reason;
            }
            if (chunk && chunk.usage) {
                usage = chunk.usage;
            }
        }
    } catch (error) {
        // 用户主动停止
        if (signal && signal.aborted) {
            const stopped = makeError('ABORTED', '已停止生成');
            stopped.canRetry = false;
            throw stopped;
        }
        throw classify(error, model, text.length);
    }

    if (finishReason === 'length') {
        throw retryableError('TRUNCATED', '行程太长被截断了，把天数减到 ' + Math.max(1, (Number(form.days) || 6) - 2) + ' 天以内再试');
    }

    const raw = extractJson(text);
    if (!raw) {
        throw retryableError('BAD_JSON', '生成结果格式异常，请重新生成');
    }
    const plan = normalizePlan(raw, form);
    return {
        plan: plan,
        usage: {
            promptTokens: Number(usage && usage.prompt_tokens) || 0,
            completionTokens: Number(usage && usage.completion_tokens) || 0,
            totalTokens: Number(usage && usage.total_tokens) || 0,
            credit: Number(usage && usage.credit) || 0,
        },
    };
}

async function generatePlan(form, onTick, options) {
    const opts = options || {};
    const pref = opts.modelPref || null;
    // 自有模型 API：用户已购买大模型 API 并自行配置时，改用自己的接口计算，
    // SYSTEM_PROMPT / JSON 结构 / 点位归一化仍由本文件提供，模板不走样。
    if (opts.customApi && opts.customApi.enabled) {
        const custom = require('./custom-llm');
        return custom.generate(form, onTick, opts.customApi, {
            systemPrompt: SYSTEM_PROMPT,
            buildUserPrompt: buildUserPrompt,
            extractJson: extractJson,
            normalizePlan: normalizePlan,
            makeError: makeError,
            styleLines: pref && Array.isArray(pref.styleLines) ? pref.styleLines : [],
            temperature: pref && Number(pref.temperature) > 0 ? Number(pref.temperature) : 0.75,
        });
    }
    const models = await pickModels(pref);
    // 模板风格只改「附加要求」与温度，内置模板结构不随模型变化
    const extraLines = pref && Array.isArray(pref.styleLines) ? pref.styleLines : [];
    const temp = pref && Number(pref.temperature) > 0 ? Number(pref.temperature) : 0.75;
    let lastError = null;
    for (let i = 0; i < models.length; i += 1) {
        try {
            return await generateOnce(form, onTick, opts, models[i], extraLines, temp);
        } catch (error) {
            lastError = error;
            if (error.code === 'ABORTED') {
                throw error;
            }
            // 自定义模型 ID 就算网关不认（参数错误/模型不存在），也应该回退到可用模型，
            // 否则用户填错一个 ID 就彻底生成不了。
            const customFirst = !!(pref && pref.mode === 'custom' && i === 0);
            const canSwitch = (customFirst && error.code !== 'QUOTA_EMPTY' && error.code !== 'AUTH')
                || (TRANSIENT_CODES.indexOf(error.code) > -1 && !error.gotContent);
            if (!canSwitch || i + 1 >= models.length) {
                throw error;
            }
            // 首字未出就断，多半是该后端临时不可用，换下一个候选模型再试一次
            await delay(700);
        }
    }
    throw lastError || makeError('NO_MODEL', '当前没有可用的模型，请稍后再试');
}

module.exports = { generatePlan, dayLabel };
