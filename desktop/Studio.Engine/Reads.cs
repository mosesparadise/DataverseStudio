using Studio.Catalog;
using Studio.Identity;
using static Studio.Web.DesktopSession;

namespace Studio.Web;

// One retry window per verified connection. Concurrent shorter throttles must
// never replace a longer server delay. Use elapsed time even if UTC changes.
internal sealed class RetryWindow(TimeProvider clock)
{
    private readonly long start = clock.GetTimestamp();
    private long end;
    private long Now => clock.GetElapsedTime(start).Ticks;
    public int Remaining => (int)Math.Ceiling(Math.Max(0L, Interlocked.Read(ref end) - Now) /
        (double)TimeSpan.TicksPerSecond);

    public int Hold(int seconds)
    {
        var candidate = Now + TimeSpan.FromSeconds(seconds).Ticks;
        long previous;
        do
        {
            previous = Interlocked.Read(ref end);
            if (previous >= candidate) break;
        } while (Interlocked.CompareExchange(ref end, candidate, previous) != previous);
        return Math.Max(seconds, Remaining);
    }
}

internal sealed class ActiveConnection(ConnectionTarget target, VerifiedOrganization verified,
    AccessGrant? grant, Sample? sample, Func<TracePermit> authorize, TimeProvider clock)
{
    // Cap permissions at activation. A change can revoke this connection, never elevate it.
    private readonly TracePermit permit = Admit(authorize());
    private static TracePermit Admit(TracePermit value) => value.Access is TraceAccess.Masked or TraceAccess.Summary
        ? value : throw new VerificationException("trace_access_denied");

    public bool Masked => permit.Access == TraceAccess.Masked;
    public void RequireAccess()
    {
        var latest = Admit(authorize());
        if (latest.End < permit.End || (Masked && latest.Access != TraceAccess.Masked))
            throw new VerificationException("trace_access_denied");
    }

    public ConnectionTarget Target => target;
    public VerifiedOrganization Verified => verified;
    public string Label => grant?.Account.Label ?? "Sample user";
    public DateTimeOffset GrantExpiry => grant != null && grant.ExpiresAt < permit.End ? grant.ExpiresAt : permit.End;
    public SavedViews.Owner Owner => new(target.TenantId, verified.OrganizationId, target.Profile.ProfileKey,
        grant?.Account.ObjectId ?? Guid.Empty, verified.UserId);
    public TraceLedger Ledger { get; } = new(clock);
    public RetryWindow Retry { get; } = new(clock);

    public static ActiveConnection Example(ConnectionTarget target, TimeProvider clock) => new(target,
        new VerifiedOrganization(target.OrganizationId, Guid.Empty, "all", clock.GetUtcNow()),
        null, new Sample(target.Profile.ProfileKey), () => new(TraceAccess.Masked, DateTimeOffset.MaxValue), clock);

    public Task Probe(HttpClient client, CancellationToken token)
    {
        RequireAccess();
        return sample != null ? Task.CompletedTask : new DataverseVerifier(client).ProbeAsync(target, grant!.AccessToken, token);
    }

    public Task<SourceBatch> Fetch(HttpClient client, TracePlan plan, Uri? next, bool ids, CancellationToken token)
    {
        RequireAccess();
        return sample != null ? sample.Fetch(plan, next, ids, token) :
            new TraceTransport(client) { BeforeSend = RequireAccess }.FetchAsync(target.Origin, next ?? plan.Address(target.Origin, ids),
                ids, grant!.AccessToken, token);
    }

    public Task<DetailProjection> Inspect(HttpClient client, TraceRow row, string field, CancellationToken token)
    {
        RequireAccess();
        if (!Masked) throw new TraceFailure(403, "capability_denied");
        return sample != null ? Task.FromResult(sample.Inspect(row, field)) :
            new DetailTransport(client) { BeforeSend = RequireAccess }.FetchAsync(target.Origin, row, field, grant!.AccessToken, token);
    }
}

public static partial class StudioHost
{
    internal static async Task<IResult> ReadDesktop(HttpContext ctx, Scope scope, ActiveConnection active,
        HttpClient client, SavedViews views, CancellationToken token)
    {
        var req = ctx.Request;
        var route = req.Path.Value!;
        if (active.Retry.Remaining is var remaining && remaining > 0) return Throttled(ctx, remaining);
        if (route == "/api/v1/views")
        {
            var command = await ReadViewCommand(req);
            await active.Probe(client, token);
            return views.Apply(active.Owner, command, Program.RandomId, Error, token);
        }
        if (!int.TryParse(req.Headers["X-Request-Revision"].ToString(), out var revision) || revision < 1)
            return Error(400, "missing_revision");
        if (route == "/api/v1/details")
        {
            var details = await ReadDetail(req);
            if (details is null) return Error(403, "capability_denied");
            try
            {
                var projection = await active.Ledger.InspectAsync(scope.Generation, details.InvestigationRef,
                    details.TraceLogId, (row, cancel) => active.Inspect(client, row, details.Field, cancel), token);
                return Results.Json(new
                {
                    scope.Generation, requestRevision = revision, details.InvestigationRef, details.TraceLogId,
                    details.Field, projection.Value, projection.ConstructorStart, projection.ConstructorDurationMs,
                    diagnosticRef = Program.RandomId()
                });
            }
            catch (TraceFailure e) when (e.Status == 403)
            {
                // Distinguish a denied field from revocation of the entire connection.
                await active.Probe(client, token);
                return Error(403, "capability_denied");
            }
        }
        var query = await ReadTraceQuery(req, route);
        if (query is TraceQuery.Link link && (link.ProfileKey != active.Target.Profile.ProfileKey ||
            link.OrganizationId != active.Verified.OrganizationId))
            return Error(404, "selection_unavailable");
        var page = await active.Ledger.ReadAsync(query, scope.Generation, revision,
            (plan, next, ids, cancel) => active.Fetch(client, plan, next, ids, cancel),
            token, cancel => active.Probe(client, cancel));
        return Results.Json(page);
    }
}
