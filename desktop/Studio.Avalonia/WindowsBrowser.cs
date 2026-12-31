using System.Runtime.InteropServices;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Platform;
using Avalonia.Threading;
using Microsoft.Web.WebView2.Core;
using Studio.Windows;

namespace Studio.Desktop;

// Avalonia owns the child HWND and positions it inside the workspace. The Edge
// controller owns only the content inside that HWND. Neither WPF nor WinForms is used.
internal sealed class WindowsBrowser : NativeControlHost, IDisposable
{
    private static bool loaderConfigured;
    private readonly EngineEndpoint endpoint;
    private readonly Action ready;
    private readonly Action<string> fail;
    private readonly Action<double> zoomChanged;
    private Window? owner;
    private CoreWebView2Controller? controller;
    private DirectoryInfo? profile;
    private Task startup = Task.CompletedTask;
    private double zoom = 1;
    private bool loaded, failed, disposed;

    public Task Cleanup { get; private set; } = Task.CompletedTask;

    public WindowsBrowser(EngineEndpoint endpoint, Action ready, Action<string> fail, Action<double> zoomChanged)
    {
        this.endpoint = endpoint;
        this.ready = ready;
        this.fail = fail;
        this.zoomChanged = zoomChanged;
        Focusable = true;
        SizeChanged += UpdateBounds;
    }

    protected override IPlatformHandle CreateNativeControlCore(IPlatformHandle parent)
    {
        var child = base.CreateNativeControlCore(parent);
        if (disposed) return child;
        if (child.HandleDescriptor != "HWND" || child.Handle == IntPtr.Zero ||
            TopLevel.GetTopLevel(this) is not Window window)
        {
            ReportFailure("The Windows workspace could not start. Reopen Dataverse Studio.");
            return child;
        }
        owner = window;
        window.PositionChanged += UpdateBounds;
        window.ScalingChanged += UpdateBounds;
        startup = InitializeAsync(child.Handle);
        return child;
    }

    private async Task InitializeAsync(IntPtr hwnd)
    {
        try
        {
            // Configure once, on the UI thread, before the first WebView2 API call.
            if (!loaderConfigured)
            {
                CoreWebView2Environment.SetLoaderDllFolderPath(AppContext.BaseDirectory);
                loaderConfigured = true;
            }
            profile = Directory.CreateTempSubdirectory("DataverseStudio-Avalonia-");
            var options = new CoreWebView2EnvironmentOptions
            {
                AreBrowserExtensionsEnabled = false,
                AllowSingleSignOnUsingOSPrimaryAccount = false,
                ExclusiveUserDataFolderAccess = true
            };
            var environment = await CoreWebView2Environment.CreateAsync(null, profile.FullName, options);
            if (disposed) return;
            if (!string.Equals(Path.TrimEndingDirectorySeparator(environment.UserDataFolder),
                profile.FullName, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("A dedicated user data directory is required.");

            var settings = environment.CreateCoreWebView2ControllerOptions();
            settings.IsInPrivateModeEnabled = true;
            var browser = await environment.CreateCoreWebView2ControllerAsync(hwnd, settings);
            if (disposed) { browser.Close(); return; }
            controller = browser;
            browser.IsVisible = false;
            browser.AllowExternalDrop = false;
            browser.BoundsMode = CoreWebView2BoundsMode.UseRawPixels;
            browser.ShouldDetectMonitorScaleChanges = true;
            browser.ZoomFactor = zoom;
            browser.ZoomFactorChanged += (_, _) => Dispatcher.UIThread.Post(() =>
            {
                if (!disposed && !failed && controller != null) Zoom(controller.ZoomFactor);
            });
            browser.AcceleratorKeyPressed += HandleAccelerator;
            browser.MoveFocusRequested += MoveFocusToChrome;
            var core = browser.CoreWebView2;
            if (!core.Profile.IsInPrivateModeEnabled)
                throw new InvalidOperationException("A private profile is required.");
            ConfigureBrowser(core);
            UpdateBounds(this, EventArgs.Empty);
            core.Navigate(endpoint.Origin + "/");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ReportFailure("Install the Microsoft Edge WebView2 Evergreen Runtime and reopen Dataverse Studio.");
        }
        catch (Exception)
        {
            ReportFailure("Check the WebView2 Runtime and extract the complete Windows package before reopening Studio.");
        }
    }

    private void ConfigureBrowser(CoreWebView2 core)
    {
        var settings = core.Settings;
        settings.AreDefaultContextMenusEnabled = false;
        settings.AreDefaultScriptDialogsEnabled = false;
        settings.AreBrowserAcceleratorKeysEnabled = false;
        settings.AreDevToolsEnabled = false;
        settings.AreHostObjectsAllowed = false;
        settings.IsWebMessageEnabled = false;
        settings.IsStatusBarEnabled = false;
        core.Profile.IsGeneralAutofillEnabled = false;
        core.Profile.IsPasswordAutosaveEnabled = false;
        core.NewWindowRequested += (_, request) => request.Handled = true;
        core.LaunchingExternalUriScheme += (_, request) => request.Cancel = true;
        core.DownloadStarting += (_, request) => request.Cancel = true;
        core.BasicAuthenticationRequested += (_, request) => request.Cancel = true;
        core.ClientCertificateRequested += (_, request) => request.Cancel = true;
        core.PermissionRequested += (_, request) =>
        {
            request.SavesInProfile = false;
            request.State = CoreWebView2PermissionState.Deny;
        };
        core.NavigationStarting += (_, request) => request.Cancel = !endpoint.Allows(request.Uri);
        core.FrameNavigationStarting += (_, request) => request.Cancel = true;
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, args) =>
        {
            if (endpoint.Allows(args.Request.Uri))
                args.Request.Headers.SetHeader("X-Studio-Desktop", endpoint.Secret);
            else
                args.Response = core.Environment.CreateWebResourceResponse(null, 403, "Forbidden", "");
        };
        core.ProcessFailed += (_, _) => ReportFailure("WebView2 stopped unexpectedly. Reopen Dataverse Studio.");
        core.NavigationCompleted += (_, navigation) =>
        {
            if (disposed || failed) return;
            if (!navigation.IsSuccess || navigation.HttpStatusCode >= 400)
            {
                if (navigation.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    ReportFailure("The desktop workspace could not load. Check the engine and client files.");
                return;
            }
            if (!loaded && endpoint.Allows(core.Source))
            {
                loaded = true;
                Dispatcher.UIThread.Post(() =>
                {
                    if (disposed || failed || controller == null) return;
                    controller.IsVisible = true;
                    ready();
                    // NativeControlHost shows its HWND after the first visible layout.
                    Dispatcher.UIThread.Post(() =>
                    {
                        if (!disposed && !failed && IsEffectivelyVisible) Focus();
                    }, DispatcherPriority.Background);
                });
            }
        };
    }

    private void UpdateBounds(object? sender, EventArgs args)
    {
        if (controller == null || owner == null || failed) return;
        var scale = owner.RenderScaling;
        controller.Bounds = new System.Drawing.Rectangle(0, 0,
            Math.Max(1, (int)Math.Round(Bounds.Width * scale)),
            Math.Max(1, (int)Math.Round(Bounds.Height * scale)));
        controller.NotifyParentWindowPositionChanged();
    }

    protected override void OnGotFocus(GotFocusEventArgs e)
    {
        base.OnGotFocus(e);
        if (!loaded || failed) return;
        var reason = e.NavigationMethod != NavigationMethod.Tab
            ? CoreWebView2MoveFocusReason.Programmatic
            : e.KeyModifiers.HasFlag(KeyModifiers.Shift)
                ? CoreWebView2MoveFocusReason.Previous : CoreWebView2MoveFocusReason.Next;
        controller?.MoveFocus(reason);
    }

    [DllImport("user32.dll")]
    private static extern IntPtr SetFocus(IntPtr hwnd);

    private void MoveFocusToChrome(object? sender, CoreWebView2MoveFocusRequestedEventArgs request)
    {
        // The Avalonia toolbar is drawn into the parent window, so WebView2
        // cannot discover it by enumerating native tab stops.
        var reverse = request.Reason == CoreWebView2MoveFocusReason.Previous;
        var target = KeyboardNavigationHandler.GetNext(this,
            reverse ? NavigationDirection.Previous : NavigationDirection.Next);
        if (target == null || target == this) return;
        request.Handled = true;
        Dispatcher.UIThread.Post(() =>
        {
            if (disposed || failed || owner?.IsActive != true ||
                owner.TryGetPlatformHandle() is not { } window) return;
            target.Focus(NavigationMethod.Tab, reverse ? KeyModifiers.Shift : KeyModifiers.None);
            SetFocus(window.Handle);
        });
    }

    public void Zoom(double factor)
    {
        if (disposed || failed || !double.IsFinite(factor)) return;
        var next = Math.Clamp(factor, 0.5, 3);
        if (controller != null && controller.ZoomFactor != next) controller.ZoomFactor = next;
        if (zoom == next) return;
        zoom = next;
        zoomChanged(next);
    }

    [DllImport("user32.dll")]
    private static extern short GetKeyState(int key);

    // Focus is in the child HWND. Defer COM work until the synchronous
    // accelerator callback has returned and the browser process is unblocked.
    private void HandleAccelerator(object? sender, CoreWebView2AcceleratorKeyPressedEventArgs args)
    {
        if (args.KeyEventKind != CoreWebView2KeyEventKind.KeyDown || GetKeyState(0x11) >= 0) return;
        var key = args.VirtualKey;
        if (key is not (0xBB or 0x6B or 0xBD or 0x6D or 0x30 or 0x60)) return;
        args.Handled = true;
        Dispatcher.UIThread.Post(() => Zoom(key switch
        {
            0xBB or 0x6B => zoom + 0.1,
            0xBD or 0x6D => zoom - 0.1,
            _ => 1
        }));
    }

    private void ReportFailure(string message)
    {
        if (disposed || failed) return;
        failed = true;
        Dispatcher.UIThread.Post(() => { if (!disposed) fail(message); });
    }

    protected override void DestroyNativeControlCore(IPlatformHandle control)
    {
        Dispose();
        base.DestroyNativeControlCore(control);
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        SizeChanged -= UpdateBounds;
        if (owner != null)
        {
            owner.PositionChanged -= UpdateBounds;
            owner.ScalingChanged -= UpdateBounds;
            owner = null;
        }
        try { controller?.Close(); }
        catch (Exception e) when (e is COMException or InvalidOperationException) { }
        controller = null;
        if (profile != null) Cleanup = DeleteProfileAsync(profile, startup);
    }

    private static async Task DeleteProfileAsync(DirectoryInfo directory, Task startup)
    {
        // A close during controller creation may race the WebView2 file locks.
        await Task.WhenAny(startup, Task.Delay(TimeSpan.FromSeconds(3)));
        for (var attempt = 0; attempt < 20; attempt++)
        {
            try { directory.Delete(recursive: true); return; }
            catch (DirectoryNotFoundException) { return; }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                await Task.Delay(150);
            }
        }
    }
}
