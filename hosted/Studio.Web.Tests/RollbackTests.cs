using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    private sealed record AbandonedCandidate(InterruptedRead Expansion, string Classification, string View, string Generation);

    private static async Task<AbandonedCandidate> StopCandidate(Guid hitId)
    {
        using var identity = new SyntheticServices(Alice);
        using var source = new SyntheticTraceSource("contoso", SalesOrigin);
        using var wire = new HttpClient(source, disposeHandler: false);
        await using var candidate = ReconciliationHost(identity, wire);
        candidate.Settings["Studio:EnableSavedViews"] = "true";
        var host = await candidate.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, identity, Alice, masked: true);
        var generation = Assert.Single(browser.DefaultRequestHeaders.GetValues("X-Studio-Generation"));
        var query = new { kind = "traceLogId", id = hitId };
        var views = await Views(browser, new { action = "save", name = "Candidate only", query });
        var view = Assert.Single(views.GetProperty("views").EnumerateArray()).GetProperty("id").GetString()!;
        var opened = await Views(browser, new { action = "open", id = view });

        // Leave two separate, valid continuations pending at the replacement boundary.
        var search = await ReadPage(browser, Searches, opened.GetProperty("query"));
        Assert.Equal([hitId], RowIds(search));
        Assert.Equal("complete", search.GetProperty("retrievalState").GetString());
        Assert.Equal("pending", search.GetProperty("exceptionState").GetString());
        var classification = Assert.IsType<string>(Cursor(search));
        var expanded = await Expand(browser, search, hitId);
        Assert.Equal("loading", expanded.GetProperty("retrievalState").GetString());
        Assert.Equal(Case("stock").Rows.Take(2), RowIds(expanded));
        var expansion = new InterruptedRead(
            browser.DefaultRequestHeaders.ToDictionary(h => h.Key, h => h.Value.ToArray()),
            search.GetProperty("readRef").GetString()!, expanded.GetProperty("readRef").GetString()!,
            Assert.IsType<string>(Cursor(expanded)));
        Assert.NotEqual(classification, expansion.Cursor);
        var sessions = host.Services.GetRequiredService<OperatorSessions>();
        await host.StopAsync();
        Assert.Null(sessions.Get(generation));
        AssertSafe(logs);
        return new AbandonedCandidate(expansion, classification, view, generation);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task T26_H11_H02_H12_replacement_isolates_pending_reads_and_private_views(bool enableViews)
    {
        var hit = Case("child");
        var hitId = Assert.Single(hit.Rows);
        var old = await StopCandidate(hitId);

        // Fresh host and stores. Both configurations use this checkout's host code.
        using var identity = new SyntheticServices(Alice);
        using var source = new SyntheticTraceSource("contoso", SalesOrigin);
        using var wire = new HttpClient(source, disposeHandler: false);
        await using var replacement = ReconciliationHost(identity, wire);
        replacement.Settings["Studio:EnableSavedViews"] = enableViews.ToString();
        var host = await replacement.Start();
        var logs = Observe(host);
        await old.Expansion.AssertRejected(host);
        const string deniedOperator = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
        await DeniedProfile(host, deniedOperator, Sales);
        Assert.Equal(0, identity.Exchanges);
        Assert.Equal(0, identity.Reads);

        using var fresh = await Connected(host, identity, Alice, masked: true);
        var generation = Assert.Single(fresh.DefaultRequestHeaders.GetValues("X-Studio-Generation"));
        Assert.NotEqual(old.Generation, generation);
        var active = host.Services.GetRequiredService<OperatorSessions>().Get(generation)!.Active!;
        Assert.Equal(Guid.Parse(Alice), active.OperatorId);
        Assert.Equal(Guid.Parse(SalesId), active.Organization.OrganizationId);
        Assert.Equal(Guid.Parse(SyntheticServices.DataverseUser), active.Organization.UserId);

        // A stale tab may already have the replacement cookie. Give it the new CSRF
        // token as well to verify that generation alone prevents reuse.
        using (var stale = Post(Pages, old.Generation, Assert.Single(fresh.DefaultRequestHeaders.GetValues("X-CSRF-Token"))))
        {
            stale.Content = JsonContent.Create(new { cursor = old.Classification });
            using var response = await fresh.SendAsync(stale);
            await RequireFault(response, 409, "stale_generation");
        }
        foreach (var cursor in new[] { old.Classification, old.Expansion.Cursor })
            await RejectRead(fresh, Pages, new { cursor }, 410, "cursor_expired");
        await RejectRead(fresh, Investigations, new { searchRef = old.Expansion.Search, hitId }, 409, "stale_read");
        await RejectRead(fresh, Details, Inspect(old.Expansion.Read, hitId), 409, "stale_read");
        var reopen = new { action = "open", id = old.View };
        var list = new { action = "list" };
        if (enableViews)
        {
            Assert.Empty((await Views(fresh, list)).GetProperty("views").EnumerateArray());
            await RejectRead(fresh, ViewsPath, reopen, 404, "view_unavailable");
            var created = await Views(fresh, new
            {
                action = "save",
                name = "Candidate only",
                query = new { kind = "traceLogId", id = hitId }
            });
            var replacementId = Assert.Single(created.GetProperty("views").EnumerateArray()).GetProperty("id").GetString();
            Assert.NotEqual(old.View, replacementId);
            await RejectRead(fresh, ViewsPath, new { action = "delete", id = old.View }, 404, "view_unavailable");
            var template = await Views(fresh, new { action = "open", id = replacementId });
            Assert.Equal(hitId, template.GetProperty("query").GetProperty("id").GetGuid());
        }
        else
        {
            await RejectRead(fresh, ViewsPath, list, 403, "capability_denied");
            await RejectRead(fresh, ViewsPath, reopen, 403, "capability_denied");
        }
        Assert.Equal(0, source.Requests);

        // Issue new handles and reconcile all four execution IDs, classes and
        // exception flags with the independent reference after replacement.
        var search = await ReadPage(fresh, Searches, new { kind = "traceLogId", id = hitId });
        Assert.NotEqual(old.Expansion.Search, search.GetProperty("readRef").GetString());
        Assert.NotEqual(old.Classification, Cursor(search));
        await ComparePages(fresh, search, hit);
        var expanded = await Expand(fresh, search, hitId);
        Assert.NotEqual(old.Expansion.Read, expanded.GetProperty("readRef").GetString());
        Assert.NotEqual(old.Expansion.Cursor, Cursor(expanded));
        await ComparePages(fresh, expanded, Case("stock"));
        Assert.True(source.Overlaps > 0);
        AssertSafe(logs);
        var messages = string.Join('\n', logs.Messages);
        foreach (var privateValue in new[] { old.View, old.Expansion.Cursor, old.Classification, "Candidate only" })
            Assert.DoesNotContain(privateValue, messages);
    }
}
