using Microsoft.AspNetCore.DataProtection;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.Identity.Client;
using Studio.Catalog;

namespace Studio.Web;

public static partial class StudioHost
{
    private const string Attempt = "studio.connect";
    private static readonly object NextSession = new();
    private static readonly object Exchange = new();
    private static readonly object CallbackFailure = new();

    private sealed record Operator(ClaimsPrincipal Principal, Guid Id, string Label, string Generation,
        string Csrf, DateTimeOffset ExpiresAt, SessionState State);
    private sealed record ExchangeResult(string Generation, ConnectionTarget Target, DelegatedGrant Grant);

    private static OperatorSessions Registry(HttpContext ctx) => ctx.RequestServices.GetRequiredService<OperatorSessions>();

    private static async Task<Operator?> OperatorFor(HttpContext ctx, Deployment deployment)
    {
        var ticket = await ctx.AuthenticateAsync(Cookie);
        if (!ticket.Succeeded || ticket.Principal?.Identities.ToArray() is not [{ IsAuthenticated: true } identity] ||
            !SingleId(identity, "tid", out var tenant) || tenant != deployment.TenantId ||
            !SingleId(identity, "oid", out var id) ||
            ticket.Properties?.ExpiresUtc is not { } expires || expires <= DateTimeOffset.UtcNow ||
            !ticket.Properties.Items.TryGetValue("generation", out var generation) || string.IsNullOrEmpty(generation) ||
            !ticket.Properties.Items.TryGetValue("csrf", out var csrf) || string.IsNullOrEmpty(csrf) ||
            Registry(ctx).Get(generation) is not { } state)
            return null;

        var name = identity.FindFirst("name")?.Value;
        return new Operator(ticket.Principal, id, string.IsNullOrWhiteSpace(name) || name.Length > 320
            ? "Studio operator" : name, generation, csrf, expires, state);
    }

    private static async Task<IResult> ReadSession(HttpContext ctx, Deployment deployment)
    {
        var user = await OperatorFor(ctx, deployment);
        if (user is null) return Fault(401, "authentication_required");
        // A new page bootstraps without a generation. A refreshing tab must never
        // receive the new operator's identity or CSRF token under its old generation.
        if (ctx.Request.Headers.TryGetValue("X-Studio-Generation", out var expected) &&
            expected.ToString() != user.Generation)
            return Fault(401, "session_expired");
        var active = user.State.Active;
        var access = Permissions(user, deployment);
        if (active is not null)
        {
            if (!access.Investigate) return RevokeAccess(ctx, user);
            // Foreground checks revalidate the delegated privilege. Cold bootstrap only
            // supplies workspace metadata. A trace read has its own independent checks.
            if (ctx.Request.Headers.ContainsKey("X-Studio-Generation") && active.CanProbe(DateTimeOffset.UtcNow) &&
                await RecheckAccess(ctx, deployment, user, active) is { } error)
                return error;
        }

        var profiles = deployment.Catalog.VisibleTo(user.Principal);
        if (Registry(ctx).Get(user.Generation) is null) return Fault(401, "session_expired");
        ctx.Response.Headers["X-CSRF-Token"] = user.Csrf;
        if (!deployment.EnableTraceReads) ctx.Response.Headers["X-Studio-Trace-Reads"] = "disabled";
        else if (active is not null && deployment.Features().Any())
            ctx.Response.Headers["X-Studio-Features"] = string.Join(',', deployment.Features());
        return Results.Json(new
        {
            operatorLabel = user.Label,
            profiles,
            activeScope = active is null ? null : new
            {
                active.Target.Profile.ProfileKey,
                active.Organization.OrganizationId,
                accountLabel = user.Label,
                active.Organization.LoggingSetting,
                settingObservedAt = active.Organization.SettingObservedAt?.UtcDateTime,
                captureCoverage = "unknown"
            },
            capabilities = new
            {
                investigate = access.Investigate,
                inspectMaskedText = access.InspectMaskedText,
                revealOriginal = false,
                readRegistration = false,
                exportDiagnostics = false
            },
            user.Generation,
            expiresAt = user.ExpiresAt.UtcDateTime
        });
    }

    private static readonly HashSet<string> TraceRoutes = new(StringComparer.OrdinalIgnoreCase)
    {
        "/api/v1/searches", "/api/v1/resolve", "/api/v1/investigations", "/api/v1/pages", "/api/v1/details"
    };

    private static IResult? CheckPost(HttpRequest request, Deployment deployment, Operator user)
    {
        if (request.Headers.Origin.ToString() != deployment.Origin)
            return Fault(403, "invalid_origin");
        if (request.Headers["X-CSRF-Token"].ToString() != user.Csrf)
            return Fault(403, "invalid_csrf");
        var generation = request.Headers["X-Studio-Generation"].ToString();
        if (generation.Length == 0) return Fault(400, "missing_generation");
        if (generation != user.Generation) return Fault(409, "stale_generation");
        if (request.QueryString.HasValue) return Fault(400, "invalid_request");
        if (user.State.Lifetime.IsCancellationRequested) return Fault(409, "stale_generation");
        return null;
    }

    private static async Task<IResult> ChangeConnection(HttpContext ctx, Deployment deployment, bool disconnect)
    {
        var user = await OperatorFor(ctx, deployment);
        if (user is null) return Fault(401, "authentication_required");
        var request = ctx.Request;
        if (CheckPost(request, deployment, user) is { } error) return error;
        var generation = user.Generation;

        if (disconnect)
        {
            if (!Registry(ctx).Revoke(generation)) return Fault(409, "stale_generation");
            await ctx.SignOutAsync(Cookie);
            return Results.NoContent();
        }

        var key = await ProfileKey(request);
        if (key is null) return Fault(400, "invalid_request");
        var target = deployment.Catalog.Resolve(user.Principal, key);
        if (target is null) return Fault(403, "profile_denied");
        if (!Registry(ctx).Revoke(generation)) return Fault(409, "stale_generation");

        var deadline = DateTimeOffset.UtcNow.AddMinutes(5);
        if (deadline > user.ExpiresAt) deadline = user.ExpiresAt;
        ctx.Items[NextSession] = new SessionState(Pending: new PendingConnection(target, deadline));
        await ctx.SignInAsync(Cookie, user.Principal, new AuthenticationProperties { ExpiresUtc = user.ExpiresAt });
        return Results.Json(new { continuePath = "/auth/continue", expiresAt = deadline.UtcDateTime }, statusCode: 202);
    }

    private static async Task<string?> ProfileKey(HttpRequest request)
    {
        if (!request.HasJsonContentType() || request.ContentLength is > 1024) return null;
        var bytes = new byte[1025];
        var length = await request.Body.ReadAtLeastAsync(bytes, bytes.Length, false, request.HttpContext.RequestAborted);
        if (length > 1024) return null;
        try
        {
            using var body = JsonDocument.Parse(bytes.AsMemory(0, length), new JsonDocumentOptions
            { MaxDepth = 2, AllowDuplicateProperties = false });
            var root = body.RootElement;
            if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 1 ||
                !root.TryGetProperty("profileKey", out var value) || value.ValueKind != JsonValueKind.String)
                return null;
            var key = value.GetString();
            return key is not null && ValidAlias().IsMatch(key) ? key : null;
        }
        catch (JsonException) { return null; }
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"\A[a-z][a-z0-9-]{0,39}\z")]
    private static partial System.Text.RegularExpressions.Regex ValidAlias();

    private static async Task<IResult> Continue(HttpContext ctx, Deployment deployment)
    {
        var user = await OperatorFor(ctx, deployment);
        if (user is null) return ConnectionFailure(ctx, 401, "authentication_required");
        if (ctx.Request.QueryString.HasValue) return ConnectionFailure(ctx, 400, "invalid_request");
        var target = Registry(ctx).Advance(user.Generation, redeem: false);
        if (target is null) return ConnectionFailure(ctx, 409, "stale_generation");
        var properties = new OpenIdConnectChallengeProperties
        {
            RedirectUri = "/",
            Prompt = "select_account",
            Scope = ["openid", "profile", DelegatedExchange.Scope(target)]
        };
        properties.Items[Attempt] = user.Generation;
        return Results.Challenge(properties, [Entra]);
    }

    private static async Task Redeem(AuthorizationCodeReceivedContext login, Deployment deployment, string generation)
    {
        var ctx = login.HttpContext;
        var user = await OperatorFor(ctx, deployment);
        if (user?.Generation != generation || Registry(ctx).Advance(generation, redeem: true) is not { } target ||
            user.State.Pending is not { } pending ||
            login.TokenEndpointRequest?.Parameters.TryGetValue("code_verifier", out var verifier) != true ||
            string.IsNullOrEmpty(verifier) || string.IsNullOrEmpty(login.ProtocolMessage.Code))
        {
            ctx.Items[CallbackFailure] = new ConnectionError(409, "stale_generation");
            login.Fail("Expired authorization attempt.");
            return;
        }

        try
        {
            using var budget = AttemptBudget(ctx, user.State, pending);
            var grant = await ctx.RequestServices.GetRequiredService<IDelegatedExchange>()
                .RedeemAsync(target, login.ProtocolMessage.Code, verifier, budget.Token);
            if (grant.TenantId != target.TenantId || grant.ExpiresAt <= DateTimeOffset.UtcNow ||
                string.IsNullOrEmpty(grant.AccessToken) || string.IsNullOrEmpty(grant.IdToken) ||
                Registry(ctx).Get(generation) is null ||
                pending.Deadline <= DateTimeOffset.UtcNow)
            {
                login.Fail("Invalid delegated identity.");
                return;
            }
            ctx.Items[Exchange] = new ExchangeResult(generation, target, grant);
            login.HandleCodeRedemption(grant.AccessToken, grant.IdToken);
        }
        catch (OperationCanceledException) when (user.State.Lifetime.IsCancellationRequested)
        {
            ctx.Items[CallbackFailure] = new ConnectionError(409, "stale_generation");
            login.Fail("Authorization is no longer current.");
        }
        catch (Exception ex) when (ex is MsalException or InvalidOperationException or HttpRequestException
                                    or OperationCanceledException or CatalogConfigurationException)
        {
            login.Fail("Delegated sign-in could not be completed.");
        }
    }

    private static CancellationTokenSource AttemptBudget(HttpContext ctx, SessionState state, PendingConnection pending)
    {
        var budget = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, state.Lifetime.Token);
        var seconds = Math.Clamp((pending.Deadline - DateTimeOffset.UtcNow).TotalSeconds, 0, 45);
        if (seconds == 0) budget.Cancel();
        else budget.CancelAfter(TimeSpan.FromSeconds(seconds));
        return budget;
    }

    private static async Task VerifyConnection(TokenValidatedContext context, Deployment deployment)
    {
        var ctx = context.HttpContext;
        var props = context.Properties!;
        if (ctx.Items[Exchange] is not ExchangeResult exchange ||
            !props.Items.Remove(Attempt, out var generation) || exchange.Generation != generation ||
            context.Principal is null ||
            !SingleId((ClaimsIdentity)context.Principal.Identity!, "oid", out var subject) ||
            exchange.Grant.ObjectId != subject ||
            deployment.Catalog.Resolve(context.Principal, exchange.Target.Profile.ProfileKey) != exchange.Target)
        {
            ctx.Items[CallbackFailure] = new ConnectionError(403, "profile_denied");
            context.Fail("Selected identity is not authorized.");
            return;
        }

        if (!deployment.Catalog.PermissionsFor(context.Principal, exchange.Target.Profile.ProfileKey).Investigate)
        {
            ctx.Items[CallbackFailure] = new ConnectionError(403, "capability_denied");
            context.Fail("Investigation permission is required.");
            return;
        }

        var registry = Registry(ctx);
        var state = registry.Get(generation);
        if (state?.Pending is not { } pending ||
            pending.Deadline <= DateTimeOffset.UtcNow)
        {
            ctx.Items[CallbackFailure] = new ConnectionError(409, "stale_generation");
            context.Fail("Authorization is no longer current.");
            return;
        }

        VerifiedOrganization organization;
        try
        {
            using var budget = AttemptBudget(ctx, state, pending);
            organization = await ctx.RequestServices.GetRequiredService<DataverseVerifier>()
                .VerifyAsync(exchange.Target, exchange.Grant.AccessToken, budget.Token);
        }
        catch (OperationCanceledException) when (!ctx.RequestAborted.IsCancellationRequested)
        {
            ctx.Items[CallbackFailure] = state.Lifetime.IsCancellationRequested || pending.Deadline <= DateTimeOffset.UtcNow
                ? new ConnectionError(409, "stale_generation") : new ConnectionError(503, "service_unavailable");
            context.Fail("Verification interrupted.");
            return;
        }
        catch (VerificationException ex)
        {
            ctx.Items[CallbackFailure] = ex.Code switch
            {
                "organization_mismatch" => new ConnectionError(403, "scope_denied"),
                "trace_access_denied" => new ConnectionError(403, "trace_access_revoked"),
                "authentication_required" => new ConnectionError(401, "authentication_required"),
                _ => new ConnectionError(503, "service_unavailable")
            };
            context.Fail("Dataverse verification failed.");
            return;
        }

        if (pending.Deadline <= DateTimeOffset.UtcNow || exchange.Grant.ExpiresAt <= DateTimeOffset.UtcNow ||
            deployment.Catalog.Resolve(context.Principal, exchange.Target.Profile.ProfileKey) != exchange.Target ||
            !deployment.Catalog.PermissionsFor(context.Principal, exchange.Target.Profile.ProfileKey).Investigate ||
            !registry.Revoke(generation))
        {
            ctx.Items[CallbackFailure] = new ConnectionError(409, "stale_generation");
            context.Fail("Authorization is no longer current.");
            return;
        }
        ctx.Items[NextSession] = new SessionState(new ConnectedScope(exchange.Target, subject,
            organization, exchange.Grant.AccessToken, ctx.RequestServices.GetRequiredService<IDataProtectionProvider>()));
        props.ExpiresUtc = exchange.Grant.ExpiresAt < DateTimeOffset.UtcNow.AddHours(1)
            ? exchange.Grant.ExpiresAt : DateTimeOffset.UtcNow.AddHours(1);
    }
}
