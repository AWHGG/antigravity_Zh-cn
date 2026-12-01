// 纯原生 Windows WPF 桌面程序（Antigravity汉化工具.exe）静态与构建产物门禁测试
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`  PASS ${name}`);
        passed++;
    } catch (e) {
        console.error(`  FAIL ${name}`);
        console.error(`       ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e}`);
        failed++;
    }
}

console.log('\n[1] 纯原生 WPF 桌面程序静态与零浏览器套壳校验');

test('Antigravity汉化工具.exe 存在且为合法 Windows GUI 子系统 PE（零黑框）', () => {
    const exePath = path.join(ROOT, 'Antigravity汉化工具.exe');
    assert.ok(fs.existsSync(exePath), '缺少 Antigravity汉化工具.exe');
    const buf = fs.readFileSync(exePath);
    assert.strictEqual(buf.subarray(0, 2).toString('ascii'), 'MZ', '非法 DOS MZ 头');
    const peOffset = buf.readUInt32LE(0x3C);
    assert.strictEqual(buf.subarray(peOffset, peOffset + 4).toString('ascii'), 'PE\0\0', '非法 PE 签名');
    const subsystem = buf.readUInt16LE(peOffset + 24 + 68);
    assert.strictEqual(subsystem, 2, `期望 Windows GUI 子系统(2)，实际为 ${subsystem}`);
    assert.ok(buf.length > 20 * 1024 && buf.length < 512 * 1024, `体积异常: ${buf.length}`);
});

test('已彻底清除浏览器套壳与旧启动器残留文件', () => {
    assert.strictEqual(fs.existsSync(path.join(ROOT, 'gui_server.js')), false, '仍残留 gui_server.js');
    assert.strictEqual(fs.existsSync(path.join(ROOT, 'gui', 'index.html')), false, '仍残留 gui/index.html');
    assert.strictEqual(fs.existsSync(path.join(ROOT, 'gui', 'launcher.cs')), false, '仍残留 gui/launcher.cs');
    assert.strictEqual(fs.existsSync(path.join(ROOT, 'Antigravity汉化控制面板.exe')), false, '仍残留旧版 exe');
});

test('源码为纯原生 WPF（含 Win11 DWM 标题栏与 PerMonitorV2 DPI 清单，无浏览器启动代码）', () => {
    const cs = fs.readFileSync(path.join(ROOT, 'gui', 'AntigravityGui.cs'), 'utf8');
    const manifest = fs.readFileSync(path.join(ROOT, 'gui', 'app.manifest'), 'utf8');
    assert.ok(cs.includes('DwmSetWindowAttribute'), '缺少 Win11 DWM 原生标题栏适配');
    assert.ok(cs.includes('System.Windows.Controls'), '非原生 WPF 实现');
    assert.ok(!cs.includes('msedge.exe') && !cs.includes('--app='), '不应含任何浏览器套壳启动代码');
    assert.ok(manifest.includes('PerMonitorV2'), '缺少 PerMonitorV2 高分屏清单');
    assert.ok(fs.existsSync(path.join(ROOT, 'gui', 'app.ico')), '缺少 gui/app.ico 图标资产');
});

console.log(`\n========== 原生 GUI 门禁结果: ${passed} 通过, ${failed} 失败 ==========\n`);
if (failed > 0) process.exit(1);
