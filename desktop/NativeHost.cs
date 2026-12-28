// 墨衡 PDF 6.4.0 · 原生桌面窗口宿主
// 独立 WinForms 窗口内嵌 WebView2，隐藏启动随包 Python 文档引擎；
// 不调用默认浏览器、不创建浏览器标签页，内置单实例、尺寸记忆、拖拽与边缘缩放。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Pipes;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("墨衡 PDF")]
[assembly: AssemblyDescription("墨衡 PDF 6.4.0 · 独立原生文档工作台")]
[assembly: AssemblyCompany("Moheng PDF (Glentao Dev)")]
[assembly: AssemblyProduct("墨衡 PDF 6.4.0 原生桌面工作台")]
[assembly: AssemblyCopyright("Copyright © 2026 Glentao Dev")]
[assembly: AssemblyVersion("6.4.0.0")]
[assembly: AssemblyFileVersion("6.4.0.0")]
[assembly: AssemblyInformationalVersion("6.4.0-native")]
[assembly: ComVisible(false)]

namespace MohengPDF5
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool createdNew;
            string instanceSuffix = Environment.GetEnvironmentVariable("MOHPDF_INSTANCE_SUFFIX") ?? "";
            Mutex instanceMutex = new Mutex(true, "Local\\MohengPDF5-Desktop-Native" + instanceSuffix, out createdNew);
            string pipeName = "MohengPDF5-IPC-" + Math.Abs(Environment.UserName.GetHashCode()).ToString() + "-" + Process.GetCurrentProcess().SessionId + instanceSuffix;
            if (!createdNew)
            {
                // 第二实例：把激活请求（以及命令行文件）交给已运行的窗口，不另起浏览器或服务。
                try
                {
                    using (NamedPipeClientStream client = new NamedPipeClientStream(".", pipeName, PipeDirection.Out))
                    {
                        client.Connect(900);
                        using (StreamWriter writer = new StreamWriter(client, new UTF8Encoding(false)))
                        {
                            writer.WriteLine("ACTIVATE\t" + string.Join("\t", args ?? new string[0]));
                            writer.Flush();
                        }
                    }
                    return 0;
                }
                catch
                {
                    MessageBox.Show("墨衡 PDF 已经在运行，请切换到任务栏中的墨衡 PDF 原生窗口。", "墨衡 PDF 6.4.0", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return 0;
                }
            }
            try
            {
                Application.Run(new NativeWindowForm(args ?? new string[0], pipeName));
                return 0;
            }
            catch (Exception ex)
            {
                try { MessageBox.Show("墨衡 PDF 原生窗口启动异常：" + ex.Message, "墨衡 PDF 6.4.0", MessageBoxButtons.OK, MessageBoxIcon.Error); } catch { }
                return 1;
            }
            finally
            {
                try { instanceMutex.ReleaseMutex(); } catch { }
                try { instanceMutex.Dispose(); } catch { }
            }
        }
    }

    internal sealed class NativeWindowForm : Form
    {
        private const int WM_NCLBUTTONDOWN = 0xA1;
        private const int HTCAPTION = 2;
        private const int HTLEFT = 10, HTRIGHT = 11, HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14, HTBOTTOM = 15, HTBOTTOMLEFT = 16, HTBOTTOMRIGHT = 17;

        [DllImport("user32.dll")] private static extern bool ReleaseCapture();
        [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int cmd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern uint RegisterWindowMessage(string message);
        [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        private static readonly IntPtr HwndBroadcast = new IntPtr(0xFFFF);
        private readonly string[] startArgs;
        private readonly string pipeName;
        private readonly uint activateMessage = RegisterWindowMessage("MohengPDF5.Native.Activate");

        private string exeDir, appDir, pythonExe, engineScript, hostDataDir, webviewDataDir, engineTempDir;
        private string logPath, readyUrl, serverBase;
        private int serverPort;
        private StreamWriter log;
        private readonly object logLock = new object();

        private Process serverProcess;
        private ManualResetEvent serverReady;
        private volatile string pendingServerUrl;
        private volatile string serverFailure;
        private bool closing;
        private bool coreReady;
        private bool restoringState;
        private bool debugMode;

        private WebView2 webView;
        private SplashPanel splash;
        private readonly List<string> pendingPaths = new List<string>();

        public NativeWindowForm(string[] args, string pipeNameValue)
        {
            startArgs = args;
            pipeName = pipeNameValue;
            exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            appDir = Path.Combine(exeDir, "app");
            pythonExe = Path.Combine(appDir, @"runtime\python\python.exe");
            engineScript = Path.Combine(appDir, @"engine\mohpdf_engine.py");
            hostDataDir = ChooseHostDataDir();
            webviewDataDir = ChooseWebViewDataDir();
            engineTempDir = ChooseEngineTempDir();

            Text = "墨衡 PDF 6.4.0";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.Dpi;
            BackColor = Color.FromArgb(23, 32, 29);
            Padding = new Padding(1);
            DoubleBuffered = true;
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint, true);
            MinimumSize = new Size(1040, 700);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            ApplyInitialWindowBounds();
            Shown += OnShown;
            Load += OnLoad;
            Resize += OnResizeEvent;
            FormClosing += OnClosing;
        }

        private static string ChooseHostDataDir()
        {
            string envDir = Environment.GetEnvironmentVariable("MOHPDF_HOST_DATA");
            if (!string.IsNullOrEmpty(envDir))
            {
                try { Directory.CreateDirectory(envDir); return envDir; } catch { }
            }
            string baseDir = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string[] candidates = new string[] {
                string.IsNullOrEmpty(baseDir) ? null : Path.Combine(baseDir, @"MohPDF\v5"),
                Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"app\runtime-data")
            };
            foreach (string candidate in candidates)
            {
                if (string.IsNullOrEmpty(candidate)) continue;
                try
                {
                    Directory.CreateDirectory(candidate);
                    string probe = Path.Combine(candidate, ".write-" + Process.GetCurrentProcess().Id + ".tmp");
                    File.WriteAllText(probe, "ok");
                    File.Delete(probe);
                    return candidate;
                }
                catch { }
            }
            return Path.Combine(Path.GetTempPath(), "MohPDF-v5");
        }

        private string ChooseWebViewDataDir()
        {
            string env = Environment.GetEnvironmentVariable("MOHPDF_WEBVIEW_DATA");
            if (!string.IsNullOrEmpty(env))
            {
                try { Directory.CreateDirectory(env); return env; } catch { }
            }
            return Path.Combine(hostDataDir, "webview2");
        }

        private static string ChooseEngineTempDir()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string publicDocs = Environment.GetFolderPath(Environment.SpecialFolder.CommonDocuments);
            string[] candidates = new string[] {
                string.IsNullOrEmpty(local) ? null : Path.Combine(local, @"MohPDF\v5\tmp"),
                string.IsNullOrEmpty(publicDocs) ? null : Path.Combine(publicDocs, @"MohPDF\tmp")
            };
            foreach (string candidate in candidates)
            {
                if (string.IsNullOrEmpty(candidate) || !IsAscii(candidate)) continue;
                try
                {
                    Directory.CreateDirectory(candidate);
                    string probe = Path.Combine(candidate, ".write-" + Process.GetCurrentProcess().Id + ".tmp");
                    File.WriteAllText(probe, "ok"); File.Delete(probe);
                    return candidate;
                }
                catch { }
            }
            return null;
        }

        private static bool IsAscii(string value)
        {
            foreach (char c in value) { if (c > 127) return false; }
            return true;
        }

        // ── 窗口状态 ─────────────────────────────────────────────
        private string StateFile { get { return Path.Combine(hostDataDir, "window-state.txt"); } }

        private void ApplyInitialWindowBounds()
        {
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            int w = Math.Min(1560, (int)(area.Width * 0.90));
            int h = Math.Min(950, (int)(area.Height * 0.91));
            w = Math.Max(1060, w); h = Math.Max(700, h);
            Bounds = new Rectangle(area.Left + Math.Max(0, (area.Width - w) / 2), area.Top + Math.Max(0, (area.Height - h) / 2), w, h);

            try
            {
                if (!File.Exists(StateFile)) return;
                string[] lines = File.ReadAllLines(StateFile, Encoding.UTF8);
                Rectangle saved = Bounds; bool maximized = false;
                foreach (string line in lines)
                {
                    int eq = line.IndexOf('='); if (eq <= 0) continue;
                    string key = line.Substring(0, eq).Trim(); string val = line.Substring(eq + 1).Trim(); int n;
                    if (!int.TryParse(val, out n)) continue;
                    if (key == "Left") saved.X = n; else if (key == "Top") saved.Y = n; else if (key == "Width") saved.Width = n; else if (key == "Height") saved.Height = n; else if (key == "Maximized") maximized = n != 0;
                }
                Rectangle virtualScreen = SystemInformation.VirtualScreen;
                Rectangle visible = Rectangle.Intersect(saved, virtualScreen);
                if (saved.Width >= 1040 && saved.Height >= 700 && visible.Width >= 260 && visible.Height >= 140)
                {
                    StartPosition = FormStartPosition.Manual;
                    Bounds = saved;
                    if (maximized) { restoringState = true; }
                }
            }
            catch { }
        }

        private void SaveWindowState()
        {
            try
            {
                Rectangle b = Bounds;
                if (WindowState == FormWindowState.Maximized && RestoreBounds.Width > 0) b = RestoreBounds;
                bool max = WindowState == FormWindowState.Maximized;
                string text = "Left=" + b.X + "\r\nTop=" + b.Y + "\r\nWidth=" + b.Width + "\r\nHeight=" + b.Height + "\r\nMaximized=" + (max ? "1" : "0") + "\r\n";
                File.WriteAllText(StateFile, text, new UTF8Encoding(false));
            }
            catch { }
        }

        private void ToggleMaximize()
        {
            if (WindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Normal;
            }
            else
            {
                Screen screen = Screen.FromHandle(Handle);
                MaximizedBounds = screen.WorkingArea;
                WindowState = FormWindowState.Maximized;
            }
            PostNativeState();
        }

        private void OnResizeEvent(object sender, EventArgs e)
        {
            if (!restoringState) PostNativeState();
        }

        private void PostNativeState()
        {
            try
            {
                if (webView != null && webView.CoreWebView2 != null && coreReady)
                    webView.CoreWebView2.PostWebMessageAsJson("{\"type\":\"state\",\"maximized\":" + (WindowState == FormWindowState.Maximized ? "true" : "false") + "}");
            }
            catch { }
        }

        protected override void WndProc(ref Message m)
        {
            if (activateMessage != 0 && m.Msg == (int)activateMessage)
            {
                BringToFrontWindow();
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                int round = 2; // DWMWCP_ROUND on Windows 11; ignored on earlier systems.
                DwmSetWindowAttribute(Handle, 33, ref round, sizeof(int));
            }
            catch { }
        }

        // ── 启动 ─────────────────────────────────────────────────
        private void OnLoad(object sender, EventArgs e)
        {
            if (restoringState)
            {
                restoringState = false;
                BeginInvoke((MethodInvoker)delegate { ToggleMaximize(); });
            }
            StartPipeServer();
        }

        private void OnShown(object sender, EventArgs e)
        {
            splash = new SplashPanel();
            splash.Dock = DockStyle.Fill;
            Controls.Add(splash);
            splash.BringToFront();
            InitializeHostAsync();
        }

        private async void InitializeHostAsync()
        {
            try
            {
                if (!File.Exists(pythonExe) || !File.Exists(engineScript))
                {
                    FailStartup("墨衡 PDF 6.4.0 安装不完整：缺少 app\\runtime 或 app\\engine。\r\n请完整解压发行包后重试。");
                    return;
                }
                OpenLog();
                WriteLog("native host 6.4.0 start exeDir=" + exeDir + " hostData=" + hostDataDir + " webviewData=" + webviewDataDir);
                if (splash != null) splash.SetStatus("正在唤醒本地文档引擎…", "所有文件都在本机处理");
                string url = await Task.Run((Func<string>)StartServer);
                if (string.IsNullOrEmpty(url)) return;
                readyUrl = url;
                Uri uri = new Uri(url);
                serverBase = uri.GetLeftPart(UriPartial.Authority);
                serverPort = uri.Port;
                try { Directory.CreateDirectory(Path.Combine(appDir, "runtime-data")); File.WriteAllText(Path.Combine(appDir, @"runtime-data\instance.url"), url, new UTF8Encoding(false)); } catch { }
                WriteLog("server ready " + url);
                if (splash != null) splash.SetStatus("正在铺开你的案头…", "原生窗口已就绪");
                await InitializeWebViewAsync(url);
            }
            catch (Exception ex)
            {
                WriteLog("startup exception " + ex.ToString());
                FailStartup("启动墨衡 PDF 6.4.0 时遇到问题：" + ex.Message + "\r\n\r\n诊断日志：" + (logPath ?? "(尚未建立)"));
            }
        }

        private string StartServer()
        {
            serverReady = new ManualResetEvent(false);
            pendingServerUrl = null;
            serverFailure = null;
            StringBuilder arguments = new StringBuilder();
            arguments.Append("-m backend.server --root ").Append(Quote(appDir));
            arguments.Append(" --host 127.0.0.1 --port 0 --idle-exit 120");

            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = pythonExe;
            info.Arguments = arguments.ToString();
            info.WorkingDirectory = appDir;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            info.EnvironmentVariables["PYTHONPATH"] = appDir;
            info.EnvironmentVariables["PYTHONUTF8"] = "1";
            info.EnvironmentVariables["PYTHONIOENCODING"] = "utf-8";
            info.EnvironmentVariables["PYTHONUNBUFFERED"] = "1";
            info.EnvironmentVariables["MOHPDF_HOME"] = appDir;
            info.EnvironmentVariables["MOHPDF_ENGINE"] = engineScript;
            info.EnvironmentVariables["MOHPDF_APP_DIR"] = appDir;
            info.EnvironmentVariables["MOHPDF_NO_BROWSER"] = "1";
            info.EnvironmentVariables["MOHPDF_NATIVE_HOST"] = "1";
            if (!string.IsNullOrEmpty(engineTempDir))
            {
                info.EnvironmentVariables["TEMP"] = engineTempDir;
                info.EnvironmentVariables["TMP"] = engineTempDir;
            }

            Process child = new Process();
            child.StartInfo = info;
            child.EnableRaisingEvents = true;
            child.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data == null) return;
                WriteLog(e.Data);
                if (pendingServerUrl == null && e.Data.StartsWith("{") && e.Data.Contains("\"url\""))
                {
                    Match match = Regex.Match(e.Data, "\"url\"\\s*:\\s*\"(http://127\\.0\\.0\\.1:\\d+)\"");
                    if (match.Success) { pendingServerUrl = match.Groups[1].Value; serverReady.Set(); }
                }
            };
            child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null) WriteLog("[stderr] " + e.Data);
            };
            child.Exited += delegate(object sender, EventArgs e)
            {
                if (pendingServerUrl == null && serverFailure == null) serverFailure = "本地服务提前退出，退出码 " + SafeExitCode(child);
                serverReady.Set();
            };
            if (!child.Start()) throw new InvalidOperationException("未能创建内置文档服务进程");
            serverProcess = child;
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();

            DateTime deadline = DateTime.UtcNow.AddSeconds(45);
            while (!serverReady.WaitOne(100))
            {
                if (DateTime.UtcNow > deadline) break;
            }
            if (pendingServerUrl == null)
            {
                string why = serverFailure ?? "本地服务在 45 秒内没有报告就绪";
                WriteLog("server startup failed: " + why);
                try { if (!child.HasExited) child.Kill(); } catch { }
                FailStartup("墨衡 PDF 本地文档引擎未就绪：" + why + "\r\n\r\n诊断日志：" + (logPath ?? "(日志不可写)"));
                return null;
            }
            return pendingServerUrl;
        }

        private static string SafeExitCode(Process process)
        {
            try { return process.ExitCode.ToString(); } catch { return "未知"; }
        }

        private void FailStartup(string message)
        {
            WriteLog("FATAL " + message.Replace("\r", " ").Replace("\n", " "));
            if (IsHandleCreated && InvokeRequired)
            {
                try { BeginInvoke((MethodInvoker)delegate { FailStartup(message); }); } catch { }
                return;
            }
            try { if (splash != null) splash.SetError(message); } catch { }
            try { MessageBox.Show(this, message, "墨衡 PDF 6.4.0", MessageBoxButtons.OK, MessageBoxIcon.Error); } catch { }
            try { Close(); } catch { }
        }

        // ── WebView2 初始化 ──────────────────────────────────────
        private async Task InitializeWebViewAsync(string url)
        {
            string debugPort = Environment.GetEnvironmentVariable("MOHPDF_WEBVIEW_DEBUG_PORT") ?? "";
            debugMode = !string.IsNullOrEmpty(debugPort);
            Directory.CreateDirectory(webviewDataDir);

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.FromArgb(23, 32, 29);
            Controls.Add(webView);
            webView.SendToBack();
            if (splash != null) splash.BringToFront();

            string browserArgs = null;
            if (debugMode) browserArgs = "--remote-debugging-port=" + debugPort + " --remote-allow-origins=*";
            CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions(browserArgs, null, null, false, null);
            CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, webviewDataDir, options);
            await webView.EnsureCoreWebView2Async(environment);
            CoreWebView2 core = webView.CoreWebView2;
            if (core == null) throw new InvalidOperationException("WebView2 内核初始化失败");

            try { webView.AllowExternalDrop = true; } catch { }
            CoreWebView2Settings settings = core.Settings;
            settings.AreDevToolsEnabled = debugMode;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsPinchZoomEnabled = false;
            settings.IsBuiltInErrorPageEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsWebMessageEnabled = true;

            core.NavigationStarting += OnNavigationStarting;
            core.NewWindowRequested += OnNewWindowRequested;
            core.PermissionRequested += OnPermissionRequested;
            core.WebMessageReceived += OnWebMessageReceived;
            core.NavigationCompleted += OnNavigationCompleted;
            core.ProcessFailed += OnProcessFailed;
            core.Navigate(url);
        }

        private bool IsInternalUri(string uriText)
        {
            try
            {
                Uri uri = new Uri(uriText);
                if (uri.Scheme == "about" || uri.Scheme == "data") return true;
                if (uri.Scheme != Uri.UriSchemeHttp) return false;
                if (uri.Port != serverPort) return false;
                return uri.Host == "127.0.0.1" || uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (IsInternalUri(e.Uri)) return;
            e.Cancel = true;
            OpenExternal(e.Uri);
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        }

        private void OpenExternal(string uriText)
        {
            try
            {
                Uri uri;
                if (!Uri.TryCreate(uriText ?? "", UriKind.Absolute, out uri)) return;
                if (uri.Scheme != "http" && uri.Scheme != "https" && uri.Scheme != "mailto") return;
                ProcessStartInfo psi = new ProcessStartInfo(uri.AbsoluteUri);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex) { WriteLog("external link error " + ex.Message); }
        }

        private void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            e.State = CoreWebView2PermissionState.Deny;
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!e.IsSuccess)
            {
                if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                FailStartup("桌面界面加载失败（" + e.WebErrorStatus.ToString() + "）。\r\n诊断日志：" + (logPath ?? ""));
                return;
            }
            coreReady = true;
            try { if (webView != null) { webView.Visible = true; webView.BringToFront(); webView.Focus(); } } catch { }
            if (splash != null) splash.Visible = false;
            PostNativeState();
            WriteLog("ui loaded " + readyUrl);

            // 命令行传入的文档路径，或第二个实例转发的路径。
            List<string> launchFiles = new List<string>();
            foreach (string arg in startArgs)
            {
                if (!string.IsNullOrEmpty(arg) && !arg.StartsWith("--")) launchFiles.Add(arg);
            }
            if (launchFiles.Count > 0) OpenPathsInUi(launchFiles.ToArray());
            FlushPendingPaths();
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            WriteLog("webview process failed: " + e.ProcessFailedKind.ToString());
            if (closing) return;
            try
            {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited && webView != null && webView.CoreWebView2 != null)
                {
                    BeginInvoke((MethodInvoker)delegate { try { webView.Reload(); } catch { } });
                }
            }
            catch { }
        }

        private static string JsonStringValue(string json, string key)
        {
            Match match = Regex.Match(json ?? "", "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            return match.Success ? JsonUnescape(match.Groups[1].Value) : "";
        }

        private static string JsonUnescape(string value)
        {
            if (string.IsNullOrEmpty(value)) return "";
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                if (c != '\\' || i + 1 >= value.Length) { b.Append(c); continue; }
                char n = value[++i];
                if (n == 'n') b.Append('\n');
                else if (n == 'r') b.Append('\r');
                else if (n == 't') b.Append('\t');
                else if (n == 'b') b.Append('\b');
                else if (n == 'f') b.Append('\f');
                else if (n == '"') b.Append('"');
                else if (n == '\\') b.Append('\\');
                else if (n == '/') b.Append('/');
                else if (n == 'u' && i + 4 < value.Length)
                {
                    int code;
                    if (int.TryParse(value.Substring(i + 1, 4), System.Globalization.NumberStyles.HexNumber, null, out code))
                    {
                        b.Append((char)code); i += 4;
                    }
                    else b.Append("\\u");
                }
                else b.Append(n);
            }
            return b.ToString();
        }

        private static string BuildCfHtml(string fragment)
        {
            const string prefix = "<html><head><meta charset=\"utf-8\"></head><body><!--StartFragment-->";
            const string suffix = "<!--EndFragment--></body></html>";
            const string template = "Version:1.0\r\nStartHTML:{0:D10}\r\nEndHTML:{1:D10}\r\nStartFragment:{2:D10}\r\nEndFragment:{3:D10}\r\n";
            byte[] fragBytes = Encoding.UTF8.GetBytes(fragment ?? "");
            int headerLen = Encoding.ASCII.GetByteCount(string.Format(template, 0, 0, 0, 0));
            int startHtml = headerLen;
            int startFrag = startHtml + Encoding.UTF8.GetByteCount(prefix);
            int endFrag = startFrag + fragBytes.Length;
            int endHtml = endFrag + Encoding.UTF8.GetByteCount(suffix);
            string header = string.Format(template, startHtml, endHtml, startFrag, endFrag);
            return header + prefix + (fragment ?? "") + suffix;
        }

        private void HandleClipboardMessage(string json)
        {
            string id = JsonStringValue(json, "id");
            string action = JsonStringValue(json, "action");
            bool ok = false;
            string error = "";
            try
            {
                if (action == "writeRich")
                {
                    string html = JsonStringValue(json, "html");
                    string text = JsonStringValue(json, "text");
                    string tsv = JsonStringValue(json, "tsv");
                    string plain = !string.IsNullOrEmpty(text) ? text : tsv;
                    DataObject data = new DataObject();
                    data.SetData(DataFormats.UnicodeText, plain ?? "");
                    if (!string.IsNullOrEmpty(html))
                    {
                        // CF_HTML is a UTF-8 byte stream on Windows.  Passing a
                        // .NET string here lets WinForms re-encode with the ANSI
                        // code page and corrupt Chinese table cells; write raw
                        // UTF-8 bytes through a MemoryStream instead.
                        byte[] htmlBytes = Encoding.UTF8.GetBytes(BuildCfHtml(html));
                        data.SetData("HTML Format", false, new MemoryStream(htmlBytes));
                    }
                    Clipboard.SetDataObject(data, true);
                    ok = true;
                }
                else if (action == "writeImage")
                {
                    byte[] png = Convert.FromBase64String(JsonStringValue(json, "png"));
                    using (MemoryStream ms = new MemoryStream(png))
                    using (Image image = Image.FromStream(ms))
                    {
                        DataObject data = new DataObject();
                        data.SetData(DataFormats.Bitmap, true, image);
                        data.SetData("PNG", false, new MemoryStream(png));
                        Clipboard.SetDataObject(data, true);
                    }
                    ok = true;
                }
            }
            catch (Exception ex) { error = ex.Message; }
            try
            {
                webView.CoreWebView2.PostWebMessageAsJson("{\"type\":\"clipboard-result\",\"id\":\"" + JsonEscape(id) + "\",\"ok\":" + (ok ? "true" : "false") + ",\"error\":\"" + JsonEscape(error) + "\"}");
            }
            catch { }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string json;
            try { json = e.WebMessageAsJson; } catch { return; }
            if (!string.IsNullOrEmpty(json) && json.IndexOf("\"type\":\"clipboard\"", StringComparison.Ordinal) >= 0) { HandleClipboardMessage(json); return; }
            if (string.IsNullOrEmpty(json) || json.IndexOf("\"type\":\"window\"", StringComparison.Ordinal) < 0) return;
            string action = JsonStringValue(json, "action");
            if (action == "minimize") { WindowState = FormWindowState.Minimized; }
            else if (action == "maximize") { ToggleMaximize(); }
            else if (action == "close") { Close(); }
            else if (action == "drag")
            {
                ReleaseCapture();
                SendMessage(Handle, WM_NCLBUTTONDOWN, new IntPtr(HTCAPTION), IntPtr.Zero);
            }
            else if (action == "resize")
            {
                string edge = JsonStringValue(json, "edge");
                int code = 0;
                if (edge == "left") code = HTLEFT; else if (edge == "right") code = HTRIGHT;
                else if (edge == "top") code = HTTOP; else if (edge == "bottom") code = HTBOTTOM;
                else if (edge == "topleft") code = HTTOPLEFT; else if (edge == "topright") code = HTTOPRIGHT;
                else if (edge == "bottomleft") code = HTBOTTOMLEFT; else if (edge == "bottomright") code = HTBOTTOMRIGHT;
                if (code != 0)
                {
                    ReleaseCapture();
                    SendMessage(Handle, WM_NCLBUTTONDOWN, new IntPtr(code), IntPtr.Zero);
                }
            }
            else if (action == "ready") { PostNativeState(); }
        }

        // ── 文件打开与单实例通信 ─────────────────────────────────
        private static string JsonEscape(string value)
        {
            StringBuilder b = new StringBuilder();
            foreach (char c in value ?? "")
            {
                switch (c)
                {
                    case '\\': b.Append("\\\\"); break;
                    case '"': b.Append("\\\""); break;
                    case '\b': b.Append("\\b"); break;
                    case '\f': b.Append("\\f"); break;
                    case '\n': b.Append("\\n"); break;
                    case '\r': b.Append("\\r"); break;
                    case '\t': b.Append("\\t"); break;
                    default:
                        if (c < 32) b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c);
                        break;
                }
            }
            return b.ToString();
        }

        private void OpenPathsInUi(string[] paths)
        {
            if (paths == null || paths.Length == 0) return;
            if (webView == null || webView.CoreWebView2 == null || !coreReady)
            {
                pendingPaths.AddRange(paths);
                return;
            }
            List<string> items = new List<string>();
            foreach (string p in paths) { if (!string.IsNullOrEmpty(p)) items.Add("\"" + JsonEscape(p) + "\""); }
            if (items.Count == 0) return;
            string script = "(function(){try{if(window.MohShell&&window.MohShell.openPaths){window.MohShell.openPaths([" + string.Join(",", items.ToArray()) + "]);}}catch(e){}})();";
            try { webView.CoreWebView2.ExecuteScriptAsync(script); WriteLog("open paths requested: " + string.Join(" | ", paths)); }
            catch (Exception ex) { WriteLog("open paths script error " + ex.Message); }
        }

        private void FlushPendingPaths()
        {
            if (pendingPaths.Count == 0) return;
            string[] copy = pendingPaths.ToArray();
            pendingPaths.Clear();
            OpenPathsInUi(copy);
        }

        private void StartPipeServer()
        {
            Thread thread = new Thread(delegate()
            {
                while (!closing)
                {
                    try
                    {
                        using (NamedPipeServerStream pipe = new NamedPipeServerStream(pipeName, PipeDirection.In, 4, PipeTransmissionMode.Byte, PipeOptions.None))
                        {
                            pipe.WaitForConnection();
                            using (StreamReader reader = new StreamReader(pipe, Encoding.UTF8))
                            {
                                string line = reader.ReadLine();
                                if (string.IsNullOrEmpty(line)) continue;
                                string[] parts = line.Split('\t');
                                if (parts.Length == 0 || parts[0] != "ACTIVATE") continue;
                                List<string> paths = new List<string>();
                                for (int i = 1; i < parts.Length; i++) { if (!string.IsNullOrEmpty(parts[i])) paths.Add(parts[i]); }
                                string[] pathArray = paths.ToArray();
                                if (!closing)
                                {
                                    BeginInvoke((MethodInvoker)delegate
                                    {
                                        BringToFrontWindow();
                                        if (pathArray.Length > 0) OpenPathsInUi(pathArray);
                                    });
                                }
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        if (!closing) { WriteLog("pipe server error " + ex.Message); Thread.Sleep(150); }
                    }
                }
            });
            thread.IsBackground = true;
            thread.Name = "MohengPDF IPC";
            thread.Start();
        }

        private void BringToFrontWindow()
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Show();
            Activate();
            BringToFront();
            try { SetForegroundWindow(Handle); } catch { }
            try { PostMessage(Handle, activateMessage, IntPtr.Zero, IntPtr.Zero); } catch { }
        }

        // ── 日志与退出 ───────────────────────────────────────────
        private void OpenLog()
        {
            try
            {
                string logDir = Path.Combine(hostDataDir, "logs");
                Directory.CreateDirectory(logDir);
                logPath = Path.Combine(logDir, "native-shell-latest.log");
                log = new StreamWriter(new FileStream(logPath, FileMode.Create, FileAccess.Write, FileShare.ReadWrite), new UTF8Encoding(false));
                log.AutoFlush = true;
                log.WriteLine("Moheng PDF 6.4.0 native shell started " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            }
            catch { log = null; }
        }

        private void WriteLog(string line)
        {
            lock (logLock)
            {
                if (log == null) return;
                try { log.WriteLine(DateTime.Now.ToString("HH:mm:ss.fff") + " " + line); } catch { }
            }
        }

        private void OnClosing(object sender, FormClosingEventArgs e)
        {
            closing = true;
            SaveWindowState();
            try { if (webView != null) { webView.Dispose(); webView = null; } } catch { }
            try
            {
                if (serverProcess != null && !serverProcess.HasExited)
                {
                    WriteLog("stopping local server pid=" + serverProcess.Id);
                    serverProcess.Kill();
                    serverProcess.WaitForExit(1800);
                }
            }
            catch { }
            lock (logLock) { try { if (log != null) { log.WriteLine("native shell closed"); log.Dispose(); } } catch { } log = null; }
        }

        private static string Quote(string value)
        {
            if (value == null) return "\"\"";
            StringBuilder b = new StringBuilder("\"");
            int slashes = 0;
            foreach (char c in value)
            {
                if (c == '\\') slashes++;
                else if (c == '"') { b.Append('\\', slashes * 2 + 1); b.Append('"'); slashes = 0; }
                else { if (slashes > 0) { b.Append('\\', slashes); slashes = 0; } b.Append(c); }
            }
            if (slashes > 0) b.Append('\\', slashes * 2);
            b.Append('"');
            return b.ToString();
        }
    }

    // 启动遮罩：深墨底 + 朱砂印 + 呼吸式载入条，服务就绪后显示桌面界面。
    internal sealed class SplashPanel : Panel
    {
        private readonly System.Windows.Forms.Timer timer;
        private float phase;
        private string status = "正在唤醒本地文档引擎…";
        private string detail = "所有文件都在本机处理";
        private string errorText;
        private bool failed;

        public SplashPanel()
        {
            DoubleBuffered = true;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = Color.FromArgb(23, 32, 29);
            timer = new System.Windows.Forms.Timer();
            timer.Interval = 36;
            timer.Tick += delegate(object s, EventArgs e) { phase += 0.055f; if (phase > 100f) phase = 0f; Invalidate(); };
            timer.Start();
        }

        public void SetStatus(string main, string sub)
        {
            if (IsHandleCreated && InvokeRequired) { BeginInvoke((MethodInvoker)delegate { SetStatus(main, sub); }); return; }
            status = main ?? ""; detail = sub ?? ""; failed = false; errorText = null; Invalidate();
        }

        public void SetError(string message)
        {
            if (IsHandleCreated && InvokeRequired) { BeginInvoke((MethodInvoker)delegate { SetError(message); }); return; }
            failed = true; status = "启动没有完成"; errorText = message ?? ""; detail = "请查看诊断日志，或重新解压完整的发行包"; timer.Stop(); Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            Rectangle r = ClientRectangle;
            using (LinearGradientBrush bg = new LinearGradientBrush(r, Color.FromArgb(20, 29, 26), Color.FromArgb(29, 45, 39), 115f)) g.FillRectangle(bg, r);
            // 背景的纸纹光晕
            using (GraphicsPath halo = new GraphicsPath())
            {
                halo.AddEllipse(r.Width - 390, -210, 560, 560);
                using (PathGradientBrush pb = new PathGradientBrush(halo))
                {
                    pb.CenterColor = Color.FromArgb(46, 204, 122, 88);
                    pb.SurroundColors = new Color[] { Color.FromArgb(0, 204, 122, 88) };
                    g.FillPath(pb, halo);
                }
            }
            float scale = Math.Min(1.0f, Math.Max(0.76f, r.Width / 1240f));
            int left = Math.Max(44, (r.Width - (int)(720 * scale)) / 2);
            int top = r.Height / 2 - (int)(98 * scale);
            int seal = (int)(66 * scale);

            using (GraphicsPath sp = RoundedRect(new Rectangle(left, top, seal, seal), (int)(16 * scale)))
            using (LinearGradientBrush sb = new LinearGradientBrush(new Rectangle(left, top, seal + 1, seal + 1), Color.FromArgb(225, 116, 84), Color.FromArgb(180, 70, 48), 145f))
                g.FillPath(sb, sp);
            using (Font se = new Font("Noto Serif SC", 37f * scale, FontStyle.Bold, GraphicsUnit.Pixel))
            using (StringFormat sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            using (SolidBrush white = new SolidBrush(Color.FromArgb(255, 248, 237)))
                g.DrawString("墨", se, white, new RectangleF(left, top + 1, seal, seal), sf);

            int tx = left + seal + (int)(20 * scale);
            using (SolidBrush offWhite = new SolidBrush(Color.FromArgb(242, 236, 224)))
            using (SolidBrush soft = new SolidBrush(Color.FromArgb(146, 164, 152)))
            using (SolidBrush accent = new SolidBrush(Color.FromArgb(230, 135, 103)))
            using (Font title = new Font("Noto Serif SC", 35f * scale, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font small = new Font("Bahnschrift", 10f * scale, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font sub = new Font("Noto Sans SC", 10.5f * scale, FontStyle.Regular, GraphicsUnit.Pixel))
            using (Font stat = new Font("Noto Sans SC", 13f * scale, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                g.DrawString("墨衡", title, offWhite, tx - 2, top - 5);
                g.DrawString("MOHENG  PDF  STUDIO   /   6.4.0", small, accent, tx + (int)(2 * scale), top + (int)(46 * scale));
                g.DrawString(status, stat, offWhite, tx, top + (int)(95 * scale));
                g.DrawString(detail, sub, soft, tx + (int)(1 * scale), top + (int)(122 * scale));

                if (!failed)
                {
                    int bx = tx, by = top + (int)(155 * scale), bw = (int)(260 * scale), bh = Math.Max(2, (int)(2 * scale));
                    using (SolidBrush track = new SolidBrush(Color.FromArgb(36, 255, 255, 255))) g.FillRectangle(track, bx, by, bw, bh);
                    float pos = (phase % 1.0f);
                    int fw = (int)(bw * 0.34f);
                    int fx = bx + (int)((bw - fw) * (0.5f - 0.5f * (float)Math.Cos(pos * Math.PI * 2)));
                    using (SolidBrush bar = new SolidBrush(Color.FromArgb(224, 126, 92))) g.FillRectangle(bar, fx, by, fw, bh);
                }
            }

            if (failed && !string.IsNullOrEmpty(errorText))
            {
                using (SolidBrush errBrush = new SolidBrush(Color.FromArgb(240, 245, 199, 182)))
                using (Font ef = new Font("Noto Sans SC", 12f * scale, FontStyle.Regular, GraphicsUnit.Pixel))
                {
                    RectangleF er = new RectangleF(left, r.Height / 2 + 34, Math.Min(860, r.Width - left * 2), 240);
                    using (StringFormat fs = new StringFormat { Trimming = StringTrimming.EllipsisCharacter })
                    {
                        fs.FormatFlags = StringFormatFlags.LineLimit;
                        g.DrawString(errorText, ef, errBrush, er, fs);
                    }
                }
            }

            using (Font foot = new Font("Noto Sans SC", 10f * scale, FontStyle.Regular, GraphicsUnit.Pixel))
            using (SolidBrush footBrush = new SolidBrush(Color.FromArgb(102, 133, 151, 141)))
            using (StringFormat cf = new StringFormat { Alignment = StringAlignment.Center })
                g.DrawString("独立桌面窗口   ·   本地文档引擎   ·   不经过浏览器", foot, footBrush, new RectangleF(0, r.Height - (int)(58 * scale), r.Width, 24), cf);

            using (Font brand = new Font("Bahnschrift", 9f * scale, FontStyle.Bold, GraphicsUnit.Pixel))
            using (SolidBrush dim = new SolidBrush(Color.FromArgb(78, 112, 132, 121)))
                g.DrawString("CASE FILE  /  2026", brand, dim, left, r.Height - (int)(58 * scale));
        }

        private static GraphicsPath RoundedRect(Rectangle r, int radius)
        {
            GraphicsPath path = new GraphicsPath();
            int d = radius * 2;
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) timer.Dispose();
            base.Dispose(disposing);
        }
    }
}
