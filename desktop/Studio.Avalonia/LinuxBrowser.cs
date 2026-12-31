using System.Runtime.InteropServices;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Platform;
using Avalonia.Threading;
using Studio.Windows;

namespace Studio.Desktop;

internal sealed class LinuxBrowser : NativeControlHost, IDisposable
{
    private const string Library = "StudioWebKit";
    public const string Error = "Check that WebKitGTK 4.1, X11 and sandbox support are available and that the web-extensions folder was extracted. Then reopen Studio.";
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate void Notify(int code);

    [DllImport(Library, CharSet = CharSet.Ansi)]
    private static extern IntPtr studio_create(string origin, string secret, string extensions, Notify notify);
    [DllImport(Library)]
    private static extern nuint studio_xid(IntPtr host);
    [DllImport(Library)]
    private static extern void studio_zoom(IntPtr host, double factor);
    [DllImport(Library)]
    private static extern void studio_focus(IntPtr host);
    [DllImport(Library)]
    private static extern void studio_destroy(IntPtr host);

    private readonly Notify callback;
    private IntPtr host;
    public bool Started => host != IntPtr.Zero;

    public LinuxBrowser(EngineEndpoint endpoint, Action ready, Action<string> fail, Action<int> zoom)
    {
        Focusable = true;
        // Post back even from a synchronous GTK signal. Never tear down a native
        // widget while one of its signal handlers is still executing.
        callback = code => Dispatcher.UIThread.Post(() =>
        {
            if (host == IntPtr.Zero) return;
            switch (code)
            {
                case 1: ready(); break;
                case 3: zoom(1); break;
                case 4: zoom(-1); break;
                case 5: zoom(0); break;
                default: fail(Error); break;
            }
        });
        var directory = Path.Combine(AppContext.BaseDirectory, "web-extensions");
        if (File.Exists(Path.Combine(directory, "libStudioExtension.so")))
        {
            try { host = studio_create(endpoint.Origin, endpoint.Secret, directory, callback); }
            catch (DllNotFoundException) { /* Display install instructions below. */ }
        }
    }

    protected override IPlatformHandle CreateNativeControlCore(IPlatformHandle parent) =>
        new PlatformHandle((IntPtr)studio_xid(host), "XID");

    protected override void DestroyNativeControlCore(IPlatformHandle control) => Dispose();

    protected override void OnGotFocus(GotFocusEventArgs e)
    {
        base.OnGotFocus(e);
        if (Started && IsEffectivelyVisible) studio_focus(host);
    }

    public void Zoom(double factor)
    {
        if (host != IntPtr.Zero) studio_zoom(host, factor);
    }

    public void Dispose()
    {
        var instance = host;
        host = IntPtr.Zero;
        if (instance != IntPtr.Zero) studio_destroy(instance);
        GC.KeepAlive(callback);
    }
}
