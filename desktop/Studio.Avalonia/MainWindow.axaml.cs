using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Input;
using Avalonia.Interactivity;
using Avalonia.Threading;
using Studio.Windows;

namespace Studio.Desktop;

public partial class MainWindow : Window
{
    private readonly CancellationTokenSource lifetime = new();
    private readonly DispatcherTimer deadline = new() { Interval = TimeSpan.FromSeconds(35) };
    private EngineProcess? engine;
    private WindowsBrowser? windows;
    private LinuxBrowser? linux;
    private Task? cleanup;
    private double zoom = 1;

    public MainWindow()
    {
        InitializeComponent();
        if (Screens.Primary is { } screen)
        {
            Width = Math.Min(Width, screen.WorkingArea.Width / screen.Scaling);
            Height = Math.Min(Height, screen.WorkingArea.Height / screen.Scaling - 48);
        }
        Edition.Text = OperatingSystem.IsWindows() ? "Avalonia  ·  WebView2" : "Avalonia  ·  WebKitGTK";
        deadline.Tick += (_, _) => Fail("Trace Explorer did not start. Check the browser runtime and reopen Studio.");
        Opened += Start;
        Closed += Finish;
    }

    private async void Start(object? sender, EventArgs args)
    {
        Opened -= Start;
        try
        {
            engine = new EngineProcess();
            var endpoint = await engine.ConnectAsync(lifetime.Token);
            if (lifetime.IsCancellationRequested) return;
            deadline.Start();
            if (OperatingSystem.IsWindows())
                Workspace.Children.Add(windows = new WindowsBrowser(endpoint, Ready, Fail, ShowZoom));
            else if (OperatingSystem.IsLinux())
            {
                linux = new LinuxBrowser(endpoint, Ready, Fail, ChangeZoom);
                if (!linux.Started) { Fail(LinuxBrowser.Error); return; }
                Workspace.Children.Add(linux);
            }
            else
            {
                Fail("Use the Windows x64 or Linux x64 Avalonia package.");
                return;
            }
            _ = MonitorAsync(engine);
        }
        catch (Exception)
        {
            Fail("Extract the complete application, including the engine folder. Check the browser requirements in START-HERE.md and reopen Studio.");
        }
    }

    private async Task MonitorAsync(EngineProcess child)
    {
        try { await child.WaitForExitAsync(); }
        catch (ObjectDisposedException) when (lifetime.IsCancellationRequested) { return; }
        Fail("The desktop engine stopped. Reopen Dataverse Studio to start a new session.");
    }

    private void Ready()
    {
        if (lifetime.IsCancellationRequested) return;
        deadline.Stop();
        Splash.IsVisible = false;
        ZoomBar.IsEnabled = true;
    }

    private void Fail(string message)
    {
        if (lifetime.IsCancellationRequested) return;
        Workspace.IsVisible = false;
        ZoomBar.IsEnabled = false;
        Message.Text = message;
        Progress.IsVisible = false;
        Splash.IsVisible = ExitButton.IsVisible = true;
        ExitButton.Focus();
        cleanup = StopAsync();
    }

    private void ShowZoom(double value)
    {
        zoom = Math.Clamp(Math.Round(value, 2), .5, 3);
        Percent.Content = $"{zoom * 100:0}%";
        Smaller.IsEnabled = zoom > .5;
        Larger.IsEnabled = zoom < 3;
    }

    private void ChangeZoom(int direction)
    {
        if (lifetime.IsCancellationRequested || !ZoomBar.IsEnabled) return;
        ShowZoom(direction == 0 ? 1 : zoom + direction * .1);
        windows?.Zoom(zoom);
        linux?.Zoom(zoom);
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Handled || !e.KeyModifiers.HasFlag(KeyModifiers.Control)) return;
        switch (e.Key)
        {
            case Key.OemPlus: case Key.Add: ChangeZoom(1); break;
            case Key.OemMinus: case Key.Subtract: ChangeZoom(-1); break;
            case Key.D0: case Key.NumPad0: ChangeZoom(0); break;
            default: return;
        }
        e.Handled = true;
    }

    private void ZoomIn(object? sender, RoutedEventArgs args) => ChangeZoom(1);
    private void ZoomOut(object? sender, RoutedEventArgs args) => ChangeZoom(-1);
    private void ZoomReset(object? sender, RoutedEventArgs args) => ChangeZoom(0);
    private void Exit(object? sender, RoutedEventArgs args) => Close();

    private async Task StopAsync()
    {
        deadline.Stop();
        lifetime.Cancel();
        windows?.Dispose();
        linux?.Dispose();
        if (engine != null) await engine.DisposeAsync();
        if (windows != null) await windows.Cleanup;
    }

    private async void Finish(object? sender, EventArgs args)
    {
        Closed -= Finish;
        try { await (cleanup ??= StopAsync()); }
        finally
        {
            lifetime.Dispose();
            (Application.Current?.ApplicationLifetime as IClassicDesktopStyleApplicationLifetime)?.Shutdown();
        }
    }
}
