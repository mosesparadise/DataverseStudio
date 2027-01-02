using System.Text.Json;
using System.Text.Json.Serialization;
using Studio.Catalog;
using Studio.Identity;

namespace Studio.Web;

// Invalidate the former generation and cancel its pending operations before
// acquiring credentials for any new account or organization.
internal sealed class DesktopSession(HttpClient client, Func<Guid?, Guid, IDesktopIdentity> createIdentity,
    Guid publisherId, Func<Uri, CancellationToken, Task<Guid>> resolveTenant, TimeProvider? time = null,
    Func<TracePrincipal, TracePermit>? authorize = null) : IDisposable
{
    private readonly Func<TracePrincipal, TracePermit> policy = authorize ?? TraceEntitlements.Resolve;
    private readonly TimeProvider clock = time ?? TimeProvider.System;
    private readonly Lock lifecycle = new();
    private readonly DestinationHints hints = new();
    private SavedViews? views;
    private CancellationTokenSource? pending;
    private ITimer? expiry;
    private Scope? authorizingFrom;
    private readonly CancellationTokenSource stop = new();
    private Scope? current;
    private static readonly JsonSerializerOptions Input = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 2, AllowDuplicateProperties = false, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        PropertyNameCaseInsensitive = false
    };

    // The desktop form sends approved fields only. No raw connection string is accepted.
    private sealed record Setup(string Mode, JsonElement TenantId = default, JsonElement ClientId = default,
        JsonElement Origin = default, JsonElement OrganizationId = default, bool Approved = false);
    private sealed record Choice(string ProfileKey);

    internal static IResult Error(int status, string code) =>
        Results.Json(new { code, diagnosticRef = Program.RandomId() }, statusCode: status);

    internal static IResult Throttled(HttpContext ctx, int seconds)
    {
        ctx.Response.Headers.RetryAfter = seconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
        return Results.Json(new { code = "throttled", retryAfterSeconds = seconds,
            diagnosticRef = Program.RandomId() }, statusCode: 429);
    }

    public void Disconnect()
    {
        lock (lifecycle)
        {
            pending?.Cancel();
            Retire(clearViews: true);
        }
    }

    // Call under lifecycle. A timer or late response must never retire a replacement.
    private void Retire(bool clearViews)
    {
        var old = current;
        current = null;
        expiry?.Dispose();
        expiry = null;
        old?.Lifetime.Cancel();
        if (clearViews)
        {
            views?.Dispose();
            views = null;
        }
    }

    private void Invalidate(Scope? scope, bool revoked = false)
    {
        lock (lifecycle)
        {
            if (scope == null || current != scope) return;
            if (revoked && scope.Connection is { } connection)
                hints.Remove(scope.Directory, connection.Target.Profile.ProfileKey);
            Retire(clearViews: true);
        }
    }

    private IResult Publish(Scope next, CancellationToken token, IResult result)
    {
        lock (lifecycle)
        {
            token.ThrowIfCancellationRequested();
            var remaining = next.End - clock.GetUtcNow();
            if (remaining <= TimeSpan.Zero) return Error(401, "authentication_required");
            expiry = clock.CreateTimer(_ => Invalidate(next), null, remaining, Timeout.InfiniteTimeSpan);
            authorizingFrom = null;
            hints.Opened(next);
            current = next;
            return result;
        }
    }

    public void Dispose()
    {
        stop.Cancel();
        Disconnect();
        lock (lifecycle) hints.Clear();
        stop.Dispose();
    }

    private Scope? Get()
    {
        lock (lifecycle)
        {
            if (current != null && current.End <= clock.GetUtcNow()) Retire(clearViews: true);
            return current;
        }
    }

    // Only omitted IDs may be resolved automatically. Reject explicit nulls and malformed IDs.
    private static Guid? ReadId(JsonElement field) => field.ValueKind switch
    {
        JsonValueKind.Undefined => null,
        JsonValueKind.String when field.TryGetGuid(out var id) => id,
        _ => throw new QueryException()
    };

    private async Task<Scope> Start(Setup setup, CancellationToken token)
    {
        var organizationId = ReadId(setup.OrganizationId);
        var requestedTenant = ReadId(setup.TenantId);
        var requestedClient = ReadId(setup.ClientId);
        if (setup.Mode == "sample")
        {
            if (requestedTenant.HasValue || requestedClient.HasValue || organizationId.HasValue ||
                setup.Origin.ValueKind != JsonValueKind.Undefined) throw new QueryException();
            return new(DirectoryState.Samples(), null, clock.GetUtcNow().AddHours(1));
        }
        if (setup.Mode == "discover" && organizationId.HasValue) throw new QueryException();
        if (!setup.Approved) throw new QueryException();
        Uri? origin = setup.Mode switch
        {
            "discover" or "signIn" when setup.Origin.ValueKind == JsonValueKind.Undefined => null,
            "manual" or "connectionString" or "url" when setup.Origin.ValueKind == JsonValueKind.String =>
                Sandbox.ParseOrigin(setup.Origin.GetString()!),
            _ => throw new QueryException()
        };
        if (origin != null && (organizationId == Guid.Empty || (setup.Mode == "manual" && organizationId == null)))
            throw new IdentityFailure("profile_denied");
        Guid? expectedTenant;
        Guid app;
        if (setup.Mode is "url" or "signIn")
        {
            if (requestedTenant.HasValue || requestedClient.HasValue ||
                (setup.Mode == "signIn" && organizationId.HasValue)) throw new QueryException();
            if (publisherId == Guid.Empty) throw new IdentityFailure("publisher_unavailable");
            app = publisherId;
            // Only signIn starts without a directory. MSAL supplies it during discovery.
            expectedTenant = origin == null ? null : await resolveTenant(origin, token);
            token.ThrowIfCancellationRequested();
            if (expectedTenant == Guid.Empty) throw new IdentityFailure("tenant_discovery_failed");
        }
        else
        {
            expectedTenant = requestedTenant.GetValueOrDefault();
            app = requestedClient.GetValueOrDefault();
            if (expectedTenant == Guid.Empty || app == Guid.Empty) throw new QueryException();
        }
        var identity = createIdentity(expectedTenant, app);
        var options = await identity.DiscoverAsync(token);
        token.ThrowIfCancellationRequested();
        if (identity.Current is null || identity.CurrentTenantId is not Guid tenant || tenant == Guid.Empty ||
            (expectedTenant.HasValue && tenant != expectedTenant))
            throw new IdentityFailure("authentication_required");
        if (options.Count == 0)
            throw new IdentityFailure(setup.Mode == "signIn" ? "no_sandboxes" : "discovery_failed");
        if (origin == null)
            return new(DirectoryState.Live(tenant, app, identity, true, options), null, clock.GetUtcNow().AddHours(1));
        var pinned = ResolveSandbox(options, origin, organizationId);
        var directory = DirectoryState.Live(tenant, app, identity, false, [pinned]);
        return await Activate(directory, directory.Environments.Keys.Single(), false, token, clock.GetUtcNow().AddHours(1));
    }

    private static Sandbox ResolveSandbox(IReadOnlyList<Sandbox> options, Uri origin, Guid? organizationId)
    {
        // Resolve the URL before checking a supplied ID. An ID must never disambiguate duplicate origins.
        if (options.Where(s => s.Origin == origin).ToArray() is not [var match] ||
            match.OrganizationId == Guid.Empty ||
            (organizationId.HasValue && match.OrganizationId != organizationId) ||
            options.Count(s => s.OrganizationId == match.OrganizationId) != 1)
            throw new IdentityFailure("profile_denied");
        return match;
    }

    private static async Task<DirectoryState> Refresh(DirectoryState directory, string key, CancellationToken token)
    {
        if (directory.Offline || !directory.Discover) return directory;
        var account = directory.Identity!;
        if (account.CurrentTenantId != directory.Tenant || account.Current?.ObjectId != directory.Subject)
            throw new IdentityFailure("profile_denied");
        var discovered = await account.RefreshAsync(token);
        token.ThrowIfCancellationRequested();
        var updated = DirectoryState.Live(directory.Tenant, directory.Client, account, true, discovered);
        if (updated.Subject != directory.Subject || !updated.Environments.TryGetValue(key, out var fresh) ||
            fresh != directory.Environments[key]) throw new IdentityFailure("profile_denied");
        return updated;
    }

    private async Task<IResult> Destinations(HttpContext ctx, Scope scope)
    {
        if (!ctx.Request.HasJsonContentType()) throw new QueryException();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, scope.Lifetime.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        var command = await ctx.Request.ReadFromJsonAsync<DestinationHints.Command>(Input, timeout.Token)
            ?? throw new QueryException();
        lock (lifecycle)
        {
            timeout.Token.ThrowIfCancellationRequested();
            if (scope != Get()) return Error(409, "stale_generation");
            var directory = scope.Directory;
            if (command.Action == "forget")
            {
                if (command.ProfileKey.ValueKind != JsonValueKind.Undefined) throw new QueryException();
                hints.Forget(directory);
                Disconnect();
                return Results.NoContent();
            }
            if (!directory.Offline && (directory.Identity?.CurrentTenantId != directory.Tenant ||
                directory.Identity.Current?.ObjectId != directory.Subject))
                throw new VerificationException("authentication_required");
            scope.Connection?.RequireAccess();
            return hints.Apply(scope, command);
        }
    }

    private async Task<Scope> Activate(DirectoryState directory, string key, bool change, CancellationToken token, DateTimeOffset limit)
    {
        var sandbox = directory.Environments[key];
        if (change && !directory.Offline)
        {
            // Rediscover for the replacement account before displaying any host names.
            var identity = createIdentity(directory.Tenant, directory.Client);
            var options = await identity.DiscoverAsync(token);
            if (!directory.Discover)
                options = [ResolveSandbox(options, sandbox.Origin, sandbox.OrganizationId)];
            directory = DirectoryState.Live(directory.Tenant, directory.Client, identity, directory.Discover, options);
            if (!directory.Environments.TryGetValue(key, out var replacement) || replacement.Origin != sandbox.Origin)
                throw new IdentityFailure("profile_denied");
            sandbox = replacement;
        }
        var target = new ConnectionTarget(directory.Display(key), sandbox.Origin, directory.Tenant,
            directory.Client, sandbox.OrganizationId, "desktop");
        if (directory.Offline) return new(directory, ActiveConnection.Example(target, clock), limit);
        var principal = directory.Identity!;
        void VerifyAccount()
        {
            token.ThrowIfCancellationRequested();
            if (principal.Current?.ObjectId != directory.Subject || principal.CurrentTenantId != directory.Tenant)
                throw new IdentityFailure("profile_denied");
        }
        VerifyAccount();
        var grant = await principal.ConnectAsync(sandbox, false, token);
        VerifyAccount();
        if (grant.ExpiresAt <= clock.GetUtcNow() || grant.Account.ObjectId != directory.Subject)
            throw new IdentityFailure("authentication_required");
        var verified = await new DataverseVerifier(client).VerifyAsync(target, grant.AccessToken, token);
        VerifyAccount();
        var principalKey = new TracePrincipal(directory.Client, directory.Tenant, directory.Subject,
            verified.OrganizationId, verified.UserId, target.Origin);
        TracePermit Resolve()
        {
            if (principal.Current?.ObjectId != directory.Subject || principal.CurrentTenantId != directory.Tenant)
                return default;
            try { return policy(principalKey); }
            catch (Exception) { return default; }
        }
        return new(directory, new ActiveConnection(target, verified, grant, null, Resolve, clock), limit);
    }

    private IResult SignOut(HttpRequest request)
    {
        lock (lifecycle)
        {
            // A pending picker can authorize only sign-out, never reads.
            var scope = Get() ?? authorizingFrom;
            if (scope == null) return Error(401, "authentication_required");
            if (request.Headers["X-CSRF-Token"].ToString() != scope.Csrf) return Error(403, "invalid_csrf");
            if (request.Headers["X-Studio-Generation"].ToString() != scope.Generation) return Error(409, "stale_generation");
            Disconnect();
            return Results.NoContent();
        }
    }

    private async Task<IResult> Change(HttpContext ctx, Scope? previous)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, stop.Token);
        lock (lifecycle)
        {
            if (pending != null || Get() != previous) return Error(409, "stale_generation");
            pending = deadline;
        }
        try
        {
            if (!ctx.Request.HasJsonContentType()) throw new QueryException();
            deadline.CancelAfter(TimeSpan.FromMinutes(5));
            var token = deadline.Token;
            Scope next;
            if (previous == null)
            {
                var setup = await ctx.Request.ReadFromJsonAsync<Setup>(Input, token) ?? throw new QueryException();
                next = await Start(setup, token);
            }
            else
            {
                var selection = await ctx.Request.ReadFromJsonAsync<Choice>(Input, token);
                if (selection?.ProfileKey is not { } key || !previous.Directory.Environments.ContainsKey(key))
                    return Error(403, "profile_denied");
                var change = previous.Connection?.Target.Profile.ProfileKey == key;
                lock (lifecycle)
                {
                    if (Get() != previous) return Error(409, "stale_generation");
                    authorizingFrom = previous;
                    Retire(clearViews: change);
                }
                var limit = change ? clock.GetUtcNow().AddHours(1) : previous.End;
                var remaining = limit - clock.GetUtcNow();
                if (remaining <= TimeSpan.Zero) return Error(401, "authentication_required");
                using var window = new CancellationTokenSource(remaining, clock);
                using var activation = CancellationTokenSource.CreateLinkedTokenSource(token, window.Token);
                var selected = previous.Directory;
                try
                {
                    if (!change) selected = await Refresh(selected, key, activation.Token);
                    next = await Activate(selected, key, change, activation.Token, limit);
                }
                catch (IdentityFailure failure) when (!change && failure.Code is "profile_denied" or "no_sandboxes")
                {
                    lock (lifecycle) hints.Remove(selected, key);
                    throw;
                }
                catch (OperationCanceledException) when (window.IsCancellationRequested)
                {
                    return Error(409, "stale_generation");
                }
                catch (VerificationException error) when (error.Code == "trace_access_denied" &&
                    !change && previous.Directory.Discover && previous.End > clock.GetUtcNow())
                {
                    // Being listed does not guarantee trace access. Keep only this account's
                    // disconnected picker, rotate its generation and preserve its deadline.
                    lock (lifecycle) hints.Remove(selected, key);
                    return Publish(new Scope(selected, null, previous.End), token,
                        Error(403, "sandbox_trace_denied"));
                }
            }
            return Publish(next, token, Results.NoContent());
        }
        catch (OperationCanceledException) when (deadline.IsCancellationRequested && !ctx.RequestAborted.IsCancellationRequested)
        {
            return Error(409, "stale_generation");
        }
        finally
        {
            lock (lifecycle)
            {
                pending = null;
                authorizingFrom = null;
                if (current == null) Retire(clearViews: true);
            }
        }
    }

    public async Task<IResult> Handle(HttpContext ctx)
    {
        var scope = Get();
        var req = ctx.Request;
        var path = req.Path.Value!;
        try
        {
            if (req.Method == "GET" && path == "/desktop/options")
                return Results.Json(new { accountSignIn = publisherId != Guid.Empty, urlSignIn = publisherId != Guid.Empty });
            if (req.Method == "POST" && path == "/desktop/start")
                return scope != null ? Error(409, "stale_generation") : await Change(ctx, null);
            if (req.Method == "POST" && path == "/api/v1/disconnect") return SignOut(req);
            if (scope == null) return Error(401, "authentication_required");
            if (req.Method == "GET" && path == "/api/v1/session")
            {
                if (req.Headers.ContainsKey("X-Studio-Generation") &&
                    req.Headers["X-Studio-Generation"].ToString() != scope.Generation)
                    return Error(401, "session_expired");
                if (scope.Connection != null && scope.Connection.Retry.Remaining == 0)
                {
                    using var probe = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, scope.Lifetime.Token);
                    probe.CancelAfter(TimeSpan.FromSeconds(45));
                    await scope.Connection.Probe(client, probe.Token);
                }
                scope.Connection?.RequireAccess();
                return scope == Get() ? scope.Snapshot(ctx.Response) : Error(401, "session_expired");
            }
            if (req.Method != "POST") return Results.NotFound();
            if (req.Headers["X-CSRF-Token"].ToString() != scope.Csrf) return Error(403, "invalid_csrf");
            if (req.Headers["X-Studio-Generation"].ToString() != scope.Generation) return Error(409, "stale_generation");
            if (path == "/api/v1/connections") return await Change(ctx, scope);
            if (path == "/api/v1/destinations") return await Destinations(ctx, scope);
            if (scope.Connection is null) return Error(403, "capability_denied");
            scope.Connection.RequireAccess();
            if (path == "/api/v1/details" && !scope.Connection.Masked)
                return Error(403, "capability_denied");
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, scope.Lifetime.Token);
            deadline.CancelAfter(TimeSpan.FromSeconds(45));
            SavedViews privateViews;
            lock (lifecycle)
            {
                if (Get() != scope) return Error(409, "stale_generation");
                privateViews = views ??= new SavedViews();
            }
            var result = await StudioHost.ReadDesktop(ctx, scope, scope.Connection, client, privateViews, deadline.Token);
            deadline.Token.ThrowIfCancellationRequested();
            scope.Connection.RequireAccess();
            return scope == Get() ? result : Error(409, "stale_generation");
        }
        catch (IdentityFailure e) { return Error(403, e.Code); }
        catch (VerificationException e)
        {
            if (e.Code is "trace_access_denied" or "authentication_required") Invalidate(scope, e.Code == "trace_access_denied");
            return e.Code switch
            {
                "trace_access_denied" => Error(403, "trace_access_revoked"),
                "organization_mismatch" => Error(403, "scope_denied"),
                "authentication_required" => Error(401, "authentication_required"),
                _ => Error(503, "service_unavailable")
            };
        }
        catch (TraceFailure e)
        {
            if (e.Status is 401 or 403) Invalidate(scope, e.Status == 403);
            if (e.Status == 429)
            {
                var seconds = Math.Max(1, e.RetryAfterSeconds ?? 1);
                return Throttled(ctx, scope?.Connection?.Retry.Hold(seconds) ?? seconds);
            }
            return Error(e.Status, e.Code);
        }
        catch (OperationCanceledException) when (!ctx.RequestAborted.IsCancellationRequested)
        {
            return scope?.Lifetime.IsCancellationRequested is true
                ? Error(409, "stale_generation") : Error(504, "read_timeout");
        }
        catch (QueryException e) { return Error(400, e.Code); }
        catch (Exception e) when (e is JsonException or InvalidOperationException or ArgumentException)
        {
            return Error(400, "invalid_request");
        }
    }
}
