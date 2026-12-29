using Xunit;

namespace Studio.Web.Tests;

public class TraceLedgerTests
{
    private const string Generation = "test_session_scope";
    private static readonly Guid Group = Guid.Parse("498ea16f-24b7-4a87-acc2-f2191e11e2db");
    private static readonly TraceQuery Search = new TraceQuery.ById("correlationId", Group);
    private static readonly Uri Next = Link(1);

    private static Uri Link(int number) => new($"https://example.crm.dynamics.com{TracePlan.Path}?next={number}");
    private static Guid RowId(int n) => new(n, 0, 0, new byte[8]);
    private static TraceRow Row(int n) => new(RowId(n), Group, null, "2026-12-29T09:00:00Z", n, "synchronous",
        "plugin", "Synthetic.Execute", null, "Update", "account", null, 0, null);
    private sealed class Clock : TimeProvider
    {
        internal DateTimeOffset Now = DateTimeOffset.UnixEpoch;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private static Task<TracePage> Read(TraceLedger ledger, FetchPage fetch, string? cursor = null,
        CancellationToken token = default) =>
        ledger.ReadAsync(cursor is null ? Search : new TraceQuery.Continuation(cursor), Generation, 1, fetch, token);

    private static Task<SourceBatch> First(TracePlan _, Uri? next, bool ids, CancellationToken token) =>
        Task.FromResult(new SourceBatch([Row(1)], [], Next));

    [Fact]
    public async Task Details_require_a_current_investigation_both_before_and_after_the_source_read()
    {
        var clock = new Clock();
        var ledger = new TraceLedger(clock);
        var search = await Read(ledger, First);
        var expansion = new TraceQuery.Expansion(search.ReadRef, RowId(1));
        var page = await ledger.ReadAsync(expansion, Generation, 2, First, default);
        var calls = 0;
        Task<DetailProjection> Expiring(TraceRow row, CancellationToken token)
        {
            calls++;
            clock.Now = clock.Now.AddMinutes(10);
            return Task.FromResult(new DetailProjection(MaskedField.FromSource("private"), null, null));
        }

        foreach (var (scope, reference) in new[] { (Generation, search.ReadRef), ("another", page.ReadRef),
            (Generation, page.ReadRef), (Generation, page.ReadRef) })
        {
            var failure = await Assert.ThrowsAsync<TraceFailure>(() =>
                ledger.InspectAsync(scope, reference, RowId(1), Expiring, default));
            Assert.Equal("stale_read", failure.Code);
            Assert.Equal(reference == search.ReadRef || scope != Generation ? 0 : 1, calls);
        }
    }

    [Fact]
    public async Task Expiry_is_absolute_including_for_replay_and_stale_scope()
    {
        var clock = new Clock();
        var ledger = new TraceLedger(clock);
        var first = await Read(ledger, First);
        clock.Now = clock.Now.AddMinutes(9);
        var step = new TraceQuery.Continuation(first.NextCursor!);
        var other = await Assert.ThrowsAsync<TraceFailure>(() => ledger.ReadAsync(step, "another", 1, First, default));
        Assert.Equal(410, other.Status);
        var second = await Read(ledger, (_, _, _, _) => Task.FromResult(new SourceBatch([Row(2)], [], null)), first.NextCursor);
        clock.Now = clock.Now.AddMinutes(1);
        foreach (var cursor in new[] { first.NextCursor, second.NextCursor })
        {
            var expired = await Assert.ThrowsAsync<TraceFailure>(() => Read(ledger, First, cursor));
            Assert.Equal(410, expired.Status);
        }
    }

    [Fact]
    public async Task Cancellation_after_fetch_does_not_consume_the_cursor()
    {
        var ledger = new TraceLedger(new Clock());
        var first = await Read(ledger, First);
        using var cancellation = new CancellationTokenSource();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Read(ledger, (_, _, _, _) =>
        {
            cancellation.Cancel();
            return Task.FromResult(new SourceBatch([Row(3)], [], null));
        }, first.NextCursor, cancellation.Token));
        var resumed = await Read(ledger, (_, next, _, _) =>
        {
            Assert.Equal(Next, next);
            return Task.FromResult(new SourceBatch([Row(1), Row(2)], [], null));
        }, first.NextCursor);
        Assert.Equal(RowId(2), Assert.Single(resumed.Rows).TraceLogId);
        Assert.Equal(2, resumed.RetrievedCount);
    }

    [Fact]
    public async Task Concurrent_replays_are_serialized_and_other_work_is_bounded()
    {
        var ledger = new TraceLedger(new Clock());
        var first = await Read(ledger, First);
        var slow = new TaskCompletionSource<SourceBatch>(TaskCreationOptions.RunContinuationsAsynchronously);
        var inFlight = Read(ledger, (_, _, _, _) => slow.Task, first.NextCursor);
        var replay = Read(ledger, (_, _, _, _) => throw new InvalidOperationException(), first.NextCursor);
        var limited = await Assert.ThrowsAsync<TraceFailure>(() => Read(ledger, First));
        Assert.Equal(429, limited.Status);
        slow.SetResult(new SourceBatch([Row(2)], [], null));
        var result = await inFlight;
        Assert.Same(result, await replay);
        Assert.Equal(2, result.RetrievedCount);
    }

    [Theory]
    [InlineData(250, 8, 40)]
    [InlineData(1, 24, 120)]
    public async Task A05_pause_is_resumable_until_the_hard_budget(int size, int pause, int last)
    {
        var ledger = new TraceLedger(new Clock());
        TracePage? page = null;
        for (int i = 1; i <= last; i++)
        {
            var rows = Enumerable.Range((i - 1) * size + 1, size).Select(Row).ToArray();
            page = await Read(ledger, (_, _, _, _) => Task.FromResult(new SourceBatch(rows, [], Link(i))), page?.NextCursor);
            Assert.Equal(i * size, page.RetrievedCount);
            Assert.Equal(i % pause == 0 ? "partial" : "loading", page.RetrievalState);
            if (i % pause == 0) Assert.Contains("limit_reached", page.Warnings);
            if (i != last) Assert.NotNull(page.NextCursor);
        }
        Assert.Null(page!.NextCursor);
        Assert.Equal("unavailable", page.ExceptionState);
    }

    [Fact]
    public async Task Classifier_only_establishes_absence_after_its_complete_final_page()
    {
        var ledger = new TraceLedger(new Clock());
        var first = await Read(ledger, (_, _, _, _) =>
            Task.FromResult(new SourceBatch(Enumerable.Range(1, 250).Select(Row).ToArray(), [], Next)));
        var second = await Read(ledger, (_, _, _, _) => Task.FromResult(new SourceBatch([Row(251), Row(252)], [], null)), first.NextCursor);
        var ids = await Read(ledger, (_, _, _, _) => Task.FromResult(new SourceBatch([], [RowId(1)], Next)), second.NextCursor);
        Assert.True(Assert.Single(ids.ExceptionUpdates).HasException);
        Assert.Equal("pending", ids.ExceptionState);
        var classified = await Read(ledger, (_, _, _, _) => Task.FromResult(new SourceBatch([], [RowId(1)], null)), ids.NextCursor);
        Assert.Equal(250, classified.ExceptionUpdates.Length);
        Assert.All(classified.ExceptionUpdates, u => Assert.False(u.HasException));
        var finalized = await Read(ledger, (_, _, _, _) => throw new InvalidOperationException(), classified.NextCursor);
        Assert.False(Assert.Single(finalized.ExceptionUpdates).HasException);
        Assert.Equal("complete", finalized.ExceptionState);
        Assert.Null(finalized.NextCursor);
    }

    [Fact]
    public async Task A_looped_link_or_changed_duplicate_never_completes()
    {
        var ledger = new TraceLedger(new Clock());
        var first = await Read(ledger, First);
        var next = await Read(ledger, (_, _, _, _) => Task.FromResult(new SourceBatch(
            [Row(1) with { Message = "Delete" }], [], Next)), first.NextCursor);
        Assert.Empty(next.Rows);
        Assert.Equal(1, next.RetrievedCount);
        Assert.Equal("partial", next.RetrievalState);
        Assert.Contains("source_changed", next.Warnings);
        Assert.Null(next.NextCursor);
    }

    [Fact]
    public async Task Replay_expiring_during_permission_probe_is_denied()
    {
        var clock = new Clock();
        var ledger = new TraceLedger(clock);
        var first = await Read(ledger, First);
        await Read(ledger, First, first.NextCursor);
        var expired = await Assert.ThrowsAsync<TraceFailure>(() => ledger.ReadAsync(
            new TraceQuery.Continuation(first.NextCursor!), Generation, 1, First, default, _ =>
            {
                clock.Now = clock.Now.AddMinutes(11);
                return Task.CompletedTask;
            }));
        Assert.Equal(410, expired.Status);
    }

    [Fact]
    public async Task Absent_hit_is_pinned_until_an_authoritative_lookup_finishes()
    {
        var ledger = new TraceLedger(new Clock());
        var first = await Read(ledger, First);
        var partial = await ledger.ReadAsync(new TraceQuery.Expansion(first.ReadRef, RowId(1)), Generation, 2,
            (_, _, _, _) => Task.FromResult(new SourceBatch([Row(2)], [], Next)), default);
        Assert.Contains("pinned_hit", partial.Warnings);
        Assert.Equal(1, partial.RetrievedCount);
        var gone = await Assert.ThrowsAsync<TraceFailure>(() => ledger.ReadAsync(
            new TraceQuery.Continuation(partial.NextCursor!), Generation, 2,
            (_, _, _, _) => Task.FromResult(new SourceBatch([], [], null)), default));
        Assert.Equal(404, gone.Status);
        Assert.False(TracePlan.Expand(Row(1) with { CorrelationId = null }).Matches(Row(1)));
    }

    [Fact]
    public async Task Search_source_not_found_is_not_a_missing_selection()
    {
        var error = await Assert.ThrowsAsync<TraceFailure>(() => Read(new TraceLedger(new Clock()),
            (_, _, _, _) => throw new TraceFailure(404, "selection_unavailable")));
        Assert.Equal(502, error.Status);
    }
}
