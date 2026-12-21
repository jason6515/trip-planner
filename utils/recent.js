// 记住最近打开/保存的一份行程，首页用来做「继续查看」的快捷入口。
const KEY = 'recent_trip_v1';

function read() {
    try {
        const raw = wx.getStorageSync(KEY);
        if (!raw || typeof raw !== 'object' || !raw.id) {
            return null;
        }
        return {
            id: raw.id,
            title: String(raw.title || ''),
            days: Number(raw.days) || 0,
            destination: String(raw.destination || ''),
        };
    } catch (error) {
        return null;
    }
}

function write(trip) {
    if (!trip || !trip.id) {
        return null;
    }
    const payload = {
        id: trip.id,
        title: String(trip.title || ''),
        days: Number(trip.days) || 0,
        destination: String(trip.destination || ''),
    };
    try {
        wx.setStorageSync(KEY, payload);
    } catch (error) {
        // 忽略
    }
    return payload;
}

function clear() {
    try {
        wx.removeStorageSync(KEY);
    } catch (error) {
        // 忽略
    }
}

module.exports = { read, write, clear };
