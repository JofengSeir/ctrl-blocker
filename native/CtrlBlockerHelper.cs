using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

struct RECT { public int Left, Top, Right, Bottom; }
struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

[StructLayout(LayoutKind.Sequential)] struct RAWINPUTDEVICE { public ushort UsagePage; public ushort Usage; public uint Flags; public IntPtr Target; }
[StructLayout(LayoutKind.Sequential)] struct RAWINPUTHEADER { public uint dwType; public uint dwSize; public IntPtr hDevice; public IntPtr wParam; }
[StructLayout(LayoutKind.Sequential)] struct RAWKEYBOARD { public ushort MakeCode; public ushort Flags; public ushort Reserved; public ushort VKey; public uint Message; public uint ExtraInformation; }
[StructLayout(LayoutKind.Sequential)] struct RAWINPUT { public RAWINPUTHEADER header; public RAWKEYBOARD keyboard; }

class HotkeyDef
{
    public uint Mods;
    public int Vk;
    public HotkeyDef(uint mods, int vk) { Mods = mods; Vk = vk; }
}

class MessageWindow : Form
{
    public MessageWindow()
    {
        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Location = new System.Drawing.Point(-20000, -20000);
        Size = new System.Drawing.Size(1, 1);
        Text = "CtrlBlockerHelper";
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x08000000 | 0x00000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
            return cp;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        CtrlBlockerHelper.OnWindowReady(this.Handle);
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        CtrlBlockerHelper.OnWindowShown();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        CtrlBlockerHelper.OnWindowClosed();
        base.OnFormClosed(e);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x0312) CtrlBlockerHelper.OnHotkey(m.WParam.ToInt32());
        else if (m.Msg == 0x00FF) CtrlBlockerHelper.OnRawInput(m.LParam);
        base.WndProc(ref m);
    }
}

class CtrlBlockerHelper
{
    const uint MOD_ALT = 0x0001;
    const uint MOD_CONTROL = 0x0002;
    const uint MOD_SHIFT = 0x0004;
    const uint MOD_NOREPEAT = 0x4000;
    const int TOGGLE_ID = 1;
    const int BLOCK_BASE = 100;
    const int VK_Q = 0x51;

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")]
    static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")]
    static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);
    [DllImport("user32.dll")]
    static extern int GetWindowLong(IntPtr hWnd, int index);
    [DllImport("user32.dll")]
    static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")]
    static extern bool SystemParametersInfo(uint action, uint param, out int value, uint winIni);
    [DllImport("user32.dll")]
    static extern IntPtr GetThreadDesktop(uint threadId);
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")]
    static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder info, int length, out int needed);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] devices, uint numDevices, uint size);
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint GetRawInputData(IntPtr hRawInput, uint command, IntPtr data, ref uint size, uint headerSize);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool QueryFullProcessImageName(IntPtr hProcess, uint flags, StringBuilder exeName, ref uint size);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();

    static readonly object stdoutLock = new object();
    static readonly object logLock = new object();
    static int logWrites = 0;
    static readonly object relayLock = new object();
    static readonly string logPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "helper.log");
    static volatile bool enabled = false;
    static volatile bool siteActive = false;
    static IntPtr windowHandle = IntPtr.Zero;
    static System.Threading.Timer pollTimer;
    static uint mainThreadId = 0;

    static HotkeyDef[] BlockHotkeys = BuildHotkeys();
    static bool[] keyRegistered = new bool[BlockHotkeys.Length];
    static bool[] failureLogged = new bool[BlockHotkeys.Length];
    static int lastRegisteredCount = 0;
    static long lastStateVersion = -1;
    static bool[] relayDown = new bool[BlockHotkeys.Length];
    static System.Threading.Timer relayTimer;
    static volatile bool rawInputReady = false;
    static int rawKeyboardEvents = 0;
    static long[] relayDownAt = new long[BlockHotkeys.Length];
    static bool[] relayRepeating = new bool[BlockHotkeys.Length];
    static int firstHoldTimeoutMs = 650;
    static int repeatIdleTimeoutMs = 120;
    static int relayUpLogBudget = 20;

    // Browser-reserved Ctrl shortcuts that a page cannot block by itself.
    // Page-level combinations (A/C/V/S/F/P/Z etc.) stay in the content script so the page/game still gets them.
    static HotkeyDef[] BuildHotkeys()
    {
        // Conventional gameplay keys only. Ctrl+C/V/F5, Ctrl+T/N, and other browser shortcuts stay with the browser.
        var list = new System.Collections.Generic.List<HotkeyDef>();
        int[] vks = { 0x57, 0x41, 0x53, 0x44, 0x51, 0x45, 0x52, 0x46, 0x47, 0x5A, 0x48, 0x20, 0x09, 0x26, 0x28, 0x25, 0x27 };
        foreach (int vk in vks)
        {
            list.Add(new HotkeyDef(MOD_CONTROL, vk));
            list.Add(new HotkeyDef(MOD_CONTROL | MOD_SHIFT, vk)); // sprint + crouch combos while a game key is pressed
        }
        for (int vk = 0x31; vk <= 0x39; vk++)
        {
            list.Add(new HotkeyDef(MOD_CONTROL, vk));
            list.Add(new HotkeyDef(MOD_CONTROL | MOD_SHIFT, vk));
        }
        return list.ToArray();
    }

    static void Log(string msg)
    {
        try
        {
            lock (logLock)
            {
                logWrites++;
                if (logWrites == 1 || logWrites % 200 == 0)
                {
                    try
                    {
                        FileInfo fi = new FileInfo(logPath);
                        if (fi.Exists && fi.Length > 256 * 1024) File.Delete(logPath);
                    }
                    catch { }
                }
                File.AppendAllText(logPath, DateTime.Now.ToString("HH:mm:ss.fff") + " " + msg + Environment.NewLine);
            }
        }
        catch { }
    }

    static bool EdgeForeground()
    {
        IntPtr h = GetForegroundWindow();
        if (h == IntPtr.Zero) return false;
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        IntPtr hp = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (hp == IntPtr.Zero) return false;
        try
        {
            StringBuilder path = new StringBuilder(1024);
            uint size = (uint)path.Capacity;
            if (!QueryFullProcessImageName(hp, 0, path, ref size)) return false;
            string exe = path.ToString();
            return string.Equals(Path.GetFileName(exe), "msedge.exe", StringComparison.OrdinalIgnoreCase);
        }
        catch { return false; }
        finally { CloseHandle(hp); }
    }

    static bool EdgeWindowIsFullscreen()
    {
        IntPtr h = GetForegroundWindow();
        if (h == IntPtr.Zero) return false;
        // Caption bits mean a normal/maximized window. Borderless + covering its monitor is
        // the fullscreen state where 2.0.2 stepped back and let the page receive keys directly.
        if ((GetWindowLong(h, -16) & 0x00C00000) != 0) return false;
        RECT wr;
        if (!GetWindowRect(h, out wr)) return false;
        IntPtr mon = MonitorFromWindow(h, 2);
        if (mon == IntPtr.Zero) return false;
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(mon, ref mi)) return false;
        RECT mr = mi.rcMonitor;
        return wr.Left <= mr.Left && wr.Top <= mr.Top && wr.Right >= mr.Right && wr.Bottom >= mr.Bottom;
    }

    static void WriteJson(string json)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(json);
        lock (stdoutLock)
        {
            try
            {
                Stream stdout = Console.OpenStandardOutput();
                byte[] len = BitConverter.GetBytes(bytes.Length);
                stdout.Write(len, 0, 4);
                stdout.Write(bytes, 0, bytes.Length);
                stdout.Flush();
            }
            catch { }
        }
    }

    static void SendState()
    {
        WriteJson("{\"type\":\"state\",\"enabled\":" + (enabled ? "true" : "false") + "}");
    }

    // RegisterHotKey suppresses the key before Edge sees it. Send the blocked press to the extension
    // so the content script can deliver a KeyboardEvent to the page (needed for games using Ctrl+W/D).
    static void SendBlockedKey(int index, bool down, bool repeat)
    {
        HotkeyDef h = BlockHotkeys[index];
        long epoch = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        WriteJson("{\"type\":\"blockedKey\",\"vk\":" + h.Vk + ",\"mods\":" + h.Mods + ",\"down\":" + (down ? "true" : "false") + ",\"repeat\":" + (repeat ? "true" : "false") + ",\"time\":" + epoch + "}");
    }

    static void ReleaseRelay(int i, string why)
    {
        relayDown[i] = false;
        relayRepeating[i] = false;
        if (relayUpLogBudget > 0) { relayUpLogBudget--; Log("relay up vk=" + BlockHotkeys[i].Vk + " via " + why); }
    }

    static void PollRelayKeys()
    {
        lock (relayLock)
        {
        int now = Environment.TickCount;
        for (int i = 0; i < BlockHotkeys.Length; i++)
        {
            if (!relayDown[i]) continue;
            int elapsed = unchecked(now - (int)relayDownAt[i]);
            int limit = relayRepeating[i] ? repeatIdleTimeoutMs : firstHoldTimeoutMs;
            if (elapsed > limit) ReleaseRelay(i, relayRepeating[i] ? "repeat-timeout" : "first-timeout");
        }
        }
    }

    static void ReleaseByVk(int vk, string why)
    {
        lock (relayLock)
        {
            for (int i = 0; i < BlockHotkeys.Length; i++)
            {
                if (relayDown[i] && BlockHotkeys[i].Vk == vk) { ReleaseRelay(i, why); break; }
            }
        }
    }

    static void RunOnUi(Action action)
    {
        try
        {
            if (windowHandle == IntPtr.Zero) return;
            Control c = Control.FromHandle(windowHandle);
            if (c == null) return;
            if (c.InvokeRequired) c.BeginInvoke(action);
            else action();
        }
        catch { }
    }

    // Must run on the UI thread that owns windowHandle.
    static void SyncBlockHotkeys(bool should)
    {
        for (int i = 0; i < BlockHotkeys.Length; i++)
        {
            if (should)
            {
                if (keyRegistered[i]) continue;
                HotkeyDef h = BlockHotkeys[i];
                if (RegisterHotKey(windowHandle, BLOCK_BASE + i, h.Mods, (uint)h.Vk))
                {
                    keyRegistered[i] = true;
                    failureLogged[i] = false;
                }
                else if (!failureLogged[i])
                {
                    failureLogged[i] = true;
                    Log("RegisterHotKey failed vk=" + h.Vk + " mods=" + h.Mods + " err=" + Marshal.GetLastWin32Error());
                }
            }
            else if (keyRegistered[i])
            {
                if (UnregisterHotKey(windowHandle, BLOCK_BASE + i)) keyRegistered[i] = false;
                else if (!failureLogged[i]) { failureLogged[i] = true; Log("UnregisterHotKey failed id=" + (BLOCK_BASE + i) + " err=" + Marshal.GetLastWin32Error()); }
            }
        }
        int count = 0;
        for (int i = 0; i < keyRegistered.Length; i++) if (keyRegistered[i]) count++;
        if (count != lastRegisteredCount)
        {
            lastRegisteredCount = count;
            Log("block hotkeys " + (should ? "ON" : "OFF") + " registered=" + count + "/" + BlockHotkeys.Length);
        }
    }

    static void UpdateRegistration()
    {
        if (windowHandle == IntPtr.Zero) return;
        bool should = enabled && siteActive && EdgeForeground() && !EdgeWindowIsFullscreen();
        SyncBlockHotkeys(should);
    }

    static string DesktopName(IntPtr h)
    {
        try
        {
            if (h == IntPtr.Zero) return "(null)";
            StringBuilder sb = new StringBuilder(256);
            int needed;
            if (GetUserObjectInformation(h, 2, sb, sb.Capacity * 2, out needed)) return sb.ToString();
            return "(err " + Marshal.GetLastWin32Error() + ")";
        }
        catch { return "(exception)"; }
    }

    static void LogDesktopContext()
    {
        try
        {
            IntPtr threadDesk = GetThreadDesktop(GetCurrentThreadId());
            IntPtr inputDesk = OpenInputDesktop(0, false, 0x0001);
            string inputName = DesktopName(inputDesk);
            Log("desktop thread=" + DesktopName(threadDesk) + " input=" + inputName + " winsta=" + DesktopName(GetProcessWindowStation()) + " asyncW=" + GetAsyncKeyState(0x57));
            if (inputDesk != IntPtr.Zero) CloseDesktop(inputDesk);
        }
        catch (Exception ex) { Log("desktop check err " + ex.Message); }
    }

    static void LoadKeyTimings()
    {
        int delay = 1, speed = 31;
        try { SystemParametersInfo(0x0016, 0, out delay, 0); } catch { }
        try { SystemParametersInfo(0x000A, 0, out speed, 0); } catch { }
        if (delay < 0 || delay > 3) delay = 1;
        if (speed < 0 || speed > 31) speed = 31;
        int delayMs = delay == 0 ? 250 : (delay == 1 ? 500 : (delay == 2 ? 750 : 1000));
        double rate = 2.5 + (speed * 27.5 / 31.0);
        int interval = (int)Math.Ceiling(1000.0 / rate);
        firstHoldTimeoutMs = delayMs + 150;
        repeatIdleTimeoutMs = Math.Max(100, interval * 2 + 80);
        Log("key timings delay=" + delayMs + " interval=" + interval + " first=" + firstHoldTimeoutMs + " repeat=" + repeatIdleTimeoutMs);
    }

    public static void OnWindowReady(IntPtr handle)
    {
        LogDesktopContext();
        LoadKeyTimings();
        windowHandle = handle;
        bool ok = RegisterHotKey(windowHandle, TOGGLE_ID, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_Q);
        Log("toggle hotkey Ctrl+Alt+Q registered=" + ok);
        pollTimer = new System.Threading.Timer((state) =>
        {
            RunOnUi(() => { try { UpdateRegistration(); } catch (Exception ex) { Log("poll err " + ex.Message); } });
        }, null, 0, 100);
        relayTimer = new System.Threading.Timer((state) =>
        {
            try { PollRelayKeys(); } catch (Exception ex) { Log("relay err " + ex.Message); }
        }, null, 20, 20);
        UpdateRegistration();
    }

    public static void OnWindowShown()
    {
        try
        {
            RAWINPUTDEVICE[] devices = new RAWINPUTDEVICE[1];
            devices[0].UsagePage = 0x01;
            devices[0].Usage = 0x06;
            devices[0].Flags = 0x00000100; // RIDEV_INPUTSINK
            devices[0].Target = windowHandle;
            rawInputReady = RegisterRawInputDevices(devices, 1, (uint)Marshal.SizeOf(typeof(RAWINPUTDEVICE)));
            Log("raw keyboard input registered after shown=" + rawInputReady);
        }
        catch (Exception ex) { rawInputReady = false; Log("raw input err " + ex.Message); }
    }

    public static void OnWindowClosed()
    {
        if (pollTimer != null) { pollTimer.Dispose(); pollTimer = null; }
        if (relayTimer != null) { relayTimer.Dispose(); relayTimer = null; }
        for (int i = 0; i < relayDown.Length; i++) relayDown[i] = false;
        if (windowHandle != IntPtr.Zero)
        {
            UnregisterHotKey(windowHandle, TOGGLE_ID);
            SyncBlockHotkeys(false);
        }
    }

    const uint RID_INPUT = 0x10000003;

    public static void OnRawInput(IntPtr lParam)
    {
        try
        {
            uint size = 0;
            uint headerSize = (uint)Marshal.SizeOf(typeof(RAWINPUTHEADER));
            GetRawInputData(lParam, RID_INPUT, IntPtr.Zero, ref size, headerSize);
            if (size == 0) return;
            IntPtr buffer = Marshal.AllocHGlobal((int)size);
            try
            {
                uint got = GetRawInputData(lParam, RID_INPUT, buffer, ref size, headerSize);
                if (got == 0 || got == uint.MaxValue) return;
                RAWINPUT data = (RAWINPUT)Marshal.PtrToStructure(buffer, typeof(RAWINPUT));
                if (data.header.dwType != 1) return; // RIM_TYPEKEYBOARD
                rawKeyboardEvents++; int seen = rawKeyboardEvents;
                if (seen <= 20) Log("raw key vk=" + data.keyboard.VKey + " flags=" + data.keyboard.Flags);
                if ((data.keyboard.Flags & 0x0001) == 0) return; // RI_KEY_BREAK (key up)
                int vk = data.keyboard.VKey;
                for (int i = 0; i < BlockHotkeys.Length; i++)
                {
                    if (relayDown[i] && BlockHotkeys[i].Vk == vk)
                    {
                        relayDown[i] = false;
                        Log("relay up vk=" + vk + " via raw");
                        break;
                    }
                }
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }
        catch { }
    }

    public static void OnHotkey(int id)
    {
        if (id == TOGGLE_ID)
        {
            enabled = !enabled;
            Log("hotkey toggle -> " + enabled);
            SendState();
            UpdateRegistration();
        }
        if (id >= BLOCK_BASE && id < BLOCK_BASE + BlockHotkeys.Length)
        {
            int index = id - BLOCK_BASE;
            lock (relayLock)
            {
                if (!relayDown[index])
                {
                    relayDown[index] = true;
                    relayRepeating[index] = false;
                    relayDownAt[index] = Environment.TickCount;
                    SendBlockedKey(index, true, false);
                }
                else
                {
                    // The game needs repeated keydown events while a key is held (verified: removing them broke movement).
                    // Repeats only keep the helper-side hold state alive; the page already has the initial synthetic keydown.
                    relayRepeating[index] = true;
                    relayDownAt[index] = Environment.TickCount;
                }
            }
        }
    }

    static void Shutdown()
    {
        RunOnUi(() => Application.ExitThread());
    }

    static void ReadLoop()
    {
        try
        {
            Stream stdin = Console.OpenStandardInput();
            while (true)
            {
                byte[] lenBuf = new byte[4];
                int read = 0;
                while (read < 4)
                {
                    int n = stdin.Read(lenBuf, read, 4 - read);
                    if (n <= 0) { Shutdown(); return; }
                    read += n;
                }
                int len = BitConverter.ToInt32(lenBuf, 0);
                if (len <= 0 || len > 1048576) { Shutdown(); return; }
                byte[] buf = new byte[len];
                read = 0;
                while (read < len)
                {
                    int n = stdin.Read(buf, read, len - read);
                    if (n <= 0) { Shutdown(); return; }
                    read += n;
                }
                string json = Encoding.UTF8.GetString(buf);
                if (json.IndexOf("\"type\":\"log\"") >= 0) { Log("bg " + json); continue; }
                if (json.IndexOf("\"pageCtrlUp\"") >= 0)
                {
                    lock (relayLock) { for (int ri = 0; ri < relayDown.Length; ri++) if (relayDown[ri]) ReleaseRelay(ri, "page-ctrl-up"); }
                    continue;
                }
                if (json.IndexOf("\"pageKeyup\"") >= 0)
                {
                    Match pk = Regex.Match(json, "\"vk\"\\s*:\\s*(\\d+)");
                    if (pk.Success) { int pvk; if (int.TryParse(pk.Groups[1].Value, out pvk)) ReleaseByVk(pvk, "page-keyup"); }
                    continue;
                }
                Match mv = Regex.Match(json, "\"version\"\\s*:\\s*(\\d+)");
                if (mv.Success)
                {
                    long version;
                    if (long.TryParse(mv.Groups[1].Value, out version))
                    {
                        if (version < lastStateVersion) continue;
                        lastStateVersion = version;
                    }
                }
                Match m = Regex.Match(json, "\"enabled\"\\s*:\\s*(true|false)");
                Match ms = Regex.Match(json, "\"siteActive\"\\s*:\\s*(true|false)");
                if (m.Success) enabled = m.Groups[1].Value == "true";
                if (ms.Success) siteActive = ms.Groups[1].Value == "true";
                RunOnUi(() => { try { UpdateRegistration(); } catch { } });
            }
        }
        catch (Exception e)
        {
            Log("read loop ended: " + e.Message);
            Shutdown();
        }
    }

    [STAThread]
    static void Main(string[] args)
    {
        bool created;
        using (Mutex mutex = new Mutex(true, "Local\\CtrlBlockerHelper", out created))
        {
            if (!created) return;
            mainThreadId = GetCurrentThreadId();
            Log("startup");
            Thread reader = new Thread(ReadLoop);
            reader.IsBackground = true;
            reader.Start();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            MessageWindow window = new MessageWindow();
            IntPtr forced = window.Handle;
            Application.Run(window);
            Log("exit");
        }
    }
}