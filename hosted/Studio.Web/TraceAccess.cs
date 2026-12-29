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

        var detail = route == "/api/v1/details";
        if (detail && !access.InspectMaskedText) return Fault(403, "capability_denied");
        var revision = request.Headers["X-Request-Revision"].ToString();
        if (revision.Length == 0) return Fault(400, "missing_revision");
        if (!int.TryParse(revision, NumberStyles.None, CultureInfo.InvariantCulture, out var number) || number <= 0)
            return Fault(400, "invalid_request");

        if (detail)
        {
            if (!await MaskedRequestOnly(request)) return Fault(403, "capability_denied");
            // No investigation references are issued before T09–T10. Reject unknown
            // membership before fetching a protected field, even for a masked reader.
            return Fault(409, "stale_read");
        }

        try
        {
            var query = await ReadTraceQuery(request, route);
            if (query is TraceQuery.ById or TraceQuery.ByTime) _ = TracePlan.Search(query);
        }
        catch (QueryException failure) { return Fault(400, failure.Code); }

        if (await RecheckAccess(ctx, deployment, user, active) is { } denied) return denied;
        // A privilege probe is never a summary result. T09–T10 supply authorized
        // queries and pagination only after G1. Do not report an empty investigation.
        return Fault(503, "service_unavailable");
    }

    private static async Task<bool> MaskedRequestOnly(HttpRequest request)
    {
        if (!request.HasJsonContentType() || request.ContentLength is > 1024) return false;
        var bytes = new byte[1025];
        var count = await request.Body.ReadAtLeastAsync(bytes, bytes.Length, false, request.HttpContext.RequestAborted);
        if (count > 1024) return false;
        try
        {
            using var json = JsonDocument.Parse(bytes.AsMemory(0, count),
                new JsonDocumentOptions { MaxDepth = 2, AllowDuplicateProperties = false });
            var body = json.RootElement;
            return body.ValueKind == JsonValueKind.Object && body.EnumerateObject().Count() == 3 &&
                body.TryGetProperty("field", out var field) && field.ValueKind == JsonValueKind.String &&
                field.GetString() is "messageBlock" or "exceptionDetails" &&
                body.TryGetProperty("traceLogId", out var id) && id.ValueKind == JsonValueKind.String &&
                id.TryGetGuid(out var row) && row != Guid.Empty &&
                body.TryGetProperty("investigationRef", out var reference) && reference.ValueKind == JsonValueKind.String &&
                OpaqueHandle().IsMatch(reference.GetString()!);
        }
        catch (JsonException) { return false; }
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"\A[A-Za-z0-9_-]{16,256}\z")]
    private static partial System.Text.RegularExpressions.Regex OpaqueHandle();
}
