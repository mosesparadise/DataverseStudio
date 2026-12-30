using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

// Built only by the opt-in test project target. The browser sees the production UI
// backed by a separate in-memory TestServer and fake external services per cookie.
public partial class ConnectionTests
{
    private static readonly string Home = Path.GetFullPath("..", AppContext.BaseDirectory);
    private static readonly ConcurrentDictionary<string, Sandbox> Runs = new();
    private static readonly SemaphoreSlim Creation = new(1, 1);
    private static readonly string[] Modes =
        ["normal", "limited", "denied", "mismatch", "slow", "partial", "throttle", "original", "signedout"];

    private sealed class FixtureWire : HttpMessageHandler
    {
        private readonly Dictionary<string, (HttpMessageInvoker Client, Dictionary<Guid, JsonElement> Rows)> sources = new();
        private readonly string mode;

        public FixtureWire(string mode)
        {
            this.mode = mode;
            var shift = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()) -
                new DateTimeOffset(2026, 12, 29, 9, 33, 0, TimeSpan.Zero);
            foreach (var (origin, file) in new[] { (SalesOrigin, "contoso"), (ServiceOrigin, "wingtip") })
            {
                var rows = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", file + ".json")))!.AsArray();
                if (mode != "original")
                {
                    if (origin == SalesOrigin)
                        foreach (var row in JsonNode.Parse(File.ReadAllText(Path.Combine(Home, "extra.json")))!.AsArray())
                            rows.Add(row!.DeepClone());
                    foreach (var row in rows)
                    {
                        // Keep the boundary row outside Last hour and inside Last 24 hours.
                        var offset = row!["createdon"]!.GetValue<string>().Contains("T10:00:00") ? shift - TimeSpan.FromHours(2) : shift;
                        foreach (var field in new[] { "createdon", "performanceexecutionstarttime" })
                            if (row[field] is JsonNode instant)
                                row[field] = (instant.GetValue<DateTimeOffset>() + offset).UtcDateTime
                                    .ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
                    }
                }
                var values = rows.Deserialize<JsonElement[]>()!;
                var source = new SyntheticTraceSource(file, origin, values)
                {
                    FailNextStatus = mode == "throttle" ? 429 : null,
                    FailAfterExceptionIds = mode == "partial",
                    RetrySeconds = 10,
                    LargePageSize = 8
                };
                sources.Add(origin, (new HttpMessageInvoker(source), values.ToDictionary(r => r.GetProperty("plugintracelogid").GetGuid())));
            }
        }

        public bool HasException(Uri origin, Guid id) =>
            sources[origin.GetLeftPart(UriPartial.Authority)].Rows[id].GetProperty("exceptiondetails").ValueKind != JsonValueKind.Null;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            var uri = request.RequestUri!;
            if (request.Method != HttpMethod.Get || !sources.TryGetValue(uri.GetLeftPart(UriPartial.Authority), out var source))
                return new(HttpStatusCode.Forbidden);
            if (mode == "slow") await Task.Delay(1250, token);
            if (uri.AbsolutePath == TracePlan.Path) return await source.Client.SendAsync(request, token);

            // Only model field presence and constructor timing here. No source
            // body enters the sample renderer, even when the fixture has an error.
            var column = uri.Query.Split(',').Last();
            if (column is not ("messageblock" or "exceptiondetails") ||
                !uri.AbsolutePath.StartsWith(TracePlan.Path + "(", StringComparison.Ordinal) || !uri.AbsolutePath.EndsWith(')') ||
                !Guid.TryParse(uri.AbsolutePath[(TracePlan.Path.Length + 1)..^1], out var id) ||
                !source.Rows.TryGetValue(id, out var row)) return new(HttpStatusCode.NotFound);
            var start = row.GetProperty("performanceexecutionstarttime");
            var timed = start.ValueKind != JsonValueKind.Null;
            var body = new Dictionary<string, object?>
            {
                ["plugintracelogid"] = id,
                ["correlationid"] = row.GetProperty("correlationid"),
                ["performanceconstructorstarttime"] = timed ? start.GetDateTimeOffset().AddMilliseconds(-3).UtcDateTime
                    .ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture) : null,
                ["performanceconstructorduration"] = timed ? 3 : null,
                [column] = column == "messageblock" || HasException(uri, id) ? "fixture" : null
            };
            return new(HttpStatusCode.OK) { Content = JsonContent.Create(body) };
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) foreach (var item in sources.Values) item.Client.Dispose();
            base.Dispose(disposing);
        }
    }

    private sealed class Sandbox(string mode) : IAsyncDisposable
    {
        private readonly string user = mode == "limited" ? Bob : Alice;
        private readonly SyntheticServices provider = new(mode == "limited" ? Bob : Alice, mode switch
        {
            "denied" => "denied-probe",
            "mismatch" => "wrong-organization",
            _ => "valid"
        }, grantMinutes: 55);
        private readonly SemaphoreSlim auth = new(1, 1);
        private readonly CancellationTokenSource shutdown = new();
        private TestDeployment deployment = null!;
        private WebApplication app = null!;
        private HttpClient wire = null!;
        private string? cookie;
        public long LastUsed = Environment.TickCount64;

        public async Task Start()
        {
            var fixtures = new FixtureWire(mode);
            wire = new HttpClient(fixtures);
            deployment = provider.Deployment(services =>
            {
                services.AddSingleton<ITraceTransport>(new TraceTransport(wire));
                services.AddSingleton<IDetailTransport>(new PreviewDetailTransport(new DetailTransport(wire), fixtures.HasException));
            });
            foreach (var feature in new[] { "TraceReads", "SavedViews", "TraceLinks", "Bookmarks", "Analytics" })
                deployment.Settings["Studio:Enable" + feature] = "true";
            var root = deployment.WebRoot;
            Directory.CreateDirectory(Path.Combine(root, "assets"));
            foreach (var asset in Directory.GetFiles(Path.Combine(Home, "client", "assets")))
                if (!Path.GetFileName(asset).StartsWith("preview.", StringComparison.Ordinal))
                    File.Copy(asset, Path.Combine(root, "assets", Path.GetFileName(asset)));
            var html = File.ReadAllText(Path.Combine(Home, "client", "index.html"))
                .Replace("<body ", $"<body data-mode=\"{mode}\" ")
                .Replace("</head>", "<link href=\"/assets/preview.css\" rel=\"stylesheet\"><script src=\"/assets/preview.js\" defer></script></head>");
            File.WriteAllText(Path.Combine(root, "index.html"), html);
            app = await deployment.Start();
            provider.ConfigureIssuer(app);
            if (mode != "signedout" && await SignIn(false) != "/") throw new InvalidOperationException("Synthetic sign-in failed");
        }

        private void Remember(HttpResponseMessage response)
        {
            if (response.Headers.TryGetValues("Set-Cookie", out var values))
                foreach (var issue in values.Where(x => x.StartsWith(CookieName, StringComparison.Ordinal)))
                {
                    var pair = issue.Split(';')[0];
                    cookie = pair.Length > CookieName.Length ? pair : null;
                }
        }

        // Complete an actual test-server challenge locally, without following an
        // identity-provider redirect or exposing the inner cookie to the browser.
        private async Task<string> SignIn(bool delegated)
        {
            await auth.WaitAsync(shutdown.Token);
            try
            {
                using var client = Client(app, cookie);
                client.DefaultRequestHeaders.Accept.ParseAdd("text/html");
                using var response = await client.GetAsync(delegated ? Continue : "/auth/login", shutdown.Token);
                var target = response.Headers.Location;
                if (target?.OriginalString == "/") return "/";
                if (target is null || !target.IsAbsoluteUri || target.GetLeftPart(UriPartial.Path) != LoginUrl)
                    return "/#connection-authentication_required";
                var query = QueryHelpers.ParseQuery(target.Query);
                provider.Nonce = query["nonce"].ToString();
                var cookies = response.Headers.GetValues("Set-Cookie").Select(c => c.Split(';')[0]).ToList();
                if (cookie != null) cookies.Add(cookie);
                var options = app.Services.GetRequiredService<IOptionsMonitor<OpenIdConnectOptions>>().Get(OpenIdConnectDefaults.AuthenticationScheme);
                var previous = options.Events.OnAuthorizationCodeReceived;
                if (!delegated)
                {
                    var jwt = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
                    {
                        Issuer = "https://identity.example.test/" + Tenant + "/v2.0",
                        Audience = ClientId,
                        SigningCredentials = new SigningCredentials(provider.Key, SecurityAlgorithms.RsaSha256),
                        Claims = new Dictionary<string, object>
                        {
                            ["sub"] = "synthetic-user",
                            ["name"] = user == Alice ? "Example operator" : "Summary reader",
                            ["oid"] = user,
                            ["tid"] = Tenant,
                            ["ver"] = "2.0",
                            ["nonce"] = provider.Nonce
                        }
                    });
                    options.Events.OnAuthorizationCodeReceived = ctx =>
                    {
                        ctx.HandleCodeRedemption("test-access-token", jwt);
                        return Task.CompletedTask;
                    };
                }
                try
                {
                    using var browser = Client(app, string.Join("; ", cookies));
                    browser.DefaultRequestHeaders.Accept.ParseAdd("text/html");
                    var callback = QueryHelpers.AddQueryString("/signin-oidc?code=synthetic-code", "state", query["state"].ToString());
                    using var result = await browser.GetAsync(callback, shutdown.Token);
                    Remember(result);
                    var next = result.Headers.Location?.OriginalString;
                    return next == "/" || next?.StartsWith("/#connection-", StringComparison.Ordinal) == true
                        ? next : "/#connection-authentication_required";
                }
                finally { options.Events.OnAuthorizationCodeReceived = previous; }
            }
            finally { auth.Release(); }
        }

        public async Task Serve(HttpContext ctx)
        {
            Interlocked.Exchange(ref LastUsed, Environment.TickCount64);
            var req = ctx.Request;
            var res = ctx.Response;
            var path = req.Path.Value!;
            if (path is "/auth/login" or Continue)
            {
                res.Redirect(await SignIn(path == Continue));
                return;
            }
            if (path != "/" && !path.StartsWith("/api/v1/", StringComparison.Ordinal) && !path.StartsWith("/assets/", StringComparison.Ordinal))
            {
                res.StatusCode = 404;
                return;
            }
            using var lifetime = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, shutdown.Token);
            using var client = Client(app, cookie);
            using var request = new HttpRequestMessage(new HttpMethod(req.Method), path);
            if (req.Method == "POST")
            {
                using var bytes = new MemoryStream();
                await req.Body.CopyToAsync(bytes, lifetime.Token);
                request.Content = new ByteArrayContent(bytes.ToArray());
                if (req.ContentType != null) request.Content.Headers.TryAddWithoutValidation("Content-Type", req.ContentType);
            }
            if (req.Headers.ContainsKey("Origin")) request.Headers.Add("Origin", Origin);
            foreach (var name in new[] { "Accept", "X-CSRF-Token", "X-Studio-Generation", "X-Request-Revision" })
                if (req.Headers.TryGetValue(name, out var value)) request.Headers.TryAddWithoutValidation(name, value.ToString());
            using var response = await client.SendAsync(request, lifetime.Token);
            lifetime.Token.ThrowIfCancellationRequested();
            Remember(response);
            res.StatusCode = (int)response.StatusCode;
            res.ContentType = response.Content.Headers.ContentType?.ToString();
            foreach (var name in new[] { "X-CSRF-Token", "X-Studio-Trace-Reads", "Retry-After", "Content-Security-Policy",
                                         "Referrer-Policy", "X-Frame-Options", "X-Content-Type-Options" })
                if (response.Headers.TryGetValues(name, out var values)) res.Headers[name] = values.ToArray();
            if (response.Headers.TryGetValues("X-Studio-Features", out var features))
                res.Headers["X-Studio-Features"] = string.Join(',', features.Append("samples"));
            if (req.Method != "HEAD" && res.StatusCode != 204)
                await response.Content.CopyToAsync(res.Body, lifetime.Token);
        }

        public async Task Retire()
        {
            await shutdown.CancelAsync();
            await Task.Delay(3000);
            await DisposeAsync();
        }

        public async ValueTask DisposeAsync()
        {
            if (deployment != null) await deployment.DisposeAsync();
            provider.Dispose();
            wire?.Dispose();
            shutdown.Dispose();
            auth.Dispose();
        }
    }

    private static async Task<Sandbox?> StartSandbox(HttpContext ctx, string previous, bool secure)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        var mode = "normal";
        if (req.Path == "/lab")
        {
            if (!req.HasFormContentType || req.Method != "POST")
            {
                res.StatusCode = 400;
                return null;
            }
            mode = (await req.ReadFormAsync(ctx.RequestAborted))["mode"].ToString();
            if (!Modes.Contains(mode))
            {
                res.StatusCode = 400;
                return null;
            }
        }
        else if (req.Path != "/")
        {
            res.StatusCode = 401;
            return null;
        }

        // Serialize capacity decisions only during allocation. A change of mode
        // can replace an existing session even when all 24 slots are in use.
        await Creation.WaitAsync(ctx.RequestAborted);
        try
        {
            var cutoff = Environment.TickCount64 - 90 * 60_000;
            foreach (var (key, sandbox) in Runs)
                if (Interlocked.Read(ref sandbox.LastUsed) < cutoff && Runs.TryRemove(key, out var old))
                    _ = old.Retire();
            if (Runs.Count >= 24 && !Runs.ContainsKey(previous))
            {
                res.StatusCode = 503;
                await res.WriteAsync("All preview sessions are busy. Try again later or use the local preview.");
                return null;
            }
            var fresh = new Sandbox(mode);
            try
            {
                await fresh.Start();
                ctx.RequestAborted.ThrowIfCancellationRequested();
            }
            catch
            {
                await fresh.DisposeAsync();
                throw;
            }
            if (Runs.TryRemove(previous, out var removed)) _ = removed.Retire();
            var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            Runs[id] = fresh;
            res.Cookies.Append("StudioPreview", id, new CookieOptions
            {
                HttpOnly = true,
                Secure = secure,
                SameSite = SameSiteMode.Lax,
                Path = "/"
            });
            return fresh;
        }
        finally { Creation.Release(); }
    }

    private static async Task Handle(HttpContext ctx, string? preview)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        res.Headers.CacheControl = "no-store";
        res.Headers.XFrameOptions = "DENY";
        res.Headers.XContentTypeOptions = "nosniff";
        var host = req.Host.Value;
        var address = ctx.Connection.LocalIpAddress?.ToString();
        var machine = host == "127.0.0.1:3000" || host == "localhost:3000" || host == address + ":3000";
        var hosted = preview != null && (host == preview || host == preview + ":443" || host == preview + ":3000");

        // Trust only the configured portal authority for forwarding. An incoming
        // forwarded host is a routing check, never an identity or permission.
        var forwarded = req.Headers.TryGetValue("X-Forwarded-Host", out var forwardedHosts);
        var portal = preview != null && forwardedHosts.Count == 1 &&
            string.Equals(forwardedHosts[0], preview, StringComparison.OrdinalIgnoreCase);
        var origin = req.Headers.Origin.ToString();
        var portalOrigin = preview != null && origin == "https://" + preview;
        var sameOrigin = portalOrigin || (!forwarded && machine && origin == "http://" + host);
        var fetchMode = req.Headers["Sec-Fetch-Mode"].ToString();
        var document = req.Method == "GET" && req.Path.Value is "/" or "/rollout" &&
            (fetchMode == "navigate" || (portal && fetchMode == "" && req.Headers["Sec-Fetch-Dest"].ToString() is "" or "document"));
        if (forwarded ? !portal : !hosted && !machine) res.StatusCode = 421;
        else if (req.Method is not ("GET" or "POST" or "HEAD")) res.StatusCode = 405;
        else if ((req.Method == "POST" || req.Headers.ContainsKey("Origin")) && !sameOrigin) res.StatusCode = 403;
        else if (req.Headers["Sec-Fetch-Site"].ToString() == "cross-site" && !document) res.StatusCode = 403;
        if (res.StatusCode != 200)
        {
            await res.WriteAsync("Studio preview rejected this request.");
            return;
        }

        var path = req.Path.Value!;
        if (path == "/rollout")
        {
            res.ContentType = "text/html; charset=utf-8";
            await res.SendFileAsync(Path.Combine(Home, "rollout.html"));
            return;
        }
        if (path is "/assets/preview.js" or "/assets/preview.css")
        {
            res.ContentType = path.EndsWith(".css", StringComparison.Ordinal) ? "text/css" : "text/javascript";
            await res.SendFileAsync(Path.Combine(Home, "client", path[1..]));
            return;
        }
        if (path == "/favicon.ico")
        {
            res.StatusCode = 204;
            return;
        }
        if (path == "/healthz")
        {
            res.ContentType = "text/plain";
            await res.WriteAsync("Dataverse Studio synthetic preview - Diagnostic reader");
            return;
        }
        var id = req.Cookies["StudioPreview"] ?? "";
        if (path == "/lab" || !Runs.TryGetValue(id, out var run))
        {
            var secure = portal || hosted || portalOrigin || (preview != null && req.Headers["X-Forwarded-Proto"] == "https");
            run = await StartSandbox(ctx, id, secure);
            if (run == null) return;
            if (path == "/lab")
            {
                res.Redirect("/");
                return;
            }
        }
        await run.Serve(ctx);
    }

    private static async Task Main()
    {
        var preview = Environment.GetEnvironmentVariable("CODEX_PREVIEW_HOST");
        if (preview != null && Uri.CheckHostName(preview) != UriHostNameType.Dns)
            throw new InvalidOperationException("Invalid preview host");
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls(preview == null ? "http://127.0.0.1:3000" : "http://0.0.0.0:3000")
            .ConfigureKestrel(options =>
            {
                options.AddServerHeader = false;
                options.Limits.MaxRequestBodySize = 65536;
            });
        builder.Logging.ClearProviders();
        await using var server = builder.Build();
        server.Run(async ctx =>
        {
            try { await Handle(ctx, preview); }
            catch (OperationCanceledException) { ctx.Abort(); }
            catch (Exception)
            {
                if (ctx.Response.HasStarted) ctx.Abort();
                else
                {
                    ctx.Response.StatusCode = 500;
                    await ctx.Response.WriteAsync("The isolated preview needs a restart.");
                }
            }
        });
        Console.WriteLine("Dataverse Studio local synthetic launch");
        try { await server.RunAsync(); }
        finally
        {
            foreach (var sandbox in Runs.Values) await sandbox.DisposeAsync();
        }
    }
}
