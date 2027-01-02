using System.Collections.Immutable;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;

namespace Studio.Web;

internal sealed record ExceptionUpdate(Guid TraceLogId, bool? HasException);

internal sealed record TracePage(string Generation, int RequestRevision, string ReadRef, string ReadKind,
    DateTime ObservedAt, TraceRow[] Rows, ExceptionUpdate[] ExceptionUpdates, int RetrievedCount,
    string RetrievalState, string ExceptionState, string? NextCursor, string[] Warnings)
{
    public string CaptureCoverage => "unknown";
    public override string ToString() => nameof(TracePage);
}

internal delegate Task<SourceBatch> FetchPage(TracePlan plan, Uri? next, bool exceptionIds, CancellationToken token);

// One ledger belongs exclusively to a verified connection, which belongs to one
// server-side generation. Nothing in a request can select a different ledger.
internal sealed class TraceLedger(TimeProvider clock, IDataProtectionProvider? provider = null)
{
    private readonly IDataProtector links = (provider ?? new EphemeralDataProtectionProvider())
        .CreateProtector("Studio.TraceContinuation.v1", Handle());
    private const int MaxReads = 8;
    private const int BatchSize = 250;
    private const int SoftRows = 2000;
    private const int SoftPages = 24;
    private const int HardRows = 10_000;
    private const int HardPages = 120;
    private readonly SemaphoreSlim slots = new(2, 2);
    private readonly List<Chain> reads = [];
    private readonly Lock sync = new();

    private enum Stage { Summary, Exceptions, Finalize, End }

    private sealed record Snapshot
    {
        internal Stage Stage { get; init; }
        internal string? ProtectedNext { get; init; }
        internal int SourceCount { get; init; }
        internal int Pages { get; init; }
        internal ImmutableDictionary<Guid, TraceRow> Rows { get; init; } = ImmutableDictionary<Guid, TraceRow>.Empty;
        internal ImmutableHashSet<Guid> Present { get; init; } = [];
        internal ImmutableQueue<Guid> Remaining { get; init; } = ImmutableQueue<Guid>.Empty;
        internal bool Changed { get; init; }
        internal ImmutableHashSet<string> Links { get; init; } = [];
        public override string ToString() => nameof(Snapshot);
    }

    private sealed class Chain(TracePlan plan, string generation, int revision, Guid? hit, DateTimeOffset expires)
    {
        internal string Reference { get; } = Handle();
        internal TracePlan Plan { get; } = plan;
        internal TracePlan? LinkedTarget { get; init; }
        internal string Generation { get; } = generation;
        internal int Revision { get; } = revision;
        internal Guid? Hit { get; } = hit;
        internal DateTimeOffset Expires { get; } = expires;
        internal SemaphoreSlim Mutex { get; } = new(1, 1);
        internal Snapshot State { get; set; } = new();
        internal string? ReplayKey { get; set; }
        internal TracePage? Last { get; set; }
    }

    private static string Handle() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));

    // The immutable plan, projection stage, current opaque link and previous
    // response are all server-side. One replay slot covers a lost response.
    private Chain Resolve(TraceQuery query, string generation, int revision)
    {
        lock (sync)
        {
            var now = clock.GetUtcNow();
            reads.RemoveAll(c => c.Expires <= now);
            if (query is TraceQuery.Continuation page)
            {
                var chain = reads.FirstOrDefault(c => c.Generation == generation &&
                    (c.Last?.NextCursor == page.Cursor || c.ReplayKey == page.Cursor))
                    ?? throw new TraceFailure(410, "cursor_expired");
                if (chain.Revision != revision) throw new TraceFailure(409, "stale_revision");
                return chain;
            }

            if (query is TraceQuery.Expansion expand)
            {
                var search = reads.FirstOrDefault(c => c.Generation == generation && c.Hit is null &&
                    c.Reference == expand.SearchRef) ?? throw new TraceFailure(409, "stale_read");
                if (!search.State.Rows.TryGetValue(expand.HitId, out var hit))
                    throw new TraceFailure(404, "selection_unavailable");
                return new Chain(TracePlan.Expand(hit), generation, revision, hit.TraceLogId, now.AddMinutes(10))
                {
                    LinkedTarget = search.Plan.Query is TraceQuery.Link ? search.Plan : null
                };
            }
            return new Chain(TracePlan.Search(query), generation, revision, null, now.AddMinutes(10));
        }
    }

    // Only a row actually delivered by this investigation can be inspected.
    // Never put the field, even masked, into the page replay slot.
    internal async Task<DetailProjection> InspectAsync(string generation, string reference, Guid id,
        Func<TraceRow, CancellationToken, Task<DetailProjection>> fetch, CancellationToken token)
    {
        TraceRow Member()
        {
            lock (sync)
            {
                token.ThrowIfCancellationRequested();
                var chain = reads.FirstOrDefault(c => c.Generation == generation && c.Hit.HasValue &&
                    c.Reference == reference && c.Expires > clock.GetUtcNow())
                    ?? throw new TraceFailure(409, "stale_read");
                return chain.State.Rows.GetValueOrDefault(id) ?? throw new TraceFailure(404, "selection_unavailable");
            }
        }

        if (!await slots.WaitAsync(0, token)) throw new TraceFailure(429, "throttled", 1);
        try
        {
            var field = await fetch(Member(), token);
            // Expiry or eviction during I/O must also prevent release.
            Member();
            return field;
        }
        finally { slots.Release(); }
    }

    internal async Task<TracePage> ReadAsync(TraceQuery query, string generation, int revision,
        FetchPage fetch, CancellationToken token, Func<CancellationToken, Task>? validateLocal = null)
    {
        if (!await slots.WaitAsync(0, token)) throw new TraceFailure(429, "throttled", 1);
        try
        {
            var chain = Resolve(query, generation, revision);
            var key = (query as TraceQuery.Continuation)?.Cursor;
            await chain.Mutex.WaitAsync(token);
            try
            {
                bool replay = false;
                if (key is not null)
                {
                    lock (sync)
                    {
                        if (!reads.Contains(chain) || clock.GetUtcNow() >= chain.Expires)
                            throw new TraceFailure(410, "cursor_expired");
                        replay = key == chain.ReplayKey;
                        if (!replay && key != chain.Last?.NextCursor) throw new TraceFailure(410, "cursor_expired");
                    }
                }
                if ((replay || chain.State.Stage == Stage.Finalize) && validateLocal is not null)
                    await validateLocal(token);
                var (next, page) = replay ? (chain.State, chain.Last!) : await Advance(chain, fetch, token);
                lock (sync)
                {
                    token.ThrowIfCancellationRequested();
                    if (clock.GetUtcNow() >= chain.Expires || key is not null && !reads.Contains(chain))
                        throw new TraceFailure(410, "cursor_expired");
                    if (key is null)
                    {
                        // Opening several investigations should not evict their source search.
                        if (reads.Count >= MaxReads)
                            reads.Remove(reads.FirstOrDefault(c => c.Hit.HasValue) ?? reads[0]);
                        reads.Add(chain);
                    }
                    chain.State = next;
                    chain.ReplayKey = key;
                    chain.Last = page;
                    return page;
                }
            }
            finally { chain.Mutex.Release(); }
        }
        finally { slots.Release(); }
    }

    // An exact link can never yield multiple summary pages. Validate membership
    // before publishing a search reference or admitting any row to its ledger.
    private static void RequireLinkedTarget(TracePlan target, SourceBatch batch)
    {
        if (batch.Next is not null || batch.ExceptionIds.Length != 0 ||
            batch.Rows is not [var row] || !target.Matches(row))
            throw new TraceFailure(404, "selection_unavailable");
    }

    private async Task<(Snapshot, TracePage)> Advance(Chain chain, FetchPage fetch, CancellationToken token)
    {
        var before = chain.State;
        var state = before;
        var delivered = new List<TraceRow>();
        var changes = new List<ExceptionUpdate>();
        var warnings = new List<string>();
        var retrieval = "complete";
        var classification = "pending";

        if (state.Stage != Stage.Finalize)
        {
            bool ids = state.Stage == Stage.Exceptions;
            SourceBatch batch;
            try
            {
                // A saved search reference may outlive the linked execution. Before
                // expanding, confirm it still belongs to the requested correlation.
                // An isolated expansion is already a fresh, exact lookup.
                if (!ids && before.Pages == 0 && chain.LinkedTarget is { } target && chain.Plan.IsolatedId is null)
                    RequireLinkedTarget(target, await fetch(target, null, false, token));
                var continuation = state.ProtectedNext is null ? null :
                    new Uri(links.Unprotect(state.ProtectedNext), UriKind.Absolute);
                batch = await fetch(chain.Plan, continuation, ids, token);
                if (!ids && chain.Plan.Query is TraceQuery.Link) RequireLinkedTarget(chain.Plan, batch);
                if (!ids && chain.Plan.IsolatedId.HasValue && chain.LinkedTarget is { } isolated)
                    RequireLinkedTarget(isolated, batch);
            }
            catch (TraceFailure failure) when (failure.Status == 404 && !ids && chain.Hit is null &&
                chain.Plan.Query is not TraceQuery.Link)
            {
                throw new TraceFailure(502, "source_failure");
            }
            catch (TraceFailure failure) when (ids && failure.Status is 404 or 502 or 503 or 504)
            {
                // An unavailable secondary projection must not erase permitted summaries.
                return Finish(state with { Stage = Stage.End }, "complete",
                    state.Present.Count == 0 ? "unavailable" : "partial",
                    state.Changed ? ["source_changed", "classification_incomplete"] : ["classification_incomplete"]);
            }
            token.ThrowIfCancellationRequested();
            int count = ids ? batch.ExceptionIds.Length : batch.Rows.Length;
            if (count > BatchSize || (ids ? batch.Rows.Length : batch.ExceptionIds.Length) != 0)
                throw new TraceFailure(502, "source_failure");
            int total = state.SourceCount + count;
            int pages = state.Pages + 1;
            var raw = batch.Next?.OriginalString;
            var fingerprint = raw is null ? null : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));
            bool repeated = fingerprint is not null && state.Links.Contains(fingerprint);
            bool hard = total > HardRows || batch.Next is not null && (total >= HardRows || pages >= HardPages || repeated);
            bool pause = batch.Next is not null && (total / SoftRows > state.SourceCount / SoftRows || pages % SoftPages == 0);
            state = state with
            {
                SourceCount = total,
                Pages = pages,
                ProtectedNext = raw is null ? null : links.Protect(raw),
                Links = fingerprint is null ? state.Links : state.Links.Add(fingerprint)
            };
            int remaining = Math.Max(0, HardRows - before.SourceCount);
            if (!ids)
            {
                foreach (var source in batch.Rows.Take(remaining))
                {
                    var row = source with { HasException = chain.Plan.ExceptionMatch };
                    if (!chain.Plan.Matches(row))
                        throw chain.LinkedTarget is null ? new TraceFailure(502, "source_failure")
                            : new TraceFailure(404, "selection_unavailable");
                    if (state.Rows.TryGetValue(row.TraceLogId, out var prior))
                    {
                        if (prior != row) state = state with { Changed = true };
                        continue;
                    }
                    state = state with { Rows = state.Rows.Add(row.TraceLogId, row) };
                    delivered.Add(row);
                }
                if (chain.Hit is Guid hit && !state.Rows.ContainsKey(hit))
                {
                    if (hard && chain.LinkedTarget is not null) throw new TraceFailure(404, "selection_unavailable");
                    warnings.Add("pinned_hit");
                }
                if (state.Changed) warnings.Add("source_changed");
                if (hard || pause) warnings.Add("limit_reached");
                if (repeated && !state.Changed) warnings.Add("source_changed");
                if (hard)
                    return Finish(state with { Stage = Stage.End }, "partial",
                        chain.Plan.ExceptionMatch.HasValue ? "complete" : "unavailable", warnings);
                if (batch.Next is not null) return Finish(state, pause ? "partial" : "loading",
                    chain.Plan.ExceptionMatch.HasValue ? "complete" : "pending", warnings);
                if (chain.Hit.HasValue && !state.Rows.ContainsKey(chain.Hit.Value))
                    throw new TraceFailure(404, "selection_unavailable");
                if (state.Rows.Count == 0) return Finish(state with { Stage = Stage.End }, "empty", "complete", []);
                if (state.Changed)
                    return Finish(state with { Stage = Stage.End }, "partial",
                        chain.Plan.ExceptionMatch.HasValue ? "complete" : "unavailable", warnings);
                if (chain.Plan.ExceptionMatch.HasValue)
                    return Finish(state with { Stage = Stage.End }, "complete", "complete", warnings);
                state = state with { Stage = Stage.Exceptions, Pages = 0, SourceCount = 0, Links = [] };
            }
            else
            {
                foreach (var id in batch.ExceptionIds.Take(remaining))
                {
                    if (!state.Rows.ContainsKey(id)) { state = state with { Changed = true }; continue; }
                    if (state.Present.Contains(id)) continue;
                    state = state with { Present = state.Present.Add(id) };
                    changes.Add(new(id, true));
                }
                if (state.Changed || repeated) warnings.Add("source_changed");
                if (hard || pause) warnings.Add("limit_reached");
                if (hard || state.Changed && batch.Next is null)
                {
                    warnings.Add("classification_incomplete");
                    return Finish(state with { Stage = Stage.End }, "complete", "partial", warnings);
                }
                if (batch.Next is null)
                {
                    var unmatched = state.Rows.Keys.Where(id => !state.Present.Contains(id)).Order();
                    state = state with { Stage = Stage.Finalize, Remaining = ImmutableQueue.CreateRange(unmatched) };
                }
                else if (pause) classification = "partial";
            }
        }

        if (state.Stage == Stage.Finalize)
        {
            var remaining = state.Remaining;
            while (changes.Count < BatchSize && !remaining.IsEmpty)
            {
                remaining = remaining.Dequeue(out var id);
                changes.Add(new(id, false));
            }
            state = state with { Remaining = remaining, Stage = remaining.IsEmpty ? Stage.End : Stage.Finalize };
            if (remaining.IsEmpty) classification = "complete";
        }
        return Finish(state, retrieval, classification, warnings);

        (Snapshot, TracePage) Finish(Snapshot updated, string summaryStatus, string exceptionStatus, List<string> flags) =>
            (updated, new TracePage(chain.Generation, chain.Revision, chain.Reference,
                chain.Hit.HasValue ? "investigation" : "search", clock.GetUtcNow().UtcDateTime,
                [.. delivered], [.. changes], updated.Rows.Count, summaryStatus, exceptionStatus,
                updated.Stage == Stage.End ? null : Handle(), [.. flags]));
    }
}
