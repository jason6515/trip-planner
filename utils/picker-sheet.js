// 页面内日期 / 时间选择弹层。
// 不用原生 <picker>：它的弹出层由宿主渲染，在部分预览环境里点了没有任何反应，
// 用户完全改不了日期和时间。这里全部用 view + bindtap 实现，点击反馈与数据都由页面自己控制。
// 本模块只负责「算数据」；写回字段交给各页面的 applyPickerValue(field, value)。
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const QUICK_TIMES = ['07:00', '09:00', '12:00', '14:00', '18:00', '20:00'];
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
}

function isoOf(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function parseIso(iso) {
    const parts = String(iso || '').split('-');
    if (parts.length !== 3) {
        return new Date();
    }
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    if (!isFinite(y) || !isFinite(m) || !isFinite(d)) {
        return new Date();
    }
    return new Date(y, m - 1, d);
}

function addDays(iso, offset) {
    const date = parseIso(iso);
    date.setDate(date.getDate() + offset);
    return isoOf(date);
}

function todayIso() {
    return isoOf(new Date());
}

function clampIso(iso, min, max) {
    const safe = /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? iso : todayIso();
    if (min && safe < min) {
        return min;
    }
    if (max && safe > max) {
        return max;
    }
    return safe;
}

// 6 行 × 7 列，周一开头；超出本月或超出可选范围的格子置灰且不可点。
function monthCells(year, month, minIso, maxIso, selectedIso) {
    const first = new Date(year, month - 1, 1);
    let offset = first.getDay() - 1;
    if (offset < 0) {
        offset = 6;
    }
    const start = new Date(year, month - 1, 1 - offset);
    const today = todayIso();
    const cells = [];
    for (let i = 0; i < 42; i += 1) {
        const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        const iso = isoOf(date);
        const inMonth = date.getMonth() === month - 1;
        const enabled = inMonth && (!minIso || iso >= minIso) && (!maxIso || iso <= maxIso);
        const selected = iso === selectedIso;
        cells.push({
            key: iso,
            iso: iso,
            day: date.getDate(),
            enabled: enabled,
            cls: 'pc' + (inMonth ? '' : ' is-out') + (enabled ? '' : ' is-off')
                + (selected ? ' is-on' : '') + (iso === today ? ' is-today' : ''),
        });
    }
    return cells;
}

function monthPatch(p, year, month) {
    return {
        'picker.year': year,
        'picker.month': month,
        'picker.monthLabel': year + ' 年 ' + month + ' 月',
        'picker.cells': monthCells(year, month, p.minIso, p.maxIso, p.selectedIso),
    };
}

function openDate(page, field, current, options) {
    const opts = options || {};
    const min = opts.min || todayIso();
    const max = opts.max || addDays(todayIso(), 730);
    const selectedIso = clampIso(current, min, max);
    const date = parseIso(selectedIso);
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const shortcuts = [
        { label: '今天', iso: min },
        { label: '7 天后', iso: addDays(min, 7) },
        { label: '30 天后', iso: addDays(min, 30) },
        { label: '90 天后', iso: addDays(min, 90) },
    ].filter(function (item) { return item.iso <= max; });
    page.setData({
        picker: {
            open: true,
            type: 'date',
            field: field,
            title: opts.title || '选择出发日期',
            minIso: min,
            maxIso: max,
            year: year,
            month: month,
            monthLabel: year + ' 年 ' + month + ' 月',
            weekdays: WEEKDAYS.slice(),
            shortcuts: shortcuts,
            cells: monthCells(year, month, min, max, selectedIso),
            selectedIso: selectedIso,
            selectedText: selectedIso,
            allowClear: false,
            preview: '',
        },
    });
}

function shiftMonth(page, delta) {
    const p = page.data.picker;
    if (!p || !p.open) {
        return;
    }
    let year = p.year;
    let month = p.month + Number(delta);
    if (month < 1) {
        month = 12;
        year -= 1;
    } else if (month > 12) {
        month = 1;
        year += 1;
    }
    const key = year + '-' + pad2(month);
    if (key < String(p.minIso).slice(0, 7) || key > String(p.maxIso).slice(0, 7)) {
        return;
    }
    page.setData(monthPatch(p, year, month));
}

function tapDate(page, iso) {
    const p = page.data.picker;
    const cell = (p.cells || []).filter(function (item) { return item.iso === iso; })[0];
    if (!cell || !cell.enabled) {
        return;
    }
    // 点一下就生效，给最直接的反馈；日历本身也同步高亮。
    page.setData({
        'picker.selectedIso': iso,
        'picker.selectedText': iso,
        'picker.cells': monthCells(p.year, p.month, p.minIso, p.maxIso, iso),
    });
    applyDate(page, iso);
}

function applyDate(page, iso) {
    if (typeof page.applyPickerValue === 'function') {
        page.applyPickerValue(page.data.picker.field, iso);
    }
    close(page);
}

function hourItems(selected) {
    const list = [];
    for (let h = 0; h < 24; h += 1) {
        list.push({
            v: h,
            label: pad2(h),
            cls: 'ph' + (h === selected ? ' is-on' : ''),
        });
    }
    return list;
}

function minuteItems(selected) {
    return MINUTES.map(function (m) {
        return {
            v: m,
            label: pad2(m),
            cls: 'pm-i' + (m === selected ? ' is-on' : ''),
        };
    });
}

function openTime(page, field, current, options) {
    const opts = options || {};
    const text = /^\d{2}:\d{2}$/.test(String(current || '')) ? current : '09:00';
    const parts = text.split(':');
    const hour = Math.max(0, Math.min(23, Number(parts[0])));
    // 分钟吸附到 5 分钟刻度，避免选中网格里不存在的分钟
    const minute = Math.max(0, Math.min(55, Math.round(Number(parts[1]) / 5) * 5));
    page.setData({
        picker: {
            open: true,
            type: 'time',
            field: field,
            title: opts.title || '选择出发时间',
            weekdays: [],
            shortcuts: [],
            cells: [],
            selectedIso: '',
            selectedText: '',
            quick: QUICK_TIMES.slice(),
            hours: hourItems(hour),
            minutes: minuteItems(minute),
            selectedHour: hour,
            selectedMinute: minute,
            preview: pad2(hour) + ':' + pad2(minute),
            allowClear: !!opts.allowClear,
        },
    });
}

function refreshTime(page, hour, minute) {
    page.setData({
        'picker.hours': hourItems(hour),
        'picker.minutes': minuteItems(minute),
        'picker.selectedHour': hour,
        'picker.selectedMinute': minute,
        'picker.preview': pad2(hour) + ':' + pad2(minute),
    });
}

function tapHour(page, value) {
    const p = page.data.picker;
    if (!p || !p.open) {
        return;
    }
    refreshTime(page, Number(value), p.selectedMinute);
}

function tapMinute(page, value) {
    const p = page.data.picker;
    if (!p || !p.open) {
        return;
    }
    refreshTime(page, p.selectedHour, Number(value));
}

function confirmTime(page) {
    const p = page.data.picker;
    if (!p || p.type !== 'time') {
        return;
    }
    if (typeof page.applyPickerValue === 'function') {
        page.applyPickerValue(p.field, p.preview);
    }
    close(page);
}

function clearTime(page) {
    const p = page.data.picker;
    if (!p || !p.allowClear) {
        return;
    }
    if (typeof page.applyPickerValue === 'function') {
        page.applyPickerValue(p.field, '');
    }
    close(page);
}

function confirm(page) {
    const p = page.data.picker;
    if (!p || !p.open) {
        return;
    }
    if (p.type === 'time') {
        confirmTime(page);
    } else {
        applyDate(page, p.selectedIso);
    }
}

function close(page) {
    page.setData({ 'picker.open': false });
}

module.exports = {
    WEEKDAYS: WEEKDAYS,
    isoOf: isoOf,
    parseIso: parseIso,
    addDays: addDays,
    todayIso: todayIso,
    monthCells: monthCells,
    openDate: openDate,
    openTime: openTime,
    shiftMonth: shiftMonth,
    tapDate: tapDate,
    tapHour: tapHour,
    tapMinute: tapMinute,
    confirmTime: confirmTime,
    clearTime: clearTime,
    confirm: confirm,
    close: close,
};
