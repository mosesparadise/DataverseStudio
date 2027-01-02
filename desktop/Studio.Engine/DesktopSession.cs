using System.Text.Json;
using System.Text.Json.Serialization;
using Studio.Catalog;
using Studio.Identity;

namespace Studio.Web;

// Invalidate the former generation and cancel its pending operations before
// acquiring credentials for any new account or organization.
internal sealed class DesktopSession(HttpClient client, Func<Guid?, Guid, IDesktopIdentity> createIdentity,
    Guid publisherId, Func<Uri, CancellationToken, Task<Guid>> resolveTenant) : IDisposable
{
    private readonly SemaphoreSlim changes = new(1, 1);
    private readonly SavedViews views = new();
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

    public void Disconnect() => Interlocked.Exchange(ref current, null)?.Lifetime.Cancel();
    private void Invalidate(Scope? scope)
    {
        if (scope != null && Interlocked.CompareExchange(ref current, null, scope) == scope)
            scope.Lifetime.Cancel();
    }

    public void Dispose()
    {
        stop.Cancel();
        Disconnect();
        views.Dispose();
        stop.Dispose();
        changes.Dispose();
    }

    private Scope? Get()
    {
        var scope = Volatile.Read(ref current);
        if (scope == null || scope.End > DateTimeOffset.UtcNow) return scope;
        Invalidate(scope);
        return null;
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
            return new(DirectoryState.Samples(), null);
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
            return new(DirectoryState.Live(tenant, app, identity, true, options), null);
        var pinned = ResolveSandbox(options, origin, organizationId);
        var directory = DirectoryState.Live(tenant, app, identity, false, [pinned]);
        return await Activate(directory, directory.Environments.Keys.Single(), false, token);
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

    private async Task<Scope> Activate(DirectoryState directory, string key, bool change, CancellationToken token)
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
        if (directory.Offline) return new(directory, ActiveConnection.Example(target));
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
        if (grant.ExpiresAt <= DateTimeOffset.UtcNow || grant.Account.ObjectId != directory.Subject)
            throw new IdentityFailure("authentication_required");
        var verified = await new DataverseVerifier(client).VerifyAsync(target, grant.AccessToken, token);
        VerifyAccount();
        return new(directory, new ActiveConnection(target, verified, grant, null));
    }

    private async Task<IResult> Change(HttpContext ctx, Scope? previous, string path)
    {
        if (!await changes.WaitAsync(0, ctx.RequestAborted)) return Error(409, "stale_generation");
        try
        {
            if (Get() != previous) return Error(409, "stale_generation");
            if (path == "/api/v1/disconnect")
            {
                Disconnect();
                return Results.NoContent();
            }
            if (!ctx.Request.HasJsonContentType()) throw new QueryException();
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, stop.Token);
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
                if (Interlocked.CompareExchange(ref current, null, previous) != previous)
                    return Error(409, "stale_generation");
                previous.Lifetime.Cancel();
                try { next = await Activate(previous.Directory, key, change, token); }
                catch (VerificationException error) when (error.Code == "trace_access_denied" &&
                    !change && previous.Directory.Discover && previous.End > DateTimeOffset.UtcNow)
                {
                    // Being listed does not guarantee trace access. Keep only this account's
                    // disconnected picker, rotate its generation and preserve its deadline.
                    token.ThrowIfCancellationRequested();
                    Volatile.Write(ref current, new Scope(previous.Directory, null, previous.End));
                    return Error(403, "sandbox_trace_denied");
                }
            }
            token.ThrowIfCancellationRequested();
            if (next.End <= DateTimeOffset.UtcNow) return Error(401, "authentication_required");
            Volatile.Write(ref current, next);
            return Results.NoContent();
        }
        finally { changes.Release(); }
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
                return scope != null ? Error(409, "stale_generation") : await Change(ctx, null, path);
            if (scope == null) return Error(401, "authentication_required");
            if (req.Method == "GET" && path == "/api/v1/session")
            {
                if (req.Headers.ContainsKey("X-Studio-Generation") &&
                    req.Headers["X-Studio-Generation"].ToString() != scope.Generation)
                    return Error(401, "session_expired");
                if (scope.Connection != null && scope.Connection.CanProbe)
                    await scope.Connection.Probe(client, ctx.RequestAborted);
                return scope == Get() ? scope.Snapshot(ctx.Response) : Error(401, "session_expired");
            }
            if (req.Method != "POST") return Results.NotFound();
            if (req.Headers["X-CSRF-Token"].ToString() != scope.Csrf) return Error(403, "invalid_csrf");
            if (req.Headers["X-Studio-Generation"].ToString() != scope.Generation) return Error(409, "stale_generation");
            if (path is "/api/v1/connections" or "/api/v1/disconnect") return await Change(ctx, scope, path);
            if (scope.Connection is null) return Error(403, "capability_denied");
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, scope.Lifetime.Token);
            deadline.CancelAfter(TimeSpan.FromSeconds(45));
            var result = await StudioHost.ReadDesktop(ctx, scope, scope.Connection, client, views, deadline.Token);
            deadline.Token.ThrowIfCancellationRequested();
            return scope == Get() ? result : Error(409, "stale_generation");
        }
        catch (IdentityFailure e) { return Error(403, e.Code); }
        catch (VerificationException e)
        {
            if (e.Code is "trace_access_denied" or "authentication_required") Invalidate(scope);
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
            if (e.Status is 401 or 403) Invalidate(scope);
            if (e.Status == 429)
            {
                var seconds = Math.Max(1, e.RetryAfterSeconds ?? 1);
                scope?.Connection?.Defer(seconds);
                ctx.Response.Headers.RetryAfter = seconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
                return Results.Json(new { code = "throttled", retryAfterSeconds = seconds,
                    diagnosticRef = Program.RandomId() }, statusCode: 429);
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
