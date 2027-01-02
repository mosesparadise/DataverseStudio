using Studio.Web;
using Xunit;

namespace Studio.Engine.Tests;

public sealed partial class SessionTests
{
    [Fact]
    public void A_shorter_concurrent_limit_cannot_shorten_a_server_deadline()
    {
        var retry = new RetryWindow(clock);
        Assert.Equal(120, retry.Hold(120));
        clock.Advance(TimeSpan.FromSeconds(15));
        Assert.Equal(105, retry.Hold(1));
        clock.Advance(TimeSpan.FromSeconds(105));
        Assert.Equal(0, retry.Remaining);
        Assert.Equal(int.MaxValue, retry.Hold(int.MaxValue));
    }

    [Fact]
    public async Task Throttling_retains_remaining_delay_and_the_original_retry_deadline()
    {
        await Send("start", Manual, 204);
        await Send("session");
        wire.Hold = 120;
        async Task<int> Early() => (await Send("searches", Search, 429)).GetProperty("retryAfterSeconds").GetInt32();
        Assert.Equal(120, await Early());
        wire.Hold = null;
        var reads = wire.Reads.Count;
        clock.Advance(TimeSpan.FromMilliseconds(119100));
        Assert.Equal(1, await Early());
        Assert.Equal(reads, wire.Reads.Count);
        clock.Advance(TimeSpan.FromMilliseconds(900));
        await Send("searches", Search);
        Assert.Equal(reads + 1, wire.Reads.Count);
    }

    [Fact]
    public async Task Ten_minute_cursor_expiry_requires_restart_without_another_source_read()
    {
        await Send("start", Manual, 204);
        await Send("session");
        var first = await Send("searches", Search);
        var count = wire.Reads.Count;
        clock.Advance(TimeSpan.FromMinutes(10));
        var fault = await Send("pages", new { cursor = first.GetProperty("nextCursor") }, 410);
        Assert.Equal("cursor_expired", fault.GetProperty("code").GetString());
        Assert.Equal(count, wire.Reads.Count);
        var restarted = await Send("searches", Search);
        Assert.NotEqual(first.GetProperty("readRef").ToString(), restarted.GetProperty("readRef").ToString());
    }
}

public sealed class Phase9RecoveryTests
{
    private static readonly Guid A = Guid.Parse("aaaaaaaa-2222-4333-8444-555555555555");
    private static readonly Guid B = Guid.Parse("bbbbbbbb-2222-4333-8444-555555555555");
    private static readonly Uri Next = new("https://fictional.invalid/page-2");
    private static readonly DateTimeOffset Start = DateTimeOffset.Parse("2026-01-02T00:00:00Z");
    private static TraceQuery Window(string? exception = null) =>
        new TraceQuery.ByTime(Start, Start.AddHours(1), new TracePredicates(ExceptionPresence: exception));
    private static TraceRow Row(Guid id) => new(id, null, null, "2026-01-02T00:30:00Z", 1,
        "synchronous", "plugin", "Synthetic", null, "Create", null, null, null, null);
    private readonly TraceLedger ledger = new(TimeProvider.System);
    private Task<TracePage> Page(TraceQuery query, FetchPage fetch, CancellationToken token = default) =>
        ledger.ReadAsync(query, "scope", 1, fetch, token);
    private static TraceQuery More(TracePage page) => new TraceQuery.Continuation(Assert.IsType<string>(page.NextCursor));

    [Fact]
    public async Task Cancelled_page_can_resume_and_lost_acknowledgement_can_replay_once_without_io()
    {
        var first = await Page(Window(), (_, _, _, _) => Task.FromResult(new SourceBatch([Row(A)], [], Next)));
        using var stop = new CancellationTokenSource();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var pending = Page(More(first), async (_, next, _, token) =>
        {
            Assert.Equal(Next, next);
            entered.SetResult();
            await Task.Delay(Timeout.InfiniteTimeSpan, token);
            throw new InvalidOperationException();
        }, stop.Token);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(3));
        stop.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);
        var second = await Page(More(first), (_, next, ids, _) =>
        {
            Assert.False(ids);
            Assert.Equal(Next, next);
            return Task.FromResult(new SourceBatch([Row(A), Row(B)], [], null));
        });
        Assert.Equal(B, Assert.Single(second.Rows).TraceLogId);
        Assert.Equal(2, second.RetrievedCount);
        Assert.Same(second, await Page(More(first), (_, _, _, _) => throw new InvalidOperationException()));
        var end = await Page(More(second), (_, _, ids, _) =>
        {
            Assert.True(ids);
            return Task.FromResult(new SourceBatch([], [B], null));
        });
        Assert.Null(end.NextCursor);
        Assert.Equal(2, end.ExceptionUpdates.Length);
        var expired = await Assert.ThrowsAsync<TraceFailure>(() =>
            Page(More(first), (_, _, _, _) => throw new InvalidOperationException()));
        Assert.Equal(410, expired.Status);
    }

    [Fact]
    public async Task Changed_filtered_page_keeps_explicit_absences_and_new_identifiers()
    {
        var first = await Page(Window("absent"), (_, _, _, _) => Task.FromResult(new SourceBatch([Row(A)], [], Next)));
        var last = await Page(More(first), (_, _, _, _) => Task.FromResult(
            new SourceBatch([Row(A) with { Depth = 2 }, Row(B)], [], null)));
        Assert.Equal("partial", last.RetrievalState);
        Assert.Contains("source_changed", last.Warnings);
        Assert.Equal("complete", last.ExceptionState);
        Assert.False(Assert.Single(last.Rows).HasException);
        Assert.Equal(B, last.Rows[0].TraceLogId);
    }

    [Fact]
    public async Task Failed_classification_retains_prior_source_drift_and_unknowns()
    {
        var first = await Page(Window(), (_, _, _, _) => Task.FromResult(new SourceBatch([Row(A)], [], null)));
        var changed = await Page(More(first), (_, _, _, _) => Task.FromResult(new SourceBatch([], [B], Next)));
        var last = await Page(More(changed), (_, _, _, _) => throw new TraceFailure(503, "source_failure"));
        Assert.Contains("source_changed", last.Warnings);
        Assert.Contains("classification_incomplete", last.Warnings);
        Assert.Equal("unavailable", last.ExceptionState);
        Assert.Empty(last.ExceptionUpdates);
    }
}
