using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    private const string Details = "/api/v1/details";
    private const string ConstructorTime = "2026-12-29T08:59:59.8470000Z";

    private sealed class DetailSource(Func<string, CancellationToken, Task<DetailProjection>> read) : IDetailTransport
    {
        internal List<(Guid Id, string Field)> Calls { get; } = [];

        public Task<DetailProjection> FetchAsync(Uri origin, TraceRow row, string field, string accessToken,
            CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            Assert.Equal(new Uri(SalesOrigin), origin);
            Assert.Equal(AccessToken, accessToken);
            Assert.Contains(field, new[] { "messageBlock", "exceptionDetails" });
            Calls.Add((row.TraceLogId, field));
            return read(field, token);
        }
    }

    private static TestDeployment DetailHost(SyntheticServices upstream, DetailSource source)
    {
        var rows = Stock();
        var pages = new PageSource(
            () => new([rows[0]], [], null),
            () => new(rows[..2], [], NextRows),
            () => new(rows[2..4], [], null));
        var deployment = upstream.Deployment(services =>
        {
            services.AddSingleton<ITraceTransport>(pages);
            services.AddSingleton<IDetailTransport>(source);
        });
        deployment.Settings["Studio:EnableTraceReads"] = "true";
        return deployment;
    }

    private static async Task<(string Search, string Read, string Cursor)> Inspectable(HttpClient browser)
    {
        var hitId = Stock()[0].TraceLogId;
        var search = await ReadPage(browser, Searches, new { kind = "traceLogId", id = hitId });
        var searchRef = search.GetProperty("readRef").GetString()!;
        var page = await ReadPage(browser, Investigations, new { searchRef, hitId }, "investigation");
        return (searchRef, page.GetProperty("readRef").GetString()!, Cursor(page)!);
    }

    private static object Inspect(string investigationRef, Guid traceLogId, string field = "messageBlock") =>
        new { investigationRef, traceLogId, field };

    [Theory]
    [InlineData("messageBlock", "Info: [masked]\nWarning: [masked]")]
    [InlineData("exceptionDetails", "Error: [masked]")]
    public async Task T15_H09_only_the_requested_masked_field_and_constructor_metadata_leave_the_host(
        string field, string expected)
    {
        var source = new DetailSource((requested, _) =>
        {
            var raw = requested == "messageBlock" ? "Info: " + DiagnosticMarker + "\r\nWarning: <script>secret</script>"
                : "Error: " + DiagnosticMarker;
            return Task.FromResult(new DetailProjection(MaskedField.FromSource(raw), ConstructorTime, 3));
        });
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = DetailHost(upstream, source);
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, upstream, Alice, true);
        var (_, read, _) = await Inspectable(browser);
        var id = Stock()[1].TraceLogId; // Context member, not the original search hit.
        browser.DefaultRequestHeaders.Remove("X-Request-Revision");
        browser.DefaultRequestHeaders.Add("X-Request-Revision", "17");
        using var response = await browser.PostAsJsonAsync(Details, Inspect(read, id, field));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var body = await response.Content.ReadAsStringAsync();
        foreach (var forbidden in new[] { AccessToken, SalesOrigin, DiagnosticMarker, "script", "secret",
                     field == "messageBlock" ? "exceptionDetails" : "messageBlock" })
            Assert.DoesNotContain(forbidden, body, StringComparison.OrdinalIgnoreCase);

        using var doc = JsonDocument.Parse(body);
        var json = doc.RootElement;
        Assert.Equal(["constructorDurationMs", "constructorStart", "diagnosticRef", "field", "generation",
                "investigationRef", "requestRevision", "traceLogId", "value"],
            json.EnumerateObject().Select(p => p.Name).Order());
        Assert.Equal(browser.DefaultRequestHeaders.GetValues("X-Studio-Generation").Single(),
            json.GetProperty("generation").GetString());
        Assert.Equal(17, json.GetProperty("requestRevision").GetInt32());
        Assert.Equal(read, json.GetProperty("investigationRef").GetString());
        Assert.Equal(id, json.GetProperty("traceLogId").GetGuid());
        Assert.Equal(field, json.GetProperty("field").GetString());
        Assert.Equal(ConstructorTime, json.GetProperty("constructorStart").GetString());
        Assert.Equal(3, json.GetProperty("constructorDurationMs").GetInt32());
        Assert.Matches(Opaque, json.GetProperty("diagnosticRef").GetString());
        var value = json.GetProperty("value");
        Assert.Equal(["state", "text", "truncated"], value.EnumerateObject().Select(p => p.Name).Order());
        Assert.Equal("masked", value.GetProperty("state").GetString());
        Assert.Equal(expected, value.GetProperty("text").GetString());
        Assert.False(value.GetProperty("truncated").GetBoolean());
        Assert.Equal((id, field), Assert.Single(source.Calls));
        AssertSafe(logs);
        foreach (var secret in new[] { read, id.ToString(), "[masked]" })
            Assert.DoesNotContain(secret, string.Join('\n', logs.Messages));
    }

    [Fact]
    public async Task T15_H03_only_observed_members_of_the_current_investigation_can_trigger_a_read()
    {
        var rows = Stock();
        var source = new DetailSource((_, _) =>
            Task.FromResult(new DetailProjection(MaskedField.FromSource(null), null, null)));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = DetailHost(upstream, source);
        var host = await deployment.Start();
        using var browser = await Connected(host, upstream, Alice, true);
        var (search, read, cursor) = await Inspectable(browser);
        await RejectRead(browser, Details, Inspect(search, rows[0].TraceLogId), 409, "stale_read");
        await RejectRead(browser, Details, Inspect(read, rows[4].TraceLogId), 404, "selection_unavailable");
        await RejectRead(browser, Details, Inspect(read, rows[2].TraceLogId), 404, "selection_unavailable");
        await RejectRead(browser, Details, Inspect(read, rows[0].TraceLogId, "original"), 403, "capability_denied");
        // Even an equally privileged new session for the same subject cannot borrow a read.
        using var other = await Connected(host, upstream, Alice, true);
        await RejectRead(other, Details, Inspect(read, rows[0].TraceLogId), 409, "stale_read");
        Assert.Empty(source.Calls);
        await ReadPage(browser, Pages, new { cursor }, "investigation");
        using var response = await browser.PostAsJsonAsync(Details, Inspect(read, rows[2].TraceLogId));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var detail = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("absent", detail.GetProperty("value").GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, detail.GetProperty("value").GetProperty("text").ValueKind);
        Assert.Equal(JsonValueKind.Null, detail.GetProperty("constructorStart").ValueKind);
        Assert.Equal(JsonValueKind.Null, detail.GetProperty("constructorDurationMs").ValueKind);
        Assert.Equal(rows[2].TraceLogId, Assert.Single(source.Calls).Id);
    }

    [Fact]
    public async Task T15_H03_summary_only_account_is_denied_even_with_a_valid_investigation()
    {
        var source = new DetailSource((_, _) => throw new InvalidOperationException());
        using var upstream = new SyntheticServices(Bob);
        await using var deployment = DetailHost(upstream, source);
        using var browser = await Connected(await deployment.Start(), upstream, Bob, false);
        var (_, read, cursor) = await Inspectable(browser);
        await RejectRead(browser, Details, Inspect(read, Stock()[0].TraceLogId), 403, "capability_denied");
        Assert.Empty(source.Calls);
        await ReadPage(browser, Pages, new { cursor }, "investigation");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task T15_H03_source_denial_revokes_only_when_summary_access_is_lost(bool lost)
    {
        var source = new DetailSource((_, _) => throw new TraceFailure(403, "trace_access_revoked"));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = DetailHost(upstream, source);
        using var browser = await Connected(await deployment.Start(), upstream, Alice, true);
        var (_, read, cursor) = await Inspectable(browser);
        if (lost) upstream.LaterProbeStatus = HttpStatusCode.Forbidden;
        await RejectRead(browser, Details, Inspect(read, Stock()[0].TraceLogId), 403,
            lost ? "trace_access_revoked" : "capability_denied");
        Assert.Single(source.Calls);
        if (lost) await RejectRead(browser, Pages, new { cursor }, 401, "authentication_required");
        else await ReadPage(browser, Pages, new { cursor }, "investigation");
    }

    [Fact]
    public async Task T15_H09_revocation_while_a_source_ignores_cancellation_never_returns_the_late_field()
    {
        var started = new TaskCompletionSource<CancellationToken>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var source = new DetailSource(async (_, token) =>
        {
            started.SetResult(token);
            await release.Task;
            return new DetailProjection(MaskedField.FromSource(DiagnosticMarker), null, null);
        });
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = DetailHost(upstream, source);
        var host = await deployment.Start();
        using var browser = await Connected(host, upstream, Alice, true);
        var (_, read, _) = await Inspectable(browser);
        var generation = browser.DefaultRequestHeaders.GetValues("X-Studio-Generation").Single();
        var pending = browser.PostAsJsonAsync(Details, Inspect(read, Stock()[0].TraceLogId));
        try
        {
            var token = await started.Task.WaitAsync(TimeSpan.FromSeconds(10));
            Assert.True(host.Services.GetRequiredService<OperatorSessions>().Revoke(generation));
            Assert.True(token.IsCancellationRequested);
        }
        finally { release.TrySetResult(); }
        using var rejected = await pending.WaitAsync(TimeSpan.FromSeconds(10));
        await RequireFault(rejected, 409, "stale_generation");
    }
}
