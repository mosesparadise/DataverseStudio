using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Styling;
using Avalonia.Themes.Fluent;

namespace Studio.Desktop;

internal sealed class App : Application
{
    [STAThread]
    public static int Main(string[] args) => AppBuilder.Configure<App>()
        .UsePlatformDetect()
        // Drive GTK and Avalonia on the same UI thread.
        .With(new X11PlatformOptions { UseGLibMainLoop = true, RenderingMode = [X11RenderingMode.Software] })
        .StartWithClassicDesktopLifetime(args, ShutdownMode.OnExplicitShutdown);

    public override void Initialize()
    {
        RequestedThemeVariant = ThemeVariant.Light;
        Styles.Add(new FluentTheme());
    }

    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
            desktop.MainWindow = new MainWindow();
        base.OnFrameworkInitializationCompleted();
    }
}
