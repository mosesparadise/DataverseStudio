using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Studio.Catalog;

namespace Studio.Web;

public static partial class StudioHost
{
    private static TracePermissions Permissions(Operator user, Deployment deployment)
    {
        if (user.State.Active is not { } active || user.Id != active.OperatorId ||
            active.Organization.OrganizationId != active.Target.OrganizationId ||
            active.Organization.UserId == Guid.Empty ||
            deployment.Catalog.Resolve(user.Principal, active.Target.Profile.ProfileKey) != active.Target)
            return new(false, false);
        return deployment.Catalog.PermissionsFor(user.Principal, active.Target.Profile.ProfileKey);
    }

    // Invalidate the exact registry entry. A delayed response must never expire a
    // replacement cookie already issued to the same browser by another request.
    private static IResult RevokeAccess(HttpContext ctx, Operator user, bool expired = false)
    {
        if (!Registry(ctx).Revoke(user.Generation)) return StaleAccess(ctx);
        return expired ? Fault(401, "session_expired") : Fault(403, "trace_access_revoked");
    }

    private static IResult StaleAccess(HttpContext ctx) => HttpMethods.IsGet(ctx.Request.Method)
        ? Fault(401, "session_expired") : Fault(409, "stale_generation");

    private static async Task<IResult?> RecheckAccess(HttpContext ctx, Deployment deployment,
        Operator user, ConnectedScope active)
    {
        // Parsing a streamed body may outlive the authenticated generation.
        if (user.ExpiresAt <= DateTimeOffset.UtcNow || Registry(ctx).Get(user.Generation) != user.State)
            return Fault(401, "session_expired");
        var lifetime = user.State.Lifetime.Token;
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, lifetime);
        try
        {
            var verifier = ctx.RequestServices.GetRequiredService<DataverseVerifier>();
            var keys = ctx.RequestServices.GetRequiredService<IDataProtectionProvider>();
            await verifier.ProbeAsync(active.Target, active.OpenToken(keys), linked.Token);
        }
        catch (OperationCanceledException) when (lifetime.IsCancellationRequested)
        {
            return StaleAccess(ctx);
        }
        catch (VerificationException failure)
        {
            return failure.Code switch
            {
                "trace_access_denied" => RevokeAccess(ctx, user),
                "authentication_required" => RevokeAccess(ctx, user, expired: true),
                _ => Fault(503, "service_unavailable")
            };
        }

        if (user.ExpiresAt <= DateTimeOffset.UtcNow || Registry(ctx).Get(user.Generation) != user.State)
            return Fault(401, "session_expired");
        return Permissions(user, deployment).Investigate ? null : RevokeAccess(ctx, user);
    }

    private static async Task<IResult> AuthorizeTraceRequest(HttpContext ctx, Deployment deployment, string route)
    {
        var user = await OperatorFor(ctx, deployment);
        if (user is null) return Fault(401, "authentication_required");
        var request = ctx.Request;
        if (CheckPost(request, deployment, user) is { } error) return error;
        if (user.State.Active is not { } active) return Fault(403, "capability_denied");
        var access = Permissions(user, deployment);
        if (!access.Investigate) return RevokeAccess(ctx, user);

        if (route == "/api/v1/resolve" && !deployment.EnableTraceLinks) return Fault(403, "capability_denied");
        var detail = route == "/api/v1/details";
        if (detail && !access.InspectMaskedText) return Fault(403, "capability_denied");
        var revision = request.Headers["X-Request-Revision"].ToString();
        if (revision.Length == 0) return Fault(400, "missing_revision");
        if (!int.TryParse(revision, NumberStyles.None, CultureInfo.InvariantCulture, out var number) || number <= 0)
            return Fault(400, "invalid_request");

        DetailRequest? inspection = null;
        TraceQuery? query = null;
        if (detail)
        {
            inspection = await ReadDetail(request);
            if (inspection is null) return Fault(403, "capability_denied");
            // Disabled deployments cannot have valid investigations.
            if (!deployment.EnableTraceReads) return Fault(409, "stale_read");
        }
        else
        {
            try { query = await ReadTraceQuery(request, route); }
            catch (QueryException failure) { return Fault(400, failure.Code); }

            if (query is TraceQuery.Link link)
            {
                // Link identifiers constrain the request. Only the recipient's current
                // verified connection determines destination, token and permissions.
                if (!ValidAlias().IsMatch(link.ProfileKey)) return Fault(400, "invalid_request");
                if (link.ProfileKey != active.Target.Profile.ProfileKey ||
                    link.OrganizationId != active.Organization.OrganizationId)
                    return Fault(404, "selection_unavailable");
            }

            if (!deployment.EnableSavedViews && query is TraceQuery.ByTime byTime &&
                (byTime.Predicates.StepId is not null || byTime.Predicates.MaxDepth is not null))
                return Fault(400, "invalid_request");

            if (!deployment.EnableTraceReads)
            {
                if (await RecheckAccess(ctx, deployment, user, active) is { } denied) return denied;
                return Fault(503, "service_unavailable");
            }
        }

        var lifetime = user.State.Lifetime.Token;
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, lifetime);
        var remaining = user.ExpiresAt - DateTimeOffset.UtcNow;
        if (remaining <= TimeSpan.Zero) return Fault(401, "session_expired");
        budget.CancelAfter(remaining < TimeSpan.FromSeconds(45) ? remaining : TimeSpan.FromSeconds(45));

        bool Current() => user.ExpiresAt > DateTimeOffset.UtcNow && Registry(ctx).Get(user.Generation) == user.State;
        var keys = ctx.RequestServices.GetRequiredService<IDataProtectionProvider>();
        async Task VerifyCached(CancellationToken cancellation)
        {
            cancellation.ThrowIfCancellationRequested();
            if (!Current()) throw new TraceFailure(401, "session_expired");
            try
            {
                var verifier = ctx.RequestServices.GetRequiredService<DataverseVerifier>();
                await verifier.ProbeAsync(active.Target, active.OpenToken(keys), cancellation);
            }
            catch (VerificationException failure)
            {
                throw failure.Code switch
                {
                    "trace_access_denied" => new TraceFailure(403, "trace_access_revoked"),
                    "authentication_required" => new TraceFailure(401, "session_expired"),
                    _ => new TraceFailure(503, "service_unavailable")
                };
            }
        }

        async Task<SourceBatch> Fetch(TracePlan plan, Uri? next, bool ids, CancellationToken cancellation)
        {
            cancellation.ThrowIfCancellationRequested();
            if (!Current()) throw new TraceFailure(401, "session_expired");
            var source = ctx.RequestServices.GetRequiredService<ITraceTransport>();
            return await source.FetchAsync(active.Target.Origin, next ?? plan.Address(active.Target.Origin, ids),
                ids, active.OpenToken(keys), cancellation);
        }

        try
        {
            if (!Current()) return Fault(401, "session_expired");
            object response;
            if (inspection is { } selected)
            {
                var transport = ctx.RequestServices.GetRequiredService<IDetailTransport>();
                var projection = await active.Reads.InspectAsync(user.Generation, selected.InvestigationRef,
                    selected.TraceLogId, (row, token) => transport.FetchAsync(active.Target.Origin, row,
                        selected.Field, active.OpenToken(keys), token), budget.Token);
                response = new
                {
                    user.Generation,
                    requestRevision = number,
                    selected.InvestigationRef,
                    selected.TraceLogId,
                    selected.Field,
                    projection.Value,
                    projection.ConstructorStart,
                    projection.ConstructorDurationMs,
                    diagnosticRef = NewHandle()
                };
            }
            else response = await active.Reads.ReadAsync(query!, user.Generation, number, Fetch, budget.Token, VerifyCached);

            budget.Token.ThrowIfCancellationRequested();
            if (!Current()) return Fault(401, "session_expired");
            var current = Permissions(user, deployment);
            if (!current.Investigate) return RevokeAccess(ctx, user);
            if (detail && !current.InspectMaskedText) return Fault(403, "capability_denied");
            return Results.Json(response);
        }
        catch (OperationCanceledException) when (!ctx.RequestAborted.IsCancellationRequested)
        {
            if (user.ExpiresAt <= DateTimeOffset.UtcNow) return Fault(401, "session_expired");
            return lifetime.IsCancellationRequested ? StaleAccess(ctx) : Fault(504, "read_timeout");
        }
        catch (TraceFailure failure)
        {
            if (failure.Status == 401) return RevokeAccess(ctx, user, expired: true);
            if (failure.Status == 403 && detail)
            {
                // A field denial alone does not establish loss of summary access.
                return await RecheckAccess(ctx, deployment, user, active) ?? Fault(403, "capability_denied");
            }
            if (failure.Status == 403) return RevokeAccess(ctx, user);
            if (failure.Status == 429)
            {
                var seconds = Math.Max(1, failure.RetryAfterSeconds ?? 1);
                active.DeferProbes(DateTimeOffset.UtcNow.AddSeconds(seconds));
                ctx.Response.Headers.RetryAfter = seconds.ToString(CultureInfo.InvariantCulture);
                return Results.Json(new FaultReply("throttled", NewHandle(), seconds),
                    statusCode: 429);
            }
            return Fault(failure.Status, failure.Code);
        }
    }

    private sealed record DetailRequest(string InvestigationRef, Guid TraceLogId, string Field);

    private static async Task<DetailRequest?> ReadDetail(HttpRequest request)
    {
        if (!request.HasJsonContentType() || request.ContentLength is > 1024) return null;
        var bytes = new byte[1025];
        var count = await request.Body.ReadAtLeastAsync(bytes, bytes.Length, false, request.HttpContext.RequestAborted);
        if (count > 1024) return null;
        try
        {
            using var json = JsonDocument.Parse(bytes.AsMemory(0, count),
                new JsonDocumentOptions { MaxDepth = 2, AllowDuplicateProperties = false });
            var body = json.RootElement;
            if (body.ValueKind == JsonValueKind.Object && body.EnumerateObject().Count() == 3 &&
                body.TryGetProperty("field", out var field) && field.ValueKind == JsonValueKind.String &&
                field.GetString() is "messageBlock" or "exceptionDetails" &&
                body.TryGetProperty("traceLogId", out var id) && id.ValueKind == JsonValueKind.String &&
                id.TryGetGuid(out var row) && row != Guid.Empty &&
                body.TryGetProperty("investigationRef", out var reference) && reference.ValueKind == JsonValueKind.String &&
                OpaqueHandle().IsMatch(reference.GetString()!))
                return new DetailRequest(reference.GetString()!, row, field.GetString()!);
            return null;
        }
        catch (JsonException) { return null; }
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"\A[A-Za-z0-9_-]{16,256}\z")]
    private static partial System.Text.RegularExpressions.Regex OpaqueHandle();
}
