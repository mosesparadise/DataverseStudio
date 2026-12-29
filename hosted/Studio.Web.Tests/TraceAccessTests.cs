using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    private const string DiagnosticMarker = "sample-customer-with-private-diagnostic";
    private const string Investigation = "synthetic-example-read-01";

    private static async Task<HttpClient> Connected(WebApplication host, SyntheticServices upstream,
        string account, bool masked, string profile = Sales)
    {
        var challenge = await Begin(host, upstream, account, profile);
        using var callback = await challenge.Submit(host);
        Assert.Equal(HttpStatusCode.Redirect, callback.StatusCode);
        var browser = Client(host, IssuedCookie(callback));
        using var session = await browser.GetAsync(Session);
        using var json = JsonDocument.Parse(await session.Content.ReadAsStringAsync());
        Assert.Equal(profile, json.RootElement.GetProperty("activeScope").GetProperty("profileKey").GetString());
        var caps = json.RootElement.GetProperty("capabilities");
        Assert.True(caps.GetProperty("investigate").GetBoolean());
        Assert.Equal(masked, caps.GetProperty("inspectMaskedText").GetBoolean());
        foreach (var disabled in new[] { "revealOriginal", "readRegistration", "exportDiagnostics" })
            Assert.False(caps.GetProperty(disabled).GetBoolean());
        browser.DefaultRequestHeaders.Add("X-CSRF-Token", Assert.Single(session.Headers.GetValues("X-CSRF-Token")));
        browser.DefaultRequestHeaders.Add("X-Studio-Generation", json.RootElement.GetProperty("generation").GetString());
        browser.DefaultRequestHeaders.Add("X-Request-Revision", "1");
        browser.DefaultRequestHeaders.Add("Origin", Origin);
        return browser;
    }

    [Theory]
    [InlineData(Bob, "messageBlock", 403)]
    [InlineData(Bob, "exceptionDetails", 403)]
    [InlineData(Bob, "original", 403)]
    [InlineData(Alice, "original", 403)]
    [InlineData(Alice, "secureConfiguration", 403)]
    [InlineData(Alice, "messageBlock", 409)]
    [InlineData(Alice, "exceptionDetails", 409)]
    public async Task H03_detail_requires_both_permission_and_investigation_membership(string account, string field, int status)
    {
        using var upstream = new SyntheticServices(account);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, upstream, account, account == Alice);
        using var response = await browser.PostAsJsonAsync("/api/v1/details", new
        {
            investigationRef = Investigation,
            traceLogId = SalesId,
            field
        });
        await RequireFault(response, status, status == 409 ? "stale_read" : "capability_denied");
        using var reveal = await browser.PostAsJsonAsync("/api/v1/details", new
        {
            investigationRef = Investigation,
            traceLogId = SalesId,
            field = "messageBlock",
            revealOriginal = true,
            exceptionDetails = DiagnosticMarker
        });
        await RequireFault(reveal, 403, "capability_denied");
        Assert.Equal(3, upstream.Reads);
        using var stillConnected = await browser.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, stillConnected.StatusCode);
        Assert.Contains(SalesId, await stillConnected.Content.ReadAsStringAsync());
        AssertSafe(logs);
    }

    [Theory]
    [InlineData("searches", 403)]
    [InlineData("pages", 403)]
    [InlineData("investigations", 403)]
    [InlineData("session", 403)]
    [InlineData("session", 401)]
    [InlineData("searches", 401)]
    public async Task A04_delegated_denial_revokes_the_registry_and_cannot_reopen_saved_links(string route, int status)
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, upstream, Alice, masked: true);
        var registry = host.Services.GetRequiredService<OperatorSessions>();
        var generation = browser.DefaultRequestHeaders.GetValues("X-Studio-Generation").Single();
        var active = registry.Get(generation)!;
        upstream.LaterProbeStatus = (HttpStatusCode)status;
        using var denied = route == "session" ? await browser.GetAsync(Session)
            : await browser.PostAsJsonAsync("/api/v1/" + route, route switch
            {
                "pages" => (object)new { cursor = Investigation },
                "investigations" => new { searchRef = Investigation, hitId = SalesId },
                _ => new { kind = "traceLogId", id = SalesId }
            });
        await RequireFault(denied, status, status == 401 ? "session_expired" : "trace_access_revoked");
        Assert.DoesNotContain(DiagnosticMarker, await denied.Content.ReadAsStringAsync());
        Assert.True(active.Lifetime.IsCancellationRequested);
        Assert.Null(registry.Get(generation));
        using var replay = await browser.PostAsJsonAsync("/api/v1/details",
            new { investigationRef = Investigation, traceLogId = SalesId, field = "messageBlock" });
        await RequireFault(replay, 401, "authentication_required");
        using var refresh = await browser.GetAsync(Session);
        await RequireFault(refresh, 401, "authentication_required");
        Assert.Equal(4, upstream.Reads);
        AssertSafe(logs);
    }

    [Fact]
    public async Task Catalog_operator_without_investigation_permission_never_probes_a_trace()
    {
        using var upstream = new SyntheticServices(Bob);
        await using var deployment = upstream.Deployment();
        var source = JsonNode.Parse(await File.ReadAllTextAsync(deployment.Settings["Studio:CatalogFile"]!))!;
        source["profiles"]![0]!["investigatorIds"]!.AsArray().RemoveAt(1);
        var limited = Path.ChangeExtension(deployment.CertificatePath, ".json");
        await File.WriteAllTextAsync(limited, source.ToJsonString());
        deployment.Settings["Studio:CatalogFile"] = limited;
        var host = await deployment.Start();
        var challenge = await Begin(host, upstream, Bob, Sales);
        using var denied = await challenge.Submit(host);
        await RequireFault(denied, 403, "capability_denied");
        Assert.Equal(0, upstream.Reads);
        await AssertDisconnected(host, challenge.Pending);
    }

    [Fact]
    public async Task No_privileged_routes_and_no_permissive_body_fallback()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        using var browser = await Connected(host, upstream, Alice, masked: true);
        foreach (var path in new[] { "reveal", "registration", "export", "details/raw" })
        {
            using var response = await browser.PostAsJsonAsync("/api/v1/" + path, new { raw = DiagnosticMarker });
            Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
            Assert.Empty(await response.Content.ReadAsByteArrayAsync());
        }
        foreach (var body in new[] { "[]", "{}", "{", new string('x', 1025),
            """{"field":"original","field":"messageBlock","traceLogId":"33333333-3333-4333-8333-333333333333","investigationRef":"synthetic-example-read-01"}""" })
        {
            using var response = await browser.PostAsync("/api/v1/details", new StringContent(body, Encoding.UTF8, "application/json"));
            await RequireFault(response, 403, "capability_denied");
        }
        browser.DefaultRequestHeaders.Remove("X-Request-Revision");
        using var missing = await browser.PostAsJsonAsync("/api/v1/searches", new { });
        await RequireFault(missing, 400, "missing_revision");
        browser.DefaultRequestHeaders.Add("X-Request-Revision", "-1");
        using var invalid = await browser.PostAsJsonAsync("/api/v1/searches", new { });
        await RequireFault(invalid, 400, "invalid_request");
        Assert.Equal(3, upstream.Reads);
    }

    [Fact]
    public async Task Successful_probe_is_not_a_search_page()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        using var browser = await Connected(host, upstream, Alice, masked: true);
        using var result = await browser.PostAsJsonAsync("/api/v1/searches", new { kind = "traceLogId", id = SalesId });
        await RequireFault(result, 503, "service_unavailable");
        Assert.Equal(4, upstream.Reads);
    }

    [Fact]
    public async Task Framework_logging_overrides_cannot_release_urls_or_authorization_codes()
    {
        await using var deployment = new TestDeployment();
        deployment.Settings["Logging:LogLevel:Microsoft.AspNetCore"] = "Trace";
        deployment.Settings["Logging:LogLevel:Microsoft.Identity"] = "Debug";
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = Client(host);
        using var response = await browser.GetAsync("/signin-oidc?code=synthetic-code&state=" + DiagnosticMarker);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        var factory = host.Services.GetRequiredService<ILoggerFactory>();
        Assert.False(factory.CreateLogger("Microsoft.AspNetCore.Hosting.Diagnostics").IsEnabled(LogLevel.Information));
        Assert.False(factory.CreateLogger("Microsoft.Identity.Web").IsEnabled(LogLevel.Debug));
        AssertSafe(logs);
    }

    private static LogCapture Observe(WebApplication host)
    {
        var logs = new LogCapture();
        var factory = host.Services.GetRequiredService<ILoggerFactory>();
        factory.AddProvider(logs);
        factory.CreateLogger("Studio.Operations").LogInformation("Test capture enabled.");
        return logs;
    }

    private static void AssertSafe(LogCapture logs)
    {
        var text = string.Join('\n', logs.Messages);
        Assert.Contains("Test capture enabled.", text);
        foreach (var forbidden in new[] { AccessToken, DiagnosticMarker, SalesId, Investigation, SalesOrigin,
                     "messageBlock", "exceptionDetails", "synthetic-code", "Bearer " })
            Assert.DoesNotContain(forbidden, text, StringComparison.OrdinalIgnoreCase);
    }

    private sealed class LogCapture : ILoggerProvider, ILogger
    {
        public ConcurrentQueue<string> Messages { get; } = new();
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => true;
        public void Dispose() { }
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Messages.Enqueue(formatter(state, exception) + exception);
    }
}
