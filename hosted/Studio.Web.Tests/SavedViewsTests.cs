using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    private const string ViewsPath = "/api/v1/views";

    private static async Task<JsonElement> Views(HttpClient browser, object request)
    {
        using var response = await browser.PostAsJsonAsync(ViewsPath, request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var data = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Single(data.EnumerateObject());
        if (data.TryGetProperty("views", out var views))
            Assert.All(views.EnumerateArray(), v =>
            {
                Assert.Equal(["id", "name"], v.EnumerateObject().Select(p => p.Name).Order());
                Assert.Matches(Opaque, v.GetProperty("id").GetString());
            });
        return data;
    }

    [Fact]
    public async Task H12_reauthentication_fetches_new_matches_and_foreign_users_cannot_manage_a_view()
    {
        using var alice = new SyntheticServices(Alice);
        using var bob = new SyntheticServices(Bob);
        var issuer = new AccountExchange(alice);
        var hit = Stock()[0];
        var source = new PageSource(() => new([], [], null), () => new([hit], [], null));
        await using var deployment = Paging(alice, source, issuer);
        deployment.Settings["Studio:EnableSavedViews"] = "true";
        var host = await deployment.Start();
        var logs = Observe(host);
        using var owner = await Connected(host, alice, Alice, true);
        owner.DefaultRequestHeaders.Remove("X-Request-Revision");
        var relative = new
        {
            kind = "createdOn",
            minutes = 60,
            predicates = new { classPrefix = "Warehouse", minDepth = 2, maxDepth = 3, stepId = hit.PluginStepId }
        };
        var saved = await Views(owner, new { action = "save", name = "   Private warehouse   ", query = relative });
        var item = Assert.Single(saved.GetProperty("views").EnumerateArray());
        Assert.Equal("Private warehouse", item.GetProperty("name").GetString());
        var id = item.GetProperty("id").GetString();
        var open = new { action = "open", id };
        var rename = new { action = "rename", id, name = "Current warehouse" };
        var delete = new { action = "delete", id };
        var list = new { action = "list" };
        await RejectRead(owner, ViewsPath, new { action = "save", name = "PRIVATE WAREHOUSE", query = relative },
            409, "view_conflict");

        using var secondOrg = await Connected(host, alice, Alice, false, Service);
        issuer.Issuer = bob;
        using var other = await Connected(host, bob, Bob, false);
        foreach (var outsider in new[] { secondOrg, other })
        {
            Assert.Empty((await Views(outsider, list)).GetProperty("views").EnumerateArray());
            foreach (var request in new object[] { open, rename, delete })
                await RejectRead(outsider, ViewsPath, request, 404, "view_unavailable");
        }

        var renamed = await Views(owner, rename);
        Assert.Equal(rename.name, renamed.GetProperty("views")[0].GetProperty("name").GetString());
        using var disconnect = await owner.PostAsync(Disconnect, null);
        Assert.Equal(HttpStatusCode.NoContent, disconnect.StatusCode);
        await RejectRead(owner, ViewsPath, open, 401, "authentication_required");

        issuer.Issuer = alice;
        using var again = await Connected(host, alice, Alice, true);
        var template = (await Views(again, open)).GetProperty("query");
        Assert.True(JsonElement.DeepEquals(JsonSerializer.SerializeToElement(relative), template));
        Assert.Empty(source.Addresses);
        var exact = new { kind = "traceLogId", id = hit.TraceLogId };
        var savedId = await Views(again, new { action = "save", name = "Known ID", query = exact });
        string? exactId = savedId.GetProperty("views")[1].GetProperty("id").GetString();
        var absolute = new { kind = "createdOn", from = "2026-12-29T11:00:00Z", to = "2026-12-29T12:00:00Z" };
        var savedTime = await Views(again, new { action = "save", name = "Fixed", query = absolute });
        var time = await Views(again, new { action = "open", id = savedTime.GetProperty("views")[2].GetProperty("id") });
        Assert.True(JsonElement.DeepEquals(JsonSerializer.SerializeToElement(absolute), time.GetProperty("query")));
        await RejectRead(again, ViewsPath, new { action = "rename", id, name = "known id" }, 409, "view_conflict");
        for (int i = 0; i < 2; i++)
        {
            var fresh = (await Views(again, new { action = "open", id = exactId })).GetProperty("query");
            Assert.True(JsonElement.DeepEquals(JsonSerializer.SerializeToElement(exact), fresh));
            // Independent POST for each open, even when the criteria are identical.
            var page = await ReadPage(again, Searches, fresh);
            Assert.Equal(i, page.GetProperty("retrievedCount").GetInt32());
        }
        Assert.Equal(2, source.Addresses.Count);
        var after = await Views(again, delete);
        Assert.DoesNotContain(id!, after.GetRawText());
        await RejectRead(again, ViewsPath, open, 404, "view_unavailable");
        AssertSafe(logs);
        foreach (var secret in new[] { "warehouse", id!, hit.TraceLogId.ToString() })
            Assert.DoesNotContain(secret, string.Join('\n', logs.Messages), StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task H12_both_switches_are_required(bool reads, bool views)
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = upstream.Deployment();
        if (reads) deployment.Settings["Studio:EnableTraceReads"] = "true";
        if (views) deployment.Settings["Studio:EnableSavedViews"] = "true";
        using var browser = await Connected(await deployment.Start(), upstream, Alice, true);
        await RejectRead(browser, ViewsPath, new { action = "list" }, 403, "capability_denied");
        Assert.Equal(3, upstream.Reads);
    }

    [Fact]
    public async Task H12_request_and_criteria_allowlists_reject_diagnostic_fields_and_invalid_windows()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, new PageSource());
        deployment.Settings["Studio:EnableSavedViews"] = "true";
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, upstream, Alice, true);
        var valid = new { kind = "createdOn", minutes = 60 };
        foreach (var input in new object[]
        {
            new { action = "list", owner = Bob }, new { action = "list", generation = Generation },
            new { action = "save", name = " ", query = valid }, new { action = "save", name = "a\nb", query = valid },
            new { action = "save", name = new string('x', 61), query = valid }, new { action = "open", id = "short" },
            new { action = "save", query = valid, name = "sample", accessToken = AccessToken },
            new { action = "update", id = Generation, query = valid }, new { action = "open", id = Csrf, name = "extra" }
        }) await RejectRead(browser, ViewsPath, input, 400, "invalid_request");
        foreach (var query in new object[]
        {
            new { kind = "createdOn", minutes = 25 }, new { kind = "createdOn", minutes = 60, to = "yesterday" },
            new { kind = "createdOn", minutes = 15, predicates = new { minDepth = 4, maxDepth = 3 } },
            new { kind = "createdOn", minutes = 15, predicates = new { stepId = Guid.Empty } },
            new { kind = "createdOn", minutes = 60, predicates = new { messageBlock = DiagnosticMarker } },
            new { kind = "traceLogId", id = SalesId, minutes = 60 }, new { kind = "traceLogId", id = Guid.Empty },
            new { kind = "requestId", id = SalesId, accessToken = AccessToken }, new { cursor = Investigation },
            new { kind = "createdOn", minutes = 60, predicates = new { exceptionDetails = DiagnosticMarker } }
        })
            await RejectRead(browser, ViewsPath, new { action = "save", name = "Example", query }, 400, "invalid_request");
        foreach (var raw in new[]
        {
            """{"action":"save","action":"list"}""", """{"action":"list"}""" + new string(' ', 8192),
            """{"action":"save","name":"Bad","query":{"kind":"createdOn","minutes":60,"minutes":15}}"""
        })
        {
            using var body = new StringContent(raw, Encoding.UTF8, "application/json");
            using var rejected = await browser.PostAsync(ViewsPath, body);
            await RequireFault(rejected, 400, "invalid_request");
        }
        Assert.Equal(3, upstream.Reads);
        Assert.Empty((await Views(browser, new { action = "list" })).GetProperty("views").EnumerateArray());
        AssertSafe(logs);
    }

    [Fact]
    public async Task H12_expired_or_revoked_access_cannot_disclose_saved_names_or_criteria()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, new PageSource());
        deployment.Settings["Studio:EnableSavedViews"] = "true";
        var host = await deployment.Start();
        var list = new { action = "list" };
        using var expired = Client(host, Ticket(host, expired: true));
        await RejectRead(expired, ViewsPath, list, 401, "authentication_required");
        using var browser = await Connected(host, upstream, Alice, true);
        var saved = await Views(browser, new { action = "save", name = "Hidden", query = new { kind = "createdOn", minutes = 15 } });
        var open = new { action = "open", id = saved.GetProperty("views")[0].GetProperty("id") };
        await RejectRead(browser, ViewsPath + "?extra=1", list, 400, "invalid_request");
        var generation = browser.DefaultRequestHeaders.GetValues("X-Studio-Generation").Single();
        browser.DefaultRequestHeaders.Remove("X-Studio-Generation");
        await RejectRead(browser, ViewsPath, open, 400, "missing_generation");
        browser.DefaultRequestHeaders.Add("X-Studio-Generation", Generation);
        await RejectRead(browser, ViewsPath, open, 409, "stale_generation");
        browser.DefaultRequestHeaders.Remove("X-Studio-Generation");
        browser.DefaultRequestHeaders.Add("X-Studio-Generation", generation);
        browser.DefaultRequestHeaders.Remove("X-CSRF-Token");
        await RejectRead(browser, ViewsPath, open, 403, "invalid_csrf");
        browser.DefaultRequestHeaders.Add("X-CSRF-Token", Csrf);
        await RejectRead(browser, ViewsPath, open, 403, "invalid_csrf");
        using var fresh = await Connected(host, upstream, Alice, true);
        upstream.LaterProbeStatus = HttpStatusCode.Forbidden;
        await RejectRead(fresh, ViewsPath, open, 403, "trace_access_revoked");
        await RejectRead(fresh, ViewsPath, list, 401, "authentication_required");
    }

    private sealed class ViewClock : TimeProvider
    {
        internal DateTimeOffset Now { get; set; } = DateTimeOffset.UnixEpoch;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Fact]
    public void H12_capacity_is_per_scope_and_reopening_or_renaming_cannot_extend_the_absolute_lifetime()
    {
        var clock = new ViewClock();
        using var store = new SavedViews(clock);
        var owner = new SavedViews.Owner(Guid.Parse(Tenant), Guid.Parse(SalesId), Sales,
            Guid.Parse(Alice), Guid.Parse(SyntheticServices.DataverseUser));
        int index = 0;
        IResult Apply(SavedViews.Owner scope, SavedViews.Command command) =>
            store.Apply(scope, command, () => $"view_reference_{++index:D2}",
                (status, _) => Results.StatusCode(status), CancellationToken.None);
        static int Status(IResult reply) => ((IStatusCodeHttpResult)reply).StatusCode ?? 200;
        var query = JsonSerializer.SerializeToElement(new { kind = "createdOn", minutes = 60 });
        SavedViews.Command Save(int n) => new("save", Name: $"Example {n}", Query: query);
        for (int n = 1; n <= 20; n++) Assert.Equal(200, Status(Apply(owner, Save(n))));
        Assert.Equal(409, Status(Apply(owner, Save(21))));
        var open = new SavedViews.Command("open", "view_reference_01");
        foreach (var other in new[] { owner with { Tenant = Guid.Parse(ClientId) }, owner with { User = Guid.Parse(Bob) } })
        {
            Assert.Equal(404, Status(Apply(other, open)));
            Assert.Equal(200, Status(Apply(other, Save(1))));
        }
        clock.Now += TimeSpan.FromHours(24) - TimeSpan.FromTicks(1);
        Assert.Equal(200, Status(Apply(owner, open)));
        Assert.Equal(200, Status(Apply(owner, new("rename", open.Id, "Retitled"))));
        clock.Now += TimeSpan.FromTicks(1);
        Assert.Equal(404, Status(Apply(owner, open)));
        Assert.Equal(200, Status(Apply(owner, Save(21))));
    }
}
