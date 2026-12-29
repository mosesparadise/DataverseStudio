using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    private const string ResolveLink = "/api/v1/resolve";

    private static object LinkTo(Guid traceLogId, Guid? correlationId, string profileKey = Sales,
        string organizationId = SalesId) => new { profileKey, organizationId, traceLogId, correlationId };

    private sealed class DelayedResolution : ITraceTransport
    {
        public TaskCompletionSource<CancellationToken> Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<SourceBatch> FetchAsync(Uri origin, Uri address, bool exceptionIds, string accessToken,
            CancellationToken token)
        {
            Entered.SetResult(token);
            await Release.Task; // Simulate a server ignoring cancellation.
            return new([Stock()[0]], [], null);
        }
    }

    [Fact]
    public async Task T22_H13_disconnecting_before_a_late_resolution_blocks_delivery()
    {
        using var identity = new SyntheticServices(Alice);
        var paused = new DelayedResolution();
        await using var deployment = identity.Deployment(services => services.AddSingleton<ITraceTransport>(paused));
        deployment.Settings["Studio:EnableTraceReads"] = "true";
        deployment.Settings["Studio:EnableTraceLinks"] = "true";
        using var browser = await Connected(await deployment.Start(), identity, Alice, true);
        var hit = Stock()[0];
        var pending = browser.PostAsJsonAsync(ResolveLink, LinkTo(hit.TraceLogId, hit.CorrelationId));
        try
        {
            var token = await paused.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
            using var bye = await browser.PostAsync(Disconnect, null);
            Assert.Equal(HttpStatusCode.NoContent, bye.StatusCode);
            Assert.True(token.IsCancellationRequested);
        }
        finally { paused.Release.TrySetResult(); }
        using var late = await pending.WaitAsync(TimeSpan.FromSeconds(10));
        await RequireFault(late, 409, "stale_generation");
    }

    [Theory]
    [InlineData("child")]
    [InlineData("isolated-i")]
    [InlineData("isolated-j")]
    public async Task T22_H13_H17_recipient_reads_the_exact_target_then_expands_only_its_group(string sample)
    {
        var hit = Case(sample);
        var targetId = Assert.Single(hit.Rows);
        var isolated = sample != "child";
        var target = LinkTo(targetId, isolated ? null : Stock()[0].CorrelationId);
        using var identity = new SyntheticServices(Bob);
        using var source = new SyntheticTraceSource("contoso", SalesOrigin);
        using var wire = new HttpClient(source, disposeHandler: false);
        await using var deployment = ReconciliationHost(identity, wire);
        deployment.Settings["Studio:EnableTraceLinks"] = "true";
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, identity, Bob, masked: false);
        var first = await ReadPage(browser, ResolveLink, target);
        Assert.Equal([targetId], RowIds(first));
        Assert.Equal("complete", first.GetProperty("retrievalState").GetString());
        Assert.Equal("pending", first.GetProperty("exceptionState").GetString());
        Assert.Equal(isolated, first.GetProperty("rows")[0].GetProperty("correlationId").ValueKind == JsonValueKind.Null);
        await ComparePages(browser, first, hit);
        var expansion = await Expand(browser, first, targetId);
        await ComparePages(browser, expansion, isolated ? hit : Case("stock"));
        await RejectRead(browser, Details, Inspect(expansion.GetProperty("readRef").GetString()!, targetId),
            403, "capability_denied");

        // Every reopen hits the recipient's transport. A prior successful lookup
        // cannot restore a deleted selection from a ledger or silently expand siblings.
        source.Excluded.Add(targetId);
        await RejectRead(browser, ResolveLink, target, 404, "selection_unavailable");
        await RejectRead(browser, Investigations,
            new { searchRef = first.GetProperty("readRef"), hitId = targetId }, 404, "selection_unavailable");
        source.FailNextStatus = 404;
        await RejectRead(browser, ResolveLink, target, 404, "selection_unavailable");
        AssertSafe(logs);
        var output = string.Join('\n', logs.Messages);
        Assert.Contains("STUDIO_READ v1 search ok", output);
        foreach (var forbidden in new[] { Sales, targetId.ToString(), Stock()[0].CorrelationId.ToString()!,
                     first.GetProperty("readRef").GetString()!, hit.Classes[0] })
            Assert.DoesNotContain(forbidden, output, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task T22_H13_rejects_foreign_destinations_before_transport_and_inconsistent_results_before_delivery()
    {
        var row = Stock()[0];
        var grouped = LinkTo(row.TraceLogId, row.CorrelationId);
        var source = new PageSource(
            () => new([row], [], null), () => new([row], [], null),
            () => new([row with { CorrelationId = null }], [], null),
            () => new([Stock()[1]], [], null), () => new([row, Stock()[1]], [], null),
            () => new([row], [], NextRows), () => new([row], [], null),
            () => new([row with { CorrelationId = Guid.Parse(ServiceId) }], [], null));
        using var identity = new SyntheticServices(Alice);
        await using var deployment = Paging(identity, source);
        deployment.Settings["Studio:EnableTraceLinks"] = "true";
        using var browser = await Connected(await deployment.Start(), identity, Alice, true);
        foreach (var target in new[]
        {
            LinkTo(row.TraceLogId, row.CorrelationId, Service), LinkTo(row.TraceLogId, row.CorrelationId, Sales, ServiceId),
            LinkTo(row.TraceLogId, row.CorrelationId, "unlisted")
        })
            await RejectRead(browser, ResolveLink, target, 404, "selection_unavailable");
        Assert.Empty(source.Addresses);

        await RejectRead(browser, ResolveLink, LinkTo(row.TraceLogId, Guid.Parse(ServiceId)), 404, "selection_unavailable");
        await RejectRead(browser, ResolveLink, LinkTo(row.TraceLogId, null), 404, "selection_unavailable");
        for (int i = 0; i < 4; i++) await RejectRead(browser, ResolveLink, grouped, 404, "selection_unavailable");
        var first = await ReadPage(browser, ResolveLink, grouped);
        // The source changed the membership between resolution and drill-down.
        await RejectRead(browser, Investigations,
            new { searchRef = first.GetProperty("readRef"), hitId = row.TraceLogId }, 404, "selection_unavailable");
        Assert.Equal(8, source.Addresses.Count);
        foreach (var address in source.Addresses)
            Assert.Equal("plugintracelogid eq " + row.TraceLogId, QueryHelpers.ParseQuery(address.Query)["$filter"].ToString());
    }

    [Fact]
    public async Task T22_H13_session_rotation_requires_a_new_reference_and_uses_the_recipients_permissions()
    {
        var hit = Stock()[0];
        var target = LinkTo(hit.TraceLogId, hit.CorrelationId);
        var source = new PageSource(
            () => new([hit], [], null), () => new([hit], [], null),
            () => throw new TraceFailure(403, "trace_access_revoked"));
        using var alice = new SyntheticServices(Alice);
        using var bob = new SyntheticServices(Bob);
        var issuer = new AccountExchange(alice);
        await using var deployment = Paging(alice, source, issuer);
        deployment.Settings["Studio:EnableTraceLinks"] = "true";
        var host = await deployment.Start();
        using var expired = Client(host, Ticket(host, expired: true));
        await RejectRead(expired, ResolveLink, target, 401, "authentication_required");
        using var owner = await Connected(host, alice, Alice, true);
        var original = await ReadPage(owner, ResolveLink, target);
        var previous = original.GetProperty("readRef").GetString();
        issuer.Issuer = bob;
        using var recipient = await Connected(host, bob, Bob, false);
        await RejectRead(recipient, Pages, new { cursor = Cursor(original) }, 410, "cursor_expired");
        await RejectRead(recipient, Investigations, new { searchRef = previous, hitId = hit.TraceLogId }, 409, "stale_read");
        var own = await ReadPage(recipient, ResolveLink, target);
        Assert.NotEqual(previous, own.GetProperty("readRef").GetString());
        Assert.NotEqual(original.GetProperty("generation").GetString(), own.GetProperty("generation").GetString());
        await RejectRead(recipient, ResolveLink, target, 403, "trace_access_revoked");
        await RejectRead(recipient, ResolveLink, target, 401, "authentication_required");
        using var unaffected = await owner.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, unaffected.StatusCode);
        Assert.Equal(3, source.Addresses.Count);
    }

    [Fact]
    public async Task T22_H13_resolver_is_closed_and_requires_a_valid_generation_csrf_origin_and_revision()
    {
        using var identity = new SyntheticServices(Alice);
        var source = new PageSource();
        await using var deployment = Paging(identity, source);
        deployment.Settings["Studio:EnableTraceLinks"] = "true";
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, identity, Alice, true);
        var hit = Stock()[0];
        var target = LinkTo(hit.TraceLogId, hit.CorrelationId);
        foreach (var request in new object[]
        {
            new { profileKey = Sales, organizationId = SalesId, hit.TraceLogId },
            new { profileKey = Sales, organizationId = SalesId, traceLogId = hit.TraceLogId, correlationId = hit.CorrelationId,
                messageBlock = DiagnosticMarker },
            LinkTo(hit.TraceLogId, Guid.Empty), LinkTo(Guid.Empty, null), LinkTo(hit.TraceLogId, null, Sales, "unknown"),
            LinkTo(hit.TraceLogId, null, SalesOrigin), LinkTo(hit.TraceLogId, null, Sales.ToUpperInvariant())
        })
            await RejectRead(browser, ResolveLink, request, 400, "invalid_request");
        var duplicate = JsonSerializer.Serialize(target).Replace("{", """{"profileKey":"sales-uat",""");
        using var content = new StringContent(duplicate, Encoding.UTF8, "application/json");
        using var repeated = await browser.PostAsync(ResolveLink, content);
        await RequireFault(repeated, 400, "invalid_request");
        await RejectRead(browser, ResolveLink + "?trace=private", target, 400, "invalid_request");
        foreach (var (header, value, status, code) in new[]
        {
            ("X-Request-Revision", "", 400, "missing_revision"),
            ("X-Studio-Generation", Generation, 409, "stale_generation"),
            ("X-CSRF-Token", Csrf, 403, "invalid_csrf"), ("Origin", SalesOrigin, 403, "invalid_origin")
        })
        {
            var old = browser.DefaultRequestHeaders.GetValues(header).Single();
            browser.DefaultRequestHeaders.Remove(header);
            if (value.Length > 0) browser.DefaultRequestHeaders.Add(header, value);
            await RejectRead(browser, ResolveLink, target, status, code);
            browser.DefaultRequestHeaders.Remove(header);
            browser.DefaultRequestHeaders.Add(header, old);
        }
        Assert.Empty(source.Addresses);
        AssertSafe(logs);
    }

    [Fact]
    public async Task T22_H13_link_switch_is_off_independently_of_exact_search()
    {
        var hit = Stock()[0];
        var source = new PageSource(() => new([hit], [], null));
        using var identity = new SyntheticServices(Alice);
        await using var deployment = Paging(identity, source);
        using var browser = await Connected(await deployment.Start(), identity, Alice, true);
        await RejectRead(browser, ResolveLink, LinkTo(hit.TraceLogId, hit.CorrelationId), 403, "capability_denied");
        Assert.Empty(source.Addresses);
        var first = await ReadPage(browser, Searches, new { kind = "traceLogId", id = hit.TraceLogId });
        Assert.Equal([hit.TraceLogId], RowIds(first));
    }
}
