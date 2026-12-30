using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class DshDesktopNative {
    public struct Rect { public int Left, Top, Right, Bottom; }
    public struct Point { public int X, Y; public Point(int x,int y) { X=x; Y=y; } }
    private delegate bool Visitor(IntPtr window, IntPtr state);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visitor cb, IntPtr state);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent,Visitor cb,IntPtr state);
    [DllImport("user32.dll",EntryPoint="GetWindowLongW")] private static extern int GetStyle(IntPtr window,int index);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int state);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [StructLayout(LayoutKind.Sequential)] private struct GuiThread {
        public int size,flags;public IntPtr active,focus,capture,menu,move,caret;public Rect caretBounds;
    }
    [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread,ref GuiThread info);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder title, int count);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int count);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern bool GetUserObjectInformation(IntPtr handle,int index,StringBuilder data,int size,out int needed);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window,int attribute,out int value,int length);
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode)]
    private static extern IntPtr SendText(IntPtr el,uint message,IntPtr w,string text,uint flags,uint timeout,out IntPtr result);
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW")]
    private static extern IntPtr SelectText(IntPtr el,uint message,IntPtr w,IntPtr l,uint flags,uint timeout,out IntPtr result);
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode)]
    private static extern IntPtr ReadText(IntPtr el,uint message,IntPtr w,StringBuilder text,uint flags,uint timeout,out IntPtr result);
    [StructLayout(LayoutKind.Sequential)] private struct Mouse {public int x,y;public uint data,flags,time;public IntPtr extra;}
    [StructLayout(LayoutKind.Sequential)] private struct Key {public ushort vk,scan;public uint flags,time;public IntPtr extra;}
    [StructLayout(LayoutKind.Explicit)] private struct Detail {[FieldOffset(0)] public Mouse mouse;[FieldOffset(0)] public Key key;}
    [StructLayout(LayoutKind.Sequential)] private struct Input {public uint kind;public Detail data;}

    public static bool Interactive() {
        IntPtr desk=OpenInputDesktop(0,false,1);
        if(desk==IntPtr.Zero) return false;
        try {
            int needed;
            var name=new StringBuilder(128);
            return GetUserObjectInformation(desk,2,name,name.Capacity*2,out needed) && name.ToString().Equals("Default",StringComparison.OrdinalIgnoreCase);
        } finally { CloseDesktop(desk); }
    }
    public static IntPtr[] Windows() {
        var items=new List<IntPtr>();
        EnumWindows(delegate(IntPtr h,IntPtr _) {
            if(IsWindowVisible(h)) {
                int cloaked;
                if(DwmGetWindowAttribute(h,14,out cloaked,4)!=0 || cloaked==0) items.Add(h);
            }
            return true;
        },IntPtr.Zero);
        return items.ToArray();
    }
    public static uint Pid(IntPtr h) {uint p; GetWindowThreadProcessId(h,out p);return p;}
    public static string Title(IntPtr h) {var b=new StringBuilder(256);GetWindowText(h,b,b.Capacity);return b.ToString();}
    public static string Class(IntPtr h) {var b=new StringBuilder(160);GetClassName(h,b,b.Capacity);return b.ToString();}
    public static bool IsEditor(IntPtr root,IntPtr field) {
        if(field==IntPtr.Zero || GetAncestor(field,2)!=root) return false;
        string name=Class(field);
        return name.Equals("Edit",StringComparison.OrdinalIgnoreCase) || name.StartsWith("RichEdit",StringComparison.OrdinalIgnoreCase)
            || (name.StartsWith("WindowsForms",StringComparison.OrdinalIgnoreCase) && name.IndexOf(".EDIT.",StringComparison.OrdinalIgnoreCase)>=0);
    }
    public static bool IsButton(IntPtr root,IntPtr el) {
        if(el==IntPtr.Zero || GetAncestor(el,2)!=root) return false;
        string c=Class(el);
        return c.Equals("Button",StringComparison.OrdinalIgnoreCase) || (c.StartsWith("WindowsForms",StringComparison.OrdinalIgnoreCase) && c.IndexOf(".BUTTON.",StringComparison.OrdinalIgnoreCase)>=0);
    }
    public static bool PrivateEditor(IntPtr root,IntPtr el) {
        if(!IsEditor(root,el)) return false;
        if((GetStyle(el,-16)&0x20)!=0) return true;
        IntPtr mask;
        return SelectText(el,0xD2,IntPtr.Zero,IntPtr.Zero,2,180,out mask)==IntPtr.Zero || mask!=IntPtr.Zero;
    }
    public static bool HasPrivateEditor(IntPtr root) {
        bool found=false;
        EnumChildWindows(root,delegate(IntPtr el,IntPtr _) {
            if(IsWindowVisible(el) && PrivateEditor(root,el)) {found=true;return false;}
            return true;
        },IntPtr.Zero);
        return found;
    }
    public static bool WritableEditor(IntPtr root,IntPtr el) {
        return IsEditor(root,el) && !PrivateEditor(root,el) && (GetStyle(el,-16)&0x800)==0;
    }
    public static string EditorPreview(IntPtr root,IntPtr el) {
        if(!IsEditor(root,el) || PrivateEditor(root,el)) return "";
        var b=new StringBuilder(181);
        IntPtr ignored;
        ReadText(el,0xD,new IntPtr(b.Capacity),b,2,250,out ignored);
        return b.ToString();
    }
    public static bool ClickButton(IntPtr root,IntPtr el) {
        if(!Interactive() || !IsButton(root,el)) return false;
        IntPtr ignored;
        return SelectText(el,0xF5,IntPtr.Zero,IntPtr.Zero,2,1000,out ignored)!=IntPtr.Zero;
    }
    public static bool FocusMatches(IntPtr root,IntPtr field) {
        if(field==IntPtr.Zero || GetForegroundWindow()!=root || GetAncestor(field,2)!=root) return false;
        uint pid;
        var info=new GuiThread();info.size=Marshal.SizeOf(typeof(GuiThread));
        return GetGUIThreadInfo(GetWindowThreadProcessId(root,out pid),ref info) && info.focus==field;
    }
    public static void FocusDialogControl(IntPtr root,IntPtr field) {
        if(!Interactive() || GetForegroundWindow()!=root || (!WritableEditor(root,field) && !IsButton(root,field))) return;
        IntPtr ignored;
        SelectText(root,0x28,field,new IntPtr(1),2,400,out ignored);
    }
    public static bool FillEditor(IntPtr root,IntPtr field,string text) {
        if(!Interactive() || !WritableEditor(root,field)) return false;
        IntPtr result;
        if(SelectText(field,0xB1,IntPtr.Zero,new IntPtr(-1),2,1000,out result)==IntPtr.Zero) return false;
        return WritableEditor(root,field) && SendText(field,0xC2,new IntPtr(1),text,2,1000,out result)!=IntPtr.Zero;
    }
    public static bool ClickPoint(IntPtr root,int x,int y) {
        var p=new Point(x,y);
        if(!Interactive() || GetForegroundWindow()!=root || GetAncestor(WindowFromPoint(p),2)!=root) return false;
        return ClickVisible(root,p,true);
    }
    private static bool ClickVisible(IntPtr root,Point p,bool requireFocus) {
        if(!SetCursorPos(p.X,p.Y) || (requireFocus && GetForegroundWindow()!=root) || GetAncestor(WindowFromPoint(p),2)!=root) return false;
        var down=new Input(); down.data.mouse.flags=2;
        var up=new Input(); up.data.mouse.flags=4;
        return SendInput(2,new Input[]{down,up},Marshal.SizeOf(typeof(Input)))==2;
    }
    // A visible title bar is a normal user-facing way to select a background
    // window when Windows declines SetForegroundWindow. Never click its client area.
    public static bool ActivateVisibleCaption(IntPtr root) {
        Rect r;
        if(!Interactive() || !GetWindowRect(root,out r)) return false;
        foreach(int y in new[]{12,20,29,38}) foreach(int pct in new[]{35,48,58,22}) {
            var p=new Point(r.Left+(r.Right-r.Left)*pct/100,r.Top+y);
            if(GetAncestor(WindowFromPoint(p),2)!=root || p.X < -32768 || p.X > 32767 || p.Y < -32768 || p.Y > 32767) continue;
            IntPtr hit;
            var coords=new IntPtr((p.Y<<16)|(p.X&65535));
            if(SelectText(root,0x84,IntPtr.Zero,coords,2,150,out hit)!=IntPtr.Zero && hit.ToInt64()==2)
                return ClickVisible(root,p,false);
        }
        return false;
    }
    private static Input KeyEvent(ushort vk,bool released) {
        var input=new Input();input.kind=1;input.data.key.vk=vk;input.data.key.flags=released?2U:0U;return input;
    }
    public static bool Press(IntPtr root,string key) {
        if(!Interactive() || GetForegroundWindow()!=root) return false;
        ushort vk;
        switch(key) {
            case "Enter":vk=13;break; case "Tab":vk=9;break; case "Escape":vk=27;break;
            case "Up":vk=38;break; case "Down":vk=40;break; case "Left":vk=37;break; case "Right":vk=39;break;
            case "PageUp":vk=33;break; case "PageDown":vk=34;break;
            case "Ctrl+F":vk=70;break; case "Ctrl+S":vk=83;break;
            default:return false;
        }
        var keys=key.StartsWith("Ctrl+",StringComparison.Ordinal)
          ? new[]{KeyEvent(17,false),KeyEvent(vk,false),KeyEvent(vk,true),KeyEvent(17,true)}
          : new[]{KeyEvent(vk,false),KeyEvent(vk,true)};
        return SendInput((uint)keys.Length,keys,Marshal.SizeOf(typeof(Input)))==keys.Length;
    }
}
