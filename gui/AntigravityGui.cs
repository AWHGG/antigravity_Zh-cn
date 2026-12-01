using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;
using Microsoft.Win32;
using Path = System.IO.Path;
using WinForms = System.Windows.Forms;

[assembly: AssemblyTitle("Antigravity 汉化工具")]
[assembly: AssemblyDescription("Antigravity 客户端与 Antigravity IDE 原生中文汉化管理工具")]
[assembly: AssemblyProduct("Antigravity 汉化工具")]
[assembly: AssemblyVersion("1.2.0.0")]
[assembly: AssemblyFileVersion("1.2.0.0")]

namespace AntigravityI18nNative
{
    internal static class NativeDwm
    {
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWA_BORDER_COLOR = 34;
        private const int DWMWA_CAPTION_COLOR = 35;
        private const int DWMWA_TEXT_COLOR = 36;
        private const int DWMWCP_ROUND = 2;

        [DllImport("dwmapi.dll", PreserveSig = true)]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        private static int ToColorRef(Color c)
        {
            return c.R | (c.G << 8) | (c.B << 16);
        }

        // 深浅色标题栏 + Win11 圆角；caption/text/border 颜色让标题栏与页面背景融为一体（Win10 上静默忽略）
        public static void ApplyWindowFrame(Window window, bool dark, Color caption, Color text, Color border)
        {
            try
            {
                var helper = new WindowInteropHelper(window);
                if (helper.Handle == IntPtr.Zero) return;
                int darkVal = dark ? 1 : 0;
                DwmSetWindowAttribute(helper.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkVal, sizeof(int));
                int corner = DWMWCP_ROUND;
                DwmSetWindowAttribute(helper.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, sizeof(int));
                int cap = ToColorRef(caption);
                DwmSetWindowAttribute(helper.Handle, DWMWA_CAPTION_COLOR, ref cap, sizeof(int));
                int txt = ToColorRef(text);
                DwmSetWindowAttribute(helper.Handle, DWMWA_TEXT_COLOR, ref txt, sizeof(int));
                int bd = ToColorRef(border);
                DwmSetWindowAttribute(helper.Handle, DWMWA_BORDER_COLOR, ref bd, sizeof(int));
            }
            catch { }
        }

        public static bool SystemPrefersDark()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                {
                    if (key != null)
                    {
                        object val = key.GetValue("AppsUseLightTheme");
                        if (val is int) return ((int)val) == 0;
                    }
                }
            }
            catch { }
            return true;
        }
    }

    internal sealed class TargetStatus
    {
        public bool Found;
        public bool Localized;
        public bool HasBackup;
        public bool Running;
        public string InstallDir = "";
        public string Version = "";
        public string ZhLangPack = "";
        public int LocalizedExts;
        public int DictCount;
    }

    internal static class EnvProbe
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };

        public static string ReadEngineVersion(string rootDir)
        {
            try
            {
                string pkgPath = Path.Combine(rootDir, "package.json");
                if (File.Exists(pkgPath))
                {
                    var obj = Json.DeserializeObject(File.ReadAllText(pkgPath, Encoding.UTF8)) as Dictionary<string, object>;
                    if (obj != null && obj.ContainsKey("version") && obj["version"] != null)
                        return obj["version"].ToString();
                }
            }
            catch { }
            return "1.2.0";
        }

        public static int CountDictKeys(string rootDir, string folder)
        {
            int total = 0;
            try
            {
                string dir = Path.Combine(rootDir, folder);
                if (!Directory.Exists(dir)) return 0;
                foreach (string f in Directory.GetFiles(dir, "*.json"))
                {
                    try
                    {
                        var dict = Json.DeserializeObject(File.ReadAllText(f, Encoding.UTF8)) as Dictionary<string, object>;
                        if (dict != null) total += dict.Count;
                    }
                    catch { }
                }
            }
            catch { }
            return total;
        }

        public static bool IsProcessRunning(string procNameWithoutExe)
        {
            try
            {
                return Process.GetProcessesByName(procNameWithoutExe).Length > 0;
            }
            catch
            {
                return false;
            }
        }

        private static bool IsHanhuaAsar(string asarPath)
        {
            try
            {
                if (!File.Exists(asarPath)) return false;
                using (var fs = new FileStream(asarPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                {
                    byte[] head = new byte[8];
                    if (fs.Read(head, 0, 8) < 8) return false;
                    uint headerSize = BitConverter.ToUInt32(head, 4);
                    if (headerSize == 0 || headerSize > 64 * 1024 * 1024 || 8 + headerSize > fs.Length) return false;
                    byte[] buf = new byte[headerSize];
                    int read = fs.Read(buf, 0, (int)headerSize);
                    string txt = Encoding.UTF8.GetString(buf, 0, read);
                    return txt.IndexOf("antigravity_i18n_core", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private static List<string> ProbeRegistry(string keyword, string exeName)
        {
            var list = new List<string>();
            string[] roots = new[]
            {
                @"Software\Microsoft\Windows\CurrentVersion\Uninstall",
                @"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
            };
            RegistryKey[] hives = new[] { Registry.CurrentUser, Registry.LocalMachine };
            foreach (var hive in hives)
            {
                foreach (var r in roots)
                {
                    try
                    {
                        using (var baseKey = hive.OpenSubKey(r))
                        {
                            if (baseKey == null) continue;
                            foreach (var subName in baseKey.GetSubKeyNames())
                            {
                                try
                                {
                                    using (var sub = baseKey.OpenSubKey(subName))
                                    {
                                        if (sub == null) continue;
                                        string dn = (sub.GetValue("DisplayName") ?? "").ToString();
                                        if (dn.IndexOf(keyword, StringComparison.OrdinalIgnoreCase) < 0) continue;
                                        string loc = (sub.GetValue("InstallLocation") ?? "").ToString().Trim().Trim('"');
                                        if (!string.IsNullOrEmpty(loc)) list.Add(loc);
                                        string icon = (sub.GetValue("DisplayIcon") ?? "").ToString().Trim().Trim('"');
                                        if (icon.IndexOf(exeName, StringComparison.OrdinalIgnoreCase) >= 0)
                                        {
                                            int comma = icon.IndexOf(',');
                                            if (comma > 0) icon = icon.Substring(0, comma);
                                            string dir = Path.GetDirectoryName(icon);
                                            if (!string.IsNullOrEmpty(dir)) list.Add(dir);
                                        }
                                    }
                                }
                                catch { }
                            }
                        }
                    }
                    catch { }
                }
            }
            return list;
        }

        public static TargetStatus ProbeClient(string rootDir, string manualDir)
        {
            var st = new TargetStatus
            {
                Running = IsProcessRunning("Antigravity"),
                DictCount = CountDictKeys(rootDir, "dicts")
            };

            Func<string, Tuple<string, string>> check = (dir) =>
            {
                if (string.IsNullOrWhiteSpace(dir)) return null;
                try
                {
                    string abs = Path.GetFullPath(dir.Trim());
                    if (File.Exists(abs) && abs.EndsWith("app.asar", StringComparison.OrdinalIgnoreCase))
                        abs = Path.GetDirectoryName(abs);
                    if (!Directory.Exists(abs)) return null;
                    string resSub = Path.Combine(abs, "resources");
                    if (File.Exists(Path.Combine(resSub, "app.asar"))) return Tuple.Create(abs, resSub);
                    if (File.Exists(Path.Combine(abs, "app.asar"))) return Tuple.Create(Path.GetDirectoryName(abs) ?? abs, abs);
                }
                catch { }
                return null;
            };

            Tuple<string, string> hit = null;
            if (!string.IsNullOrWhiteSpace(manualDir))
            {
                hit = check(manualDir);
                st.InstallDir = manualDir.Trim();
            }
            else
            {
                var candidates = new List<string>();
                string e1 = Environment.GetEnvironmentVariable("ANTIGRAVITY_INSTALL_DIR");
                string e2 = Environment.GetEnvironmentVariable("ANTIGRAVITY_HOME");
                if (!string.IsNullOrEmpty(e1)) candidates.Add(e1);
                if (!string.IsNullOrEmpty(e2)) candidates.Add(e2);
                candidates.AddRange(ProbeRegistry("Antigravity", "Antigravity.exe"));
                string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (!string.IsNullOrEmpty(localApp)) candidates.Add(Path.Combine(localApp, "Programs", "antigravity"));
                foreach (string drive in new[] { "C", "D", "E", "F" })
                {
                    candidates.Add(drive + @":\Programs\Antigravity");
                    candidates.Add(drive + @":\Antigravity");
                }
                candidates.Add(@"C:\Program Files\Antigravity");

                foreach (string c in candidates)
                {
                    hit = check(c);
                    if (hit != null) break;
                }
            }

            if (hit != null)
            {
                st.Found = true;
                st.InstallDir = hit.Item1;
                string asar = Path.Combine(hit.Item2, "app.asar");
                string bak = Path.Combine(hit.Item2, "app.asar.bak");
                st.HasBackup = File.Exists(bak);
                st.Localized = IsHanhuaAsar(asar);
            }
            return st;
        }

        private static bool IsIdeAppDir(string appDir, out string version)
        {
            version = "";
            try
            {
                string prodPath = Path.Combine(appDir, "product.json");
                string mainPath = Path.Combine(appDir, "out", "main.js");
                if (!File.Exists(prodPath) || !File.Exists(mainPath)) return false;
                string text = File.ReadAllText(prodPath, Encoding.UTF8);
                if (text.IndexOf("\"antigravity-ide\"", StringComparison.OrdinalIgnoreCase) < 0 &&
                    text.IndexOf("\"Antigravity IDE\"", StringComparison.OrdinalIgnoreCase) < 0)
                    return false;
                var m = Regex.Match(text, "\"ideVersion\"\\s*:\\s*\"([^\"]+)\"");
                if (!m.Success) m = Regex.Match(text, "\"version\"\\s*:\\s*\"([^\"]+)\"");
                if (m.Success) version = m.Groups[1].Value;
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static TargetStatus ProbeIde(string rootDir, string manualDir)
        {
            var st = new TargetStatus
            {
                Running = IsProcessRunning("Antigravity IDE"),
                DictCount = CountDictKeys(rootDir, "dicts_ide")
            };

            try
            {
                string extDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".antigravity-ide", "extensions");
                if (Directory.Exists(extDir))
                {
                    foreach (string d in Directory.GetDirectories(extDir))
                    {
                        string name = Path.GetFileName(d);
                        if (name.StartsWith("ms-ceintl.vscode-language-pack-zh-hans", StringComparison.OrdinalIgnoreCase))
                        {
                            st.ZhLangPack = name;
                            break;
                        }
                    }
                }
            }
            catch { }

            Func<string, Tuple<string, string, string>> check = (dir) =>
            {
                if (string.IsNullOrWhiteSpace(dir)) return null;
                try
                {
                    string abs = Path.GetFullPath(dir.Trim());
                    if (!Directory.Exists(abs)) return null;
                    string ver;
                    if (IsIdeAppDir(abs, out ver)) return Tuple.Create(Path.GetDirectoryName(Path.GetDirectoryName(abs) ?? abs) ?? abs, abs, ver);
                    string sub = Path.Combine(abs, "resources", "app");
                    if (IsIdeAppDir(sub, out ver)) return Tuple.Create(abs, sub, ver);
                    string direct = Path.Combine(abs, "app");
                    if (IsIdeAppDir(direct, out ver)) return Tuple.Create(Path.GetDirectoryName(abs) ?? abs, direct, ver);
                }
                catch { }
                return null;
            };

            Tuple<string, string, string> hit = null;
            if (!string.IsNullOrWhiteSpace(manualDir))
            {
                hit = check(manualDir);
                st.InstallDir = manualDir.Trim();
            }
            else
            {
                var candidates = new List<string>();
                string e1 = Environment.GetEnvironmentVariable("ANTIGRAVITY_IDE_INSTALL_DIR");
                if (!string.IsNullOrEmpty(e1)) candidates.Add(e1);
                candidates.AddRange(ProbeRegistry("Antigravity IDE", "Antigravity IDE.exe"));
                string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (!string.IsNullOrEmpty(localApp)) candidates.Add(Path.Combine(localApp, "Programs", "Antigravity IDE"));
                foreach (string drive in new[] { "C", "D", "E", "F" })
                {
                    candidates.Add(drive + @":\Programs\Antigravity IDE");
                    candidates.Add(drive + @":\Antigravity IDE");
                }
                candidates.Add(@"C:\Program Files\Antigravity IDE");

                foreach (string c in candidates)
                {
                    hit = check(c);
                    if (hit != null) break;
                }
            }

            if (hit != null)
            {
                st.Found = true;
                st.InstallDir = hit.Item1;
                string appDir = hit.Item2;
                st.Version = hit.Item3;
                string corePath = Path.Combine(appDir, "out", "antigravity_ide_i18n_core.mjs");
                string mainPath = Path.Combine(appDir, "out", "main.js");
                string manifest = Path.Combine(appDir, ".ag-ide-i18n-backup", "manifest.json");
                st.HasBackup = File.Exists(manifest);
                bool mainPatched = false;
                try
                {
                    using (var sr = new StreamReader(mainPath, Encoding.UTF8))
                    {
                        char[] buf = new char[256];
                        int n = sr.Read(buf, 0, buf.Length);
                        mainPatched = new string(buf, 0, n).IndexOf("antigravity_ide_i18n_core.mjs", StringComparison.Ordinal) >= 0;
                    }
                }
                catch { }
                st.Localized = File.Exists(corePath) && mainPatched;
                string[] exts = new[] { "agy", "antigravity-code-executor", "antigravity-dev-containers", "antigravity-remote-openssh", "antigravity-remote-wsl" };
                int extCnt = 0;
                foreach (string ex in exts)
                {
                    if (File.Exists(Path.Combine(appDir, "extensions", ex, "package.nls.zh-cn.json"))) extCnt++;
                }
                st.LocalizedExts = extCnt;
            }
            return st;
        }

        public static string ResolveNodeExe(string rootDir)
        {
            string local = Path.Combine(rootDir, "node.exe");
            if (File.Exists(local)) return local;
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string part in pathEnv.Split(';'))
            {
                string d = part.Trim().Trim('"');
                if (string.IsNullOrEmpty(d)) continue;
                try
                {
                    string c = Path.Combine(d, "node.exe");
                    if (File.Exists(c)) return c;
                }
                catch { }
            }
            string[] fallbacks = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe")
            };
            foreach (string f in fallbacks)
            {
                if (!string.IsNullOrEmpty(f) && File.Exists(f)) return f;
            }
            return null;
        }
    }

    internal sealed class MainWindow : Window
    {
        // 系统内置图标字体（Win11: Segoe Fluent Icons；Win10: Segoe MDL2 Assets 回退）
        private const string IconFontName = "Segoe Fluent Icons, Segoe MDL2 Assets";
        private const string GlyphRefresh = "\uE72C";
        private const string GlyphSun = "\uE706";
        private const string GlyphMoon = "\uE708";
        private const string GlyphFolder = "\uE8B7";
        private const string GlyphClient = "\uE770";
        private const string GlyphIde = "\uE943";
        private const string GlyphBrand = "\uE774";
        private const string GlyphRestart = "\uE777";
        private const string GlyphLog = "\uE756";
        private const string GlyphCopy = "\uE8C8";
        private const string GlyphDelete = "\uE74D";
        private const string GlyphChevronDown = "\uE70D";
        private const string GlyphChevronUp = "\uE70E";
        private const string GlyphCheck = "\uE73E";
        private const string GlyphError = "\uE783";
        private const string GlyphInfo = "\uE946";
        private const string GlyphWarning = "\uE7BA";
        private const string GlyphSync = "\uE895";
        private const string GlyphLocalize = "\uE8C1";

        private static readonly FontFamily IconFont = new FontFamily(IconFontName);
        private static readonly FontFamily MonoFont = new FontFamily("Cascadia Mono, Cascadia Code, Consolas, Microsoft YaHei UI");

        private sealed class TargetRow
        {
            public Border Pill;
            public Ellipse PillDot;
            public TextBlock PillText;
            public Border RunPill;
            public TextBlock VerText;
            public TextBlock SubText;
            public Button DirBtn;
            public Button InstallBtn;
            public Button RestoreBtn;
        }

        private readonly string _rootDir;
        private readonly string _version;
        private bool _isDark;
        private bool _themeManual;
        private bool _isBusy;
        private bool _logExpanded;
        private bool _sizeLocked;
        private bool _spinning;
        private double _collapsedHeight;
        private int _refreshSeq;
        private string _brandMode = "english";
        private bool _autoRestart = true;
        private string _customClientDir = "";
        private string _customIdeDir = "";
        private TargetStatus _clientStatus = new TargetStatus();
        private TargetStatus _ideStatus = new TargetStatus();

        // 控件引用
        private TargetRow _client;
        private TargetRow _ide;

        private Button _btnSegEn;
        private Button _btnSegCn;
        private Button _btnSegHide;
        private CheckBox _chkAutoRestart;
        private TextBlock _restartHint;

        private Button _btnRefresh;
        private Button _btnTheme;
        private Button _btnAll;
        private TextBlock _btnAllText;
        private Button _btnLogToggle;
        private TextBlock _logChevron;
        private ProgressBar _progress;
        private TextBlock _footerIcon;
        private TextBlock _footerStatus;

        private Border _logContainer;
        private RichTextBox _logBox;
        private TextBlock _logEmpty;
        private readonly StringBuilder _logPlain = new StringBuilder();

        public MainWindow()
        {
            _rootDir = AppDomain.CurrentDomain.BaseDirectory;
            _version = EnvProbe.ReadEngineVersion(_rootDir);
            _isDark = NativeDwm.SystemPrefersDark();

            Title = "Antigravity 汉化工具";
            Width = 680;
            MinWidth = 600;
            // 首次按内容自适应高度，杜绝内容被裁切；渲染完成后锁定为可自由拉伸
            SizeToContent = SizeToContent.Height;
            ResizeMode = ResizeMode.CanResize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            FontFamily = new FontFamily("Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI");
            FontSize = 13;
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Display);

            ApplyThemeResources(_isDark);
            BuildStyles();
            Content = BuildLayout();
            OnThemeChanged();

            SourceInitialized += (s, e) => ApplyFrame();
            try
            {
                using (var ico = System.Drawing.Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location))
                {
                    if (ico != null)
                        Icon = Imaging.CreateBitmapSourceFromHIcon(ico.Handle, Int32Rect.Empty, System.Windows.Media.Imaging.BitmapSizeOptions.FromEmptyOptions());
                }
            }
            catch { }
            Loaded += async (s, e) => await RefreshStatusAsync();
            ContentRendered += (s, e) => LockLayoutSize();
            Closing += (s, e) =>
            {
                if (!_isBusy) return;
                var r = MessageBox.Show(this, "当前仍有汉化/还原任务在执行，强行退出可能导致目标程序文件不完整。\n\n确定要退出吗？", "任务进行中", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
                if (r != MessageBoxResult.Yes) e.Cancel = true;
            };
            SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;
            Closed += (s, e) => SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
        }

        // ───────────────────────── 主题 ─────────────────────────

        private static Color ColorOf(string hex)
        {
            return (Color)ColorConverter.ConvertFromString(hex);
        }

        private static SolidColorBrush BrushOf(string hex)
        {
            var b = new SolidColorBrush(ColorOf(hex));
            b.Freeze();
            return b;
        }

        private void SetColor(string key, string darkHex, string lightHex, bool dark)
        {
            Resources[key] = BrushOf(dark ? darkHex : lightHex);
        }

        private void ApplyThemeResources(bool dark)
        {
            SetColor("BgPage", "#111214", "#F4F5F7", dark);
            SetColor("BgSurface", "#1A1B1F", "#FFFFFF", dark);
            SetColor("BgSurfaceAlt", "#232429", "#F2F4F7", dark);
            SetColor("BgHover", "#26282E", "#EEF0F3", dark);
            SetColor("BgPressed", "#2E3138", "#E4E7EB", dark);
            SetColor("BgSegTrack", "#0D0E10", "#ECEEF2", dark);
            SetColor("BgSegActive", "#2A2C33", "#FFFFFF", dark);
            SetColor("SegActiveBorder", "#363943", "#DADDE3", dark);
            SetColor("BgLog", "#0E0F11", "#FBFBFC", dark);
            SetColor("BorderSubtle", "#26282E", "#E4E6EA", dark);
            SetColor("BorderStrong", "#383B44", "#D0D4DA", dark);
            SetColor("TextPrimary", "#ECEDEF", "#15171A", dark);
            SetColor("TextSecondary", "#A2A6AF", "#5B626C", dark);
            SetColor("TextMuted", "#6C717B", "#979DA6", dark);
            SetColor("PrimaryBg", "#ECEDEF", "#18191C", dark);
            SetColor("PrimaryBgHover", "#FFFFFF", "#2D2F34", dark);
            SetColor("PrimaryFg", "#111214", "#FFFFFF", dark);
            SetColor("Accent", "#5B8DEF", "#2563EB", dark);
            SetColor("AccentHover", "#719DF2", "#1D4ED8", dark);
            SetColor("AccentFg", "#FFFFFF", "#FFFFFF", dark);
            SetColor("Green", "#4ADE80", "#15803D", dark);
            SetColor("GreenSoft", "#1F4ADE80", "#1A16A34A", dark);
            SetColor("Blue", "#7DB2FB", "#1D4ED8", dark);
            SetColor("BlueSoft", "#2260A5FA", "#162563EB", dark);
            SetColor("Amber", "#FBBF24", "#B45309", dark);
            SetColor("AmberSoft", "#1FFBBF24", "#1CD97706", dark);
            SetColor("Red", "#F87171", "#DC2626", dark);
            SetColor("RedSoft", "#1FF87171", "#14DC2626", dark);
            SetColor("Gray", "#8A909B", "#7C838D", dark);
            SetColor("GraySoft", "#1F8A909B", "#148A9099", dark);

            SetResourceReference(BackgroundProperty, "BgPage");
            SetResourceReference(ForegroundProperty, "TextPrimary");
            ApplyFrame();
        }

        private void ApplyFrame()
        {
            NativeDwm.ApplyWindowFrame(this, _isDark,
                ((SolidColorBrush)Resources["BgPage"]).Color,
                ((SolidColorBrush)Resources["TextPrimary"]).Color,
                ((SolidColorBrush)Resources["BorderStrong"]).Color);
        }

        // 主题切换后刷新依赖代码设置的视觉（按钮图标、分段控件等）
        private void OnThemeChanged()
        {
            if (_btnTheme != null)
            {
                _btnTheme.Content = _isDark ? GlyphSun : GlyphMoon;
                _btnTheme.ToolTip = _isDark ? "切换为浅色外观" : "切换为深色外观";
                AutomationPropertiesName(_btnTheme, (string)_btnTheme.ToolTip);
            }
            if (_btnSegEn != null) UpdateSegVisual();
        }

        private void OnUserPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
        {
            if (e.Category != UserPreferenceCategory.General) return;
            Dispatcher.BeginInvoke(new Action(() =>
            {
                // 用户手动切换过外观后，不再跟随系统
                if (_themeManual) return;
                bool dark = NativeDwm.SystemPrefersDark();
                if (dark == _isDark) return;
                _isDark = dark;
                ApplyThemeResources(dark);
                OnThemeChanged();
            }));
        }

        private static void AutomationPropertiesName(UIElement el, string name)
        {
            System.Windows.Automation.AutomationProperties.SetName(el, name ?? "");
        }

        // ───────────────────────── 样式模板 ─────────────────────────

        private Style MakeButtonStyle(double fontSize, double height, Thickness padding, FontWeight weight,
            string bgKey, string fgKey, string borderKey, string hoverKey, double radius)
        {
            var st = new Style(typeof(Button));
            st.Setters.Add(new Setter(Control.FontWeightProperty, weight));
            st.Setters.Add(new Setter(Control.FontSizeProperty, fontSize));
            st.Setters.Add(new Setter(FrameworkElement.HeightProperty, height));
            st.Setters.Add(new Setter(Control.PaddingProperty, padding));
            st.Setters.Add(new Setter(FrameworkElement.CursorProperty, Cursors.Hand));
            st.Setters.Add(new Setter(Control.BackgroundProperty, bgKey == null ? (object)Brushes.Transparent : new DynamicResourceExtension(bgKey)));
            st.Setters.Add(new Setter(Control.ForegroundProperty, new DynamicResourceExtension(fgKey)));
            st.Setters.Add(new Setter(Control.BorderBrushProperty, borderKey == null ? (object)Brushes.Transparent : new DynamicResourceExtension(borderKey)));
            st.Setters.Add(new Setter(Control.TemplateProperty, CreateButtonTemplate(radius, hoverKey, false)));
            return st;
        }

        private void BuildStyles()
        {
            // 主按钮：单色高对比（行内“汉化/更新”）
            Resources["PrimaryButton"] = MakeButtonStyle(12.5, 30, new Thickness(14, 0, 14, 0), FontWeights.SemiBold, "PrimaryBg", "PrimaryFg", null, "PrimaryBgHover", 6);
            // 强调按钮：品牌蓝（全局“一键全部汉化”）
            Resources["AccentButton"] = MakeButtonStyle(12.5, 32, new Thickness(14, 0, 16, 0), FontWeights.SemiBold, "Accent", "AccentFg", null, "AccentHover", 6);
            // 次按钮：细边框透明底
            Resources["SecondaryButton"] = MakeButtonStyle(12.5, 30, new Thickness(12, 0, 12, 0), FontWeights.Medium, null, "TextPrimary", "BorderStrong", "BgHover", 6);
            // 幽灵按钮：文字 + 图标
            Resources["GhostButton"] = MakeButtonStyle(12.5, 30, new Thickness(9, 0, 10, 0), FontWeights.Normal, null, "TextSecondary", null, "BgHover", 6);

            // 纯图标按钮
            var iconStyle = MakeButtonStyle(14, 30, new Thickness(0), FontWeights.Normal, null, "TextSecondary", null, "BgHover", 6);
            iconStyle.Setters.Add(new Setter(FrameworkElement.WidthProperty, 32.0));
            iconStyle.Setters.Add(new Setter(Control.FontFamilyProperty, IconFont));
            Resources["IconButton"] = iconStyle;

            var iconSmall = MakeButtonStyle(12, 22, new Thickness(0), FontWeights.Normal, null, "TextSecondary", null, "BgHover", 5);
            iconSmall.Setters.Add(new Setter(FrameworkElement.WidthProperty, 24.0));
            iconSmall.Setters.Add(new Setter(Control.FontFamilyProperty, IconFont));
            Resources["IconButtonSmall"] = iconSmall;

            // 分段选择按钮（已选中项悬停保持激活底色，仅未选中项显示悬停反馈）
            var seg = MakeButtonStyle(12, 26, new Thickness(12, 0, 12, 0), FontWeights.Normal, null, "TextSecondary", null, "BgHover", 5);
            seg.Setters.Add(new Setter(FrameworkElement.MinWidthProperty, 64.0));
            seg.Setters.Add(new Setter(Control.TemplateProperty, CreateButtonTemplate(5, "BgHover", true)));
            Resources["SegButton"] = seg;

            // Win11 风格胶囊开关（带滑块缓动动画）
            var sw = new Style(typeof(CheckBox));
            sw.Setters.Add(new Setter(FrameworkElement.CursorProperty, Cursors.Hand));
            sw.Setters.Add(new Setter(Control.TemplateProperty, ParseXaml(ToggleSwitchXaml)));
            Resources["ToggleSwitch"] = sw;
        }

        private static ControlTemplate CreateButtonTemplate(double radius, string hoverKey, bool preserveActiveHover)
        {
            var tpl = new ControlTemplate(typeof(Button));
            var border = new FrameworkElementFactory(typeof(Border));
            border.Name = "bd";
            border.SetValue(Border.CornerRadiusProperty, new CornerRadius(radius));
            border.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.BackgroundProperty));
            border.SetValue(Border.BorderBrushProperty, new TemplateBindingExtension(Control.BorderBrushProperty));
            // 统一预留 1px 透明边框位，键盘焦点描边出现时零布局抖动
            border.SetValue(Border.BorderThicknessProperty, new Thickness(1));
            border.SetValue(Border.PaddingProperty, new TemplateBindingExtension(Control.PaddingProperty));
            border.SetValue(UIElement.SnapsToDevicePixelsProperty, true);

            var cp = new FrameworkElementFactory(typeof(ContentPresenter));
            cp.SetValue(FrameworkElement.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            cp.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);
            cp.SetValue(UIElement.FocusableProperty, false);
            border.AppendChild(cp);
            tpl.VisualTree = border;

            if (preserveActiveHover)
            {
                var hover = new MultiTrigger();
                hover.Conditions.Add(new Condition(UIElement.IsMouseOverProperty, true));
                hover.Conditions.Add(new Condition(FrameworkElement.TagProperty, null));
                hover.Setters.Add(new Setter(Border.BackgroundProperty, new DynamicResourceExtension(hoverKey), "bd"));
                tpl.Triggers.Add(hover);
            }
            else
            {
                var hover = new Trigger { Property = UIElement.IsMouseOverProperty, Value = true };
                hover.Setters.Add(new Setter(Border.BackgroundProperty, new DynamicResourceExtension(hoverKey), "bd"));
                tpl.Triggers.Add(hover);
            }

            var pressed = new Trigger { Property = ButtonBase.IsPressedProperty, Value = true };
            pressed.Setters.Add(new Setter(UIElement.OpacityProperty, 0.82, "bd"));
            tpl.Triggers.Add(pressed);

            var focused = new Trigger { Property = UIElement.IsKeyboardFocusedProperty, Value = true };
            focused.Setters.Add(new Setter(Border.BorderBrushProperty, new DynamicResourceExtension("Accent"), "bd"));
            tpl.Triggers.Add(focused);

            var disabled = new Trigger { Property = UIElement.IsEnabledProperty, Value = false };
            disabled.Setters.Add(new Setter(UIElement.OpacityProperty, 0.38, "bd"));
            tpl.Triggers.Add(disabled);

            return tpl;
        }

        private const string XamlNs = "xmlns=\"http://schemas.microsoft.com/winfx/2006/xaml/presentation\" xmlns:x=\"http://schemas.microsoft.com/winfx/2006/xaml\"";

        private static readonly string ToggleSwitchXaml =
            "<ControlTemplate " + XamlNs + " TargetType=\"CheckBox\">" +
            "  <Border x:Name=\"track\" Width=\"40\" Height=\"22\" CornerRadius=\"11\" BorderThickness=\"1\" Background=\"{DynamicResource BgSegTrack}\" BorderBrush=\"{DynamicResource BorderStrong}\" SnapsToDevicePixels=\"True\">" +
            "    <Ellipse x:Name=\"thumb\" Width=\"14\" Height=\"14\" HorizontalAlignment=\"Left\" VerticalAlignment=\"Center\" Margin=\"3,0,0,0\" Fill=\"{DynamicResource TextSecondary}\">" +
            "      <Ellipse.RenderTransform><TranslateTransform x:Name=\"tt\" X=\"0\"/></Ellipse.RenderTransform>" +
            "    </Ellipse>" +
            "  </Border>" +
            "  <ControlTemplate.Triggers>" +
            "    <Trigger Property=\"IsChecked\" Value=\"True\">" +
            "      <Setter TargetName=\"track\" Property=\"Background\" Value=\"{DynamicResource Accent}\"/>" +
            "      <Setter TargetName=\"track\" Property=\"BorderBrush\" Value=\"{DynamicResource Accent}\"/>" +
            "      <Setter TargetName=\"thumb\" Property=\"Fill\" Value=\"#FFFFFFFF\"/>" +
            "      <Trigger.EnterActions><BeginStoryboard><Storyboard>" +
            "        <DoubleAnimation Storyboard.TargetName=\"tt\" Storyboard.TargetProperty=\"X\" To=\"18\" Duration=\"0:0:0.16\"><DoubleAnimation.EasingFunction><CubicEase EasingMode=\"EaseOut\"/></DoubleAnimation.EasingFunction></DoubleAnimation>" +
            "      </Storyboard></BeginStoryboard></Trigger.EnterActions>" +
            "      <Trigger.ExitActions><BeginStoryboard><Storyboard>" +
            "        <DoubleAnimation Storyboard.TargetName=\"tt\" Storyboard.TargetProperty=\"X\" To=\"0\" Duration=\"0:0:0.16\"><DoubleAnimation.EasingFunction><CubicEase EasingMode=\"EaseOut\"/></DoubleAnimation.EasingFunction></DoubleAnimation>" +
            "      </Storyboard></BeginStoryboard></Trigger.ExitActions>" +
            "    </Trigger>" +
            "    <MultiTrigger>" +
            "      <MultiTrigger.Conditions><Condition Property=\"IsMouseOver\" Value=\"True\"/><Condition Property=\"IsChecked\" Value=\"False\"/></MultiTrigger.Conditions>" +
            "      <Setter TargetName=\"track\" Property=\"BorderBrush\" Value=\"{DynamicResource TextMuted}\"/>" +
            "    </MultiTrigger>" +
            "    <MultiTrigger>" +
            "      <MultiTrigger.Conditions><Condition Property=\"IsMouseOver\" Value=\"True\"/><Condition Property=\"IsChecked\" Value=\"True\"/></MultiTrigger.Conditions>" +
            "      <Setter TargetName=\"track\" Property=\"Background\" Value=\"{DynamicResource AccentHover}\"/>" +
            "    </MultiTrigger>" +
            "    <Trigger Property=\"IsKeyboardFocused\" Value=\"True\">" +
            "      <Setter TargetName=\"track\" Property=\"BorderBrush\" Value=\"{DynamicResource TextPrimary}\"/>" +
            "    </Trigger>" +
            "    <Trigger Property=\"IsEnabled\" Value=\"False\"><Setter TargetName=\"track\" Property=\"Opacity\" Value=\"0.4\"/></Trigger>" +
            "  </ControlTemplate.Triggers>" +
            "</ControlTemplate>";

        // 极细圆角滚动条（替换系统经典灰色滚动条）
        private static readonly string ScrollBarStyleXaml =
            "<Style " + XamlNs + " TargetType=\"ScrollBar\">" +
            "  <Setter Property=\"Width\" Value=\"10\"/>" +
            "  <Setter Property=\"MinWidth\" Value=\"10\"/>" +
            "  <Setter Property=\"Template\"><Setter.Value>" +
            "    <ControlTemplate TargetType=\"ScrollBar\">" +
            "      <Grid Background=\"Transparent\">" +
            "        <Track x:Name=\"PART_Track\" IsDirectionReversed=\"True\" Orientation=\"{TemplateBinding Orientation}\">" +
            "          <Track.Thumb><Thumb><Thumb.Template><ControlTemplate TargetType=\"Thumb\">" +
            "            <Border x:Name=\"tb\" Width=\"5\" CornerRadius=\"2.5\" Margin=\"0,3\" HorizontalAlignment=\"Center\" Background=\"{DynamicResource BorderStrong}\"/>" +
            "            <ControlTemplate.Triggers>" +
            "              <Trigger Property=\"IsMouseOver\" Value=\"True\"><Setter TargetName=\"tb\" Property=\"Background\" Value=\"{DynamicResource TextMuted}\"/><Setter TargetName=\"tb\" Property=\"Width\" Value=\"7\"/></Trigger>" +
            "              <Trigger Property=\"IsDragging\" Value=\"True\"><Setter TargetName=\"tb\" Property=\"Background\" Value=\"{DynamicResource TextSecondary}\"/><Setter TargetName=\"tb\" Property=\"Width\" Value=\"7\"/></Trigger>" +
            "            </ControlTemplate.Triggers>" +
            "          </ControlTemplate></Thumb.Template></Thumb></Track.Thumb>" +
            "        </Track>" +
            "      </Grid>" +
            "    </ControlTemplate>" +
            "  </Setter.Value></Setter>" +
            "</Style>";

        private static object ParseXaml(string xaml)
        {
            return XamlReader.Parse(xaml);
        }

        // ───────────────────────── 小部件工厂 ─────────────────────────

        private static TextBlock MakeIcon(string glyph, double size, string brushKey)
        {
            var tb = new TextBlock
            {
                Text = glyph,
                FontFamily = IconFont,
                FontSize = size,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center
            };
            if (brushKey != null) tb.SetResourceReference(TextBlock.ForegroundProperty, brushKey);
            return tb;
        }

        private static StackPanel IconText(string glyph, string text, double iconSize)
        {
            var sp = new StackPanel { Orientation = Orientation.Horizontal };
            var ic = MakeIcon(glyph, iconSize, null);
            ic.Margin = new Thickness(0, 1, 7, 0);
            sp.Children.Add(ic);
            sp.Children.Add(new TextBlock { Text = text, VerticalAlignment = VerticalAlignment.Center });
            return sp;
        }

        private static TextBlock MakeText(string text, double size, string brushKey, FontWeight weight)
        {
            var tb = new TextBlock { Text = text, FontSize = size, FontWeight = weight, VerticalAlignment = VerticalAlignment.Center };
            if (brushKey != null) tb.SetResourceReference(TextBlock.ForegroundProperty, brushKey);
            return tb;
        }

        private Button MakeIconButton(string glyph, string tip, bool small)
        {
            var b = new Button { Content = glyph, Style = (Style)Resources[small ? "IconButtonSmall" : "IconButton"], ToolTip = tip };
            AutomationPropertiesName(b, tip);
            return b;
        }

        private static Border CreateCard()
        {
            var b = new Border { CornerRadius = new CornerRadius(10), BorderThickness = new Thickness(1) };
            b.SetResourceReference(Border.BackgroundProperty, "BgSurface");
            b.SetResourceReference(Border.BorderBrushProperty, "BorderSubtle");
            return b;
        }

        private static Border CreateDivider(double inset)
        {
            var d = new Border { Height = 1, Margin = new Thickness(inset, 0, 16, 0) };
            d.SetResourceReference(Border.BackgroundProperty, "BorderSubtle");
            return d;
        }

        private static TextBlock CreateSectionLabel(string text)
        {
            var t = MakeText(text, 12, "TextMuted", FontWeights.SemiBold);
            t.Margin = new Thickness(2, 0, 0, 8);
            return t;
        }

        private static Border CreateTile(string glyph, double size, double iconSize, string iconBrush, bool framed)
        {
            var tile = new Border
            {
                Width = size,
                Height = size,
                CornerRadius = new CornerRadius(size * 0.25),
                VerticalAlignment = VerticalAlignment.Center,
                BorderThickness = new Thickness(framed ? 1 : 0),
                Child = MakeIcon(glyph, iconSize, iconBrush)
            };
            if (framed)
            {
                tile.SetResourceReference(Border.BackgroundProperty, "BgSurfaceAlt");
                tile.SetResourceReference(Border.BorderBrushProperty, "BorderSubtle");
            }
            return tile;
        }

        private static Border CreatePill(string text, string tone, bool withDot, out Ellipse dot, out TextBlock label)
        {
            var sp = new StackPanel { Orientation = Orientation.Horizontal };
            dot = null;
            if (withDot)
            {
                dot = new Ellipse { Width = 6, Height = 6, Margin = new Thickness(0, 1, 5, 0), VerticalAlignment = VerticalAlignment.Center };
                dot.SetResourceReference(Shape.FillProperty, tone);
                sp.Children.Add(dot);
            }
            label = MakeText(text, 11.5, tone, FontWeights.SemiBold);
            sp.Children.Add(label);
            var pill = new Border
            {
                CornerRadius = new CornerRadius(9),
                Padding = new Thickness(withDot ? 7 : 8, 1, 8, 2),
                Margin = new Thickness(8, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center,
                Child = sp
            };
            pill.SetResourceReference(Border.BackgroundProperty, tone + "Soft");
            return pill;
        }

        // ───────────────────────── 布局 ─────────────────────────

        private UIElement BuildLayout()
        {
            var root = new Grid { Margin = new Thickness(24, 18, 24, 16) };
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            // 1. 顶部品牌栏
            var header = BuildHeader();
            Grid.SetRow(header, 0);
            root.Children.Add(header);

            // 2. 目标程序
            var products = new StackPanel { Margin = new Thickness(0, 0, 0, 18) };
            products.Children.Add(CreateSectionLabel("目标程序"));
            var productsCard = CreateCard();
            var prodStack = new StackPanel();
            prodStack.Children.Add(BuildTargetRow("Antigravity 客户端", GlyphClient,
                async () => await PickFolderAsync(false),
                async () => await ResetFolderAsync(false),
                async () => await RunActionAsync("client-install"),
                async () => await RunActionAsync("client-restore"),
                out _client));
            prodStack.Children.Add(CreateDivider(68));
            prodStack.Children.Add(BuildTargetRow("Antigravity IDE", GlyphIde,
                async () => await PickFolderAsync(true),
                async () => await ResetFolderAsync(true),
                async () => await RunActionAsync("ide-install"),
                async () => await RunActionAsync("ide-restore"),
                out _ide));
            productsCard.Child = prodStack;
            products.Children.Add(productsCard);
            Grid.SetRow(products, 1);
            root.Children.Add(products);

            // 3. 偏好设置
            var prefs = new StackPanel();
            prefs.Children.Add(CreateSectionLabel("偏好设置"));
            var prefsCard = CreateCard();
            var prefsStack = new StackPanel();

            var segTrack = new Border { CornerRadius = new CornerRadius(7), Padding = new Thickness(2), VerticalAlignment = VerticalAlignment.Center };
            segTrack.SetResourceReference(Border.BackgroundProperty, "BgSegTrack");
            var segPanel = new StackPanel { Orientation = Orientation.Horizontal };
            _btnSegEn = new Button { Content = "保持英文", Style = (Style)Resources["SegButton"], ToolTip = "保留 “Antigravity” 英文原名" };
            _btnSegCn = new Button { Content = "反重力", Style = (Style)Resources["SegButton"], ToolTip = "将 “Antigravity” 译为 “反重力”" };
            _btnSegHide = new Button { Content = "隐藏", Style = (Style)Resources["SegButton"], ToolTip = "移除界面中的 “Antigravity” 字样" };
            _btnSegEn.Click += (s, e) => { _brandMode = "english"; UpdateSegVisual(); };
            _btnSegCn.Click += (s, e) => { _brandMode = "translated"; UpdateSegVisual(); };
            _btnSegHide.Click += (s, e) => { _brandMode = "hidden"; UpdateSegVisual(); };
            segPanel.Children.Add(_btnSegEn);
            segPanel.Children.Add(_btnSegCn);
            segPanel.Children.Add(_btnSegHide);
            segTrack.Child = segPanel;
            TextBlock unusedHint;
            prefsStack.Children.Add(BuildPrefRow(GlyphBrand, "品牌名称", "界面中 “Antigravity” 字样的显示方式（下次汉化时生效）", segTrack, out unusedHint));

            prefsStack.Children.Add(CreateDivider(68));

            _chkAutoRestart = new CheckBox { IsChecked = true, Style = (Style)Resources["ToggleSwitch"], VerticalAlignment = VerticalAlignment.Center };
            AutomationPropertiesName(_chkAutoRestart, "自动关闭并重启目标程序");
            _chkAutoRestart.Checked += (s, e) => { _autoRestart = true; UpdateRestartHint(); };
            _chkAutoRestart.Unchecked += (s, e) => { _autoRestart = false; UpdateRestartHint(); };
            prefsStack.Children.Add(BuildPrefRow(GlyphRestart, "自动关闭并重启目标程序", "", _chkAutoRestart, out _restartHint));
            UpdateRestartHint();

            prefsCard.Child = prefsStack;
            prefs.Children.Add(prefsCard);
            Grid.SetRow(prefs, 2);
            root.Children.Add(prefs);

            // 4. 可折叠日志区（默认隐藏，保持界面清爽）
            _logContainer = BuildLogPanel();
            Grid.SetRow(_logContainer, 3);
            root.Children.Add(_logContainer);

            // 5. 底部状态栏
            var footer = BuildFooter();
            Grid.SetRow(footer, 4);
            root.Children.Add(footer);

            return root;
        }

        private UIElement BuildHeader()
        {
            var header = new Grid { Margin = new Thickness(2, 0, 0, 20) };
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var titleStack = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            var titleLine = new StackPanel { Orientation = Orientation.Horizontal };
            titleLine.Children.Add(MakeText("Antigravity 汉化工具", 17, null, FontWeights.SemiBold));
            var verChip = new Border
            {
                CornerRadius = new CornerRadius(5),
                Padding = new Thickness(6, 1, 6, 1),
                Margin = new Thickness(8, 1, 0, 0),
                BorderThickness = new Thickness(1),
                VerticalAlignment = VerticalAlignment.Center,
                Child = MakeText("v" + _version, 11, "TextSecondary", FontWeights.Medium)
            };
            verChip.SetResourceReference(Border.BackgroundProperty, "BgSurfaceAlt");
            verChip.SetResourceReference(Border.BorderBrushProperty, "BorderSubtle");
            titleLine.Children.Add(verChip);
            titleStack.Children.Add(titleLine);
            var subtitle = MakeText("客户端与 IDE 原生中文本地化管理", 12, "TextMuted", FontWeights.Normal);
            subtitle.Margin = new Thickness(0, 3, 0, 0);
            titleStack.Children.Add(subtitle);
            Grid.SetColumn(titleStack, 0);
            header.Children.Add(titleStack);

            var topRight = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            _btnRefresh = MakeIconButton(GlyphRefresh, "重新探测本机安装状态", false);
            _btnRefresh.Click += async (s, e) => await RefreshStatusAsync();
            _btnTheme = MakeIconButton(GlyphSun, "切换外观", false);
            _btnTheme.Margin = new Thickness(2, 0, 0, 0);
            _btnTheme.Click += (s, e) =>
            {
                _themeManual = true;
                _isDark = !_isDark;
                ApplyThemeResources(_isDark);
                OnThemeChanged();
            };
            topRight.Children.Add(_btnRefresh);
            topRight.Children.Add(_btnTheme);
            Grid.SetColumn(topRight, 1);
            header.Children.Add(topRight);
            return header;
        }

        private UIElement BuildTargetRow(string title, string glyph, Func<Task> onBrowse, Func<Task> onResetDir, Func<Task> onInstall, Func<Task> onRestore, out TargetRow refs)
        {
            var r = new TargetRow();
            var row = new Grid { Margin = new Thickness(16, 14, 16, 14) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var tile = CreateTile(glyph, 38, 17, "TextPrimary", true);
            tile.Margin = new Thickness(0, 0, 14, 0);
            Grid.SetColumn(tile, 0);
            row.Children.Add(tile);

            var info = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            var line1 = new StackPanel { Orientation = Orientation.Horizontal };
            line1.Children.Add(MakeText(title, 14, null, FontWeights.SemiBold));
            r.VerText = MakeText("", 11.5, "TextMuted", FontWeights.Normal);
            r.VerText.Margin = new Thickness(6, 1, 0, 0);
            r.VerText.Visibility = Visibility.Collapsed;
            line1.Children.Add(r.VerText);
            r.Pill = CreatePill("探测中", "Gray", true, out r.PillDot, out r.PillText);
            r.Pill.Margin = new Thickness(10, 0, 0, 0);
            line1.Children.Add(r.Pill);
            Ellipse noDot;
            TextBlock runLabel;
            r.RunPill = CreatePill("运行中", "Amber", false, out noDot, out runLabel);
            r.RunPill.Margin = new Thickness(6, 0, 0, 0);
            r.RunPill.Visibility = Visibility.Collapsed;
            r.RunPill.ToolTip = "目标程序正在运行；开启“自动关闭并重启”时会先自动关闭";
            line1.Children.Add(r.RunPill);
            info.Children.Add(line1);

            var line2 = new DockPanel { Margin = new Thickness(-5, 3, 0, 0), LastChildFill = true };
            r.DirBtn = MakeIconButton(GlyphFolder, "手动指定安装目录", true);
            r.DirBtn.Margin = new Thickness(0, 0, 2, 0);
            r.DirBtn.Click += async (s, e) => await onBrowse();
            r.DirBtn.MouseRightButtonUp += async (s, e) => await onResetDir();
            DockPanel.SetDock(r.DirBtn, Dock.Left);
            line2.Children.Add(r.DirBtn);
            r.SubText = MakeText("正在检测路径与词库…", 11.5, "TextMuted", FontWeights.Normal);
            r.SubText.TextTrimming = TextTrimming.CharacterEllipsis;
            line2.Children.Add(r.SubText);
            info.Children.Add(line2);
            Grid.SetColumn(info, 1);
            row.Children.Add(info);

            var btns = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(12, 0, 0, 0) };
            r.InstallBtn = new Button { Content = "汉化", Style = (Style)Resources["PrimaryButton"], MinWidth = 76 };
            r.InstallBtn.Click += async (s, e) => await onInstall();
            r.RestoreBtn = new Button { Content = "还原", Style = (Style)Resources["SecondaryButton"], Margin = new Thickness(8, 0, 0, 0), MinWidth = 60, ToolTip = "恢复为官方英文原版" };
            r.RestoreBtn.Click += async (s, e) => await onRestore();
            btns.Children.Add(r.InstallBtn);
            btns.Children.Add(r.RestoreBtn);
            Grid.SetColumn(btns, 2);
            row.Children.Add(btns);

            refs = r;
            return row;
        }

        private UIElement BuildPrefRow(string glyph, string title, string hint, FrameworkElement control, out TextBlock hintBlock)
        {
            var row = new Grid { Margin = new Thickness(16, 12, 16, 12) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            // 与上方产品图标列对齐（同为 38px 宽）
            var tile = CreateTile(glyph, 38, 16, "TextSecondary", false);
            tile.Margin = new Thickness(0, 0, 14, 0);
            Grid.SetColumn(tile, 0);
            row.Children.Add(tile);

            var text = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            text.Children.Add(MakeText(title, 13, null, FontWeights.Medium));
            hintBlock = MakeText(hint, 11.5, "TextMuted", FontWeights.Normal);
            hintBlock.Margin = new Thickness(0, 2, 0, 0);
            hintBlock.TextTrimming = TextTrimming.CharacterEllipsis;
            if (!string.IsNullOrEmpty(hint)) hintBlock.ToolTip = hint;
            text.Children.Add(hintBlock);
            Grid.SetColumn(text, 1);
            row.Children.Add(text);

            control.Margin = new Thickness(12, 0, 0, 0);
            Grid.SetColumn(control, 2);
            row.Children.Add(control);
            return row;
        }

        private Border BuildLogPanel()
        {
            var container = new Border
            {
                Margin = new Thickness(0, 18, 0, 0),
                CornerRadius = new CornerRadius(10),
                BorderThickness = new Thickness(1),
                MinHeight = 150,
                Visibility = Visibility.Collapsed
            };
            container.SetResourceReference(Border.BackgroundProperty, "BgLog");
            container.SetResourceReference(Border.BorderBrushProperty, "BorderSubtle");

            var grid = new Grid();
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            var bar = new DockPanel { Margin = new Thickness(14, 6, 8, 6), LastChildFill = false };
            var titleSp = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            var ic = MakeIcon(GlyphLog, 12, "TextMuted");
            ic.Margin = new Thickness(0, 1, 8, 0);
            titleSp.Children.Add(ic);
            titleSp.Children.Add(MakeText("执行日志", 12, "TextSecondary", FontWeights.SemiBold));
            DockPanel.SetDock(titleSp, Dock.Left);
            bar.Children.Add(titleSp);

            var logBtns = new StackPanel { Orientation = Orientation.Horizontal };
            var btnCopy = new Button { Content = IconText(GlyphCopy, "复制", 11), Style = (Style)Resources["GhostButton"], Height = 26, FontSize = 12, ToolTip = "复制全部日志到剪贴板" };
            btnCopy.Click += (s, e) =>
            {
                if (_logPlain.Length == 0)
                {
                    SetStatus("暂无日志可复制", "idle");
                    return;
                }
                try
                {
                    Clipboard.SetText(_logPlain.ToString());
                    SetStatus("日志已复制到剪贴板", "success");
                }
                catch (Exception ex)
                {
                    SetStatus("复制失败：" + ex.Message, "error");
                }
            };
            var btnClear = new Button { Content = IconText(GlyphDelete, "清空", 11), Style = (Style)Resources["GhostButton"], Height = 26, FontSize = 12, Margin = new Thickness(2, 0, 0, 0), ToolTip = "清空日志" };
            btnClear.Click += (s, e) =>
            {
                _logBox.Document.Blocks.Clear();
                _logPlain.Clear();
                _logEmpty.Visibility = Visibility.Visible;
            };
            logBtns.Children.Add(btnCopy);
            logBtns.Children.Add(btnClear);
            DockPanel.SetDock(logBtns, Dock.Right);
            bar.Children.Add(logBtns);
            Grid.SetRow(bar, 0);
            grid.Children.Add(bar);

            var sep = new Border { Height = 1 };
            sep.SetResourceReference(Border.BackgroundProperty, "BorderSubtle");
            Grid.SetRow(sep, 1);
            grid.Children.Add(sep);

            var content = new Grid();
            _logBox = new RichTextBox
            {
                IsReadOnly = true,
                IsReadOnlyCaretVisible = false,
                BorderThickness = new Thickness(0),
                Background = Brushes.Transparent,
                FontFamily = MonoFont,
                FontSize = 11.5,
                Padding = new Thickness(10, 8, 6, 8),
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto
            };
            _logBox.Resources[typeof(ScrollBar)] = ParseXaml(ScrollBarStyleXaml);
            _logBox.SetResourceReference(Control.ForegroundProperty, "TextPrimary");
            _logBox.Document.PagePadding = new Thickness(0);
            // RichTextBox 默认自带一个空段落，会在首行日志上方留出空行，先清掉
            _logBox.Document.Blocks.Clear();
            content.Children.Add(_logBox);

            _logEmpty = MakeText("暂无日志，执行汉化或还原后将在此显示输出", 12, "TextMuted", FontWeights.Normal);
            _logEmpty.HorizontalAlignment = HorizontalAlignment.Center;
            _logEmpty.IsHitTestVisible = false;
            content.Children.Add(_logEmpty);
            Grid.SetRow(content, 2);
            grid.Children.Add(content);

            container.Child = grid;
            return container;
        }

        private UIElement BuildFooter()
        {
            var wrap = new StackPanel { Margin = new Thickness(0, 18, 0, 0) };

            // 分隔线；执行任务时同一位置显示细进度条
            var line = new Grid { Height = 2, Margin = new Thickness(0, 0, 0, 12) };
            var divider = new Border { Height = 1, VerticalAlignment = VerticalAlignment.Center };
            divider.SetResourceReference(Border.BackgroundProperty, "BorderSubtle");
            line.Children.Add(divider);
            _progress = new ProgressBar
            {
                Height = 2,
                IsIndeterminate = true,
                BorderThickness = new Thickness(0),
                Background = Brushes.Transparent,
                Visibility = Visibility.Collapsed
            };
            _progress.SetResourceReference(Control.ForegroundProperty, "Accent");
            line.Children.Add(_progress);
            wrap.Children.Add(line);

            var row = new Grid();
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            _footerIcon = MakeIcon(GlyphInfo, 13, "TextMuted");
            _footerIcon.Margin = new Thickness(2, 1, 8, 0);
            _footerIcon.RenderTransformOrigin = new Point(0.5, 0.5);
            _footerIcon.RenderTransform = new RotateTransform(0);
            Grid.SetColumn(_footerIcon, 0);
            row.Children.Add(_footerIcon);

            _footerStatus = MakeText("正在探测本机环境…", 12, "TextSecondary", FontWeights.Normal);
            _footerStatus.TextTrimming = TextTrimming.CharacterEllipsis;
            Grid.SetColumn(_footerStatus, 1);
            row.Children.Add(_footerStatus);

            var actions = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(12, 0, 0, 0) };
            var logContent = IconText(GlyphLog, "日志", 12);
            _logChevron = MakeIcon(GlyphChevronDown, 9, null);
            _logChevron.Margin = new Thickness(7, 2, 0, 0);
            logContent.Children.Add(_logChevron);
            _btnLogToggle = new Button { Content = logContent, Style = (Style)Resources["GhostButton"], Margin = new Thickness(0, 0, 8, 0), ToolTip = "展开 / 收起执行日志" };
            _btnLogToggle.Click += (s, e) => SetLogExpanded(!_logExpanded);
            var allContent = IconText(GlyphLocalize, "一键全部汉化", 13);
            _btnAllText = (TextBlock)allContent.Children[1];
            _btnAll = new Button { Content = allContent, Style = (Style)Resources["AccentButton"], ToolTip = "依次汉化所有已检测到的目标程序" };
            _btnAll.Click += async (s, e) => await RunActionAsync("all-install");
            actions.Children.Add(_btnLogToggle);
            actions.Children.Add(_btnAll);
            Grid.SetColumn(actions, 2);
            row.Children.Add(actions);

            wrap.Children.Add(row);
            return wrap;
        }

        // ───────────────────────── 视觉状态 ─────────────────────────

        private void UpdateSegVisual()
        {
            Action<Button, bool> apply = (btn, active) =>
            {
                btn.Tag = active ? "active" : null;
                if (active)
                {
                    btn.SetResourceReference(Control.BackgroundProperty, "BgSegActive");
                    btn.SetResourceReference(Control.BorderBrushProperty, "SegActiveBorder");
                    btn.SetResourceReference(Control.ForegroundProperty, "TextPrimary");
                    btn.FontWeight = FontWeights.SemiBold;
                }
                else
                {
                    btn.Background = Brushes.Transparent;
                    btn.BorderBrush = Brushes.Transparent;
                    btn.SetResourceReference(Control.ForegroundProperty, "TextSecondary");
                    btn.FontWeight = FontWeights.Normal;
                }
            };
            apply(_btnSegEn, _brandMode == "english");
            apply(_btnSegCn, _brandMode == "translated");
            apply(_btnSegHide, _brandMode == "hidden");
        }

        private void UpdateRestartHint()
        {
            if (_restartHint == null) return;
            _restartHint.Text = _autoRestart
                ? "汉化前自动关闭运行中的程序，完成后自动重新启动"
                : "静默注入，不打断当前程序，需手动重启后生效";
            _restartHint.ToolTip = _restartHint.Text;
        }

        private void LockLayoutSize()
        {
            if (_sizeLocked || ActualHeight <= 0) return;
            _sizeLocked = true;
            _collapsedHeight = ActualHeight;
            MinHeight = _collapsedHeight;
            SizeToContent = SizeToContent.Manual;
            Height = _collapsedHeight;
        }

        private void SetLogExpanded(bool expanded)
        {
            if (_logExpanded == expanded) return;
            LockLayoutSize();
            _logExpanded = expanded;
            _logContainer.Visibility = expanded ? Visibility.Visible : Visibility.Collapsed;
            _logChevron.Text = expanded ? GlyphChevronUp : GlyphChevronDown;
            if (!_sizeLocked || WindowState != WindowState.Normal) return;

            double baseH = _collapsedHeight > 0 ? _collapsedHeight : ActualHeight;
            if (expanded)
            {
                double target = baseH + 240;
                if (Height < target) Height = target;
            }
            else
            {
                Height = baseH;
            }
            // 展开后若超出屏幕工作区底部，则整体上移
            var wa = SystemParameters.WorkArea;
            if (Height > wa.Height) Height = Math.Max(baseH, wa.Height);
            if (Top + Height > wa.Bottom) Top = Math.Max(wa.Top, wa.Bottom - Height);
        }

        private void SetStatus(string text, string tone)
        {
            _footerStatus.Text = text;
            _footerStatus.ToolTip = text;
            string glyph = GlyphInfo, brush = "TextMuted";
            if (tone == "success") { glyph = GlyphCheck; brush = "Green"; }
            else if (tone == "error") { glyph = GlyphError; brush = "Red"; }
            else if (tone == "warn") { glyph = GlyphWarning; brush = "Amber"; }
            else if (tone == "busy") { glyph = GlyphSync; brush = "Accent"; }
            _footerIcon.Text = glyph;
            _footerIcon.SetResourceReference(TextBlock.ForegroundProperty, brush);
            SetSpinning(tone == "busy");
        }

        private void SetSpinning(bool on)
        {
            if (_spinning == on) return;
            _spinning = on;
            var rt = (RotateTransform)_footerIcon.RenderTransform;
            if (on)
            {
                var anim = new DoubleAnimation(0, 360, new Duration(TimeSpan.FromSeconds(1.2))) { RepeatBehavior = RepeatBehavior.Forever };
                rt.BeginAnimation(RotateTransform.AngleProperty, anim);
            }
            else
            {
                rt.BeginAnimation(RotateTransform.AngleProperty, null);
                rt.Angle = 0;
            }
        }

        private void AppendLog(string line, string tone)
        {
            string stamp = DateTime.Now.ToString("HH:mm:ss");
            _logPlain.Append('[').Append(stamp).Append("] ").AppendLine(line);
            string brushKey = "TextPrimary";
            if (tone == "step") brushKey = "Accent";
            else if (tone == "success") brushKey = "Green";
            else if (tone == "warn") brushKey = "Amber";
            else if (tone == "error") brushKey = "Red";
            else if (tone == "muted") brushKey = "TextMuted";

            var p = new Paragraph { Margin = new Thickness(0, tone == "step" && _logBox.Document.Blocks.Count > 0 ? 8 : 0, 0, 2), LineHeight = 18 };
            var ts = new Run(stamp + "  ");
            ts.SetResourceReference(TextElement.ForegroundProperty, "TextMuted");
            p.Inlines.Add(ts);
            var run = new Run(line);
            run.SetResourceReference(TextElement.ForegroundProperty, brushKey);
            if (tone == "step") run.FontWeight = FontWeights.SemiBold;
            p.Inlines.Add(run);
            _logBox.Document.Blocks.Add(p);
            // 防止超长日志拖慢渲染
            while (_logBox.Document.Blocks.Count > 3000) _logBox.Document.Blocks.Remove(_logBox.Document.Blocks.FirstBlock);
            _logEmpty.Visibility = Visibility.Collapsed;
            _logBox.ScrollToEnd();
        }

        private void SetBusy(bool busy, string statusMsg, string tone)
        {
            _isBusy = busy;
            _progress.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
            if (!string.IsNullOrEmpty(statusMsg)) SetStatus(statusMsg, busy ? "busy" : (tone ?? "idle"));
            UpdateControlsEnabled();
        }

        private void UpdateControlsEnabled()
        {
            _btnRefresh.IsEnabled = !_isBusy;
            _client.DirBtn.IsEnabled = !_isBusy;
            _ide.DirBtn.IsEnabled = !_isBusy;
            _btnSegEn.IsEnabled = !_isBusy;
            _btnSegCn.IsEnabled = !_isBusy;
            _btnSegHide.IsEnabled = !_isBusy;
            _chkAutoRestart.IsEnabled = !_isBusy;

            _client.InstallBtn.IsEnabled = !_isBusy && _clientStatus.Found;
            _client.RestoreBtn.IsEnabled = !_isBusy && _clientStatus.Found && (_clientStatus.HasBackup || _clientStatus.Localized);
            _ide.InstallBtn.IsEnabled = !_isBusy && _ideStatus.Found;
            _ide.RestoreBtn.IsEnabled = !_isBusy && _ideStatus.Found && (_ideStatus.HasBackup || _ideStatus.Localized);
            _btnAll.IsEnabled = !_isBusy && (_clientStatus.Found || _ideStatus.Found);
        }

        private static void SetPill(TargetRow r, string tone, string text)
        {
            r.Pill.SetResourceReference(Border.BackgroundProperty, tone + "Soft");
            r.PillDot.SetResourceReference(Shape.FillProperty, tone);
            r.PillText.SetResourceReference(TextBlock.ForegroundProperty, tone);
            r.PillText.Text = text;
        }

        private void RenderTarget(TargetRow r, TargetStatus st, string customDir, string productName, bool isIde)
        {
            r.RunPill.Visibility = st.Found && st.Running ? Visibility.Visible : Visibility.Collapsed;
            if (!st.Found)
            {
                SetPill(r, "Gray", "未检测到");
                r.VerText.Visibility = Visibility.Collapsed;
                r.InstallBtn.Content = "汉化";
                bool invalid = !string.IsNullOrEmpty(customDir);
                r.SubText.Text = invalid ? "目录无效：" + customDir : "未找到安装目录，点击左侧文件夹图标手动指定";
                r.SubText.SetResourceReference(TextBlock.ForegroundProperty, invalid ? "Red" : "TextMuted");
            }
            else
            {
                SetPill(r, st.Localized ? "Green" : "Blue", st.Localized ? "已汉化" : "官方原版");
                if (!string.IsNullOrEmpty(st.Version))
                {
                    r.VerText.Text = "v" + st.Version;
                    r.VerText.Visibility = Visibility.Visible;
                }
                else r.VerText.Visibility = Visibility.Collapsed;
                r.InstallBtn.Content = st.Localized ? "更新" : "汉化";
                var parts = new List<string>();
                parts.Add(st.DictCount > 0 ? string.Format("{0:N0} 词条", st.DictCount) : "未找到词库文件");
                if (isIde) parts.Add(string.IsNullOrEmpty(st.ZhLangPack) ? "未装官方中文包" : "已装中文语言包");
                parts.Add(st.InstallDir);
                r.SubText.Text = string.Join(" · ", parts);
                r.SubText.SetResourceReference(TextBlock.ForegroundProperty, st.DictCount > 0 ? "TextMuted" : "Amber");
            }
            r.SubText.ToolTip = r.SubText.Text;
            r.DirBtn.ToolTip = string.IsNullOrEmpty(customDir)
                ? "点击手动指定安装目录"
                : "已手动指定目录（左键重选，右键恢复自动探测）";
            r.InstallBtn.ToolTip = st.Localized ? "使用最新词库重新汉化 " + productName : "为 " + productName + " 注入中文汉化";
        }

        private void RenderStatuses()
        {
            RenderTarget(_client, _clientStatus, _customClientDir, "Antigravity 客户端", false);
            RenderTarget(_ide, _ideStatus, _customIdeDir, "Antigravity IDE", true);
            bool anyFound = _clientStatus.Found || _ideStatus.Found;
            bool allLocalized = anyFound
                && (!_clientStatus.Found || _clientStatus.Localized)
                && (!_ideStatus.Found || _ideStatus.Localized);
            _btnAllText.Text = allLocalized ? "一键全部更新" : "一键全部汉化";
            _btnAll.ToolTip = allLocalized ? "使用最新词库依次更新所有已检测到的目标程序" : "依次汉化所有已检测到的目标程序";
            UpdateControlsEnabled();
        }

        private string BuildReadySummary()
        {
            int found = (_clientStatus.Found ? 1 : 0) + (_ideStatus.Found ? 1 : 0);
            if (found == 0) return "未检测到目标程序，可点击文件夹图标手动指定安装目录";
            int localized = (_clientStatus.Found && _clientStatus.Localized ? 1 : 0) + (_ideStatus.Found && _ideStatus.Localized ? 1 : 0);
            return string.Format("就绪 · 已检测到 {0} 个目标程序，{1} 个已汉化", found, localized);
        }

        // ───────────────────────── 业务动作 ─────────────────────────

        private async Task RefreshStatusAsync(bool silent = false)
        {
            int seq = ++_refreshSeq;
            if (!silent) SetStatus("正在探测本机环境…", "busy");
            string cDir = _customClientDir;
            string iDir = _customIdeDir;
            var tuple = await Task.Run(() => Tuple.Create(
                EnvProbe.ProbeClient(_rootDir, cDir),
                EnvProbe.ProbeIde(_rootDir, iDir)
            ));
            // 仅采用最新一次探测结果，避免并发刷新时旧结果覆盖新结果
            if (seq != _refreshSeq) return;
            _clientStatus = tuple.Item1;
            _ideStatus = tuple.Item2;
            RenderStatuses();
            if (!silent && !_isBusy) SetStatus(BuildReadySummary(), "idle");
        }

        private async Task PickFolderAsync(bool isIde)
        {
            using (var dlg = new WinForms.FolderBrowserDialog())
            {
                dlg.Description = isIde ? "选择 Antigravity IDE 安装目录" : "选择 Antigravity 客户端安装目录";
                dlg.ShowNewFolderButton = false;
                string cur = isIde ? _ideStatus.InstallDir : _clientStatus.InstallDir;
                if (!string.IsNullOrEmpty(cur) && Directory.Exists(cur)) dlg.SelectedPath = cur;
                if (dlg.ShowDialog() == WinForms.DialogResult.OK && !string.IsNullOrEmpty(dlg.SelectedPath))
                {
                    if (isIde) _customIdeDir = dlg.SelectedPath;
                    else _customClientDir = dlg.SelectedPath;
                    await RefreshStatusAsync();
                }
            }
        }

        private async Task ResetFolderAsync(bool isIde)
        {
            if (_isBusy) return;
            if (isIde)
            {
                if (string.IsNullOrEmpty(_customIdeDir)) return;
                _customIdeDir = "";
            }
            else
            {
                if (string.IsNullOrEmpty(_customClientDir)) return;
                _customClientDir = "";
            }
            await RefreshStatusAsync();
        }

        private async Task RunActionAsync(string action)
        {
            if (_isBusy) return;
            string nodeExe = EnvProbe.ResolveNodeExe(_rootDir);
            if (string.IsNullOrEmpty(nodeExe))
            {
                MessageBox.Show(this, "未检测到 Node.js (>= 18.0.0)，请先安装 Node.js 后再试。", "缺少运行环境", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            var steps = new List<Tuple<string, string, string>>();
            Func<bool, string, string> buildArgs = (restore, customDir) =>
            {
                var sb = new StringBuilder();
                if (restore) sb.Append("--huifu");
                else sb.Append("--brand-title ").Append(_brandMode);
                if (!_autoRestart) sb.Append(" --no-kill");
                if (!string.IsNullOrWhiteSpace(customDir))
                    sb.Append(" --install-dir \"").Append(customDir.Trim().Replace("\"", "\\\"")).Append('"');
                return sb.ToString();
            };

            if (action == "client-install")
                steps.Add(Tuple.Create("localization_engine.js", buildArgs(false, _customClientDir), "正在汉化 Antigravity 客户端…"));
            else if (action == "client-restore")
                steps.Add(Tuple.Create("localization_engine.js", buildArgs(true, _customClientDir), "正在还原 Antigravity 客户端…"));
            else if (action == "ide-install")
                steps.Add(Tuple.Create("localization_engine_ide.js", buildArgs(false, _customIdeDir), "正在汉化 Antigravity IDE…"));
            else if (action == "ide-restore")
                steps.Add(Tuple.Create("localization_engine_ide.js", buildArgs(true, _customIdeDir), "正在还原 Antigravity IDE…"));
            else if (action == "all-install")
            {
                if (_clientStatus.Found)
                    steps.Add(Tuple.Create("localization_engine.js", buildArgs(false, _customClientDir), "正在汉化 Antigravity 客户端…"));
                if (_ideStatus.Found)
                    steps.Add(Tuple.Create("localization_engine_ide.js", buildArgs(false, _customIdeDir), "正在汉化 Antigravity IDE…"));
            }

            if (steps.Count == 0) return;

            SetBusy(true, steps[0].Item3, null);
            bool allOk = true;

            try
            {
                foreach (var step in steps)
                {
                    SetStatus(step.Item3, "busy");
                    AppendLog("▶ " + step.Item3, "step");
                    bool ok = await RunNodeScriptAsync(nodeExe, Path.Combine(_rootDir, step.Item1), step.Item2);
                    if (!ok) allOk = false;
                }
            }
            catch (Exception ex)
            {
                allOk = false;
                AppendLog("[错误] " + ex.Message, "error");
            }

            await RefreshStatusAsync(true);
            bool isRestore = action.EndsWith("-restore", StringComparison.Ordinal);
            string doneMsg = isRestore
                ? "还原完成，已恢复为官方英文原版"
                : (_autoRestart ? "汉化完成" : "汉化完成，请手动重启目标程序使其生效");
            SetBusy(false, allOk ? doneMsg : "执行出现错误，请查看日志", allOk ? "success" : "error");
            if (!allOk) SetLogExpanded(true);
            else ScheduleDelayedRefresh();
        }

        private async void ScheduleDelayedRefresh()
        {
            try
            {
                // 延迟 1.5s 再静默刷新一次运行状态（捕捉刚自动重启的进程）
                await Task.Delay(1500);
                if (!_isBusy && IsLoaded) await RefreshStatusAsync(true);
            }
            catch { }
        }

        private Task<bool> RunNodeScriptAsync(string nodeExe, string scriptPath, string extraArgs)
        {
            var tcs = new TaskCompletionSource<bool>();
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = nodeExe,
                    Arguments = "\"" + scriptPath + "\" " + extraArgs,
                    WorkingDirectory = _rootDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };

                var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                Action<string, bool> handleLine = (line, isErr) =>
                {
                    if (string.IsNullOrWhiteSpace(line)) return;
                    string tone = isErr ? "error" : "info";
                    if (line.IndexOf("[√]", StringComparison.Ordinal) >= 0 || line.IndexOf("成功", StringComparison.Ordinal) >= 0 || line.IndexOf("完成", StringComparison.Ordinal) >= 0) tone = "success";
                    else if (line.IndexOf("[警告]", StringComparison.Ordinal) >= 0 || line.IndexOf("[!]", StringComparison.Ordinal) >= 0) tone = "warn";
                    else if (line.IndexOf("[错误]", StringComparison.Ordinal) >= 0 || line.IndexOf("失败", StringComparison.Ordinal) >= 0) tone = "error";
                    else if (line.IndexOf("[跳过]", StringComparison.Ordinal) >= 0) tone = "muted";
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        AppendLog(line, tone);
                        // 任务结束后迟到的输出行不再覆盖最终状态
                        if (_isBusy && line.Length <= 64) SetStatus(line, "busy");
                    }));
                };

                proc.OutputDataReceived += (s, e) => { if (e.Data != null) handleLine(e.Data, false); };
                proc.ErrorDataReceived += (s, e) => { if (e.Data != null) handleLine(e.Data, true); };
                proc.Exited += (s, e) =>
                {
                    bool ok = false;
                    try
                    {
                        // 无参 WaitForExit 会等待异步输出流读取完毕，确保日志完整后再判定结束
                        proc.WaitForExit();
                        ok = proc.ExitCode == 0;
                    }
                    catch { }
                    proc.Dispose();
                    tcs.TrySetResult(ok);
                };

                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
            }
            catch (Exception ex)
            {
                Dispatcher.BeginInvoke(new Action(() => AppendLog("[错误] " + ex.Message, "error")));
                tcs.TrySetResult(false);
            }
            return tcs.Task;
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            var app = new Application();
            app.Run(new MainWindow());
        }
    }
}
