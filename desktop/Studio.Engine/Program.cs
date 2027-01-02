using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Studio.Identity;

namespace Studio.Web;

// One private loopback listener per process. The shell injects a per-launch
// capability outside the DOM. MSAL uses its own temporary browser callback.
internal static class Program
{
    internal static string RandomId() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));

    private static async Task Main()
    {
        if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return;
        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions
        {
            ContentRootPath = AppContext.BaseDirectory,
            EnvironmentName = Environments.Production
        });
        builder.Configuration.Sources.Clear();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.Listen(IPAddress.Loopback, 0);
            options.AddServerHeader = false;
            options.Limits.MaxRequestBodySize = 8192;
            options.Limits.MaxConcurrentConnections = 32;
        });
        await using var app = builder.Build();
        using var client = new HttpClient(new SocketsHttpHandler
        {
            UseCookies = false, AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5)
        }) { Timeout = Timeout.InfiniteTimeSpan };
        using var studio = new DesktopSession(client, (tenant, appId) => tenant is Guid directory
            ? new DesktopIdentity(directory, appId) : DesktopIdentity.ForOrganizations(appId),
            ReadPublisherId(AppContext.BaseDirectory), SandboxTenant.ResolveAsync);
        var secret = RandomId();
        var origin = "";
        var root = Path.Combine(AppContext.BaseDirectory, "client");
        if (!File.Exists(Path.Combine(root, "index.html"))) return;
        var assets = Directory.GetFiles(Path.Combine(root, "assets"))
            .Where(file => Path.GetExtension(file) is ".js" or ".css")
            .ToDictionary(file => "/assets/" + Path.GetFileName(file), StringComparer.Ordinal);
        app.Run(async ctx =>
        {
            var req = ctx.Request;
            var res = ctx.Response;
            res.Headers.CacheControl = "no-store";
            res.Headers.ContentSecurityPolicy = "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
            res.Headers.XFrameOptions = "DENY";
            res.Headers.XContentTypeOptions = "nosniff";
            res.Headers["Referrer-Policy"] = "no-referrer";
            if (origin == "" || "http://" + req.Host.Value != origin ||
                req.Headers["X-Studio-Desktop"].ToString() != secret ||
                req.Headers.ContainsKey("Forwarded") || req.Headers.ContainsKey("X-Forwarded-Host") ||
                req.Headers["Sec-Fetch-Site"].ToString() is "cross-site" or "same-site" ||
                ((req.Method == "POST" || req.Headers.ContainsKey("Origin")) && req.Headers.Origin.ToString() != origin) ||
                req.QueryString.HasValue)
            {
                res.StatusCode = 403;
                return;
            }
            try
            {
                var path = req.Path.Value!;
                if (req.Method == "GET" && path == "/")
                {
                    res.ContentType = "text/html; charset=utf-8";
                    await res.SendFileAsync(Path.Combine(root, "index.html"));
                }
                else if (req.Method == "GET" && assets.TryGetValue(path, out var asset))
                {
                    res.ContentType = asset.EndsWith(".js", StringComparison.Ordinal) ? "text/javascript" : "text/css";
                    await res.SendFileAsync(asset);
                }
                else await (await studio.Handle(ctx)).ExecuteAsync(ctx);
            }
            catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested) { ctx.Abort(); }
            catch (Exception)
            {
                if (res.HasStarted) ctx.Abort();
                else await DesktopSession.Error(503, "service_unavailable").ExecuteAsync(ctx);
            }
        });

        await app.StartAsync();
        origin = app.Urls.Single();
        if (!origin.StartsWith("http://127.0.0.1:", StringComparison.Ordinal)) return;
        await Console.Out.WriteLineAsync(JsonSerializer.Serialize(new { origin, secret }));
        await Console.Out.FlushAsync();
        await Task.Run(() => Console.OpenStandardInput().ReadByte());
        studio.Disconnect();
        await app.StopAsync(TimeSpan.FromSeconds(1));
    }

    // Publisher configuration is installed alongside the native engine. It is never
    // selected by a web request, an environment URL or a discovery response.
    internal static Guid ReadPublisherId(string directory)
    {
        try
        {
            using var file = File.OpenRead(Path.Combine(directory, "Studio.Desktop.clientid"));
            if (file.Length is < 36 or > 64) return Guid.Empty;
            using var reader = new StreamReader(file);
            var id = reader.ReadLine();
            return id is { Length: 36 } && reader.ReadLine() is null && Guid.TryParseExact(id, "D", out var parsed)
                ? parsed : Guid.Empty;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return Guid.Empty;
        }
    }
}
