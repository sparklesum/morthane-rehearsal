// =====================================================================
//  NEON DECK – WINDOWS HELPER
//  A small background program that does the Windows things Node.js can't:
//  sound devices and app volumes, the screen layouts (desk / couch),
//  monitor brightness, the Xbox controller, hotkeys and the window in front.
//  It is compiled on your PC the first time (by Windows' own C# compiler),
//  reads one command per line and answers with one JSON line.
//  Written in plain C# 5 so the compiler built into Windows can build it.
// =====================================================================
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace NeonDeck
{
    static class Out
    {
        static readonly object L = new object();
        public static void W(string s) { lock (L) { Console.Out.WriteLine(s); Console.Out.Flush(); } }
        public static string S(string s)
        {
            if (s == null) return "null";
            var b = new StringBuilder("\"");
            foreach (char c in s)
            {
                if (c == '"') b.Append("\\\"");
                else if (c == '\\') b.Append("\\\\");
                else if (c < 32 || c > 126) b.Append("\\u").Append(((int)c).ToString("x4"));
                else b.Append(c);
            }
            return b.Append('"').ToString();
        }
        public static string F(double v) { return v.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture); }
        public static string B(bool v) { return v ? "true" : "false"; }
        public static void Err(string what, Exception e) { W("{\"t\":\"err\",\"what\":" + S(what) + ",\"msg\":" + S(e.Message) + "}"); }
    }

    // ------------------------------------------------------------------
    //  SOUND (Windows Core Audio)
    // ------------------------------------------------------------------
    [StructLayout(LayoutKind.Sequential)] struct PROPERTYKEY { public Guid fmtid; public int pid; }
    [StructLayout(LayoutKind.Explicit)] struct PROPVARIANT { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr p; [FieldOffset(16)] public long pad; }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo { }
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out int n);
        [PreserveSig] int Item(int i, out IMMDevice d);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
        [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore ps);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out int state);
    }
    [ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore
    {
        [PreserveSig] int GetCount(out int c);
        [PreserveSig] int GetAt(int i, out PROPERTYKEY k);
        [PreserveSig] int GetValue(ref PROPERTYKEY k, out PROPVARIANT v);
    }
    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr p);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr p);
        [PreserveSig] int GetChannelCount(out int n);
        [PreserveSig] int SetMasterVolumeLevel(float db, ref Guid ctx);
        [PreserveSig] int SetMasterVolumeLevelScalar(float v, ref Guid ctx);
        [PreserveSig] int GetMasterVolumeLevel(out float db);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float v);
        [PreserveSig] int SetChannelVolumeLevel(int ch, float db, ref Guid ctx);
        [PreserveSig] int SetChannelVolumeLevelScalar(int ch, float v, ref Guid ctx);
        [PreserveSig] int GetChannelVolumeLevel(int ch, out float db);
        [PreserveSig] int GetChannelVolumeLevelScalar(int ch, out float v);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float v); }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr a, int b, out IntPtr c);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr a, int b, out IntPtr c);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
    }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int n);
        [PreserveSig] int GetSession(int i, out IAudioSessionControl2 s);
    }
    [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int SetDisplayName(IntPtr a, IntPtr b);
        [PreserveSig] int GetIconPath(IntPtr a);
        [PreserveSig] int SetIconPath(IntPtr a, IntPtr b);
        [PreserveSig] int GetGroupingParam(IntPtr a);
        [PreserveSig] int SetGroupingParam(IntPtr a, IntPtr b);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr a);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr a);
        [PreserveSig] int GetSessionIdentifier(IntPtr a);
        [PreserveSig] int GetSessionInstanceIdentifier(IntPtr a);
        [PreserveSig] int GetProcessId(out uint pid);
        [PreserveSig] int IsSystemSoundsSession();
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float v, ref Guid ctx);
        [PreserveSig] int GetMasterVolume(out float v);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
    // Not officially documented, but it is how every audio switcher sets the default device.
    [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] class PolicyConfigCo { }
    [ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPolicyConfig
    {
        [PreserveSig] int GetMixFormat(); [PreserveSig] int GetDeviceFormat(); [PreserveSig] int ResetDeviceFormat();
        [PreserveSig] int SetDeviceFormat(); [PreserveSig] int GetProcessingPeriod(); [PreserveSig] int SetProcessingPeriod();
        [PreserveSig] int GetShareMode(); [PreserveSig] int SetShareMode(); [PreserveSig] int GetPropertyValue();
        [PreserveSig] int SetPropertyValue();
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
    }

    class AppGroup { public string exe; public string name; public float v; public bool m; public float pk; public List<IAudioSessionControl2> list = new List<IAudioSessionControl2>(); }

    static class Audio
    {
        static IMMDeviceEnumerator en;
        static Guid ctx = Guid.Empty;
        static Guid IID_EPV = typeof(IAudioEndpointVolume).GUID;
        static Guid IID_ASM = typeof(IAudioSessionManager2).GUID;
        static Guid IID_METER = typeof(IAudioMeterInformation).GUID;
        static PROPERTYKEY PKEY_Name = new PROPERTYKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };

        static IMMDeviceEnumerator E { get { if (en == null) en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo(); return en; } }

        static string Name(IMMDevice d)
        {
            IPropertyStore ps;
            if (d.OpenPropertyStore(0, out ps) != 0 || ps == null) return "?";
            PROPVARIANT v;
            if (ps.GetValue(ref PKEY_Name, out v) != 0) return "?";
            return v.vt == 31 ? Marshal.PtrToStringUni(v.p) : "?";
        }
        static string Id(IMMDevice d) { string id; d.GetId(out id); return id; }
        static IMMDevice Default(int flow) { IMMDevice d; return E.GetDefaultAudioEndpoint(flow, 1, out d) == 0 ? d : null; }
        static IAudioEndpointVolume Vol(IMMDevice d)
        {
            if (d == null) return null;
            object o; Guid g = IID_EPV;
            return d.Activate(ref g, 23, IntPtr.Zero, out o) == 0 ? (IAudioEndpointVolume)o : null;
        }

        // 0 = speakers/outputs, 1 = microphones
        public static string Devices()
        {
            var sb = new StringBuilder("{\"t\":\"devices\"");
            for (int flow = 0; flow < 2; flow++)
            {
                IMMDevice def = Default(flow);
                string defId = def != null ? Id(def) : "";
                sb.Append(flow == 0 ? ",\"out\":[" : ",\"in\":[");
                IMMDeviceCollection col;
                if (E.EnumAudioEndpoints(flow, 1, out col) == 0)
                {
                    int n; col.GetCount(out n);
                    for (int i = 0; i < n; i++)
                    {
                        IMMDevice d; col.Item(i, out d);
                        string id = Id(d);
                        if (i > 0) sb.Append(',');
                        sb.Append("{\"id\":").Append(Out.S(id)).Append(",\"name\":").Append(Out.S(Name(d)))
                          .Append(",\"def\":").Append(Out.B(id == defId)).Append('}');
                    }
                }
                sb.Append(']');
            }
            return sb.Append('}').ToString();
        }

        public static void SetDefault(string id)
        {
            var pc = (IPolicyConfig)new PolicyConfigCo();
            for (int role = 0; role < 3; role++) pc.SetDefaultEndpoint(id, role);   // console, multimedia, communications
        }

        public static void Master(int flow, string what, string val)
        {
            var v = Vol(Default(flow)); if (v == null) return;
            if (what == "vol") { float f = Clamp(ParseF(val)); v.SetMasterVolumeLevelScalar(f, ref ctx); if (f > 0) v.SetMute(false, ref ctx); }
            else { bool m; v.GetMute(out m); v.SetMute(val == "t" ? !m : val == "1", ref ctx); }
        }

        static Dictionary<string, AppGroup> groups = new Dictionary<string, AppGroup>();

        static void Collect()
        {
            groups = new Dictionary<string, AppGroup>();
            IMMDevice d = Default(0); if (d == null) return;
            object o; Guid g = IID_ASM;
            if (d.Activate(ref g, 23, IntPtr.Zero, out o) != 0) return;
            IAudioSessionEnumerator se;
            if (((IAudioSessionManager2)o).GetSessionEnumerator(out se) != 0) return;
            int n; se.GetCount(out n);
            for (int i = 0; i < n; i++)
            {
                IAudioSessionControl2 s; if (se.GetSession(i, out s) != 0) continue;
                int state; s.GetState(out state);
                if (state == 2) continue;                                // expired
                if (s.IsSystemSoundsSession() == 0) continue;           // Windows' own beeps
                uint pid; s.GetProcessId(out pid);
                string exe = Proc.ExeName((int)pid);
                if (string.IsNullOrEmpty(exe)) continue;
                AppGroup a;
                if (!groups.TryGetValue(exe, out a))
                {
                    a = new AppGroup { exe = exe, name = Proc.Pretty((int)pid, exe) };
                    var sv = (ISimpleAudioVolume)s; sv.GetMasterVolume(out a.v); sv.GetMute(out a.m);
                    groups[exe] = a;
                }
                try { float pk; ((IAudioMeterInformation)s).GetPeakValue(out pk); if (pk > a.pk) a.pk = pk; } catch { }
                a.list.Add(s);
            }
        }

        public static string State()
        {
            var sb = new StringBuilder("{\"t\":\"audio\"");
            for (int flow = 0; flow < 2; flow++)
            {
                var v = Vol(Default(flow));
                float f = 0; bool m = false;
                if (v != null) { v.GetMasterVolumeLevelScalar(out f); v.GetMute(out m); }
                string k = flow == 0 ? "m" : "i";
                sb.Append(",\"" + k + "v\":").Append(Out.F(f)).Append(",\"" + k + "m\":").Append(Out.B(m)).Append(",\"" + k + "on\":").Append(Out.B(v != null));
            }
            try
            {
                Collect();
                var md = Default(0);
                if (md != null)
                {
                    object o; Guid g = IID_METER;
                    if (md.Activate(ref g, 23, IntPtr.Zero, out o) == 0) { float pk; ((IAudioMeterInformation)o).GetPeakValue(out pk); sb.Append(",\"pk\":").Append(Out.F(pk)); }
                }
            }
            catch (Exception e) { Out.Err("sessions", e); }
            sb.Append(",\"apps\":[");
            bool first = true;
            foreach (var a in groups.Values)
            {
                if (!first) sb.Append(','); first = false;
                sb.Append("{\"exe\":").Append(Out.S(a.exe)).Append(",\"name\":").Append(Out.S(a.name))
                  .Append(",\"v\":").Append(Out.F(a.v)).Append(",\"m\":").Append(Out.B(a.m)).Append(",\"pk\":").Append(Out.F(a.pk)).Append('}');
            }
            return sb.Append("]}").ToString();
        }

        public static void App(string exe, string what, string val)
        {
            Collect();
            AppGroup a; if (!groups.TryGetValue(exe.ToLowerInvariant(), out a)) return;
            bool mute = val == "t" ? !a.m : val == "1";
            foreach (var s in a.list)
            {
                var sv = (ISimpleAudioVolume)s;
                if (what == "vol") { float f = Clamp(ParseF(val)); sv.SetMasterVolume(f, ref ctx); if (f > 0) sv.SetMute(false, ref ctx); }
                else sv.SetMute(mute, ref ctx);
            }
        }

        static float ParseF(string s) { return float.Parse(s, System.Globalization.CultureInfo.InvariantCulture); }
        static float Clamp(float f) { return f < 0 ? 0 : f > 1 ? 1 : f; }
    }

    // ------------------------------------------------------------------
    //  PROCESSES and the WINDOW IN FRONT
    // ------------------------------------------------------------------
    static class Proc
    {
        [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, int flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);

        static Dictionary<int, string> cache = new Dictionary<int, string>();

        public static string Path(int pid)
        {
            string p;
            if (cache.TryGetValue(pid, out p)) return p;
            p = "";
            IntPtr h = OpenProcess(0x1000, false, pid);                 // PROCESS_QUERY_LIMITED_INFORMATION
            if (h != IntPtr.Zero)
            {
                var sb = new StringBuilder(1024); int n = sb.Capacity;
                if (QueryFullProcessImageName(h, 0, sb, ref n)) p = sb.ToString();
                CloseHandle(h);
            }
            if (cache.Count > 500) cache.Clear();
            cache[pid] = p;
            return p;
        }
        public static string ExeName(int pid) { string p = Path(pid); return p == "" ? "" : System.IO.Path.GetFileName(p).ToLowerInvariant(); }
        public static string Pretty(int pid, string exe)
        {
            try { var v = FileVersionInfo.GetVersionInfo(Path(pid)); if (!string.IsNullOrEmpty(v.FileDescription)) return v.FileDescription; } catch { }
            return System.IO.Path.GetFileNameWithoutExtension(exe);
        }

        delegate bool EnumW(IntPtr h, IntPtr p);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumW cb, IntPtr p);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
        [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
        public static string Focus(string part, bool max)
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows(delegate (IntPtr h, IntPtr p)
            {
                if (!IsWindowVisible(h)) return true;
                var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
                if (sb.ToString().IndexOf(part, StringComparison.OrdinalIgnoreCase) >= 0) { found = h; return false; }
                return true;
            }, IntPtr.Zero);
            if (found == IntPtr.Zero) return "{\"t\":\"focus\",\"ok\":false}";
            ShowWindow(found, max ? 3 : 9);                                                // 3 = maximise, 9 = un-minimise
            keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);   // Windows only lets us switch windows right after a key press
            SetForegroundWindow(found);
            return "{\"t\":\"focus\",\"ok\":true}";
        }
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
        static IntPtr Find(string part)
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows(delegate (IntPtr h, IntPtr p)
            {
                if (!IsWindowVisible(h)) return true;
                var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
                if (sb.ToString().IndexOf(part, StringComparison.OrdinalIgnoreCase) >= 0) { found = h; return false; }
                return true;
            }, IntPtr.Zero);
            return found;
        }
        // The open windows, like the taskbar shows them
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
        [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
        public static string Windows()
        {
            var sb = new StringBuilder("{\"t\":\"windows\",\"list\":[");
            bool first = true;
            EnumWindows(delegate (IntPtr h, IntPtr p)
            {
                if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;              // hidden, or a dialog of another window
                if ((GetWindowLong(h, -20) & 0x80) != 0) return true;                                  // tool window
                int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
                var t = new StringBuilder(256); GetWindowText(h, t, 256);
                if (t.Length == 0) return true;
                int pid; GetWindowThreadProcessId(h, out pid);
                if (!first) sb.Append(','); first = false;
                sb.Append("{\"h\":\"").Append(h.ToInt64()).Append("\",\"pid\":").Append(pid).Append(",\"exe\":").Append(Out.S(Path(pid)))
                  .Append(",\"title\":").Append(Out.S(t.ToString())).Append(",\"min\":").Append(Out.B(IsIconic(h))).Append('}');
                return true;
            }, IntPtr.Zero);
            return sb.Append("]}").ToString();
        }
        public static void FocusHandle(string h)
        {
            IntPtr w = new IntPtr(long.Parse(h));
            if (IsIconic(w)) ShowWindow(w, 9);
            keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
            SetForegroundWindow(w);
        }
        [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
        // A small picture of what a window shows (for the Neon Couch taskbar). Minimised windows can't be pictured.
        public static void Snap(string h, string file)
        {
            IntPtr w = new IntPtr(long.Parse(h));
            if (IsIconic(w)) return;
            RECT r; GetWindowRect(w, out r);
            int cw = r.right - r.left, ch = r.bottom - r.top;
            if (cw < 50 || ch < 50) return;
            using (var full = new System.Drawing.Bitmap(cw, ch))
            {
                using (var g = System.Drawing.Graphics.FromImage(full))
                {
                    IntPtr dc = g.GetHdc();
                    bool ok = PrintWindow(w, dc, 2);                                  // 2 = also browsers and games drawn by the GPU
                    g.ReleaseHdc(dc);
                    if (!ok) return;
                }
                int tw = 400, th = Math.Max(1, ch * tw / cw);
                using (var small = new System.Drawing.Bitmap(tw, th))
                using (var g2 = System.Drawing.Graphics.FromImage(small))
                {
                    g2.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    g2.DrawImage(full, 0, 0, tw, th);
                    small.Save(file + ".tmp", System.Drawing.Imaging.ImageFormat.Jpeg);
                }
            }
            if (File.Exists(file)) File.Delete(file);
            File.Move(file + ".tmp", file);
        }
        public static void CloseHandle(string h) { PostMessage(new IntPtr(long.Parse(h)), 0x0010, IntPtr.Zero, IntPtr.Zero); }

        // place <window title>|<screen name>|<f11: 1 = make it full screen with F11>
        public static string Place(string arg)
        {
            var a = arg.Split('|');
            IntPtr w = Find(a[0]);
            int x, y, cw, ch;
            if (w == IntPtr.Zero || a.Length < 2 || !Screens.Rect(a[1], out x, out y, out cw, out ch)) return "{\"t\":\"placed\",\"ok\":false}";
            RECT r; GetWindowRect(w, out r);
            bool there = r.left <= x && r.top <= y && r.right >= x + cw && r.bottom >= y + ch;
            if (!there)
            {
                ShowWindow(w, 9);
                SetWindowPos(w, IntPtr.Zero, x + cw / 10, y + ch / 10, cw * 8 / 10, ch * 8 / 10, 0x0004);
                ShowWindow(w, 3);                                                               // maximise on that screen
            }
            keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
            SetForegroundWindow(w);
            if (!there && a.Length > 2 && a[2] == "1") { Thread.Sleep(300); Keys.Combo("f11"); }
            return "{\"t\":\"placed\",\"ok\":true}";
        }
        // Close every visible window whose title contains `part`
        public static void Close(string part)
        {
            var list = new List<IntPtr>();
            EnumWindows(delegate (IntPtr h, IntPtr p)
            {
                if (!IsWindowVisible(h)) return true;
                var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
                if (sb.ToString().IndexOf(part, StringComparison.OrdinalIgnoreCase) >= 0) list.Add(h);
                return true;
            }, IntPtr.Zero);
            foreach (var h in list) PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero);   // WM_CLOSE
        }

        public static string Foreground()
        {
            IntPtr w = GetForegroundWindow();
            int pid; GetWindowThreadProcessId(w, out pid);
            var t = new StringBuilder(256); GetWindowText(w, t, 256);
            var c = new StringBuilder(128); GetClassName(w, c, 128);
            RECT r; GetWindowRect(w, out r);
            var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            GetMonitorInfo(MonitorFromWindow(w, 2), ref mi);
            bool full = r.left <= mi.rcMonitor.left && r.top <= mi.rcMonitor.top && r.right >= mi.rcMonitor.right && r.bottom >= mi.rcMonitor.bottom;
            string cls = c.ToString();
            if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd") full = false;   // the desktop itself
            return "{\"t\":\"fg\",\"pid\":" + pid + ",\"exe\":" + Out.S(Path(pid)) + ",\"title\":" + Out.S(t.ToString()) + ",\"cls\":" + Out.S(cls) + ",\"full\":" + Out.B(full) + "}";
        }
    }
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public int dwFlags; }

    // ------------------------------------------------------------------
    //  SCREENS: save a layout (which monitors/TV are on) and bring it back
    // ------------------------------------------------------------------
    [StructLayout(LayoutKind.Sequential)] struct LUID { public uint Low; public int High; }
    [StructLayout(LayoutKind.Sequential)] struct DC_SOURCE { public LUID adapterId; public uint id; public uint modeInfoIdx; public uint statusFlags; }
    [StructLayout(LayoutKind.Sequential)] struct DC_TARGET
    {
        public LUID adapterId; public uint id; public uint modeInfoIdx; public uint outputTechnology; public uint rotation; public uint scaling;
        public uint refreshNum; public uint refreshDen; public uint scanLineOrdering; public int targetAvailable; public uint statusFlags;
    }
    [StructLayout(LayoutKind.Sequential)] struct DC_PATH { public DC_SOURCE sourceInfo; public DC_TARGET targetInfo; public uint flags; }
    [StructLayout(LayoutKind.Sequential)] struct DC_MODE { public uint infoType; public uint id; public LUID adapterId; public ulong u0, u1, u2, u3, u4, u5; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DC_TARGET_NAME
    {
        public uint type; public uint size; public LUID adapterId; public uint id;
        public uint flags; public uint outputTechnology; public ushort edidManufactureId; public ushort edidProductCodeId; public uint connectorInstance;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string monitorFriendlyDeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string monitorDevicePath;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DC_ADAPTER_NAME
    {
        public uint type; public uint size; public LUID adapterId; public uint id;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string adapterDevicePath;
    }

    static class Screens
    {
        [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint np, out uint nm);
        [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint np, [Out] DC_PATH[] paths, ref uint nm, [Out] DC_MODE[] modes, IntPtr topo);
        [DllImport("user32.dll")] static extern int SetDisplayConfig(uint np, [In] DC_PATH[] paths, uint nm, [In] DC_MODE[] modes, uint flags);
        [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref DC_TARGET_NAME r);
        [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref DC_ADAPTER_NAME r);

        const uint QDC_ALL = 1, QDC_ACTIVE = 2;
        const uint SDC_APPLY = 0x80, SDC_SUPPLIED = 0x20, SDC_SAVE = 0x200, SDC_ALLOW_CHANGES = 0x400;

        static bool Query(uint flags, out DC_PATH[] p, out DC_MODE[] m)
        {
            p = null; m = null;
            for (int tries = 0; tries < 3; tries++)
            {
                uint np, nm;
                if (GetDisplayConfigBufferSizes(flags, out np, out nm) != 0) return false;
                p = new DC_PATH[np]; m = new DC_MODE[nm];
                int r = QueryDisplayConfig(flags, ref np, p, ref nm, m, IntPtr.Zero);
                if (r == 122) continue;                                  // the setup changed in between: try again
                if (r != 0) return false;
                Array.Resize(ref p, (int)np); Array.Resize(ref m, (int)nm);
                return true;
            }
            return false;
        }

        public static string TargetName(LUID a, uint id)
        {
            var r = new DC_TARGET_NAME(); r.type = 2; r.size = (uint)Marshal.SizeOf(typeof(DC_TARGET_NAME)); r.adapterId = a; r.id = id;
            if (DisplayConfigGetDeviceInfo(ref r) != 0) return "";
            return string.IsNullOrEmpty(r.monitorFriendlyDeviceName) ? "Screen " + id : r.monitorFriendlyDeviceName;
        }
        static string AdapterName(LUID a)
        {
            var r = new DC_ADAPTER_NAME(); r.type = 4; r.size = (uint)Marshal.SizeOf(typeof(DC_ADAPTER_NAME)); r.adapterId = a;
            return DisplayConfigGetDeviceInfo(ref r) == 0 ? r.adapterDevicePath : "";
        }

        // Which screens are on now, and which are connected but off
        public static string List()
        {
            DC_PATH[] p; DC_MODE[] m;
            var sb = new StringBuilder("{\"t\":\"screens\",\"on\":[");
            var seen = new HashSet<string>();
            if (Query(QDC_ACTIVE, out p, out m))
                for (int i = 0; i < p.Length; i++)
                {
                    string n = TargetName(p[i].targetInfo.adapterId, p[i].targetInfo.id);
                    if (seen.Contains(n)) continue; seen.Add(n);
                    if (seen.Count > 1) sb.Append(',');
                    sb.Append(Out.S(n));
                }
            sb.Append("],\"all\":[");
            var all = new HashSet<string>();
            if (Query(QDC_ALL, out p, out m))
                for (int i = 0; i < p.Length; i++)
                {
                    if (p[i].targetInfo.targetAvailable == 0) continue;
                    string n = TargetName(p[i].targetInfo.adapterId, p[i].targetInfo.id);
                    if (n == "" || all.Contains(n)) continue; all.Add(n);
                    if (all.Count > 1) sb.Append(',');
                    sb.Append(Out.S(n));
                }
            return sb.Append("]}").ToString();
        }

        // Where a screen is on the desktop (x, y, width, height), found by (part of) its name
        public static bool Rect(string name, out int x, out int y, out int w, out int h)
        {
            x = y = w = h = 0;
            DC_PATH[] p; DC_MODE[] m;
            if (!Query(QDC_ACTIVE, out p, out m)) return false;
            foreach (var path in p)
            {
                if (TargetName(path.targetInfo.adapterId, path.targetInfo.id).IndexOf(name, StringComparison.OrdinalIgnoreCase) < 0) continue;
                uint i = path.sourceInfo.modeInfoIdx;
                if (i >= m.Length || m[i].infoType != 1) continue;
                w = (int)(m[i].u0 & 0xffffffff); h = (int)(m[i].u0 >> 32); x = (int)(m[i].u1 >> 32); y = (int)(m[i].u2 & 0xffffffff);
                return w > 0;
            }
            return false;
        }

        static byte[] Bytes<T>(T s)
        {
            int n = Marshal.SizeOf(typeof(T)); var b = new byte[n]; IntPtr h = Marshal.AllocHGlobal(n);
            try { Marshal.StructureToPtr(s, h, false); Marshal.Copy(h, b, 0, n); } finally { Marshal.FreeHGlobal(h); }
            return b;
        }
        static T Struct<T>(byte[] b)
        {
            IntPtr h = Marshal.AllocHGlobal(b.Length);
            try { Marshal.Copy(b, 0, h, b.Length); return (T)Marshal.PtrToStructure(h, typeof(T)); } finally { Marshal.FreeHGlobal(h); }
        }

        // Layout file: line 1 = names of the screens that are on; then the paths and modes as base64.
        public static string Save(string file)
        {
            DC_PATH[] p; DC_MODE[] m;
            if (!Query(QDC_ACTIVE, out p, out m)) return "{\"t\":\"saved\",\"ok\":false}";
            var names = new List<string>();
            var lines = new List<string>();
            foreach (var x in p)
            {
                string n = TargetName(x.targetInfo.adapterId, x.targetInfo.id);
                if (!names.Contains(n)) names.Add(n);
                lines.Add("P " + AdapterName(x.sourceInfo.adapterId) + "|" + AdapterName(x.targetInfo.adapterId) + "|" + Convert.ToBase64String(Bytes(x)));
            }
            foreach (var x in m) lines.Add("M " + AdapterName(x.adapterId) + "|" + Convert.ToBase64String(Bytes(x)));
            lines.Insert(0, "N " + string.Join("\t", names.ToArray()));
            File.WriteAllLines(file, lines.ToArray());
            var sb = new StringBuilder("{\"t\":\"saved\",\"ok\":true,\"file\":" + Out.S(file) + ",\"on\":[");
            for (int i = 0; i < names.Count; i++) { if (i > 0) sb.Append(','); sb.Append(Out.S(names[i])); }
            return sb.Append("]}").ToString();
        }

        public static string Load(string file)
        {
            if (!File.Exists(file)) return "{\"t\":\"loaded\",\"ok\":false,\"code\":-1}";
            // The graphics card gets a new number (LUID) after every restart: look the current one up by its name.
            var now = new Dictionary<string, LUID>();
            DC_PATH[] ap; DC_MODE[] am;
            LUID any = new LUID(); bool haveAny = false;
            if (Query(QDC_ALL, out ap, out am))
                foreach (var x in ap)
                {
                    foreach (var l in new LUID[] { x.sourceInfo.adapterId, x.targetInfo.adapterId })
                    {
                        string n = AdapterName(l); if (n != "" && !now.ContainsKey(n)) now[n] = l;
                        if (!haveAny) { any = l; haveAny = true; }
                    }
                }
            Func<string, LUID, LUID> map = (n, old) => { LUID l; return now.TryGetValue(n, out l) ? l : (haveAny ? any : old); };
            var paths = new List<DC_PATH>(); var modes = new List<DC_MODE>();
            foreach (var line in File.ReadAllLines(file))
            {
                if (line.StartsWith("P "))
                {
                    var f = line.Substring(2).Split('|');
                    var x = Struct<DC_PATH>(Convert.FromBase64String(f[2]));
                    x.sourceInfo.adapterId = map(f[0], x.sourceInfo.adapterId);
                    x.targetInfo.adapterId = map(f[1], x.targetInfo.adapterId);
                    paths.Add(x);
                }
                else if (line.StartsWith("M "))
                {
                    var f = line.Substring(2).Split('|');
                    var x = Struct<DC_MODE>(Convert.FromBase64String(f[1]));
                    x.adapterId = map(f[0], x.adapterId);
                    modes.Add(x);
                }
            }
            int r = SetDisplayConfig((uint)paths.Count, paths.ToArray(), (uint)modes.Count, modes.ToArray(), SDC_APPLY | SDC_SUPPLIED | SDC_SAVE | SDC_ALLOW_CHANGES);
            return "{\"t\":\"loaded\",\"ok\":" + Out.B(r == 0) + ",\"code\":" + r + "}";
        }
    }

    // ------------------------------------------------------------------
    //  MONITOR BRIGHTNESS (over the cable, DDC/CI: not every monitor allows it)
    // ------------------------------------------------------------------
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PHYSICAL_MONITOR { public IntPtr h; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string desc; }

    static class Bright
    {
        delegate bool EnumProc(IntPtr m, IntPtr dc, ref RECT r, IntPtr data);
        [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, EnumProc cb, IntPtr data);
        [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr m, out uint n);
        [DllImport("dxva2.dll")] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr m, uint n, [Out] PHYSICAL_MONITOR[] a);
        [DllImport("dxva2.dll")] static extern bool GetMonitorBrightness(IntPtr h, out uint min, out uint cur, out uint max);
        [DllImport("dxva2.dll")] static extern bool SetMonitorBrightness(IntPtr h, uint v);
        [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint n, PHYSICAL_MONITOR[] a);

        class Mon { public IntPtr h; public int x; public uint min, cur, max; public bool ok; }
        static List<Mon> mons = new List<Mon>();
        static List<PHYSICAL_MONITOR[]> owned = new List<PHYSICAL_MONITOR[]>();

        public static string Scan()
        {
            foreach (var a in owned) DestroyPhysicalMonitors((uint)a.Length, a);
            owned.Clear(); mons.Clear();
            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr m, IntPtr dc, ref RECT r, IntPtr d)
            {
                uint n; if (!GetNumberOfPhysicalMonitorsFromHMONITOR(m, out n) || n == 0) return true;
                var a = new PHYSICAL_MONITOR[n];
                if (!GetPhysicalMonitorsFromHMONITOR(m, n, a)) return true;
                owned.Add(a);
                foreach (var pm in a) mons.Add(new Mon { h = pm.h, x = r.left });
                return true;
            }, IntPtr.Zero);
            mons.Sort((a, b) => a.x.CompareTo(b.x));                     // left to right
            var sb = new StringBuilder("{\"t\":\"bright\",\"mons\":[");
            for (int i = 0; i < mons.Count; i++)
            {
                var mo = mons[i];
                mo.ok = GetMonitorBrightness(mo.h, out mo.min, out mo.cur, out mo.max) && mo.max > mo.min;
                if (i > 0) sb.Append(',');
                sb.Append("{\"ok\":").Append(Out.B(mo.ok)).Append(",\"v\":").Append(mo.ok ? Out.F((mo.cur - mo.min) / (double)(mo.max - mo.min)) : "0").Append('}');
            }
            return sb.Append("]}").ToString();
        }
        public static void Set(int i, double v)
        {
            if (i < 0 || i >= mons.Count || !mons[i].ok) return;
            var mo = mons[i];
            SetMonitorBrightness(mo.h, (uint)Math.Round(mo.min + (mo.max - mo.min) * Math.Max(0, Math.Min(1, v))));
        }
    }

    // ------------------------------------------------------------------
    //  KEYBOARD and MOUSE (hotkeys, media keys, the controller mouse)
    // ------------------------------------------------------------------
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }

    static class Keys
    {
        [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);

        static readonly Dictionary<string, ushort> VK = new Dictionary<string, ushort>
        {
            {"win",0x5B},{"ctrl",0x11},{"shift",0x10},{"alt",0x12},{"tab",0x09},{"esc",0x1B},{"enter",0x0D},{"space",0x20},
            {"left",0x25},{"up",0x26},{"right",0x27},{"down",0x28},{"prtsc",0x2C},{"del",0x2E},{"home",0x24},{"end",0x23},
            {"pgup",0x21},{"pgdn",0x22},{"plus",0xBB},{"minus",0xBD},{"period",0xBE},{"comma",0xBC},
            {"playpause",0xB3},{"next",0xB0},{"prev",0xB1},{"stop",0xB2},{"volup",0xAF},{"voldown",0xAE},{"mute",0xAD},
            {"browserback",0xA6},{"browserfwd",0xA7},{"backspace",0x08},
        };
        static bool Ext(ushort vk) { return vk == 0x5B || (vk >= 0x21 && vk <= 0x28) || vk == 0x2C || vk == 0x2E || (vk >= 0xA6 && vk <= 0xB7); }
        static ushort Code(string k)
        {
            ushort v;
            if (VK.TryGetValue(k, out v)) return v;
            if (k.Length == 1) return (ushort)char.ToUpperInvariant(k[0]);           // letters and digits
            if (k.Length >= 2 && k[0] == 'f') { int n; if (int.TryParse(k.Substring(1), out n) && n >= 1 && n <= 24) return (ushort)(0x6F + n); }
            return 0;
        }
        static INPUT K(ushort vk, bool up)
        {
            var i = new INPUT { type = 1 };
            i.u.ki.wVk = vk; i.u.ki.dwFlags = (up ? 2u : 0u) | (Ext(vk) ? 1u : 0u);
            return i;
        }
        // "win+shift+s": press all, release in reverse
        public static void Combo(string combo)
        {
            var codes = new List<ushort>();
            foreach (var part in combo.ToLowerInvariant().Split('+')) { ushort c = Code(part.Trim()); if (c != 0) codes.Add(c); }
            if (codes.Count == 0) return;
            var list = new List<INPUT>();
            foreach (var c in codes) list.Add(K(c, false));
            for (int i = codes.Count - 1; i >= 0; i--) list.Add(K(codes[i], true));
            SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
        }
        public static void Key(string k, bool up) { ushort c = Code(k); if (c != 0) SendInput(1, new[] { K(c, up) }, Marshal.SizeOf(typeof(INPUT))); }
        public static void Mouse(uint flags, int dx, int dy, int data)
        {
            var i = new INPUT { type = 0 };
            i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.dwFlags = flags; i.u.mi.mouseData = (uint)data;
            SendInput(1, new[] { i }, Marshal.SizeOf(typeof(INPUT)));
        }
    }

    // ------------------------------------------------------------------
    //  XBOX CONTROLLER: battery, button combos, and the couch mouse
    // ------------------------------------------------------------------
    [StructLayout(LayoutKind.Sequential)] struct XGAMEPAD { public ushort buttons; public byte lt, rt; public short lx, ly, rx, ry; }
    [StructLayout(LayoutKind.Sequential)] struct XSTATE { public uint packet; public XGAMEPAD pad; }
    [StructLayout(LayoutKind.Sequential)] struct XBATTERY { public byte type; public byte level; }

    static class Pad
    {
        [DllImport("xinput1_4.dll", EntryPoint = "#100")] static extern int GetStateEx(int i, out XSTATE s);       // also reads the Xbox button
        [DllImport("xinput1_4.dll", EntryPoint = "XInputGetBatteryInformation")] static extern int Battery(int i, byte dev, out XBATTERY b);

        const ushort UP = 1, DOWN = 2, LEFT = 4, RIGHT = 8, START = 0x10, BACK = 0x20, LS = 0x40, RS = 0x80, LB = 0x100, RB = 0x200, GUIDE = 0x400, A = 0x1000, B = 0x2000, X = 0x4000, Y = 0x8000;
        public static volatile int mode;            // 0 off, 1 mouse, 2 arrow keys (couch hub, YouTube), 3 VLC remote
        public static bool mouse { get { return mode == 1; } }
        static ushort prevDirs; static long dirRepeat;
        static int slot = -1;
        static long nextScan;
        static ushort prev;
        static string comboHeld = null; static long comboSince; static bool comboFired; static bool backUsed;
        static long repeatAt; static ushort repeatKey;
        static double fracX, fracY, fracW, fracH;
        static long nextBattery;
        static string lastBattery = "";

        static readonly string[][] COMBOS = {
            new[] { "mouse", ((int)(BACK | START)).ToString() },
            new[] { "couch", ((int)(BACK | UP)).ToString() },
            new[] { "desk", ((int)(BACK | DOWN)).ToString() },
            new[] { "shared", ((int)(BACK | LEFT)).ToString() },
            new[] { "shared", ((int)(BACK | RIGHT)).ToString() },
            new[] { "bigpicture", ((int)(BACK | Y)).ToString() },
            new[] { "xboxmode", ((int)(BACK | X)).ToString() },
            new[] { "hub", ((int)(BACK | A)).ToString() },
        };

        public static void Run()
        {
            while (true)
            {
                try { Tick(); } catch (Exception e) { Out.Err("pad", e); Thread.Sleep(1000); }
                Thread.Sleep(10);
            }
        }

        static long Now() { return Environment.TickCount; }

        static void Tick()
        {
            XSTATE s;
            if (slot < 0)
            {
                if (Now() < nextScan) return;
                nextScan = Now() + 2000;                                 // asking empty slots is slow: only every 2 s
                for (int i = 0; i < 4; i++) if (GetStateEx(i, out s) == 0) { slot = i; break; }
                if (slot < 0) { Report(false, 0, 0); return; }
            }
            if (GetStateEx(slot, out s) != 0) { slot = -1; prev = 0; Report(false, 0, 0); Out.W("{\"t\":\"pads\",\"list\":[]}"); nextBattery = 0; return; }

            if (Now() > nextBattery)
            {
                nextBattery = Now() + 30000;
                XBATTERY b; if (Battery(slot, 0, out b) == 0) Report(true, b.type, b.level); else Report(true, 255, 0);
                // every connected controller (for the Neon Couch battery section)
                var sb = new StringBuilder("{\"t\":\"pads\",\"list\":[");
                bool first = true;
                for (int i = 0; i < 4; i++)
                {
                    XSTATE st2; if (GetStateEx(i, out st2) != 0) continue;
                    XBATTERY bi; int type = 255, level = 0; if (Battery(i, 0, out bi) == 0) { type = bi.type; level = bi.level; }
                    if (!first) sb.Append(','); first = false;
                    sb.Append("{\"slot\":").Append(i).Append(",\"type\":").Append(type).Append(",\"level\":").Append(level).Append('}');
                }
                Out.W(sb.Append("]}").ToString());
            }

            ushort btn = s.pad.buttons;
            ushort down = (ushort)(btn & ~prev), up = (ushort)(~btn & prev);

            // 1. Combos with the View (Back) button: hold for one second
            string held = null;
            foreach (var c in COMBOS) { ushort m = ushort.Parse(c[1]); if ((btn & m) == m) { held = c[0]; break; } }
            if (held != comboHeld) { comboHeld = held; comboSince = Now(); comboFired = false; }
            if (held != null) backUsed = true;
            if (held != null && !comboFired && Now() - comboSince > 900)
            {
                comboFired = true;
                Out.W("{\"t\":\"combo\",\"name\":" + Out.S(held) + "}");
            }

            // The Xbox button outside games opens the Neon Couch hub
            if ((down & GUIDE) != 0) Out.W("{\"t\":\"combo\",\"name\":\"guide\"}");     // Neon Deck decides what the Xbox button does

            // 2. The couch mouse
            if (mouse && (btn & BACK) == 0)
            {
                double boost = s.pad.rt > 128 ? 2.6 : s.pad.lt > 128 ? 0.3 : 1.0;
                double mx = Curve(s.pad.lx) * 22 * boost, my = -Curve(s.pad.ly) * 22 * boost;
                fracX += mx; fracY += my;
                int ix = (int)fracX, iy = (int)fracY; fracX -= ix; fracY -= iy;
                if (ix != 0 || iy != 0) Keys.Mouse(0x0001, ix, iy, 0);
                fracW += Curve(s.pad.ry) * 40; fracH += Curve(s.pad.rx) * 40;
                int w = (int)fracW, h = (int)fracH; fracW -= w; fracH -= h;
                if (w != 0) Keys.Mouse(0x0800, 0, 0, w);
                if (h != 0) Keys.Mouse(0x1000, 0, 0, h);

                if ((down & A) != 0) Keys.Mouse(0x0002, 0, 0, 0);       // left button down (drag works)
                if ((up & A) != 0) Keys.Mouse(0x0004, 0, 0, 0);
                if ((down & X) != 0) { Keys.Mouse(0x0008, 0, 0, 0); Keys.Mouse(0x0010, 0, 0, 0); }   // right click
                if ((down & RS) != 0) { Keys.Mouse(0x0020, 0, 0, 0); Keys.Mouse(0x0040, 0, 0, 0); }  // middle click
                if ((down & B) != 0) Keys.Combo("esc");
                if ((down & Y) != 0) Keys.Combo("win+ctrl+o");          // on-screen keyboard
                if ((down & LB) != 0) Keys.Combo("ctrl+shift+tab");
                if ((down & RB) != 0) Keys.Combo("ctrl+tab");
                if ((down & START) != 0) Keys.Combo("win");
                if ((down & LS) != 0) Keys.Combo("enter");
                ushort[] arrows = { UP, DOWN, LEFT, RIGHT }; string[] names = { "up", "down", "left", "right" };
                for (int i = 0; i < 4; i++)
                {
                    if ((down & arrows[i]) != 0) { Keys.Combo(names[i]); repeatKey = arrows[i]; repeatAt = Now() + 400; }
                    else if (repeatKey == arrows[i] && (btn & arrows[i]) != 0 && Now() > repeatAt) { Keys.Combo(names[i]); repeatAt = Now() + 70; }
                }
            }
            if ((mode == 2 || mode == 3) && (btn & BACK) == 0) KeysMode(s, btn, down);
            if (mouse && (up & A) != 0 && (btn & BACK) != 0) Keys.Mouse(0x0004, 0, 0, 0);
            // View pressed and let go on its own = task view (all open windows)
            if ((down & BACK) != 0) backUsed = false;
            if ((up & BACK) != 0 && mouse && !backUsed && btn == 0) Keys.Combo("win+tab");
            prev = btn;
        }

        // The controller as a TV remote: stick / D-pad = arrows, A = Enter, B = back. In VLC: film controls.
        static void KeysMode(XSTATE s, ushort btn, ushort down)
        {
            bool vlc = mode == 3;
            ushort stick = 0;
            if (s.pad.ly > 20000) stick = UP; else if (s.pad.ly < -20000) stick = DOWN; else if (s.pad.lx < -20000) stick = LEFT; else if (s.pad.lx > 20000) stick = RIGHT;
            ushort dirs = (ushort)((btn & (UP | DOWN | LEFT | RIGHT)) | stick);
            ushort fresh = (ushort)(dirs & ~prevDirs);
            ushort[] d = { UP, DOWN, LEFT, RIGHT };
            string[] k = vlc ? new[] { "ctrl+up", "ctrl+down", "alt+left", "alt+right" } : new[] { "up", "down", "left", "right" };
            for (int i = 0; i < 4; i++)
            {
                if ((fresh & d[i]) != 0) { Keys.Combo(k[i]); dirRepeat = Now() + 380; }
                else if ((dirs & d[i]) != 0 && Now() > dirRepeat) { Keys.Combo(k[i]); dirRepeat = Now() + (vlc ? 250 : 110); }
            }
            prevDirs = dirs;
            fracW += Curve(s.pad.ry) * 40; int w = (int)fracW; fracW -= w; if (w != 0) Keys.Mouse(0x0800, 0, 0, w);
            if (vlc)
            {
                if ((down & A) != 0 || (down & START) != 0) Keys.Combo("space");     // pause / play
                if ((down & B) != 0) Keys.Combo("ctrl+q");                           // stop the film (VLC remembers where you were)
                if ((down & X) != 0) Keys.Combo("b");                                // next audio language
                if ((down & Y) != 0) Keys.Combo("v");                                // next subtitles
                if ((down & LB) != 0) Keys.Combo("ctrl+left");                       // 1 minute back
                if ((down & RB) != 0) Keys.Combo("ctrl+right");                      // 1 minute forward
            }
            else
            {
                if ((down & A) != 0) Keys.Combo("enter");
                if ((down & B) != 0) Keys.Combo("esc");
                if ((down & X) != 0) Keys.Combo("backspace");
                if ((down & Y) != 0) Keys.Combo("f2");                               // Neon Couch: Letterboxd page of the film
                if ((down & START) != 0) Keys.Combo("win");
                if ((down & LB) != 0) Keys.Combo("pgup");
                if ((down & RB) != 0) Keys.Combo("pgdn");
            }
        }

        static double Curve(short v)
        {
            double f = v / 32767.0, a = Math.Abs(f), dz = 0.24;
            if (a < dz) return 0;
            double t = (a - dz) / (1 - dz);
            return Math.Sign(f) * t * t;
        }

        static void Report(bool on, int type, int level)
        {
            string s = "{\"t\":\"pad\",\"on\":" + Out.B(on) + ",\"type\":" + type + ",\"level\":" + level + "}";
            if (s == lastBattery) return;
            lastBattery = s; Out.W(s);
        }
    }

    // ------------------------------------------------------------------
    //  SMALL SYSTEM THINGS
    // ------------------------------------------------------------------
    static class Sys
    {
        [DllImport("user32.dll")] static extern bool LockWorkStation();
        [DllImport("powrprof.dll")] static extern bool SetSuspendState(bool hibernate, bool force, bool wakeOff);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, string l, uint flags, uint timeout, out IntPtr result);

        public static void Lock() { LockWorkStation(); }
        public static void Sleep() { SetSuspendState(false, false, false); }

        // Light <-> dark Windows theme
        public static string Dark(string val)
        {
            const string KEY = @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
            object cur = Microsoft.Win32.Registry.GetValue(KEY, "AppsUseLightTheme", 1);
            bool dark = cur is int && (int)cur == 0;
            bool want = val == "t" ? !dark : val == "1";
            int light = want ? 0 : 1;
            Microsoft.Win32.Registry.SetValue(KEY, "AppsUseLightTheme", light, Microsoft.Win32.RegistryValueKind.DWord);
            Microsoft.Win32.Registry.SetValue(KEY, "SystemUsesLightTheme", light, Microsoft.Win32.RegistryValueKind.DWord);
            IntPtr r; SendMessageTimeout((IntPtr)0xffff, 0x001A, IntPtr.Zero, "ImmersiveColorSet", 2, 200, out r);
            return "{\"t\":\"dark\",\"on\":" + Out.B(want) + "}";
        }
        public static string IsDark()
        {
            object cur = Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1);
            return "{\"t\":\"dark\",\"on\":" + Out.B(cur is int && (int)cur == 0) + "}";
        }
    }

    // ------------------------------------------------------------------
    //  MAIN: read commands, keep reporting
    // ------------------------------------------------------------------
    static class Program
    {
        static readonly Queue<string> jobs = new Queue<string>();
        static readonly AutoResetEvent wake = new AutoResetEvent(false);

        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
        [MTAThread]
        static int Main(string[] args)
        {
            try { Console.OutputEncoding = new UTF8Encoding(false); } catch { }
            try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch { }      // real pixels on every screen (needed to place windows)
            if (args.Length > 0 && args[0] == "--test")                 // quick self-check (used when building)
            {
                foreach (var c in new[] { "devices", "audio", "screens", "bright", "fg", "dark?" }) { try { Do(c); } catch (Exception e) { Out.Err(c, e); } }
                return 0;
            }
            new Thread(Pad.Run) { IsBackground = true }.Start();
            new Thread(() =>
            {
                string line;
                while ((line = Console.In.ReadLine()) != null) { lock (jobs) jobs.Enqueue(line.Trim()); wake.Set(); }
                Environment.Exit(0);                                    // Neon Deck closed: stop too
            }) { IsBackground = true }.Start();

            Out.W("{\"t\":\"hello\",\"v\":3}");
            long nextAudio = 0, nextFg = 0;
            while (true)
            {
                wake.WaitOne(60);
                while (true)
                {
                    string job = null;
                    lock (jobs) if (jobs.Count > 0) job = jobs.Dequeue();
                    if (job == null) break;
                    try { Do(job); } catch (Exception e) { Out.Err(job, e); }
                }
                long now = Environment.TickCount;
                if (now > nextAudio) { nextAudio = now + 250; try { Out.W(Audio.State()); } catch (Exception e) { Out.Err("audio", e); nextAudio = now + 3000; } }
                if (now > nextFg) { nextFg = now + 1000; try { Out.W(Proc.Foreground()); } catch (Exception e) { Out.Err("fg", e); } }
            }
        }

        static void Do(string job)
        {
            if (job == "") return;
            string[] a = job.Split(new[] { ' ' }, 3);
            string cmd = a[0], x = a.Length > 1 ? a[1] : "", y = a.Length > 2 ? a[2] : "";
            switch (cmd)
            {
                case "devices": Out.W(Audio.Devices()); break;
                case "audio": Out.W(Audio.State()); break;
                case "setdev": Audio.SetDefault(job.Substring(7)); Out.W(Audio.Devices()); break;
                case "mvol": Audio.Master(0, "vol", x); break;
                case "mmute": Audio.Master(0, "mute", x); break;
                case "ivol": Audio.Master(1, "vol", x); break;
                case "imute": Audio.Master(1, "mute", x); break;
                case "avol": Audio.App(x, "vol", y); break;                 // avol discord.exe 0.5
                case "amute": Audio.App(x, "mute", y); break;               // amute discord.exe t
                case "screens": Out.W(Screens.List()); break;
                case "savelayout": Out.W(Screens.Save(job.Substring(11))); break;
                case "loadlayout": Out.W(Screens.Load(job.Substring(11))); Out.W(Screens.List()); break;
                case "bright": Out.W(Bright.Scan()); break;
                case "setbright": Bright.Set(int.Parse(x), double.Parse(y, System.Globalization.CultureInfo.InvariantCulture)); break;
                case "key": Keys.Combo(job.Substring(4)); break;
                case "padmouse": Pad.mode = x == "1" ? 1 : 0; break;
                case "padmode": Pad.mode = int.Parse(x); break;
                case "focus": Out.W(Proc.Focus(job.Substring(6), false)); break;
                case "focusmax": Out.W(Proc.Focus(job.Substring(9), true)); break;
                case "close": Proc.Close(job.Substring(6)); break;
                case "place": Out.W(Proc.Place(job.Substring(6))); break;
                case "windows": Out.W(Proc.Windows()); break;
                case "focushwnd": Proc.FocusHandle(x); break;
                case "closehwnd": Proc.CloseHandle(x); break;
                case "snap": Proc.Snap(x, y); break;                         // snap <handle> <file.jpg>
                case "fg": Out.W(Proc.Foreground()); break;
                case "lock": Sys.Lock(); break;
                case "sleep": Sys.Sleep(); break;
                case "dark": Out.W(Sys.Dark(x)); break;
                case "dark?": Out.W(Sys.IsDark()); break;
                case "ping": Out.W("{\"t\":\"pong\"}"); break;
            }
        }
    }
}
