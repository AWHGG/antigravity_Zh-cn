// 一键构建 Windows 原生 GUI 可执行程序（Antigravity汉化控制面板.exe）
// 零第三方依赖：使用 Windows 内置 System.Drawing 生成多尺寸高分 .ico，调用系统 .NET csc.exe /target:winexe 编译无黑框原生 EXE
const fs = require('fs');
const path = require('path');
const child_process = require('child_process');

const ROOT_DIR = __dirname;
const GUI_DIR = path.join(ROOT_DIR, 'gui');
const LAUNCHER_CS = path.join(GUI_DIR, 'launcher.cs');
const ICON_PATH = path.join(GUI_DIR, 'app.ico');
const OUTPUT_EXE = path.join(ROOT_DIR, 'Antigravity汉化控制面板.exe');

function findCscExe() {
    const winDir = process.env.WINDIR || 'C:\\Windows';
    const candidates = [
        path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
        path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')
    ];
    for (const c of candidates) {
        if (fs.existsSync(c)) return c;
    }
    return null;
}

// 生成包含 256x256 / 48x48 / 32x32 / 16x16 四档高分 PNG 帧的标准 Windows ICO 图标
function generateAppIcon(outIcoPath) {
    const psScript = `
Add-Type -AssemblyName System.Drawing
function Render-PngBytes([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [float]($size * 0.05)
    $w = [float]($size - $pad * 2)
    $r = [float]($size * 0.24)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc($pad, $pad, $r * 2, $r * 2, 180, 90)
    $path.AddArc($pad + $w - $r * 2, $pad, $r * 2, $r * 2, 270, 90)
    $path.AddArc($pad + $w - $r * 2, $pad + $w - $r * 2, $r * 2, $r * 2, 0, 90)
    $path.AddArc($pad, $pad + $w - $r * 2, $r * 2, $r * 2, 90, 90)
    $path.CloseFigure()

    $rect = New-Object System.Drawing.RectangleF($pad, $pad, $w, $w)
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect,
        [System.Drawing.Color]::FromArgb(255, 37, 99, 235),
        [System.Drawing.Color]::FromArgb(255, 124, 58, 237),
        45.0
    )
    $g.FillPath($brush, $path)

    # 居中绘制清晰白色“汉”字徽标
    $fontSize = [float]($size * 0.48)
    $font = New-Object System.Drawing.Font("Microsoft YaHei UI", $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
    $textRect = New-Object System.Drawing.RectangleF(0, [float]($size * 0.02), [float]$size, [float]$size)
    $g.DrawString([char]0x6C49, $font, [System.Drawing.Brushes]::White, $textRect, $sf)

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray()
    $ms.Dispose(); $sf.Dispose(); $font.Dispose(); $brush.Dispose(); $path.Dispose(); $g.Dispose(); $bmp.Dispose()
    return ,$bytes
}

$sizes = @(16, 32, 48, 256)
$frames = @()
foreach ($s in $sizes) { $frames += ,(Render-PngBytes $s) }

$fs = [System.IO.File]::Open($env:AG_OUT_ICO, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$sizes.Length)

$offset = 6 + 16 * $sizes.Length
for ($i = 0; $i -lt $sizes.Length; $i++) {
    $sz = $sizes[$i]
    $data = $frames[$i]
    $bw.Write([byte]($(if ($sz -ge 256) { 0 } else { $sz })))
    $bw.Write([byte]($(if ($sz -ge 256) { 0 } else { $sz })))
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]$data.Length)
    $bw.Write([UInt32]$offset)
    $offset += $data.Length
}
for ($i = 0; $i -lt $frames.Length; $i++) { $bw.Write($frames[$i]) }
$bw.Dispose(); $fs.Dispose()
`;
    const res = child_process.spawnSync('powershell.exe', ['-NoProfile', '-Command', psScript], {
        env: { ...process.env, AG_OUT_ICO: outIcoPath },
        encoding: 'utf8',
        windowsHide: true
    });
    if (res.status !== 0 || !fs.existsSync(outIcoPath)) {
        throw new Error(`图标生成失败: ${res.stderr || res.stdout}`);
    }
}

function buildExe() {
    if (process.platform !== 'win32') {
        console.error('[错误] build_exe.js 仅支持在 Windows 环境下编译原生 .exe。');
        process.exit(1);
    }
    const csc = findCscExe();
    if (!csc) {
        console.error('[错误] 未找到 Windows 内置 C# 编译器 (csc.exe)。');
        process.exit(1);
    }

    console.log('[1/2] 正在生成高分多尺寸应用图标 gui/app.ico ...');
    generateAppIcon(ICON_PATH);

    console.log('[2/2] 正在编译原生无黑框桌面程序 Antigravity汉化控制面板.exe ...');
    const args = [
        '/nologo',
        '/target:winexe',
        '/platform:anycpu',
        '/optimize+',
        '/utf8output',
        `/win32icon:${ICON_PATH}`,
        '/r:System.Windows.Forms.dll',
        `/out:${OUTPUT_EXE}`,
        LAUNCHER_CS
    ];
    const res = child_process.spawnSync(csc, args, {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        windowsHide: true
    });
    if (res.status !== 0 || !fs.existsSync(OUTPUT_EXE)) {
        console.error('[错误] 编译失败:\n' + (res.stdout || '') + (res.stderr || ''));
        process.exit(1);
    }

    const stat = fs.statSync(OUTPUT_EXE);
    console.log(`[√] 编译成功: ${OUTPUT_EXE} (${(stat.size / 1024).toFixed(1)} KB, Windows GUI 子系统)`);
}

if (require.main === module) {
    buildExe();
}

module.exports = { buildExe, generateAppIcon, findCscExe };
