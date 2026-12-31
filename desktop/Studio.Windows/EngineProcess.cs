using System.Diagnostics;
using System.IO;
using System.Text.Json;

namespace Studio.Windows;

// The protocol has exactly one launch message, sent over a private pipe.
// The renderer gets neither the message nor a scriptable host API.
internal sealed class EngineEndpoint
{
    public string Origin { get; }
    public string Secret { get; }

    public EngineEndpoint(string message)
    {
        using var json = JsonDocument.Parse(message, new JsonDocumentOptions
        {
            AllowDuplicateProperties = false,
            MaxDepth = 2
        });
        var origin = json.RootElement.GetProperty("origin").GetString();
        var secret = json.RootElement.GetProperty("secret").GetString();
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
            uri.Port < 1024 || origin != $"http://127.0.0.1:{uri.Port}" ||
            secret is not { Length: 43 } ||
            !secret.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_'))
            throw new InvalidDataException("The desktop engine returned an invalid launch message.");
        Origin = origin;
        Secret = secret;
    }

    // Match the entire authority, including the port boundary. WebView2 supplies a
    // canonical absolute URI with a slash before any query string or fragment.
    public bool Allows(string address) =>
        address == Origin || address.StartsWith(Origin + "/", StringComparison.Ordinal);
}

internal sealed class EngineProcess : IAsyncDisposable
{
    private readonly Process process;

    public EngineProcess()
    {
        var directory = Path.Combine(AppContext.BaseDirectory, "engine");
        process = Process.Start(new ProcessStartInfo
        {
            FileName = Path.Combine(directory, OperatingSystem.IsWindows() ? "Studio.Engine.exe" : "Studio.Engine"),
            WorkingDirectory = directory,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        }) ?? throw new InvalidOperationException("Could not start Studio.Engine.");
        // Drain without displaying or retaining any child process diagnostics.
        process.BeginErrorReadLine();
    }

    public async Task<EngineEndpoint> ConnectAsync(CancellationToken token)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        var message = await process.StandardOutput.ReadLineAsync(timeout.Token);
        if (string.IsNullOrEmpty(message) || process.HasExited)
            throw new InvalidDataException("The desktop engine did not start.");
        return new EngineEndpoint(message);
    }

    public Task WaitForExitAsync() => process.WaitForExitAsync();

    public async ValueTask DisposeAsync()
    {
        using (process)
        {
            // Closing this pipe is the normal shutdown signal. Never kill a
            // system browser that might be open for Microsoft sign-in.
            process.StandardInput.Close();
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            try { await process.WaitForExitAsync(deadline.Token); }
            catch (OperationCanceledException)
            {
                try { process.Kill(); }
                catch (InvalidOperationException) { /* Already exited. */ }
            }
        }
    }
}
