using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Studio.Catalog;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    private const string Searches = "/api/v1/searches";
    private const string Pages = "/api/v1/pages";
    private const string Investigations = "/api/v1/investigations";
    private const string Opaque = "^[A-Za-z0-9_-]{16,256}$";
    private static readonly Uri NextRows = new(SalesOrigin + TracePlan.Path + "?$skiptoken=private-summary");
    private static readonly Uri NextIds = new(SalesOrigin + TracePlan.Path + "?$skiptoken=private-classification");

    // Supply only the projected Dataverse fields. Positive evidence arrives separately.
    private static TraceRow[] Stock()
    {
        using var data = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "Fixtures", "contoso.json")));
        var rows = data.RootElement.EnumerateArray().Select(row => SummaryProjection.Read(row))
            .ToArray();
        TraceRow Named(string name) => rows.Single(row => row.TypeName == name);
        return [Named("Warehouse.ValidateAllocation"), Named("Warehouse.ReserveStock"),
            Named("Warehouse.RecalculateAvailability"), Named("Sales.ValidateOrder"), Named("Warehouse.StockNotice")];
    }

    private sealed class PageSource(params Func<SourceBatch>[] responses) : ITraceTransport
    {
        public List<Uri> Addresses { get; } = [];
        public List<bool> Projections { get; } = [];

        public Task<SourceBatch> FetchAsync(Uri origin, Uri address, bool exceptionIds, string accessToken, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            Assert.Equal(new Uri(SalesOrigin), origin);
            Assert.Equal(SalesOrigin, address.GetLeftPart(UriPartial.Authority));
            Assert.Equal(TracePlan.Path, address.AbsolutePath);
            Assert.Equal(AccessToken, accessToken);
            Addresses.Add(address);
            Projections.Add(exceptionIds);
            return Task.FromResult(responses[Addresses.Count - 1]());
        }
    }

    // Each simulated account issues its own signed login, but both share the application's read store.
    private sealed class AccountExchange(SyntheticServices initial) : IDelegatedExchange
    {
        public SyntheticServices Issuer { get; set; } = initial;
        public Task<DelegatedGrant> RedeemAsync(ConnectionTarget target, string code, string verifier, CancellationToken token)
            => Issuer.RedeemAsync(target, code, verifier, token);
    }

    private static TestDeployment Paging(SyntheticServices upstream, PageSource source, AccountExchange? exchange = null)
    {
        var deployment = upstream.Deployment(services =>
        {
            services.AddSingleton<ITraceTransport>(source);
            if (exchange is not null) services.AddSingleton<IDelegatedExchange>(exchange);
        });
        deployment.Settings["Studio:EnableTraceReads"] = "true";
        return deployment;
    }

    private static async Task<JsonElement> ReadPage(HttpClient client, string route, object request, string kind = "search")
    {
        using var response = await client.PostAsJsonAsync(route, request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var text = await response.Content.ReadAsStringAsync();
        foreach (var secret in new[] { SalesOrigin, "$skiptoken", AccessToken, "messageBlock", "exceptionDetails", "private-" })
            Assert.DoesNotContain(secret, text, StringComparison.OrdinalIgnoreCase);
        using var doc = JsonDocument.Parse(text);
        var page = doc.RootElement;
        Assert.Equal(Assert.Single(client.DefaultRequestHeaders.GetValues("X-Studio-Generation")),
            page.GetProperty("generation").GetString());
        Assert.Equal(1, page.GetProperty("requestRevision").GetInt32());
        Assert.Equal(kind, page.GetProperty("readKind").GetString());
        Assert.Matches(Opaque, page.GetProperty("readRef").GetString());
        Assert.Equal("unknown", page.GetProperty("captureCoverage").GetString());
        Assert.EndsWith("Z", page.GetProperty("observedAt").GetString());
        Assert.InRange(page.GetProperty("rows").GetArrayLength(), 0, 250);
        Assert.InRange(page.GetProperty("exceptionUpdates").GetArrayLength(), 0, 250);
        if (Cursor(page) is { } cursor) Assert.Matches(Opaque, cursor);
        return page.Clone();
    }

    private static string? Cursor(JsonElement page) => page.GetProperty("nextCursor").GetString();

    private static Guid[] RowIds(JsonElement page) => page.GetProperty("rows").EnumerateArray()
        .Select(row => row.GetProperty("traceLogId").GetGuid()).ToArray();

    private static async Task RejectRead(HttpClient browser, string route, object request, int status, string code)
    {
        using var response = await browser.PostAsJsonAsync(route, request);
        await RequireFault(response, status, code);
    }

    [Fact]
    public async Task H06_overlapping_summary_and_exception_pages_merge_distinct_ids_and_replay_without_fetching()
    {
        var rows = Stock();
        var source = new PageSource(
            () => new(rows[..2], [], NextRows),
            () => new(rows[1..4], [], null),
            () => new([], [rows[0].TraceLogId, rows[1].TraceLogId], NextIds),
            () => new([], [rows[1].TraceLogId, rows[2].TraceLogId], null));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, source);
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, upstream, Alice, true);
        var first = await ReadPage(browser, Searches, new { kind = "correlationId", id = rows[0].CorrelationId });
        Assert.Equal(rows[..2].Select(row => row.TraceLogId), RowIds(first));
        Assert.Equal(2, first.GetProperty("retrievedCount").GetInt32());
        var readRef = first.GetProperty("readRef").GetString();
        var resume = new { cursor = Cursor(first) };
        Assert.NotNull(resume.cursor);
        await RejectRead(browser, Pages, new { cursor = Investigation }, 410, "cursor_expired");
        browser.DefaultRequestHeaders.Remove("X-Request-Revision");
        browser.DefaultRequestHeaders.Add("X-Request-Revision", "2");
        await RejectRead(browser, Pages, resume, 409, "stale_revision");
        browser.DefaultRequestHeaders.Remove("X-Request-Revision");
        browser.DefaultRequestHeaders.Add("X-Request-Revision", "1");
        Assert.Single(source.Addresses);

        var page = await ReadPage(browser, Pages, resume);
        Assert.Equal(readRef, page.GetProperty("readRef").GetString());
        Assert.Equal(rows[2..4].Select(row => row.TraceLogId), RowIds(page));
        Assert.Equal("complete", page.GetProperty("retrievalState").GetString());
        Assert.Equal("pending", page.GetProperty("exceptionState").GetString());
        foreach (var summary in new[] { first, page }.SelectMany(p => p.GetProperty("rows").EnumerateArray()))
            Assert.Equal(JsonValueKind.Null, summary.GetProperty("hasException").ValueKind);
        var replay = await ReadPage(browser, Pages, resume);
        Assert.True(JsonElement.DeepEquals(page, replay));
        Assert.Equal(2, source.Addresses.Count);

        var flags = new Dictionary<Guid, bool>();
        for (var n = 0; Cursor(page) is { } cursor; ++n)
        {
            Assert.True(n < 4, "Classifier did not finish.");
            page = await ReadPage(browser, Pages, new { cursor });
            Assert.Equal(readRef, page.GetProperty("readRef").GetString());
            Assert.Equal(4, page.GetProperty("retrievedCount").GetInt32());
            Assert.Empty(RowIds(page));
            foreach (var update in page.GetProperty("exceptionUpdates").EnumerateArray())
            {
                var positive = update.GetProperty("hasException").GetBoolean();
                if (!positive) Assert.Equal(4, source.Addresses.Count);
                flags.Add(update.GetProperty("traceLogId").GetGuid(), positive);
            }
        }
        Assert.Equal("complete", page.GetProperty("exceptionState").GetString());
        Assert.Equal([true, true, true, false], rows[..4].Select(row => flags[row.TraceLogId]));
        Assert.Equal(4, flags.Count);
        Assert.Equal([false, false, true, true], source.Projections);
        Assert.Equal(NextRows, source.Addresses[1]);
        Assert.Equal(NextIds, source.Addresses[3]);
        var classifier = QueryHelpers.ParseQuery(source.Addresses[2].Query);
        Assert.Equal(SummaryProjection.ExceptionSelect, classifier["$select"].ToString());
        Assert.EndsWith("exceptiondetails ne null", classifier["$filter"].ToString());
        AssertSafe(logs);
        foreach (var value in new[] { readRef!, resume.cursor, rows[0].TraceLogId.ToString(), "private-summary" })
            Assert.DoesNotContain(value, string.Join('\n', logs.Messages));
    }

    [Fact]
    public async Task H05_expand_only_a_delivered_hit_without_copying_the_other_request_correlation()
    {
        var rows = Stock();
        var hitId = rows[0].TraceLogId;
        var source = new PageSource(() => new([rows[0], rows[4]], [], null), () => new(rows[..4], [], null));
        using var upstream = new SyntheticServices(Bob);
        await using var deployment = Paging(upstream, source);
        using var browser = await Connected(await deployment.Start(), upstream, Bob, false);
        var search = await ReadPage(browser, Searches, new { kind = "requestId", id = rows[0].RequestId });
        var searchRef = search.GetProperty("readRef").GetString();
        await RejectRead(browser, Investigations, new { searchRef = Investigation, hitId }, 409, "stale_read");
        await RejectRead(browser, Investigations, new { searchRef, hitId = rows[1].TraceLogId }, 404, "selection_unavailable");
        await RejectRead(browser, "/api/v1/details", new { investigationRef = searchRef, traceLogId = hitId, field = "messageBlock" },
            403, "capability_denied");
        Assert.Single(source.Addresses);
        var expanded = await ReadPage(browser, Investigations, new { searchRef, hitId }, "investigation");
        Assert.NotEqual(searchRef, expanded.GetProperty("readRef").GetString());
        Assert.Equal(rows[..4].Select(r => r.TraceLogId), RowIds(expanded));
        Assert.Equal([hitId, rows[4].TraceLogId], RowIds(search));
        Assert.Equal("correlationid eq " + rows[0].CorrelationId, QueryHelpers.ParseQuery(source.Addresses[1].Query)["$filter"].ToString());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_missing_linked_hit_cannot_be_replaced_by_a_sibling(bool sibling)
    {
        var rows = Stock();
        var hitId = rows[0].TraceLogId;
        var source = new PageSource(() => new([rows[0]], [], null), () => new(sibling ? [rows[1]] : [], [], null));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, source);
        using var browser = await Connected(await deployment.Start(), upstream, Alice, true);
        var search = await ReadPage(browser, Searches, new { kind = "traceLogId", id = hitId });
        var searchRef = search.GetProperty("readRef").GetString();
        await RejectRead(browser, Investigations, new { searchRef, hitId }, 404, "selection_unavailable");
        Assert.Equal(2, source.Addresses.Count);
    }

    [Fact]
    public async Task H02_another_authenticated_operator_cannot_use_the_read_or_consume_its_cursor()
    {
        var rows = Stock();
        var hitId = rows[0].TraceLogId;
        var source = new PageSource(() => new([rows[0]], [], null), () => new([], [hitId], null));
        using var alice = new SyntheticServices(Alice);
        using var bob = new SyntheticServices(Bob);
        var exchange = new AccountExchange(alice);
        await using var deployment = Paging(alice, source, exchange);
        var host = await deployment.Start();
        using var owner = await Connected(host, alice, Alice, true);
        var first = await ReadPage(owner, Searches, new { kind = "traceLogId", id = hitId });
        var searchRef = first.GetProperty("readRef").GetString();
        var resume = new { cursor = Cursor(first) };
        exchange.Issuer = bob;
        using var other = await Connected(host, bob, Bob, false);
        await RejectRead(other, Pages, resume, 410, "cursor_expired");
        await RejectRead(other, Investigations, new { searchRef, hitId }, 409, "stale_read");
        Assert.Single(source.Addresses);
        var finish = await ReadPage(owner, Pages, resume);
        Assert.Equal(searchRef, finish.GetProperty("readRef").GetString());
        Assert.Equal("complete", finish.GetProperty("exceptionState").GetString());
        // A cached replay still requires current delegated read permission.
        alice.LaterProbeStatus = HttpStatusCode.Forbidden;
        await RejectRead(owner, Pages, resume, 403, "trace_access_revoked");
        Assert.Equal([false, true], source.Projections);
    }

    [Theory]
    [InlineData("changed", "partial")]
    [InlineData("failed", "unavailable")]
    [InlineData("failed-later", "partial")]
    public async Task Classification_gaps_never_turn_unknown_into_false(string fault, string expected)
    {
        var rows = Stock();
        var id = rows[0].TraceLogId;
        var source = new PageSource(
            () => new([rows[0], rows[4]], [], null),
            () => fault switch
            {
                "changed" => new([], [id, rows[1].TraceLogId], null),
                "failed-later" => new([], [id], NextIds),
                _ => throw new TraceFailure(502, "source_failure")
            },
            () => throw new TraceFailure(502, "source_failure"));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, source);
        using var browser = await Connected(await deployment.Start(), upstream, Alice, true);
        var page = await ReadPage(browser, Searches, new { kind = "requestId", id = rows[0].RequestId });
        var positive = new List<Guid>();
        for (var i = 0; Cursor(page) is { } cursor; i++)
        {
            Assert.True(i < 2, "Unexpected continuation after interrupted classification.");
            page = await ReadPage(browser, Pages, new { cursor });
            Assert.Equal(2, page.GetProperty("retrievedCount").GetInt32());
            Assert.Empty(RowIds(page));
            foreach (var update in page.GetProperty("exceptionUpdates").EnumerateArray())
            {
                Assert.True(update.GetProperty("hasException").GetBoolean());
                positive.Add(update.GetProperty("traceLogId").GetGuid());
            }
        }
        Assert.Equal(fault == "failed" ? [] : new[] { id }, positive);
        Assert.Equal("complete", page.GetProperty("retrievalState").GetString());
        Assert.Equal(expected, page.GetProperty("exceptionState").GetString());
        var warnings = page.GetProperty("warnings").EnumerateArray().Select(value => value.GetString()).ToArray();
        Assert.Contains("classification_incomplete", warnings);
        if (fault == "changed") Assert.Contains("source_changed", warnings);
    }

    [Fact]
    public async Task Rate_limit_preserves_the_original_cursor_and_reports_the_full_retry_delay()
    {
        var hit = Stock()[0];
        var source = new PageSource(() => new([hit], [], null),
            () => throw new TraceFailure(429, "throttled", 120), () => new([], [hit.TraceLogId], null));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, source);
        using var browser = await Connected(await deployment.Start(), upstream, Alice, true);
        var page = await ReadPage(browser, Searches, new { kind = "traceLogId", id = hit.TraceLogId });
        var next = new { cursor = Cursor(page) };
        using var throttled = await browser.PostAsJsonAsync(Pages, next);
        Assert.Equal(HttpStatusCode.TooManyRequests, throttled.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(120), throttled.Headers.RetryAfter?.Delta);
        Assert.True(throttled.Headers.CacheControl?.NoStore);
        var fault = await throttled.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("throttled", fault.GetProperty("code").GetString());
        Assert.Equal(120, fault.GetProperty("retryAfterSeconds").GetInt32());
        Assert.Equal(["code", "diagnosticRef", "retryAfterSeconds"], fault.EnumerateObject().Select(p => p.Name).Order());
        // Periodic and foreground session checks must not re-query Dataverse
        // during a throttle or discard the previously acknowledged cursor.
        var reads = upstream.Reads;
        upstream.LaterProbeStatus = HttpStatusCode.TooManyRequests;
        using var heartbeat = await browser.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, heartbeat.StatusCode);
        Assert.Equal(reads, upstream.Reads);
        var retry = await ReadPage(browser, Pages, next);
        Assert.Equal("complete", retry.GetProperty("exceptionState").GetString());
        Assert.Equal(source.Addresses[1], source.Addresses[2]);
    }

    [Theory]
    [InlineData(401, "session_expired")]
    [InlineData(403, "trace_access_revoked")]
    public async Task A04_denied_exception_projection_invalidates_the_connection_instead_of_returning_partial_data(
        int status, string code)
    {
        var hit = Stock()[0];
        var source = new PageSource(() => new([hit], [], null), () => throw new TraceFailure(status, code));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, source);
        using var browser = await Connected(await deployment.Start(), upstream, Alice, true);
        var first = await ReadPage(browser, Searches, new { kind = "traceLogId", id = hit.TraceLogId });
        var resume = new { cursor = Cursor(first) };
        await RejectRead(browser, Pages, resume, status, code);
        await RejectRead(browser, Pages, resume, 401, "authentication_required");
        using var disconnected = await browser.GetAsync(Session);
        await RequireFault(disconnected, 401, "authentication_required");
        Assert.Equal([false, true], source.Projections);
    }

    [Fact]
    public async Task False_updates_are_bounded_even_when_classification_matches_no_ids()
    {
        var template = Stock()[0];
        var rows = Enumerable.Range(1, 251).Select(i => template with
        {
            TraceLogId = Guid.Parse($"50000000-0000-4000-8000-{i:D12}")
        }).ToArray();
        var source = new PageSource(() => new(rows[..250], [], NextRows), () => new(rows[250..], [], null),
            () => new([], [], null));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, source);
        using var browser = await Connected(await deployment.Start(), upstream, Alice, true);
        var first = await ReadPage(browser, Searches, new { kind = "correlationId", id = template.CorrelationId });
        var second = await ReadPage(browser, Pages, new { cursor = Cursor(first) });
        var flags = new HashSet<Guid>();
        var page = second;
        foreach (var count in new[] { 250, 1 })
        {
            page = await ReadPage(browser, Pages, new { cursor = Cursor(page) });
            Assert.Equal(251, page.GetProperty("retrievedCount").GetInt32());
            Assert.Empty(RowIds(page));
            var changes = page.GetProperty("exceptionUpdates");
            Assert.Equal(count, changes.GetArrayLength());
            foreach (var item in changes.EnumerateArray())
            {
                Assert.False(item.GetProperty("hasException").GetBoolean());
                Assert.True(flags.Add(item.GetProperty("traceLogId").GetGuid()));
            }
        }
        Assert.Equal("complete", page.GetProperty("exceptionState").GetString());
        Assert.Null(Cursor(page));
        Assert.True(flags.SetEquals(rows.Select(r => r.TraceLogId)));
        Assert.Equal([false, false, true], source.Projections);
    }
}
