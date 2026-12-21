// 媒体文件层：把本机临时图片/视频传到云存储的 shared/ 路径。
// shared/<ownerUid>/... 对所有已登录用户可读，所以公开行程的打卡照片、头像
// 能被别人看到；users/ 是私有的，这里一律不用，避免「分享了却打不开」。
// 数据库里只存对象路径，展示前再用短时效签名换 URL，不把签名写进记录。
const { cloud } = require('./cloud');
const { withTimeout } = require('./timeout');

const UPLOAD_TIMEOUT = 90000;
const SIGN_TIMEOUT = 15000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 30 * 1024 * 1024;

function fail(code, message) {
    return { data: null, error: { code: code, message: message } };
}

async function currentUid() {
    // 延迟引入，避免与 trip-service 的加载顺序互相牵扯
    const { getSession } = require('./trip-service');
    const session = await getSession();
    const user = session && session.user;
    return user ? String(user.id || '') : '';
}

function randomName() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
}

function extOf(tempPath, mediaType) {
    const raw = String(tempPath || '').split('?')[0];
    const match = /\.([a-zA-Z0-9]{1,5})$/.exec(raw);
    let ext = match ? match[1].toLowerCase() : '';
    if (mediaType === 'video') {
        if (ext !== 'mp4' && ext !== 'mov' && ext !== 'm4v') {
            ext = 'mp4';
        }
        return ext;
    }
    if (ext !== 'jpg' && ext !== 'jpeg' && ext !== 'png' && ext !== 'webp' && ext !== 'heic') {
        ext = 'jpg';
    }
    return ext === 'jpeg' ? 'jpg' : ext;
}

function contentTypeOf(ext, mediaType) {
    if (mediaType === 'video') {
        return ext === 'mov' ? 'video/quicktime' : 'video/mp4';
    }
    if (ext === 'png') {
        return 'image/png';
    }
    if (ext === 'webp') {
        return 'image/webp';
    }
    if (ext === 'heic') {
        return 'image/heic';
    }
    return 'image/jpeg';
}

function friendlyError(code) {
    const map = {
        NO_SESSION: '登录后才能上传图片或视频',
        TOO_LARGE: '文件太大了，换一张压缩图或短视频再试',
        READ_FAILED: '读取文件失败，请重新选择',
        UPLOAD_FAILED: '上传失败，请检查网络后重试',
        TIMEOUT: '上传超时，请换个小一点的文件',
        NETWORK: '网络异常，上传未完成',
    };
    return map[code] || '上传失败，请重试';
}

// 上传一个临时文件，返回可存进数据库 JSONB 的描述对象
async function uploadTemp(tempFilePath, mediaType) {
    const uid = await currentUid();
    if (!uid) {
        return fail('NO_SESSION', friendlyError('NO_SESSION'));
    }
    const kind = mediaType === 'video' ? 'video' : 'image';
    let buffer;
    try {
        buffer = wx.getFileSystemManager().readFileSync(tempFilePath);
    } catch (error) {
        return fail('READ_FAILED', friendlyError('READ_FAILED'));
    }
    const size = buffer && buffer.byteLength ? buffer.byteLength : 0;
    const max = kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
    if (!size || size > max) {
        return fail('TOO_LARGE', friendlyError('TOO_LARGE'));
    }
    const ext = extOf(tempFilePath, kind);
    const contentType = contentTypeOf(ext, kind);
    const name = randomName() + '.' + ext;
    let objectPath;
    try {
        objectPath = cloud.storage.sharedPath(uid, 'trip/' + name);
    } catch (error) {
        return fail('UPLOAD_FAILED', friendlyError('UPLOAD_FAILED'));
    }
    let result;
    try {
        result = await withTimeout(function () {
            return cloud.storage.upload(objectPath, buffer, { contentType: contentType, upsert: false });
        }, UPLOAD_TIMEOUT);
    } catch (error) {
        return fail('TIMEOUT', friendlyError('TIMEOUT'));
    }
    if (!result || result.error) {
        return fail('UPLOAD_FAILED', (result && result.error && result.error.message) || friendlyError('UPLOAD_FAILED'));
    }
    return {
        data: {
            path: objectPath,
            type: kind,
            ext: ext,
            name: name,
            size: size,
            contentType: contentType,
        },
        error: null,
    };
}

// 批量换签名 URL（一次请求）。签名 1 小时有效，不落库。
async function signMany(items) {
    const list = Array.isArray(items) ? items : [];
    const paths = list.map(function (item) { return item && item.path; }).filter(Boolean);
    if (!paths.length) {
        return {};
    }
    let result;
    try {
        result = await withTimeout(function () {
            return cloud.storage.createSignedUrls(paths, 3600);
        }, SIGN_TIMEOUT);
    } catch (error) {
        result = null;
    }
    const map = {};
    if (result && !result.error && Array.isArray(result.data)) {
        result.data.forEach(function (row) {
            if (row && row.path) {
                map[row.path] = row.signedUrl || row.signedURL || '';
            }
        });
    }
    // 批量接口不可用时逐个兜底，保证至少能显示图片
    if (!Object.keys(map).length) {
        for (let i = 0; i < paths.length && i < 6; i += 1) {
            try {
                const one = await withTimeout(function () {
                    return cloud.storage.createSignedUrl(paths[i], 3600);
                }, SIGN_TIMEOUT);
                if (one && !one.error && one.data) {
                    map[paths[i]] = one.data.signedUrl || '';
                }
            } catch (error) {
                // 单个失败就跳过，不影响其它媒体
            }
        }
    }
    return map;
}

// 给一组媒体描述补上 url 字段，供 image / video 组件直接绑定
async function decorate(items) {
    const list = Array.isArray(items) ? items : [];
    const urls = await signMany(list);
    return list.map(function (item) {
        return Object.assign({}, item, { url: urls[item.path] || '' });
    });
}

module.exports = {
    uploadTemp: uploadTemp,
    signMany: signMany,
    decorate: decorate,
    friendlyError: friendlyError,
};
