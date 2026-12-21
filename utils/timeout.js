// 给 SDK 调用套一层超时兜底。
// SDK 的请求没有超时参数，网络卡住时 Promise 一直不 resolve，界面就会「一直转圈」。
// 这里统一 reject 一个 code=TIMEOUT 的错误，调用方据此给出可读提示。
function timeoutError(ms) {
    const error = new Error('TIMEOUT');
    error.code = 'TIMEOUT';
    error.message = '请求超时';
    error.ms = ms;
    return error;
}

function withTimeout(task, ms) {
    return new Promise(function (resolve, reject) {
        let done = false;
        const timer = setTimeout(function () {
            if (done) {
                return;
            }
            done = true;
            reject(timeoutError(ms));
        }, ms);

        Promise.resolve()
            .then(task)
            .then(function (value) {
                if (done) {
                    return;
                }
                done = true;
                clearTimeout(timer);
                resolve(value);
            })
            .catch(function (error) {
                if (done) {
                    return;
                }
                done = true;
                clearTimeout(timer);
                reject(error);
            });
    });
}

function isTimeout(error) {
    return !!(error && error.code === 'TIMEOUT');
}

module.exports = { withTimeout: withTimeout, isTimeout: isTimeout };
