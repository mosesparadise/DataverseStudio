using System.IO;
using System.Windows;
using System.Windows.Input;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Studio.Windows;

public partial class MainWindow : Window
{
    private readonly CancellationTokenSource lifetime = new();
    private EngineProcess? engine;
    private DirectoryInfo? profile;
    private bool failed;

    public MainWindow()
    {
        InitializeComponent();
        Width = Math.Min(Width, SystemParameters.WorkArea.Width);
        Height = Math.Min(Height, SystemParameters.WorkArea.Height);
    }

    private async void StartStudio(object sender, RoutedEventArgs args)
    {
        Loaded -= StartStudio;
        try
        {
            engine = new EngineProcess();
            var endpoint = await engine.ConnectAsync(lifetime.Token);
            lifetime.Token.ThrowIfCancellationRequested();
            _ = MonitorEngineAsync(engine);

            profile = Directory.CreateTempSubdirectory("DataverseStudio-");
            Browser.CreationProperties = new CoreWebView2CreationProperties
            {
                UserDataFolder = profile.FullName,
                AreBrowserExtensionsEnabled = false,
                IsInPrivateModeEnabled = true
            };
            await Browser.EnsureCoreWebView2Async();
            if (lifetime.IsCancellationRequested) return;
            var core = Browser.CoreWebView2;
            if (!core.Profile.IsInPrivateModeEnabled)
                throw new InvalidOperationException("A private WebView2 profile is required.");
            ConfigureBrowser(core, endpoint);
            core.Navigate(endpoint.Origin + "/");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Fail("Install the Microsoft Edge WebView2 Evergreen Runtime, then reopen Dataverse Studio.");
        }
        catch (Exception)
        {
            Fail("Extract the entire Windows package, including the engine directory, and check that the Microsoft Edge WebView2 Runtime is up to date.");
        }
    }

    private async Task MonitorEngineAsync(EngineProcess child)
    {
        await child.WaitForExitAsync();
        Fail("The desktop engine stopped. Reopen Dataverse Studio to start a new session.");
    }

    private void ConfigureBrowser(CoreWebView2 core, EngineEndpoint endpoint)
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
        core.NavigationCompleted += (_, navigation) =>
        {
            if (lifetime.IsCancellationRequested) return;
            if (!navigation.IsSuccess || navigation.HttpStatusCode >= 400)
            {
                if (navigation.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    Fail("The desktop workspace could not load. Check that the engine directory includes the Studio client files.");
                return;
            }
            Splash.Visibility = Visibility.Collapsed;
            Browser.Visibility = Visibility.Visible;
            Browser.Focus();
        };
        core.ProcessFailed += (_, _) => Fail("WebView2 stopped unexpectedly. Reopen Dataverse Studio.");
    }

    // Retain keyboard zoom while disabling print, developer tools and other browser shortcuts.
    private void HandleZoom(object sender, KeyEventArgs args)
    {
        if (Keyboard.Modifiers != ModifierKeys.Control) return;
        var zoom = args.Key switch
        {
            Key.OemPlus or Key.Add => Browser.ZoomFactor + 0.1,
            Key.OemMinus or Key.Subtract => Browser.ZoomFactor - 0.1,
            Key.D0 or Key.NumPad0 => 1,
            _ => 0
        };
        if (zoom == 0) return;
        Browser.ZoomFactor = Math.Clamp(zoom, 0.5, 3);
        args.Handled = true;
    }

    private void Fail(string message)
    {
        if (lifetime.IsCancellationRequested || failed) return;
        failed = true;
        // Do not create a modal event loop from a WebView2 callback.
        Dispatcher.InvokeAsync(() =>
        {
            if (lifetime.IsCancellationRequested) return;
            Browser.Visibility = Visibility.Hidden;
            MessageBox.Show(this, message, "Dataverse Studio", MessageBoxButton.OK, MessageBoxImage.Warning);
            Close();
        });
    }

    private async void StopStudio(object? sender, EventArgs args)
    {
        lifetime.Cancel();
        try
        {
            Browser.Dispose();
            if (engine != null) await engine.DisposeAsync();
            if (profile != null) await DeleteProfileAsync(profile);
        }
        finally
        {
            Application.Current.Shutdown();
        }
    }

    private static async Task DeleteProfileAsync(DirectoryInfo folder)
    {
        // WebView2 can hold files briefly after the control is disposed.
        for (var attempt = 0; attempt < 20; attempt++)
        {
            try { folder.Delete(recursive: true); return; }
            catch (DirectoryNotFoundException) { return; }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                await Task.Delay(150);
            }
        }
    }
}
