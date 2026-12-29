using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    private sealed class ExpiringBody(Action expire) : MemoryStream(
        """{"kind":"traceLogId","id":"33333333-3333-4333-8333-333333333333"}"""u8.ToArray())
    {
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            if (Position == 0)
            {
                expire();
                await Task.Delay(150, cancellationToken);
            }
            return await base.ReadAsync(buffer, cancellationToken);
        }
    }

    [Fact]
    public async Task Expiration_during_upload_prevents_any_further_delegated_read()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var settings = upstream.Deployment();
        var host = await settings.Start();
        using var client = await Connected(host, upstream, Alice, true);
        var registry = host.Services.GetRequiredService<OperatorSessions>();
        var key = client.DefaultRequestHeaders.GetValues("X-Studio-Generation").Single();
        var state = registry.Get(key)!;
        using var upload = new ExpiringBody(() => registry.Register(key, DateTimeOffset.UtcNow.AddMilliseconds(80), state));
        var result = await host.GetTestServer().SendAsync(ctx =>
        {
            ctx.Request.Scheme = "https";
            ctx.Request.Host = new HostString(new Uri(Origin).Host);
            ctx.Request.Path = "/api/v1/searches";
            ctx.Request.Method = "POST";
            foreach (var header in client.DefaultRequestHeaders) ctx.Request.Headers[header.Key] = header.Value.ToArray();
            ctx.Request.ContentType = "application/json";
            ctx.Request.Body = upload;
        });
        Assert.Equal(401, result.Response.StatusCode);
        Assert.Null(registry.Get(key));
        Assert.Equal(3, upstream.Reads);
    }

    [Fact]
    public async Task T21_disabled_extended_criteria_cannot_widen_or_disable_existing_searches()
    {
        using var identity = new SyntheticServices(Alice);
        using var source = new SyntheticTraceSource("contoso", SalesOrigin);
        using var wire = new HttpClient(source, disposeHandler: false);
        await using var deployment = ReconciliationHost(identity, wire);
        using var browser = await Connected(await deployment.Start(), identity, Alice, true);
        foreach (var predicates in new object[] { new { maxDepth = 3 }, new { stepId = SalesId } })
        {
            await RejectRead(browser, Searches, new
            {
                kind = "createdOn",
                from = "2026-12-29T09:00:00Z",
                to = "2026-12-29T10:00:00Z",
                predicates
            }, 400, "invalid_request");
        }
        Assert.Equal(0, source.Requests);
        var expected = Case("child");
        await ComparePages(browser, await ReadPage(browser, Searches, expected.Query), expected);
    }

    [Fact]
    public async Task T21_step_and_depth_filter_narrows_the_hit_without_restricting_context()
    {
        using var identity = new SyntheticServices(Alice);
        using var source = new SyntheticTraceSource("contoso", SalesOrigin);
        using var wire = new HttpClient(source, disposeHandler: false);
        await using var deployment = ReconciliationHost(identity, wire);
        deployment.Settings["Studio:EnableSavedViews"] = "true";
        using var browser = await Connected(await deployment.Start(), identity, Alice, true);
        var first = await ReadPage(browser, Searches, new
        {
            kind = "createdOn",
            from = "2026-12-29T09:00:00Z",
            to = "2026-12-29T10:00:00Z",
            predicates = new { stepId = "40000000-0000-4000-8000-000000000004", minDepth = 3, maxDepth = 3 }
        });
        var expected = Case("child");
        await ComparePages(browser, first, expected);
        var context = await Expand(browser, first, Assert.Single(expected.Rows));
        await ComparePages(browser, context, Case("stock"));
    }

    [Fact]
    public async Task Invalid_queries_are_rejected_before_reading_Dataverse()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var settings = upstream.Deployment();
        var host = await settings.Start();
        using var client = await Connected(host, upstream, Alice, true);
        foreach (var route in new[] { "searches", "investigations", "pages" })
        {
            using var invalid = await client.PostAsJsonAsync("/api/v1/" + route,
                new { kind = "requestId", id = SalesId, traceLogId = ServiceId, origin = "https://bad.invalid" });
            await RequireFault(invalid, 400, "invalid_request");
        }
        using var reversed = await client.PostAsJsonAsync("/api/v1/searches", new
        {
            kind = "createdOn",
            from = "2026-12-29T10:00:00Z",
            to = "2026-12-29T09:00:00Z"
        });
        await RequireFault(reversed, 400, "invalid_interval");
        using var tooBig = await client.PostAsync("/api/v1/searches",
            new StringContent(new string(' ', 8193) + "{}", Encoding.UTF8, "application/json"));
        await RequireFault(tooBig, 400, "invalid_request");
        Assert.Equal(3, upstream.Reads);
    }
}

public class TracePlanTests
{
    private static readonly Uri Source = new("https://example.crm.dynamics.com");
    private static readonly Guid Allocation = Guid.Parse("f60d32c2-d769-4d2e-ac57-9d37f1157d0d");

    private static TraceRow[] Rows(string alias = "contoso")
    {
        using var doc = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "Fixtures", alias + ".json")));
        return doc.RootElement.EnumerateArray().Select(row =>
            SummaryProjection.Read(row, row.GetProperty("exceptiondetails").ValueKind != JsonValueKind.Null)).ToArray();
    }

    private static TracePlan Hour(TracePredicates? predicates = null) => TracePlan.Search(new TraceQuery.ByTime(
        new DateTimeOffset(2026, 12, 29, 9, 0, 0, TimeSpan.Zero),
        new DateTimeOffset(2026, 12, 29, 10, 0, 0, TimeSpan.Zero), predicates ?? new()));

    [Fact]
    public void H04_predicates_apply_to_one_execution_by_creation_time()
    {
        var prefix = new TracePredicates(ClassPrefix: "Boundary.Match");
        var rows = Rows();
        Assert.Equal(5, rows.Count(Hour().Matches));
        var match = Assert.Single(rows, Hour(prefix).Matches);
        Assert.Equal("2026-12-29T09:00:00Z", match.CreatedOn);
        Assert.DoesNotContain(rows, Hour(prefix with { MinDepth = 3 }).Matches);
        Assert.Equal(2, rows.Count(Hour(new(ExceptionPresence: "present")).Matches));
        var absent = Hour(new(ExceptionPresence: "absent"));
        Assert.Equal(3, rows.Count(absent.Matches));
        Assert.False(absent.Matches(match with { HasException = null }));
        Assert.Throws<InvalidOperationException>(() => absent.Address(Source, true));
    }

    [Fact]
    public void T21_step_and_depth_apply_to_the_same_row_and_both_projections()
    {
        var step = Guid.Parse("40000000-0000-4000-8000-000000000004");
        var plan = Hour(new(StepId: step, MinDepth: 2, MaxDepth: 3));
        var expected = "createdon ge 2026-12-29T09:00:00Z and createdon lt 2026-12-29T10:00:00Z" +
            $" and pluginstepid eq {step:D} and depth ge 2 and depth le 3";
        Assert.Equal(expected, QueryHelpers.ParseQuery(plan.Address(Source).Query)["$filter"]);
        Assert.Equal(expected + " and exceptiondetails ne null",
            QueryHelpers.ParseQuery(plan.Address(Source, true).Query)["$filter"]);

        var hit = Assert.Single(Rows(), plan.Matches);
        Assert.Equal(Allocation, hit.TraceLogId);
        Assert.True(plan.Matches(hit with { Depth = 2 }));
        foreach (var depth in new int?[] { null, 1, 4 }) Assert.False(plan.Matches(hit with { Depth = depth }));
        Assert.False(plan.Matches(hit with { PluginStepId = null }));
        Assert.False(plan.Matches(hit with { PluginStepId = Allocation }));
        Assert.Equal(3, Rows().Count(Hour(new(MaxDepth: 1)).Matches));
        Assert.Equal(4, Rows().Count(TracePlan.Expand(hit).Matches));
    }

    [Fact]
    public void H05_request_is_not_a_group_and_expansion_removes_the_window()
    {
        var rows = Rows();
        var hit = Assert.Single(rows, Hour(new(ClassPrefix: "Warehouse.ValidateAllocation")).Matches);
        Assert.Equal(Allocation, hit.TraceLogId);
        var request = TracePlan.Search(new TraceQuery.ById("requestId", hit.RequestId!.Value));
        Assert.Equal(2, rows.Where(request.Matches).Select(r => r.CorrelationId).Distinct().Count());
        var scope = TracePlan.Expand(hit);
        Assert.Equal(4, rows.Count(scope.Matches));
        Assert.Equal(3, rows.Count(row => scope.Matches(row) && !Hour().Matches(row)));
        Assert.DoesNotContain("createdon", scope.Filter);
        Assert.Equal(2, Rows("wingtip").Count(scope.Matches));
        Assert.DoesNotContain(Rows("wingtip"), Hour(new(ClassPrefix: "Warehouse.ValidateAllocation")).Matches);
        foreach (var orphan in rows.Where(r => r.CorrelationId is null))
            Assert.Equal(orphan, Assert.Single(rows, TracePlan.Expand(orphan).Matches));
    }

    [Theory]
    [InlineData("requestId", "requestid")]
    [InlineData("traceLogId", "plugintracelogid")]
    [InlineData("correlationId", "correlationid")]
    public void Only_one_typed_identifier_is_sent(string kind, string column)
    {
        var query = TracePlan.Search(new TraceQuery.ById(kind, Allocation));
        Assert.Equal($"{column} eq {Allocation:D}", query.Filter);
        Assert.Equal("createdon desc,plugintracelogid asc", QueryHelpers.ParseQuery(query.Address(Source).Query)["$orderby"]);
    }

    [Fact]
    public void Literal_filters_are_escaped_once_and_never_create_other_parameters()
    {
        var plan = Hour(new("D'Angelo + 10% & Å#$filter=bad", "Create", "salesorder", "asynchronous", 2, 0));
        foreach (var exceptions in new[] { false, true })
        {
            var uri = plan.Address(Source, exceptions);
            Assert.Equal(Source.Host, uri.Host);
            Assert.Equal(TracePlan.Path, uri.AbsolutePath);
            Assert.Empty(uri.Fragment);
            var parameters = QueryHelpers.ParseQuery(uri.Query);
            Assert.Equal(3, parameters.Count);
            Assert.Equal(exceptions ? "plugintracelogid" : SummaryProjection.SummarySelect, parameters["$select"]);
            Assert.Equal("createdon ge 2026-12-29T09:00:00Z and createdon lt 2026-12-29T10:00:00Z" +
                " and startswith(typename,'D''Angelo + 10% & Å#$filter=bad') and messagename eq 'Create'" +
                " and primaryentity eq 'salesorder' and mode eq 1 and depth ge 2 and performanceexecutionduration ge 0" +
                (exceptions ? " and exceptiondetails ne null" : ""), parameters["$filter"]);
        }
    }
}
