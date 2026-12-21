// 静态校验：JS 语法、JSON、WXML 标签闭合、事件处理函数存在性、页面文件完整性、tabBar 资源。
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const problems = [];
const notes = [];

function walk(dir, out) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
        if (entry.name === 'node_modules' || entry.name === 'miniprogram_npm' || entry.name === 'scripts') {
            return;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, out);
        } else {
            out.push(full);
        }
    });
    return out;
}

const files = walk(ROOT, []);

// 1) JS 语法
files.filter(function (f) { return f.endsWith('.js'); }).forEach(function (file) {
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (error) {
        problems.push('JS 语法错误: ' + path.relative(ROOT, file) + ' :: ' + String(error.stderr).split('\n')[0]);
    }
});

// 2) JSON
files.filter(function (f) { return f.endsWith('.json') && !f.includes('miniprogram_npm'); }).forEach(function (file) {
    try {
        JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        problems.push('JSON 解析失败: ' + path.relative(ROOT, file) + ' :: ' + error.message);
    }
});

// 3) 每个页面四件套
const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
app.pages.forEach(function (page) {
    ['.js', '.json', '.wxml', '.wxss'].forEach(function (ext) {
        const file = path.join(ROOT, page + ext);
        if (!fs.existsSync(file)) {
            problems.push('缺少页面文件: ' + page + ext);
        }
    });
});

// 4) tabBar
(app.tabBar.list || []).forEach(function (item) {
    [item.iconPath, item.selectedIconPath].forEach(function (rel) {
        if (!fs.existsSync(path.join(ROOT, rel))) {
            problems.push('缺少 tabBar 图标: ' + rel);
        }
    });
    if (app.pages.indexOf(item.pagePath) === -1) {
        problems.push('tabBar pagePath 不在 pages 中: ' + item.pagePath);
    }
});
if ((app.tabBar.list || []).length < 2 || (app.tabBar.list || []).length > 5) {
    problems.push('tabBar 数量异常: ' + (app.tabBar.list || []).length);
}

// 5) WXML 标签闭合
const VOID_TAGS = ['input', 'image', 'import', 'include', 'icon', 'progress', 'switch', 'slider', 'audio', 'video', 'map', 'canvas', 'camera', 'live-player', 'live-pusher', 'open-data', 'web-view'];
files.filter(function (f) { return f.endsWith('.wxml'); }).forEach(function (file) {
    const source = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const stack = [];
    const re = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
    let match;
    while ((match = re.exec(source))) {
        const closing = match[1] === '/';
        const tag = match[2];
        const selfClose = match[4] === '/';
        if (selfClose || VOID_TAGS.indexOf(tag) > -1) {
            continue;
        }
        if (closing) {
            const last = stack.pop();
            if (last !== tag) {
                problems.push('WXML 标签不匹配: ' + path.relative(ROOT, file) + ' 期望 </' + last + '> 实际 </' + tag + '>');
                return;
            }
        } else {
            stack.push(tag);
        }
    }
    if (stack.length) {
        problems.push('WXML 未闭合: ' + path.relative(ROOT, file) + ' 剩余 ' + stack.join(','));
    }
});

// 6) 事件处理函数存在性
files.filter(function (f) { return f.endsWith('.wxml'); }).forEach(function (file) {
    const wxml = fs.readFileSync(file, 'utf8');
    const jsFile = file.replace(/\.wxml$/, '.js');
    if (!fs.existsSync(jsFile)) {
        return;
    }
    const js = fs.readFileSync(jsFile, 'utf8');
    const handlers = new Set();
    const re = /\b(?:bind|catch|capture-bind|capture-catch):?([a-zA-Z]+)\s*=\s*"([^"{}]+)"/g;
    let match;
    while ((match = re.exec(wxml))) {
        const name = match[2].trim();
        if (name && !/^\{\{/.test(name)) {
            handlers.add(name);
        }
    }
    handlers.forEach(function (name) {
        const pattern = new RegExp('(^|[\\s,{])' + name + '\\s*[:(]', 'm');
        if (!pattern.test(js)) {
            problems.push('事件函数缺失: ' + path.relative(ROOT, file) + ' -> ' + name);
        }
    });
});

// 7) require 路径存在
files.filter(function (f) { return f.endsWith('.js') && !f.includes('miniprogram_npm'); }).forEach(function (file) {
    const source = fs.readFileSync(file, 'utf8');
    const re = /require\(['"]([^'"]+)['"]\)/g;
    let match;
    while ((match = re.exec(source))) {
        const target = match[1];
        if (target.startsWith('.')) {
            const resolved = path.resolve(path.dirname(file), target);
            const ok = fs.existsSync(resolved) || fs.existsSync(resolved + '.js') || fs.existsSync(path.join(resolved, 'index.js'));
            if (!ok) {
                problems.push('require 找不到: ' + path.relative(ROOT, file) + ' -> ' + target);
            }
        }
    }
});

// 8) 页面跳转目标存在
const pageSet = new Set(app.pages);
files.filter(function (f) { return f.endsWith('.js') && f.indexOf(path.join('pages')) > -1; }).forEach(function (file) {
    const source = fs.readFileSync(file, 'utf8');
    const re = /url:\s*'\/(pages\/[^'?"]+)/g;
    let match;
    while ((match = re.exec(source))) {
        const target = match[1];
        if (!pageSet.has(target)) {
            problems.push('跳转目标不存在: ' + path.relative(ROOT, file) + ' -> ' + target);
        }
    }
});

notes.push('页面数: ' + app.pages.length + ' · tab 数: ' + (app.tabBar.list || []).length);

if (problems.length) {
    console.log('FAIL');
    problems.forEach(function (p) { console.log(' - ' + p); });
    process.exit(1);
}
console.log('PASS');
notes.forEach(function (n) { console.log('  ' + n); });
