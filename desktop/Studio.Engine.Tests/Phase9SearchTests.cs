using Microsoft.AspNetCore.WebUtilities;
using Studio.Web;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace Studio.Engine.Tests;

// T42 acceptance ledger. Freeze the interval and both independent populations.
// Time [09:00, 09:01) returns 4,3,2. Filtered Update returns 3,2. Expanding 3
// restores 5,3,2,1, including both boundary neighbours, never unrelated 4.
// An identical overlap is harmless. A conflict, missing hit or incomplete
// exception index must never silently turn into a clean complete result.
public sealed class Phase9SearchTests
{
    private const string From = "2026-11-03T09:00:00Z";
    private const string To = "2026-11-03T09:01:00Z";
    private const string Window = "createdon ge " + From + " and createdon lt " + To;
    private const string Updates = Window + " and messagename eq 'Update'";
    private const string Present = " and exceptiondetails ne null";
    private const string Absent = " and exceptiondetails eq null";
    private const string Base = "https://sample.invalid/api/data/v9.2/plugintracelogs";
    private static readonly Uri Origin = new("https://sample.invalid");
    private static Guid Id(int n) => new(n, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10);

    private static readonly TraceQuery Filtered = TraceQuery.Parse("/api/v1/searches",
        JsonSerializer.SerializeToUtf8Bytes(new { kind = "createdOn", from = From, to = To, predicates = new { message = "Update" } }));

    // The simulated service maps literal OData requests to its own source rows.
    // It does not call TracePlan.Matches or construct responses from the test assertions.
    private sealed record Observation(int Key, string Created, int Group, int Request, string Message, bool Error);
    private static readonly Observation[] Source =
    [
        new(5, To, 10, 30, "Create", true),
        new(4, "2026-11-03T09:00:59.9999999Z", 11, 31, "Delete", false),
        new(3, "2026-11-03T09:00:12Z", 10, 32, "Update", true),
        new(2, From, 10, 32, "Update", false),
        new(1, "2026-11-03T08:59:59.9999999Z", 10, 33, "Create", false)
    ];

    private enum Fault { None, Conflict, Deleted, MissingIndex, OrphanIndex, WrongTime }
    private sealed class Sandbox(Fault fault) : HttpMessageHandler
    {
        internal int Requests;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Requests++;
            Assert.Equal(HttpMethod.Get, request.Method);
            var uri = request.RequestUri!;
            Assert.Equal(Base, uri.GetLeftPart(UriPartial.Path));
            var query = QueryHelpers.ParseQuery(uri.Query);
            Assert.Equal("createdon desc,plugintracelogid asc", query["$orderby"].ToString());
            var columns = query["$select"].ToString();
            Assert.DoesNotContain("messageblock", columns);
            Assert.DoesNotContain("exceptiondetails", columns);
            var index = columns == "plugintracelogid";
            var filter = query["$filter"].ToString();
            if (index)
            {
                Assert.EndsWith(Present, filter);
                filter = filter[..^Present.Length];
            }

            var interval = Source.Where(row => row.Key is 2 or 3 or 4);
            var matches = filter switch
            {
                Window => interval,
                Updates => interval.Where(row => row.Message == "Update"),
                Window + Present => interval.Where(row => row.Error),
                Window + Absent => interval.Where(row => !row.Error),
                _ when filter == $"plugintracelogid eq {Id(3)}" => Source.Where(row => row.Key == 3),
                _ when filter == $"plugintracelogid eq {Id(99)}" => [],
                _ when filter == $"requestid eq {Id(32)}" => Source.Where(row => row.Request == 32),
                _ when filter == $"correlationid eq {Id(10)}" => Source.Where(row => row.Group == 10 &&
                    (fault != Fault.Deleted || row.Key != 3)),
                _ => throw new Xunit.Sdk.XunitException("Unexpected fixed-interval service query")
            };
            var continued = query.ContainsKey("$skiptoken");
            if (continued) Assert.Equal("next+page", query["$skiptoken"].ToString());
            var body = new Dictionary<string, object>();
            if (index)
            {
                if (fault == Fault.MissingIndex && continued)
                    return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
                var errors = matches.Where(row => row.Error).Select(row => row.Key).ToList();
                if (fault == Fault.OrphanIndex) errors.Add(99);
                if (fault == Fault.MissingIndex)
                    body["@odata.nextLink"] = uri.OriginalString + "&$skiptoken=next%2Bpage";
                body["value"] = errors.Select(n => new { plugintracelogid = Id(n) });
            }
            else
            {
                var rows = matches.ToArray();
                if (fault == Fault.WrongTime) rows = [Source[0]];
                if (rows.Length > 2 && !continued)
                {
                    body["@odata.nextLink"] = uri.OriginalString + "&$skiptoken=next%2Bpage";
                    rows = rows[..2];
                }
                else if (continued)
                {
                    rows = rows[1..]; // Repeat the previous page's last row.
                    if (fault == Fault.Conflict) rows[0] = rows[0] with { Message = "Changed" };
                }
                body["value"] = rows.Select(row => new
                {
                    plugintracelogid = Id(row.Key), createdon = row.Created, messagename = row.Message,
                    correlationid = Id(row.Group), requestid = Id(row.Request)
                });
            }
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(body) });
        }
    }

    private readonly TraceLedger ledger = new(TimeProvider.System);
    private async Task<TracePage[]> Read(TraceQuery query, Fault fault = Fault.None)
    {
        using var service = new Sandbox(fault);
        using var client = new HttpClient(service, disposeHandler: false);
        var transport = new TraceTransport(client);
        var pages = new List<TracePage>();
        var seen = new HashSet<Guid>();
        while (true)
        {
            Assert.True(pages.Count < 6);
            var page = await ledger.ReadAsync(query, "sample", 1, (plan, next, ids, token) =>
                transport.FetchAsync(Origin, next ?? plan.Address(Origin, ids), ids, "fixture", token), default);
            pages.Add(page);
            Assert.Equal(pages[0].ReadRef, page.ReadRef);
            Assert.Equal("unknown", page.CaptureCoverage);
            foreach (var row in page.Rows) Assert.True(seen.Add(row.TraceLogId));
            Assert.Equal(seen.Count, page.RetrievedCount);
            if (page.NextCursor is null) break;
            query = new TraceQuery.Continuation(page.NextCursor);
        }
        Assert.Equal(pages.Count, service.Requests);
        return pages.ToArray();
    }

    private static void Reconcile(TracePage[] pages, int[] expected, int[] failures)
    {
        var observations = pages.SelectMany(page => page.Rows).ToArray();
        Assert.Equal(expected.Select(Id), observations.Select(row => row.TraceLogId));
        Assert.Equal(expected.Length == 0 ? "empty" : "complete", pages[^1].RetrievalState);
        Assert.Equal("complete", pages[^1].ExceptionState);
        var evidence = observations.ToDictionary(row => row.TraceLogId, row => row.HasException);
        foreach (var update in pages.SelectMany(page => page.ExceptionUpdates))
        {
            Assert.Null(evidence[update.TraceLogId]);
            evidence[update.TraceLogId] = update.HasException;
        }
        foreach (var n in expected) Assert.Equal(failures.Contains(n), evidence[Id(n)]);
    }

    [Fact]
    public async Task Fixed_window_and_exact_ids_reconcile_with_independent_rows()
    {
        TraceQuery Range(string? presence = null) => new TraceQuery.ByTime(
            DateTimeOffset.Parse(From, CultureInfo.InvariantCulture), DateTimeOffset.Parse(To, CultureInfo.InvariantCulture),
            new TracePredicates(ExceptionPresence: presence));
        var range = await Read(Range());
        Assert.Equal("loading", range[0].RetrievalState);
        Assert.Equal("pending", range[1].ExceptionState);
        Assert.All(range[0].Rows, row => Assert.Null(row.HasException));
        Reconcile(range, [4, 3, 2], [3]);
        Reconcile(await Read(Range("present")), [3], [3]);
        Reconcile(await Read(Range("absent")), [4, 2], []);
        Reconcile(await Read(new TraceQuery.ById("traceLogId", Id(3))), [3], [3]);
        Reconcile(await Read(new TraceQuery.ById("traceLogId", Id(99))), [], []);
        Reconcile(await Read(new TraceQuery.ById("requestId", Id(32))), [3, 2], [3]);
        Reconcile(await Read(new TraceQuery.ById("correlationId", Id(10))), [5, 3, 2, 1], [5, 3]);
        var failure = await Assert.ThrowsAsync<TraceFailure>(() => Read(Range(), Fault.WrongTime));
        Assert.Equal("source_failure", failure.Code);
    }

    [Fact]
    public async Task Expansion_retains_hit_and_restores_out_of_window_context()
    {
        var hits = await Read(Filtered);
        Reconcile(hits, [3, 2], [3]);
        var group = await Read(new TraceQuery.Expansion(hits[0].ReadRef, Id(3)));
        Assert.Equal("investigation", group[0].ReadKind);
        Assert.NotEqual(hits[0].ReadRef, group[0].ReadRef);
        Reconcile(group, [5, 3, 2, 1], [5, 3]);
        var unselected = await Assert.ThrowsAsync<TraceFailure>(() =>
            Read(new TraceQuery.Expansion(hits[0].ReadRef, Id(5))));
        Assert.Equal("selection_unavailable", unselected.Code);
    }

    [Fact]
    public async Task Incomplete_exception_projection_preserves_unknowns()
    {
        foreach (var fault in new[] { Fault.MissingIndex, Fault.OrphanIndex })
        {
            var pages = await Read(Filtered, fault);
            Assert.Equal("complete", pages[^1].RetrievalState);
            Assert.Equal("partial", pages[^1].ExceptionState);
            Assert.Contains("classification_incomplete", pages[^1].Warnings);
            Assert.Equal([Id(3), Id(2)], pages[0].Rows.Select(row => row.TraceLogId));
            Assert.All(pages[0].Rows, row => Assert.Null(row.HasException));
            Assert.Equal(new ExceptionUpdate(Id(3), true), Assert.Single(pages.SelectMany(page => page.ExceptionUpdates)));
        }
    }

    [Fact]
    public async Task Changed_duplicate_is_partial_and_keeps_first_observation()
    {
        var pages = await Read(new TraceQuery.ById("correlationId", Id(10)), Fault.Conflict);
        Assert.Equal("partial", pages[^1].RetrievalState);
        Assert.Equal("unavailable", pages[^1].ExceptionState);
        Assert.Contains("source_changed", pages[^1].Warnings);
        var rows = pages.SelectMany(page => page.Rows).ToArray();
        Assert.Equal([Id(5), Id(3), Id(2), Id(1)], rows.Select(row => row.TraceLogId));
        Assert.Equal("Update", rows[1].Message);
        Assert.All(rows, row => Assert.Null(row.HasException));
    }

    [Fact]
    public async Task Deleted_hit_never_selects_a_sibling()
    {
        var hits = await Read(Filtered);
        var failure = await Assert.ThrowsAsync<TraceFailure>(() =>
            Read(new TraceQuery.Expansion(hits[0].ReadRef, Id(3)), Fault.Deleted));
        Assert.Equal(404, failure.Status);
        Assert.Equal("selection_unavailable", failure.Code);
    }
}
