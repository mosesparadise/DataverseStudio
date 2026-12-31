using Studio.Catalog;
using Studio.Identity;
using static Studio.Web.DesktopSession;

namespace Studio.Web;

internal sealed class ActiveConnection(ConnectionTarget target, VerifiedOrganization verified,
    AccessGrant? grant, Sample? sample)
{
    public ConnectionTarget Target => target;
    public VerifiedOrganization Verified => verified;
    public string Label => grant?.Account.Label ?? "Sample user";
    public DateTimeOffset End { get; } = Deadline(grant);
    private static DateTimeOffset Deadline(AccessGrant? credentials)
    {
        var limit = DateTimeOffset.UtcNow.AddHours(1);
        return credentials != null && credentials.ExpiresAt < limit ? credentials.ExpiresAt : limit;
    }
    public SavedViews.Owner Owner => new(target.TenantId, verified.OrganizationId, target.Profile.ProfileKey,
        grant?.Account.ObjectId ?? Guid.Empty, verified.UserId);
    public TraceLedger Ledger { get; } = new(TimeProvider.System);
    private long deferredUntil;
    public bool CanProbe => Environment.TickCount64 >= Interlocked.Read(ref deferredUntil);
    public void Defer(int seconds) => Interlocked.Exchange(ref deferredUntil, Environment.TickCount64 + seconds * 1000L);

    public static ActiveConnection Example(ConnectionTarget target) => new(target,
        new VerifiedOrganization(target.OrganizationId, Guid.Empty, "all", DateTimeOffset.UtcNow),
        null, new Sample(target.Profile.ProfileKey));

    public Task Probe(HttpClient client, CancellationToken token) => sample != null ? Task.CompletedTask :
        new DataverseVerifier(client).ProbeAsync(target, grant!.AccessToken, token);

    public Task<SourceBatch> Fetch(HttpClient client, TracePlan plan, Uri? next, bool ids, CancellationToken token) =>
        sample != null ? sample.Fetch(plan, next, ids, token) :
        new TraceTransport(client).FetchAsync(target.Origin, next ?? plan.Address(target.Origin, ids),
            ids, grant!.AccessToken, token);

    public Task<DetailProjection> Inspect(HttpClient client, TraceRow row, string field, CancellationToken token) =>
        sample != null ? Task.FromResult(sample.Inspect(row, field)) :
        new DetailTransport(client).FetchAsync(target.Origin, row, field, grant!.AccessToken, token);
}

public static partial class StudioHost
{
    internal static async Task<IResult> ReadDesktop(HttpContext ctx, Scope scope, ActiveConnection active,
        HttpClient client, SavedViews views, CancellationToken token)
    {
        var req = ctx.Request;
        var route = req.Path.Value!;
        if (!active.CanProbe) return Error(503, "service_unavailable");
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
