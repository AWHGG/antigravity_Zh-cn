// Antigravity GUI 控制面板自动化回归测试（静态规范 + 真实 HTTP/SSE 鉴权与状态探测）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const { createGuiServer, detectStatus } = require(path.join(ROOT, 'gui_server.js'));

let passed = 0;
let failed = 0;

async function test(name, fn) {
    try {
        await fn();
        console.log(`  PASS ${name}`);
        passed++;
    } catch (e) {
        console.error(`  FAIL ${name}`);
        console.error(`       ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e}`);
        failed++;
    }
}

function httpReq(port, reqPath, opts = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({
            hostname: '127.0.0.1',
            port,
            path: reqPath,
            method: opts.method || 'GET',
            headers: opts.headers || {}
        }, (res) => {
            let body = '';
            res.on('data', chunk => { body += chunk.toString('utf8'); });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        });
        req.on('error', reject);
        if (opts.body) req.write(opts.body);
        req.end();
    });
}

(async () => {
    console.log('\n[1] 原生 EXE 可执行文件 PE 静态检查与前端 HTML 现代规范校验');
    await test('Antigravity汉化控制面板.exe 为合法 Windows GUI 子系统 PE（零黑框）且内嵌图标', () => {
        const exePath = path.join(ROOT, 'Antigravity汉化控制面板.exe');
        assert.ok(fs.existsSync(exePath), '缺少 Antigravity汉化控制面板.exe');
        const buf = fs.readFileSync(exePath);
        assert.strictEqual(buf.subarray(0, 2).toString('ascii'), 'MZ', '非法 DOS MZ 头');
        const peOffset = buf.readUInt32LE(0x3C);
        assert.strictEqual(buf.subarray(peOffset, peOffset + 4).toString('ascii'), 'PE\0\0', '非法 PE 签名');
        // Optional Header 偏移 = peOffset + 24，Subsystem 字段位于 Optional Header + 68 字节处；2 = IMAGE_SUBSYSTEM_WINDOWS_GUI
        const subsystem = buf.readUInt16LE(peOffset + 24 + 68);
        assert.strictEqual(subsystem, 2, `期望 Windows GUI 子系统(2)，实际为 ${subsystem}`);
        assert.ok(fs.existsSync(path.join(ROOT, 'gui', 'app.ico')), '缺少 gui/app.ico 图标资产');
    });

    await test('gui/index.html 满足暗色主题防 FOUC、无障碍地标、单 h1 与表单关联规范', () => {
        const html = fs.readFileSync(path.join(ROOT, 'gui', 'index.html'), 'utf8');
        const dom = new JSDOM(html);
        const doc = dom.window.document;
        assert.strictEqual(doc.documentElement.getAttribute('lang'), 'zh-CN');
        const meta = doc.querySelector('head > meta[name="color-scheme"]');
        assert.ok(meta && meta.getAttribute('content') === 'light dark');
        // 防 FOUC 同步脚本紧随 meta（非 module / 非 defer）
        const nextEl = meta.nextElementSibling;
        assert.ok(nextEl && nextEl.tagName === 'SCRIPT' && !nextEl.hasAttribute('defer') && nextEl.getAttribute('type') !== 'module');
        // 地标与唯一 h1
        assert.strictEqual(doc.querySelectorAll('h1').length, 1);
        assert.strictEqual(doc.querySelectorAll('header').length, 1);
        assert.strictEqual(doc.querySelectorAll('main').length, 1);
        assert.strictEqual(doc.querySelectorAll('footer').length, 1);
        // 所有 <input> 均有对应 <label for="id">
        for (const input of doc.querySelectorAll('input')) {
            const id = input.getAttribute('id');
            assert.ok(id && doc.querySelector(`label[for="${id}"]`), `输入控件缺少关联 label: ${input.outerHTML}`);
        }
        // 所有内联装饰 SVG 均标明 aria-hidden="true"
        for (const svg of doc.querySelectorAll('svg')) {
            assert.strictEqual(svg.getAttribute('aria-hidden'), 'true');
        }
        // CSS 包含 dark-mode-toggle 与 accent-color 回退
        assert.ok(html.includes('&:has(> head > meta[name="color-scheme"][content="dark"])'));
        assert.ok(html.includes('accent-color: var(--brand)'));
        assert.ok(html.includes('@supports not (accent-color: auto)'));
        dom.window.close();
    });

    console.log('\n[2] GUI 本地控制服务 HTTP/SSE 与鉴权回归测试');
    const { server, token } = createGuiServer({ autoShutdown: false });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
        await test('GET / 返回已注入会话令牌与版本号的完整 HTML', async () => {
            const r = await httpReq(port, '/');
            assert.strictEqual(r.status, 200);
            assert.ok(r.body.includes(token));
            assert.ok(!r.body.includes('__AG_GUI_TOKEN__'));
            assert.ok(!r.body.includes('__AG_GUI_VERSION__'));
        });

        await test('GET /api/status 无令牌返回 403，有效令牌返回客户端与 IDE 实时探测结果', async () => {
            const rDeny = await httpReq(port, '/api/status');
            assert.strictEqual(rDeny.status, 403);

            const rOk = await httpReq(port, '/api/status', { headers: { 'X-AG-Token': token } });
            assert.strictEqual(rOk.status, 200);
            const json = JSON.parse(rOk.body);
            assert.strictEqual(json.ok, true);
            assert.ok(json.data && json.data.client && json.data.ide);
            assert.ok(json.data.client.dictCount > 5000);
            assert.ok(json.data.ide.dictCount > 5000);
        });

        await test('POST /api/action 无令牌返回 403', async () => {
            const rDeny = await httpReq(port, '/api/action', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'ide-install' })
            });
            assert.strictEqual(rDeny.status, 403);
        });

        await test('GET /api/events 令牌校验与 SSE 实时通道握手成功', async () => {
            const rDeny = await httpReq(port, '/api/events');
            assert.strictEqual(rDeny.status, 403);

            await new Promise((resolve, reject) => {
                const req = http.get({ hostname: '127.0.0.1', port, path: `/api/events?token=${token}` }, (res) => {
                    assert.strictEqual(res.statusCode, 200);
                    assert.ok(String(res.headers['content-type']).includes('text/event-stream'));
                    let buf = '';
                    res.on('data', chunk => {
                        buf += chunk.toString('utf8');
                        if (buf.includes('event: ready')) {
                            req.destroy();
                            resolve();
                        }
                    });
                });
                req.on('error', err => {
                    if (err && err.code === 'ECONNRESET') resolve();
                    else reject(err);
                });
            });
        });

        await test('detectStatus 传入不存在路径时安全降级为 not_found 而不退出进程', () => {
            const st = detectStatus({
                clientDir: path.join(ROOT, '__nonexistent_client__'),
                ideDir: path.join(ROOT, '__nonexistent_ide__')
            });
            assert.strictEqual(st.client.found, false);
            assert.strictEqual(st.client.state, 'not_found');
            assert.strictEqual(st.ide.found, false);
            assert.strictEqual(st.ide.state, 'not_found');
        });
    } finally {
        await new Promise(resolve => server.close(resolve));
    }

    console.log(`\n========== GUI 测试结果: ${passed} 通过, ${failed} 失败 ==========\n`);
    if (failed > 0) process.exit(1);
})();
