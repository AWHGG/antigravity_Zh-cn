// 一键构建纯原生 Windows WPF 桌面程序（Antigravity汉化工具.exe）
// 零浏览器套壳、零第三方依赖：使用 Windows 内置 System.Drawing 生成极简高分图标，
// 调用系统 .NET csc.exe + WPF 原生库编译 Per-Monitor V2 高分屏原生桌面 .exe
const fs = require('fs');
const path = require('path');
const child_process = require('child_process');

const ROOT_DIR = path.join(__dirname, '..');
const GUI_DIR = path.join(ROOT_DIR, 'gui');
const SOURCE_CS = path.join(GUI_DIR, 'AntigravityGui.cs');
const MANIFEST_PATH = path.join(GUI_DIR, 'app.manifest');
const ICON_PATH = path.join(GUI_DIR, 'app.ico');
const OUTPUT_EXE = path.join(ROOT_DIR, 'Antigravity汉化工具.exe');

function findFrameworkDir() {
    const winDir = process.env.WINDIR || 'C:\\Windows';
    const candidates = [
        path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319'),
        path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319')
    ];
    for (const dir of candidates) {
        if (fs.existsSync(path.join(dir, 'csc.exe')) && fs.existsSync(path.join(dir, 'WPF', 'PresentationFramework.dll'))) {
            return dir;
        }
    }
    return null;
}

// 生成克制高级的深墨底白字多尺寸 Windows ICO（16 / 32 / 48 / 256）
function generateAppIcon(outIcoPath) {
    const psScript = `
Add-Type -AssemblyName System.Drawing
function Render-PngBytes([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [float]($size * 0.06)
    $w = [float]($size - $pad * 2)
    $r = [float]($size * 0.22)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc($pad, $pad, $r * 2, $r * 2, 180, 90)
    $path.AddArc($pad + $w - $r * 2, $pad, $r * 2, $r * 2, 270, 90)
    $path.AddArc($pad + $w - $r * 2, $pad + $w - $r * 2, $r * 2, $r * 2, 0, 90)
    $path.AddArc($pad, $pad + $w - $r * 2, $r * 2, $r * 2, 90, 90)
    $path.CloseFigure()

    $rect = New-Object System.Drawing.RectangleF($pad, $pad, $w, $w)
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect,
        [System.Drawing.Color]::FromArgb(255, 36, 39, 46),
        [System.Drawing.Color]::FromArgb(255, 19, 20, 24),
        90.0
    )
    $g.FillPath($brush, $path)

    $penWidth = [Math]::Max(1.0, [float]($size * 0.03))
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(90, 255, 255, 255), $penWidth)
    $g.DrawPath($pen, $path)

    $fontSize = [float]($size * 0.48)
    $font = New-Object System.Drawing.Font("Microsoft YaHei UI", $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
    $textRect = New-Object System.Drawing.RectangleF(0, [float]($size * 0.02), [float]$size, [float]$size)
    $fgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 243, 244, 246))
    $g.DrawString([char]0x6C49, $font, $fgBrush, $textRect, $sf)

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray()
    $ms.Dispose(); $fgBrush.Dispose(); $sf.Dispose(); $font.Dispose(); $pen.Dispose(); $brush.Dispose(); $path.Dispose(); $g.Dispose(); $bmp.Dispose()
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
        console.error('[错误] build_exe.js 仅支持在 Windows 环境下编译原生 WPF .exe。');
        process.exit(1);
    }
    const fwDir = findFrameworkDir();
    if (!fwDir) {
        console.error('[错误] 未找到 Windows 内置 .NET Framework 4.x WPF 编译环境。');
        process.exit(1);
    }

    const csc = path.join(fwDir, 'csc.exe');
    const wpfDir = path.join(fwDir, 'WPF');

    console.log('[1/2] 正在生成极简高分应用图标 gui/app.ico ...');
    generateAppIcon(ICON_PATH);

    console.log('[2/2] 正在编译纯原生 WPF 桌面程序 Antigravity汉化工具.exe ...');
    const args = [
        '/nologo',
        '/target:winexe',
        '/platform:anycpu',
        '/optimize+',
        '/utf8output',
        `/win32icon:${ICON_PATH}`,
        `/win32manifest:${MANIFEST_PATH}`,
        `/r:${path.join(wpfDir, 'PresentationFramework.dll')}`,
        `/r:${path.join(wpfDir, 'PresentationCore.dll')}`,
        `/r:${path.join(wpfDir, 'WindowsBase.dll')}`,
        '/r:System.Xaml.dll',
        '/r:System.Drawing.dll',
        '/r:System.Windows.Forms.dll',
        '/r:System.Web.Extensions.dll',
        `/out:${OUTPUT_EXE}`,
        SOURCE_CS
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
    console.log(`[√] 编译成功: ${OUTPUT_EXE} (${(stat.size / 1024).toFixed(1)} KB, 纯原生 Windows WPF GUI)`);
}

if (require.main === module) {
    buildExe();
}

module.exports = { buildExe, generateAppIcon, findFrameworkDir };
