// 自定义路线编辑器：可新建空白路线，也可基于已有行程（或刚生成的 AI 行程）继续改。
// 日期是可选：可以按真实日期排，也可以只排「第一天、第二天」不写日期；点位时间同样可以留空。
const { getTrip, saveTrip, updateTrip, getSession } = require('../../utils/trip-service');
const gate = require('../../utils/gate');
const picker = require('../../utils/picker-sheet');

const CATS = [
    { key: 'sight', name: '景点' },
    { key: 'food', name: '美食' },
    { key: 'culture', name: '文化' },
    { key: 'shop', name: '购物' },
];

const CAT_NAMES = { sight: '景点', food: '美食', culture: '文化', shop: '购物' };

function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
}

function toIso(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function mmdd(iso) {
    const parts = String(iso || '').split('-');
    return parts.length === 3 ? parts[1] + '-' + parts[2] : '';
}

function addDays(iso, offset) {
    const parts = String(iso || '').split('-');
    const base = parts.length === 3
        ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
        : new Date();
    base.setDate(base.getDate() + offset);
    return toIso(base);
}

function isNight(time) {
    const hour = Number(String(time || '').split(':')[0]);
    return isFinite(hour) && hour >= 19;
}

// 没填时间的排在最后，保持手动添加的顺序
function sortPois(pois) {
    return pois
        .map(function (poi, index) {
            return { poi: poi, index: index };
        })
        .sort(function (a, b) {
            const ta = String(a.poi.time || '');
            const tb = String(b.poi.time || '');
            if (!ta && !tb) {
                return a.index - b.index;
            }
            if (!ta) {
                return 1;
            }
            if (!tb) {
                return -1;
            }
            return ta.localeCompare(tb);
        })
        .map(function (item) {
            return item.poi;
        });
}

function normalizeDays(rawDays, destination) {
    return (rawDays || []).map(function (day) {
        const pois = (day.pois || []).map(function (poi) {
            const lat = Number(poi.lat);
            const lng = Number(poi.lng);
            const valid = isFinite(lat) && isFinite(lng) && lat !== 0 && lng !== 0;
            return {
                time: poi.time || '',
                name: poi.name || '',
                category: CAT_NAMES[poi.category] ? poi.category : 'sight',
                catName: CAT_NAMES[poi.category] || '景点',
                desc: poi.desc || '',
                duration: poi.duration || '',
                price: poi.price || '',
                night: poi.night === true || isNight(poi.time),
                lat: valid ? lat : null,
                lng: valid ? lng : null,
                valid: valid,
                address: poi.address || '',
            };
        });
        return {
            date: day.date || mmdd(day.iso),
            iso: day.iso || '',
            city: day.city || destination || '',
            title: day.title || '',
            sub: day.sub || '',
            pois: sortPois(pois),
        };
    });
}

function decorate(days, mode) {
    return days.map(function (day, index) {
        const dateText = mode === 'free'
            ? '第 ' + (index + 1) + ' 天'
            : (day.date || (day.iso ? mmdd(day.iso) : '第 ' + (index + 1) + ' 天'));
        return {
            label: 'DAY ' + (index + 1),
            date: day.date,
            dateText: dateText,
            iso: day.iso,
            city: day.city,
            title: day.title,
            sub: day.sub,
            pois: day.pois.map(function (poi, i) {
                return Object.assign({}, poi, {
                    no: i + 1,
                    noText: (i + 1) < 10 ? '0' + (i + 1) : String(i + 1),
                    timeText: poi.time || '',
                });
            }),
        };
    });
}

function blankDays(count, startIso, destination, mode) {
    const days = [];
    for (let i = 0; i < count; i += 1) {
        const iso = mode === 'free' ? '' : addDays(startIso || toIso(new Date()), i);
        days.push({
            date: mmdd(iso),
            iso: iso,
            city: destination || '',
            title: '',
            sub: '',
            pois: [],
        });
    }
    return days;
}

// 把当天有坐标的点位画到地图上：编号 + 名称气泡 + 顺序连线
function mapData(days, index) {
    const day = days[index];
    const valid = (day && day.pois ? day.pois : []).filter(function (poi) {
        return poi.valid && isFinite(Number(poi.lat)) && isFinite(Number(poi.lng));
    });
    const markers = valid.map(function (poi, i) {
        return {
            id: i + 1,
            latitude: Number(poi.lat),
            longitude: Number(poi.lng),
            title: poi.name,
            callout: {
                content: (i + 1) + ' · ' + poi.name,
                color: '#ffffff',
                bgColor: '#1b4b63',
                padding: 8,
                borderRadius: 8,
                display: 'ALWAYS',
                fontSize: 11,
            },
        };
    });
    const polyline = markers.length > 1 ? [{
        points: markers.map(function (m) {
            return { latitude: m.latitude, longitude: m.longitude };
        }),
        color: '#1b4b63',
        width: 4,
        dottedLine: false,
    }] : [];
    const center = markers.length
        ? { lat: markers[0].latitude, lng: markers[0].longitude }
        : { lat: 35, lng: 105 };
    return { markers: markers, polyline: polyline, center: center, count: markers.length };
}

// 选点弹层里的小地图：只标当前选中的这一个位置
function previewData(lat, lng, title) {
    const empty = { markers: [], center: { lat: 35, lng: 105 } };
    if (lat === null || lat === undefined || lng === null || lng === undefined) {
        return empty;
    }
    const la = Number(lat);
    const ln = Number(lng);
    if (!isFinite(la) || !isFinite(ln) || la === 0 || ln === 0) {
        return empty;
    }
    return {
        center: { lat: la, lng: ln },
        markers: [{
            id: 1,
            latitude: la,
            longitude: ln,
            title: title || '所选位置',
            callout: {
                content: title || '已标注位置',
                color: '#ffffff',
                bgColor: '#1b4b63',
                padding: 8,
                borderRadius: 8,
                display: 'ALWAYS',
                fontSize: 11,
            },
        }],
    };
}

Page({
    data: {
        loading: true,
        saving: false,
        title: '',
        destination: '',
        origin: '',
        budget: '',
        people: 2,
        peopleText: '2',
        startDate: '',
        startTime: '09:00',
        minDate: '',
        maxDate: '',
        transport: '飞机',
        transports: ['飞机', '高铁', '自驾', '包车', '公共交通'],
        dateMode: 'date',
        confirmDay: false,
        days: [],
        curPois: [],
        dayIndex: 0,
        curDay: null,
        cats: CATS,
        sheetOpen: false,
        editingIndex: -1,
        form: { name: '', category: 'sight', time: '', duration: '', desc: '', lat: null, lng: null, address: '' },
        mapMarkers: [],
        mapPolyline: [],
        mapCenter: { lat: 35, lng: 105 },
        mapCount: 0,
        previewMarkers: [],
        previewCenter: { lat: 35, lng: 105 },
        fromTripId: 0,
        source: 'custom',
        sourceText: '自定义路线',
        saveChoiceOpen: false,
        picker: {
            open: false,
            type: 'date',
            field: 'startDate',
            title: '',
            monthLabel: '',
            weekdays: [],
            shortcuts: [],
            quick: [],
            cells: [],
            hours: [],
            minutes: [],
            selectedIso: '',
            selectedText: '',
            preview: '',
            allowClear: false,
        },
    },

    async onLoad(options) {
        if (!gate.ensure()) {
            return;
        }
        const opts = options || {};
        const today = toIso(new Date());
        this.setData({
            startDate: today,
            minDate: today,
            maxDate: toIso(new Date(Date.now() + 730 * 24 * 3600 * 1000)),
        });

        if (opts.id) {
            await this.loadSaved(opts.id);
            return;
        }
        const app = getApp();
        const seed = app.globalData.editorSeed;
        app.globalData.editorSeed = null;
        if (seed && seed.plan) {
            this.loadSeed(seed);
            return;
        }
        this.startBlank();
    },

    startBlank() {
        const days = blankDays(3, this.data.startDate, '', 'free');
        this.applyDays(days, 'free', {
            title: '',
            destination: '',
            origin: '',
            budget: '',
            people: 2,
            transport: '飞机',
            startTime: '09:00',
            fromTripId: 0,
            source: 'custom',
            sourceText: '自定义路线 · 不排日期',
        });
    },

    loadSeed(seed) {
        const form = seed.form || {};
        const plan = seed.plan || {};
        const destination = form.destination || '';
        const days = normalizeDays(plan.days, destination);
        const mode = days.some(function (day) { return !!day.iso; }) ? 'date' : 'free';
        this.applyDays(days, mode, {
            title: plan.title || '',
            destination: destination,
            origin: form.origin || '',
            budget: '',
            people: Number(form.people) || 2,
            transport: form.transport || '飞机',
            startDate: form.startDate || this.data.startDate,
            startTime: form.startTime || plan.startTime || '09:00',
            fromTripId: 0,
            source: 'mixed',
            sourceText: 'AI 行程 · 可继续改',
        });
    },

    async loadSaved(id) {
        this.setData({ loading: true });
        const result = await getTrip(id);
        if (result.error) {
            this.setData({ loading: false });
            wx.showToast({ title: result.error.message, icon: 'none' });
            setTimeout(function () {
                wx.navigateBack();
            }, 900);
            return;
        }
        const row = result.data;
        const plan = row.plan || { days: [] };
        const days = normalizeDays(plan.days, row.destination);
        const mode = days.some(function (day) { return !!day.iso; }) ? 'date' : 'free';
        const source = row.source || 'ai';
        this.applyDays(days, mode, {
            title: row.title || plan.title || '',
            destination: row.destination || '',
            origin: row.origin || plan.origin || '',
            budget: '',
            people: Number(row.people) || 2,
            transport: row.transport || plan.transport || '飞机',
            startDate: row.start_date || plan.startDate || (days[0] && days[0].iso) || this.data.startDate,
            startTime: plan.startTime || '09:00',
            fromTripId: Number(row.id) || 0,
            source: source,
            sourceText: source === 'custom' ? '自定义路线' : (source === 'mixed' ? '智能 + 自选点位' : '智能生成'),
        });
    },

    // 统一落数据：日期模式 + 天数，默认保持当前选中的那一天
    applyDays(rawDays, mode, patch) {
        const days = decorate(rawDays, mode);
        const wanted = patch && typeof patch.dayIndex === 'number' ? patch.dayIndex : (this.data.dayIndex || 0);
        const index = Math.max(0, Math.min(wanted, days.length - 1));
        const map = mapData(days, index);
        const data = Object.assign({
            loading: false,
            dateMode: mode,
            days: days,
            dayIndex: index,
            curDay: days[index] || null,
            curPois: days[index] ? days[index].pois : [],
            mapMarkers: map.markers,
            mapPolyline: map.polyline,
            mapCenter: map.center,
            mapCount: map.count,
        }, patch || {}, { dayIndex: index });
        if (patch && Object.prototype.hasOwnProperty.call(patch, 'people')) {
            data.peopleText = String(patch.people);
        }
        this.setData(data);
    },

    // ---------- 日期模式 ----------
    onDateModeTap(event) {
        const mode = event.currentTarget.dataset.mode;
        if (mode === this.data.dateMode) {
            return;
        }
        const base = this.data.days.map(function (day) { return normalizeDays([day], '')[0]; });
        const days = mode === 'date'
            ? base.map(function (day, index) {
                const iso = day.iso || addDays(this.data.startDate, index);
                return Object.assign({}, day, { iso: iso, date: mmdd(iso) });
            }, this)
            : base.map(function (day) {
                return Object.assign({}, day, { iso: '', date: '' });
            });
        const kicker = this.data.fromTripId ? this.data.sourceText : (mode === 'free' ? '自定义路线 · 不排日期' : '自定义路线 · 按日期');
        this.applyDays(days, mode, { sourceText: kicker });
    },

    onStartDateChange(event) {
        const startDate = event.detail.value;
        // 「不排日期」时出发日只是行程信息，改它不应该把每一天强制切成日期
        if (this.data.dateMode !== 'date') {
            this.setData({ startDate: startDate });
            return;
        }
        const days = this.data.days.map(function (day, index) {
            const iso = addDays(startDate, index);
            return Object.assign({}, day, { iso: iso, date: mmdd(iso) });
        });
        this.setData({ startDate: startDate });
        this.applyDays(days, 'date', {});
    },

    onStartTimeChange(event) {
        this.setData({ startTime: event.detail.value });
    },

    // ---------- 日期 / 时间：页面内弹层，点一下就能改 ----------
    onOpenDatePicker(event) {
        const field = event.currentTarget.dataset.field || 'startDate';
        picker.openDate(this, field, this.data.startDate, {
            min: this.data.minDate,
            max: this.data.maxDate,
            title: '选择出发日期',
        });
    },

    onOpenTimePicker(event) {
        const field = event.currentTarget.dataset.field || 'startTime';
        const isPoi = field === 'poiTime';
        picker.openTime(this, field, isPoi ? this.data.form.time : this.data.startTime, {
            title: isPoi ? '这个点位的时间' : '选择出发时间',
            allowClear: isPoi,
        });
    },

    onPickClose() {
        picker.close(this);
    },

    onPickMonth(event) {
        picker.shiftMonth(this, event.currentTarget.dataset.delta);
    },

    onPickDay(event) {
        picker.tapDate(this, event.currentTarget.dataset.iso);
    },

    onPickShortcut(event) {
        picker.tapDate(this, event.currentTarget.dataset.iso);
    },

    onPickConfirm() {
        picker.confirm(this);
    },

    onPickHour(event) {
        picker.tapHour(this, event.currentTarget.dataset.value);
    },

    onPickMinute(event) {
        picker.tapMinute(this, event.currentTarget.dataset.value);
    },

    onPickQuickTime(event) {
        const value = event.currentTarget.dataset.value;
        this.applyPickerValue(this.data.picker.field, value);
        picker.close(this);
    },

    onPickClear() {
        picker.clearTime(this);
    },

    applyPickerValue(field, value) {
        if (field === 'startDate') {
            this.onStartDateChange({ detail: { value: value } });
        } else if (field === 'startTime') {
            this.onStartTimeChange({ detail: { value: value } });
        } else if (field === 'poiTime') {
            this.setData({ 'form.time': value });
        }
    },

    // ---------- 天 ----------
    onDayTap(event) {
        const index = Number(event.currentTarget.dataset.index);
        this.applyDay(index);
    },

    applyDay(index) {
        const day = this.data.days[index];
        if (!day) {
            return;
        }
        const map = mapData(this.data.days, index);
        this.setData({
            dayIndex: index,
            curDay: day,
            curPois: day.pois,
            mapMarkers: map.markers,
            mapPolyline: map.polyline,
            mapCenter: map.center,
            mapCount: map.count,
        });
    },

    onDayTitleInput(event) {
        const index = this.data.dayIndex;
        const days = this.data.days.slice();
        days[index] = Object.assign({}, days[index], { title: event.detail.value });
        this.setData({ days: days, curDay: days[index] });
    },

    onAddDay() {
        if (this.data.days.length >= 15) {
            wx.showToast({ title: '最多 15 天', icon: 'none' });
            return;
        }
        const mode = this.data.dateMode;
        const last = this.data.days[this.data.days.length - 1];
        const base = last && last.iso ? last.iso : this.data.startDate;
        const iso = mode === 'free' ? '' : addDays(base, 1);
        const days = this.data.days.concat([{
            iso: iso,
            date: mmdd(iso),
            city: this.data.destination,
            title: '',
            sub: '',
            pois: [],
        }]);
        this.applyDays(days, mode, { dayIndex: days.length - 1 });
    },

    onRemoveDay() {
        if (this.data.days.length <= 1) {
            wx.showToast({ title: '至少保留一天', icon: 'none' });
            return;
        }
        // 第一次点只是进入确认状态，3 秒内再点一次才真的删，避免误删
        if (!this.data.confirmDay) {
            this.setData({ confirmDay: true });
            if (this.confirmTimer) {
                clearTimeout(this.confirmTimer);
            }
            this.confirmTimer = setTimeout(() => {
                this.setData({ confirmDay: false });
            }, 3000);
            return;
        }
        if (this.confirmTimer) {
            clearTimeout(this.confirmTimer);
            this.confirmTimer = null;
        }
        const index = this.data.dayIndex;
        const rest = this.data.days.filter(function (_, i) {
            return i !== index;
        });
        this.setData({ confirmDay: false });
        this.applyDays(rest, this.data.dateMode, { dayIndex: Math.max(0, index - 1) });
        wx.showToast({ title: '已删除第 ' + (index + 1) + ' 天', icon: 'none' });
    },

    // ---------- 点位 ----------
    onAddPoi() {
        this.setData({
            sheetOpen: true,
            editingIndex: -1,
            form: {
                name: '',
                category: 'sight',
                time: '',
                duration: '',
                desc: '',
                lat: null,
                lng: null,
                address: '',
            },
            previewMarkers: [],
            previewCenter: { lat: 35, lng: 105 },
        });
    },

    onEditPoi(event) {
        const index = Number(event.currentTarget.dataset.index);
        const poi = this.data.curPois[index];
        if (!poi) {
            return;
        }
        const preview = previewData(poi.lat, poi.lng, poi.name);
        this.setData({
            sheetOpen: true,
            editingIndex: index,
            form: {
                name: poi.name,
                category: poi.category,
                time: poi.time,
                duration: poi.duration,
                desc: poi.desc,
                lat: poi.lat,
                lng: poi.lng,
                address: poi.address || '',
            },
            previewMarkers: preview.markers,
            previewCenter: preview.center,
        });
    },

    closeSheet() {
        this.setData({ sheetOpen: false });
    },

    noop() {},

    onFormInput(event) {
        const key = event.currentTarget.dataset.key;
        const patch = {};
        patch['form.' + key] = event.detail.value;
        this.setData(patch);
    },

    onTimeChange(event) {
        this.setData({ 'form.time': event.detail.value });
    },

    onClearTime() {
        this.setData({ 'form.time': '' });
    },

    onCategoryTap(event) {
        const key = event.currentTarget.dataset.key;
        this.setData({ 'form.category': key });
    },

    onPickLocation() {
        const self = this;
        wx.chooseLocation({
            success: function (res) {
                const name = self.data.form.name || res.name || '';
                const preview = previewData(res.latitude, res.longitude, name || '所选位置');
                self.setData({
                    'form.lat': res.latitude,
                    'form.lng': res.longitude,
                    'form.name': name,
                    'form.address': res.address || '',
                    previewMarkers: preview.markers,
                    previewCenter: preview.center,
                });
            },
            fail: function (error) {
                const message = (error && error.errMsg) || '';
                if (message.indexOf('cancel') > -1) {
                    return;
                }
                wx.showToast({ title: '选点不可用，可先不填坐标', icon: 'none' });
            },
        });
    },

    onClearLocation() {
        this.setData({
            'form.lat': null,
            'form.lng': null,
            'form.address': '',
            previewMarkers: [],
            previewCenter: { lat: 35, lng: 105 },
        });
    },

    onSheetSave() {
        const form = this.data.form;
        const name = String(form.name || '').trim();
        if (!name) {
            wx.showToast({ title: '给点位起个名字', icon: 'none' });
            return;
        }
        const lat = Number(form.lat);
        const lng = Number(form.lng);
        const valid = isFinite(lat) && isFinite(lng) && form.lat !== null && form.lng !== null;
        const poi = {
            time: form.time || '',
            name: name.slice(0, 30),
            category: form.category,
            catName: CAT_NAMES[form.category],
            desc: String(form.desc || '').slice(0, 120),
            duration: String(form.duration || '').slice(0, 12),
            price: '',
            night: isNight(form.time),
            lat: valid ? lat : null,
            lng: valid ? lng : null,
            valid: valid,
            address: String(form.address || '').slice(0, 60),
        };
        const days = this.data.days.slice();
        const day = Object.assign({}, days[this.data.dayIndex]);
        const pois = day.pois.slice();
        if (this.data.editingIndex > -1) {
            pois[this.data.editingIndex] = poi;
        } else {
            pois.push(poi);
        }
        day.pois = sortPois(pois);
        days[this.data.dayIndex] = day;
        this.applyDays(days, this.data.dateMode, {});
        this.setData({ sheetOpen: false });
        this.applyDay(this.data.dayIndex);
    },

    onRemovePoi(event) {
        const index = Number(event.currentTarget.dataset.index);
        const poi = this.data.curPois[index];
        if (!poi) {
            return;
        }
        const days = this.data.days.slice();
        const day = Object.assign({}, days[this.data.dayIndex]);
        day.pois = day.pois.filter(function (_, i) {
            return i !== index;
        });
        days[this.data.dayIndex] = day;
        this.applyDays(days, this.data.dateMode, {});
        this.applyDay(this.data.dayIndex);
        wx.showToast({ title: '已移除「' + poi.name + '」', icon: 'none' });
    },

    onMovePoi(event) {
        const index = Number(event.currentTarget.dataset.index);
        const delta = Number(event.currentTarget.dataset.delta);
        const pois = this.data.curPois.slice();
        const target = index + delta;
        if (target < 0 || target >= pois.length) {
            return;
        }
        const current = Object.assign({}, pois[index]);
        const other = Object.assign({}, pois[target]);
        if (!current.time && !other.time) {
            // 都没写时间，直接换位置
            pois[index] = other;
            pois[target] = current;
        } else {
            // 有时间的按时间排序，所以交换两个点位的时间
            const time = current.time;
            current.time = other.time;
            current.night = isNight(current.time);
            other.time = time;
            other.night = isNight(other.time);
            pois[index] = current;
            pois[target] = other;
        }
        const days = this.data.days.slice();
        days[this.data.dayIndex] = Object.assign({}, days[this.data.dayIndex], { pois: pois });
        this.applyDays(days, this.data.dateMode, {});
        this.applyDay(this.data.dayIndex);
    },

    // ---------- 头部字段 ----------
    onTitleInput(event) {
        this.setData({ title: event.detail.value });
    },

    onDestinationInput(event) {
        this.setData({ destination: event.detail.value });
    },

    onBudgetInput(event) {
        this.setData({ budget: event.detail.value });
    },

    // 人数直接输入，不用加减号。输入过程保留原始文本，失焦再规范化，
    // 数值始终同步裁剪到 1-99，保证 buildPlan 拿到的是合法数字。
    onPeopleInput(event) {
        const raw = String(event.detail.value || '').replace(/[^0-9]/g, '').slice(0, 3);
        const num = Math.max(1, Math.min(99, Number(raw) || 1));
        this.setData({ peopleText: raw, people: num });
    },

    onPeopleBlur() {
        this.setData({ peopleText: String(this.data.people) });
    },

    onPeopleStep(event) {
        const delta = Number(event.currentTarget.dataset.delta);
        const next = Math.max(1, Math.min(99, Number(this.data.people) + delta));
        this.setData({ people: next, peopleText: String(next) });
    },

    onOriginInput(event) {
        this.setData({ origin: event.detail.value });
    },

    onTransportTap(event) {
        this.setData({ transport: event.currentTarget.dataset.value });
    },

    onLocatePoi(event) {
        const index = Number(event.currentTarget.dataset.index);
        const poi = this.data.curPois[index];
        if (!poi || !poi.valid) {
            return;
        }
        wx.openLocation({
            latitude: Number(poi.lat),
            longitude: Number(poi.lng),
            name: poi.name,
            address: poi.address || this.data.destination || '',
            scale: 16,
        });
    },

    // ---------- 保存 ----------
    buildPlan() {
        const destination = (this.data.destination || '').trim();
        const budget = (this.data.budget || '').trim();
        const dateMode = this.data.dateMode;
        const days = this.data.days.map(function (day, index) {
            const pois = day.pois.map(function (poi) {
                return {
                    time: poi.time,
                    name: poi.name,
                    category: poi.category,
                    desc: poi.desc,
                    duration: poi.duration,
                    price: poi.price || '',
                    night: poi.night,
                    lat: poi.valid ? poi.lat : null,
                    lng: poi.valid ? poi.lng : null,
                    valid: poi.valid,
                    address: poi.address || '',
                };
            });
            return {
                label: 'DAY ' + (index + 1),
                date: dateMode === 'free' ? '' : day.date,
                iso: dateMode === 'free' ? '' : day.iso,
                city: day.city || destination,
                title: day.title || ('第 ' + (index + 1) + ' 天'),
                sub: day.sub || '',
                distance: '',
                budget: '',
                pois: pois,
            };
        });
        let poiCount = 0;
        days.forEach(function (day) {
            poiCount += day.pois.length;
        });
        const title = (this.data.title || '').trim()
            || (destination ? destination + ' 自定义路线' : '我的自定义路线');
        return {
            title: title.slice(0, 24),
            summary: (destination || '自己的') + ' ' + days.length + ' 天路线，共 ' + poiCount + ' 个点位，可以随时回来改。',
            highlights: [],
            totalBudget: budget ? (/^¥/.test(budget) ? budget : '¥' + budget) : '自行核算',
            days: days,
            poiCount: poiCount,
            dayCount: days.length,
            destination: destination,
            origin: (this.data.origin || '').trim(),
            startDate: this.data.startDate || '',
            startTime: this.data.startTime || '',
            people: Number(this.data.people) || 1,
            transport: this.data.transport || '',
            dateMode: dateMode,
            generatedAt: Date.now(),
            custom: true,
        };
    },

    async onSave() {
        if (this.data.saving) {
            return;
        }
        const destination = (this.data.destination || '').trim();
        if (!destination) {
            wx.showToast({ title: '先填一下城市', icon: 'none' });
            return;
        }
        const plan = this.buildPlan();
        if (!plan.poiCount) {
            wx.showToast({ title: '至少添加一个点位', icon: 'none' });
            return;
        }
        const session = await getSession();
        if (!session) {
            gate.toLogin();
            return;
        }
        if (this.data.fromTripId) {
            // 系统菜单在部分预览环境点了不弹，改用页面内弹层
            this.setData({ saveChoiceOpen: true });
            return;
        }
        this.commit(plan, 'new');
    },

    onSaveChoiceClose() {
        this.setData({ saveChoiceOpen: false });
    },

    commitChoice(mode) {
        if (this.data.saving) {
            return;
        }
        this.setData({ saveChoiceOpen: false });
        this.commit(this.buildPlan(), mode);
    },

    onSaveOverwrite() {
        this.commitChoice('overwrite');
    },

    onSaveAsNew() {
        this.commitChoice('new');
    },

    buildForm(plan) {
        return {
            destination: (this.data.destination || '').trim(),
            origin: plan.origin || '',
            startDate: plan.startDate || (plan.days.length ? plan.days[0].iso : ''),
            days: plan.days.length,
            people: plan.people || this.data.people,
            transport: plan.transport || '',
            budgetLevel: '',
            tags: [],
        };
    },

    async commit(plan, mode) {
        const form = this.buildForm(plan);
        this.setData({ saving: true });
        let result;
        if (mode === 'overwrite' && this.data.fromTripId) {
            result = await updateTrip(this.data.fromTripId, form, plan, { source: this.data.source });
        } else {
            result = await saveTrip(form, plan, { source: this.data.source });
        }
        this.setData({ saving: false });
        if (result.error) {
            wx.showToast({ title: result.error.message, icon: 'none' });
            return;
        }
        const id = Number(result.data && result.data.id) || 0;
        wx.showToast({ title: mode === 'overwrite' ? '已更新' : '已保存', icon: 'none' });
        if (id) {
            wx.redirectTo({ url: '/pages/result/result?id=' + id });
        } else {
            wx.navigateBack();
        }
    },

    goBack() {
        wx.navigateBack();
    },

    onUnload() {
        if (this.confirmTimer) {
            clearTimeout(this.confirmTimer);
            this.confirmTimer = null;
        }
    },
});
