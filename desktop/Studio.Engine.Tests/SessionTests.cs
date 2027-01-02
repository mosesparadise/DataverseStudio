using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Studio.Identity;
using Studio.Web;
using Xunit;

namespace Studio.Engine.Tests;

public sealed partial class SessionTests : IDisposable
{
    private const string Secret = "never-send-test-token";
    private const string PrivateText = "never-send-private-text";
    private const string Origin = "https://test.crm4.dynamics.com";
    private static readonly Guid Org = Guid.NewGuid(), Tenant = Guid.NewGuid(), ClientId = Guid.NewGuid();
    private static readonly Guid Id = Guid.NewGuid(), Correlation = Guid.NewGuid();
    private static readonly Sandbox Target = Sandbox.Manual("Example", Origin, Org);
    private static readonly Sandbox Other = Sandbox.Manual("Other", "https://other.crm.dynamics.com", Guid.NewGuid());
    private static readonly object Manual = new
    {
        mode = "manual", tenantId = Tenant, clientId = ClientId, approved = true, origin = Origin, organizationId = Org
    };
    private static readonly object Discover = new { mode = "discover", tenantId = Tenant, clientId = ClientId, approved = true };
    private static readonly object SignIn = new { mode = "signIn", approved = true };
    private static readonly object UrlOnly = new { mode = "url", approved = true, origin = Origin.ToUpperInvariant() + "/" };
    private static readonly object Search = new { kind = "traceLogId", id = Id };

    private static Dictionary<string, object?> Connection() => new()
    {
        ["mode"] = "connectionString", ["tenantId"] = Tenant, ["clientId"] = ClientId,
        ["origin"] = Origin, ["approved"] = true
    };

    private sealed class Login : IDesktopIdentity
    {
        public Account? Current { get; private set; }
        public Guid? CurrentTenantId { get; set; } = Tenant;
        public int Refreshes;
        public Task<IReadOnlyList<Sandbox>> RefreshAsync(CancellationToken token)
        {
            Refreshes++;
            token.ThrowIfCancellationRequested();
            return Task.FromResult(Options);
        }
        public bool CancelDiscovery;
        public bool SwapDuringConsent;
        public IReadOnlyList<Sandbox> Options = [Target];
        public List<Sandbox> Connections { get; } = [];
        public bool Cancel;
        public Guid Subject = Guid.NewGuid();
        public Action? DuringDiscovery;
        public TaskCompletionSource? WaitForConsent;
        public DateTimeOffset Expiry = DateTimeOffset.UtcNow.AddMinutes(20);
        public Task<IReadOnlyList<Sandbox>> DiscoverAsync(CancellationToken token)
        {
            if (CancelDiscovery) throw new IdentityFailure("cancelled");
            DuringDiscovery?.Invoke();
            Current = new Account("Demo", Subject);
            return Task.FromResult(Options);
        }
        private static async Task<AccessGrant> AwaitConsent(CancellationToken token)
        {
            await Task.Delay(Timeout.InfiniteTimeSpan, token);
            throw new InvalidOperationException();
        }
        public Task<AccessGrant> ConnectAsync(Sandbox target, bool changeAccount, CancellationToken token)
        {
            Connections.Add(target);
            if (WaitForConsent != null)
            {
                WaitForConsent.TrySetResult();
                return AwaitConsent(token);
            }
            if (Cancel) throw new IdentityFailure("cancelled");
            if (SwapDuringConsent) Current = new Account("Other", Guid.NewGuid());
            Current ??= new Account("Demo", Guid.NewGuid());
            return Task.FromResult(new AccessGrant(Current, Secret, Expiry));
        }
    }

    private sealed class Wire : HttpMessageHandler
    {
        public Guid Expected = Org;
        public Guid UserId = ClientId;
        public string ExpectedOrigin = Origin;
        public bool Denied;
        public bool DenyField;
        public Action? DuringBody;
        public bool Throttle;
        public int? Hold;
        public List<string> Reads { get; } = [];
        public TaskCompletionSource? Delay;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal(ExpectedOrigin, request.RequestUri!.GetLeftPart(UriPartial.Authority));
            Assert.Equal("Bearer " + Secret, request.Headers.Authorization?.ToString());
            var url = request.RequestUri.PathAndQuery;
            Reads.Add(url);
            HttpResponseMessage Ok(object body) => new(HttpStatusCode.OK) { Content = JsonContent.Create(body, options: new JsonSerializerOptions()) };
            if (url.EndsWith("/WhoAmI")) return Ok(new { OrganizationId = Expected, UserId });
            if (url.Contains("/organizations(")) return new(HttpStatusCode.Forbidden);
            Assert.StartsWith("/api/data/v9.2/plugintracelogs", url);
            if (Denied) return new(HttpStatusCode.Forbidden);
            if (url.Contains("$top=1")) return Ok(new { value = Array.Empty<object>() });
            if (url.Contains($"({Id})"))
            {
                if (DenyField) return new(HttpStatusCode.Forbidden);
                DuringBody?.Invoke();
                if (Throttle) return new(HttpStatusCode.TooManyRequests);
                if (url.EndsWith(",exceptiondetails"))
                    return Ok(new { plugintracelogid = Id, correlationid = Correlation, exceptiondetails = "Error: " + PrivateText });
                Assert.EndsWith(",messageblock", url);
                return Ok(new { plugintracelogid = Id, correlationid = Correlation, messageblock = "Error: " + PrivateText });
            }
            if (Delay != null)
            {
                Delay.TrySetResult();
                await Task.Delay(Timeout.InfiniteTimeSpan, token);
            }
            if (Hold is int seconds)
            {
                var limited = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
                limited.Headers.RetryAfter = new(TimeSpan.FromSeconds(seconds));
                return limited;
            }
            Assert.DoesNotContain("messageblock", url);
            if (url.Contains("exceptiondetails")) return Ok(new { value = Array.Empty<object>() });
            return Ok(new { value = new[] { new {
                plugintracelogid = Id, correlationid = Correlation, depth = 2,
                createdon = "2026-01-01T00:00:00Z", typename = "Example.Action"
            } } });
        }
    }

    private readonly ServiceProvider services = new ServiceCollection().AddLogging().BuildServiceProvider();
    private sealed class ManualTime : TimeProvider
    {
        private DateTimeOffset now = DateTimeOffset.UtcNow;
        private readonly List<Alarm> alarms = [];
        private sealed class Alarm(TimerCallback run, object? state, DateTimeOffset due) : ITimer
        {
            private bool active = true;
            public void Tick(DateTimeOffset at)
            {
                if (active && at >= due) { active = false; run(state); }
            }
            public bool Change(TimeSpan delay, TimeSpan interval) => throw new NotSupportedException();
            public void Dispose() => active = false;
            public ValueTask DisposeAsync() { Dispose(); return default; }
        }
        public override DateTimeOffset GetUtcNow() => now;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public override long GetTimestamp() => now.UtcTicks;
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan due, TimeSpan interval)
        {
            var alarm = new Alarm(callback, state, now.Add(due));
            alarms.Add(alarm);
            return alarm;
        }
        public void Advance(TimeSpan duration)
        {
            now += duration;
            foreach (var alarm in alarms.ToArray()) alarm.Tick(now);
        }
    }
    private readonly ManualTime clock = new();
    private readonly Wire wire = new();
    private readonly Login login = new();
    private readonly HttpClient http;
    private readonly DesktopSession engine;
    private DateTimeOffset policyEnd = DateTimeOffset.MaxValue;
    private Func<TracePrincipal, TraceAccess> role = _ => TraceAccess.Masked;
    private string? generation, csrf;
    private int logins, probes, accountPrompts;
    private Guid resolvedTenant = Tenant;

    public SessionTests()
    {
        http = new HttpClient(wire);
        engine = new DesktopSession(http, (tenant, client) =>
        {
            if (tenant == null) accountPrompts++;
            else Assert.Equal(Tenant, tenant);
            Assert.Equal(ClientId, client);
            logins++;
            return login;
        }, ClientId, (origin, token) =>
        {
            Assert.Equal(Target.Origin, origin);
            token.ThrowIfCancellationRequested();
            probes++;
            return Task.FromResult(resolvedTenant);
        }, clock, principal => new TracePermit(role(principal), policyEnd));
    }

    public void Dispose()
    {
        engine.Dispose();
        http.Dispose();
        services.Dispose();
    }

    private async Task<JsonElement> Send(string route, object? body = null, int expected = 200)
    {
        var context = new DefaultHttpContext { RequestServices = services };
        var request = context.Request;
        request.Path = route is "start" or "options" ? "/desktop/" + route : "/api/v1/" + route;
        request.Method = route is "session" or "options" ? "GET" : "POST";
        if (body != null)
        {
            request.ContentType = "application/json";
            request.Body = new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(body));
        }
        if (request.Method == "POST" && generation != null)
        {
            request.Headers["X-Studio-Generation"] = generation;
            request.Headers["X-CSRF-Token"] = csrf;
            request.Headers["X-Request-Revision"] = "1";
        }
        using var stream = new MemoryStream();
        context.Response.Body = stream;
        await (await engine.Handle(context)).ExecuteAsync(context);
        var text = System.Text.Encoding.UTF8.GetString(stream.ToArray());
        Assert.DoesNotContain(Secret, text);
        Assert.DoesNotContain(PrivateText, text);
        Assert.Equal(expected, context.Response.StatusCode);
        if (expected == 204) return default;
        if (expected == 429) Assert.Equal(JsonSerializer.Deserialize<JsonElement>(text)
            .GetProperty("retryAfterSeconds").ToString(), context.Response.Headers.RetryAfter.ToString());
        var reply = JsonSerializer.Deserialize<JsonElement>(text);
        if (route == "session" && expected == 200)
        {
            generation = reply.GetProperty("generation").GetString();
            csrf = context.Response.Headers["X-CSRF-Token"];
        }
        return reply;
    }

    [Fact]
    public async Task Discovery_must_not_ignore_a_supplied_organization_pin()
    {
        await Send("start", new { mode = "discover", approved = true, clientId = ClientId, tenantId = Tenant,
            organizationId = Org }, 400);
        Assert.Equal(0, logins);
        Assert.Empty(wire.Reads);
    }

    [Fact]
    public async Task Picker_rejects_ambiguous_discovery_before_display()
    {
        login.Options = [Target, Other with { Origin = Target.Origin }];
        await Send("start", SignIn, 403);
        login.Options = [Target, Other with { OrganizationId = Target.OrganizationId }];
        await Send("start", Discover, 403);
        await Send("session", expected: 401);
        Assert.Empty(wire.Reads);
    }

    [Theory]
    [InlineData("signIn")]
    [InlineData("url")]
    [InlineData("manual")]
    [InlineData("connectionString")]
    public async Task Changed_account_during_resource_consent_cannot_use_an_earlier_discovery(string mode)
    {
        login.SwapDuringConsent = true;
        if (mode == "signIn")
        {
            await Send("start", SignIn, 204);
            await Send("session");
            await Send("connections", new { profileKey = "org-" + Org.ToString("N") }, 403);
        }
        else
        {
            object request = mode switch { "url" => UrlOnly, "manual" => Manual, _ => Connection() };
            await Send("start", request, 403);
        }
        await Send("session", expected: 401);
        Assert.Empty(wire.Reads);
    }

    [Fact]
    public async Task Missing_dataverse_user_binding_must_stop_before_privilege_probe()
    {
        wire.UserId = Guid.Empty;
        await Send("start", UrlOnly, 503);
        Assert.EndsWith("/WhoAmI", Assert.Single(wire.Reads));
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Sign_in_lists_without_reading_then_connects_only_the_explicit_selection()
    {
        login.Options = [Other, Target];
        await Send("start", SignIn, 204);
        Assert.Equal(1, accountPrompts);
        Assert.Equal(0, probes);
        var picker = await Send("session");
        Assert.Equal(JsonValueKind.Null, picker.GetProperty("activeScope").ValueKind);
        Assert.False(picker.GetProperty("capabilities").GetProperty("investigate").GetBoolean());
        Assert.Equal("Demo", picker.GetProperty("operatorLabel").GetString());
        var profiles = picker.GetProperty("profiles");
        Assert.Equal(2, profiles.GetArrayLength());
        Assert.Equal(Target.Origin.Host, profiles[1].GetProperty("tenantLabel").GetString());
        Assert.DoesNotContain(ClientId.ToString(), picker.GetRawText());
        Assert.DoesNotContain(Tenant.ToString(), picker.GetRawText());
        await Send("searches", Search, 403);
        await Send("connections", new { profileKey = "org-" + Guid.NewGuid().ToString("N") }, 403);
        await Send("connections", new { profileKey = profiles[1].GetProperty("profileKey"), origin = Origin }, 400);
        Assert.Empty(wire.Reads);
        Assert.Empty(login.Connections);
        var before = generation;
        await Send("connections", new { profileKey = profiles[1].GetProperty("profileKey") }, 204);
        Assert.Equal(Target, Assert.Single(login.Connections));
        Assert.EndsWith("/WhoAmI", wire.Reads[0]);
        Assert.Contains("plugintracelogs", wire.Reads[1]);
        var connected = await Send("session");
        Assert.NotEqual(before, generation);
        Assert.Equal(Org, connected.GetProperty("activeScope").GetProperty("organizationId").GetGuid());
        Assert.Equal(1, logins);
        await Send("disconnect", expected: 204);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task One_discovered_sandbox_still_requires_selection_and_trace_denial_preserves_only_the_picker()
    {
        await Send("start", SignIn, 204);
        var picker = await Send("session");
        var firstGeneration = generation;
        var key = Assert.Single(picker.GetProperty("profiles").EnumerateArray()).GetProperty("profileKey");
        Assert.Empty(wire.Reads);
        wire.Denied = true;
        var denied = await Send("connections", new { profileKey = key }, 403);
        Assert.Equal("sandbox_trace_denied", denied.GetProperty("code").GetString());
        await Send("connections", new { profileKey = key }, 403); // The previous CSRF token is retired.
        var retry = await Send("session");
        Assert.NotEqual(firstGeneration, generation);
        Assert.Equal(picker.GetProperty("expiresAt").GetString(), retry.GetProperty("expiresAt").GetString());
        Assert.Equal(JsonValueKind.Null, retry.GetProperty("activeScope").ValueKind);
        await Send("searches", Search, 403);
        wire.Denied = false;
        await Send("connections", new { profileKey = key }, 204);
        Assert.Equal(1, logins);
        Assert.Equal(1, accountPrompts);
        Assert.Equal(Org, (await Send("session")).GetProperty("activeScope").GetProperty("organizationId").GetGuid());
    }

    [Fact]
    public async Task Switching_to_a_denied_sandbox_drops_the_prior_investigation_and_allows_a_new_choice()
    {
        login.Options = [Target, Other];
        await Send("start", SignIn, 204);
        var profiles = (await Send("session")).GetProperty("profiles");
        var sales = new { profileKey = profiles[0].GetProperty("profileKey") };
        await Send("connections", sales, 204);
        var active = await Send("session");
        var originalGeneration = generation;
        await Send("searches", Search);
        wire.ExpectedOrigin = Other.Origin.GetLeftPart(UriPartial.Authority);
        wire.Expected = Other.OrganizationId;
        wire.Denied = true;
        var denial = await Send("connections", new { profileKey = profiles[1].GetProperty("profileKey") }, 403);
        Assert.Equal("sandbox_trace_denied", denial.GetProperty("code").GetString());
        var next = await Send("session");
        Assert.Equal(JsonValueKind.Null, next.GetProperty("activeScope").ValueKind);
        Assert.Equal(active.GetProperty("expiresAt").GetString(), next.GetProperty("expiresAt").GetString());
        Assert.NotEqual(originalGeneration, generation);
        await Send("searches", Search, 403);
        wire.ExpectedOrigin = Origin;
        wire.Expected = Org;
        wire.Denied = false;
        await Send("connections", sales, 204);
        Assert.Equal(1, logins);
        Assert.Equal(Org, (await Send("session")).GetProperty("activeScope").GetProperty("organizationId").GetGuid());
    }

    [Fact]
    public async Task Sign_in_rejects_an_unapproved_request_or_any_profile_override_before_prompting()
    {
        await Send("start", new { mode = "signIn" }, 400);
        foreach (var field in new[] { "tenantId", "clientId", "organizationId", "origin", "accessToken", "connectionString" })
        {
            var body = new Dictionary<string, object?> { ["mode"] = "signIn", ["approved"] = true,
                [field] = field == "origin" ? Origin : Org.ToString() };
            await Send("start", body, 400);
            body[field] = null;
            await Send("start", body, 400);
        }
        Assert.Equal(0, logins);
        Assert.Equal(0, probes);
        Assert.Empty(wire.Reads);
    }

    [Fact]
    public async Task Empty_or_cancelled_discovery_and_missing_tenant_leave_no_session()
    {
        login.Options = [];
        var empty = await Send("start", SignIn, 403);
        Assert.Equal("no_sandboxes", empty.GetProperty("code").GetString());
        await Send("session", expected: 401);
        login.CancelDiscovery = true;
        var cancelled = await Send("start", SignIn, 403);
        Assert.Equal("cancelled", cancelled.GetProperty("code").GetString());
        login.CancelDiscovery = false;
        login.Options = [Target];
        login.CurrentTenantId = null;
        await Send("start", SignIn, 403);
        login.CurrentTenantId = Guid.Empty;
        await Send("start", SignIn, 403);
        login.CurrentTenantId = Guid.NewGuid();
        await Send("start", Discover, 403);
        await Send("session", expected: 401);
        Assert.Empty(wire.Reads);
    }

    [Fact]
    public async Task Sign_in_does_not_allow_tenant_drift_when_selecting_a_profile()
    {
        await Send("start", SignIn, 204);
        var picker = await Send("session");
        login.CurrentTenantId = Guid.NewGuid();
        await Send("connections", new { profileKey = picker.GetProperty("profiles")[0].GetProperty("profileKey") }, 403);
        Assert.Empty(wire.Reads);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Url_uses_publisher_and_resolved_directory_pins_one_sandbox_and_rechecks_on_switch()
    {
        var options = await Send("options");
        Assert.True(options.GetProperty("urlSignIn").GetBoolean());
        Assert.True(options.GetProperty("accountSignIn").GetBoolean());
        Assert.Equal(2, options.EnumerateObject().Count());
        login.Options = [Other, Target];
        await Send("start", UrlOnly, 204);
        Assert.Equal(1, probes);
        Assert.Equal(1, logins);
        Assert.EndsWith("/WhoAmI", wire.Reads[0]);
        Assert.Contains("plugintracelogs", wire.Reads[1]);
        var session = await Send("session");
        var profile = Assert.Single(session.GetProperty("profiles").EnumerateArray());
        Assert.Equal(Target.Name, profile.GetProperty("label").GetString());
        Assert.Equal(Org, session.GetProperty("activeScope").GetProperty("organizationId").GetGuid());
        Assert.False(session.GetProperty("capabilities").GetProperty("revealOriginal").GetBoolean());
        login.Options = [Target with { OrganizationId = Guid.NewGuid() }];
        await Send("connections", new { profileKey = profile.GetProperty("profileKey").GetString() }, 403);
        Assert.Equal(1, probes);
        Assert.Equal(2, logins);
        await Send("session", expected: 401);
    }

    [Theory]
    [InlineData("tenantId", "aaaaaaaa-1111-4111-8111-123456789abc", 400)]
    [InlineData("clientId", "bbbbbbbb-2222-4222-8222-123456789abc", 400)]
    [InlineData("clientId", "00000000-0000-0000-0000-000000000000", 400)]
    [InlineData("clientId", null, 400)]
    [InlineData("organizationId", null, 400)]
    [InlineData("authority", "https://malformed.invalid", 400)]
    [InlineData("accessToken", Secret, 400)]
    [InlineData("origin", "https://test.crm4.dynamics.com:443/", 403)]
    [InlineData("origin", "https://test.crm4.dynamics.com/?token=" + Secret, 403)]
    [InlineData("origin", null, 400)]
    public async Task Url_rejects_overrides_and_invalid_requests_before_any_probe(string key, string? value, int status)
    {
        var body = new Dictionary<string, object?> { ["mode"] = "url", ["origin"] = Origin, ["approved"] = true };
        body[key] = value;
        await Send("start", body, status);
        Assert.Equal(0, probes);
        Assert.Equal(0, logins);
        Assert.Empty(wire.Reads);
    }

    [Fact]
    public async Task Url_requires_permission_and_an_unambiguous_tenant_before_opening_the_browser()
    {
        await Send("start", new { mode = "url", origin = Origin }, 400);
        Assert.Equal(0, probes);
        resolvedTenant = Guid.Empty;
        var error = await Send("start", UrlOnly, 403);
        Assert.Equal("tenant_discovery_failed", error.GetProperty("code").GetString());
        Assert.Equal(1, probes);
        Assert.Equal(0, logins);
        Assert.Empty(wire.Reads);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Url_stops_on_ambiguous_discovery_supplied_org_mismatch_verification_failure_or_denied_read()
    {
        login.Options = [Target, Other with { Origin = Target.Origin }];
        await Send("start", UrlOnly, 403);
        login.Options = [Target];
        await Send("start", new { mode = "url", approved = true, origin = Origin, organizationId = Other.OrganizationId }, 403);
        Assert.Empty(login.Connections);
        Assert.Empty(wire.Reads);
        wire.Expected = Guid.NewGuid();
        await Send("start", UrlOnly, 403);
        Assert.Single(wire.Reads);
        wire.Expected = Org;
        wire.Denied = true;
        var result = await Send("start", UrlOnly, 403);
        Assert.Equal("trace_access_revoked", result.GetProperty("code").GetString());
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task No_sign_in_without_consent_or_on_sample_and_stale_generations_cannot_read()
    {
        await Send("session", expected: 401);
        await Send("start", new { mode = "discover", tenantId = Tenant, clientId = ClientId }, 400);
        await Send("start", new { mode = "sample", accessToken = Secret }, 400);
        await Send("start", new { mode = "sample" }, 204);
        await Send("session");
        await Send("connections", new { profileKey = "sales-uat" }, 204);
        await Send("searches", Search, 403);
        await Send("session");
        generation = "obsolete";
        await Send("searches", Search, 409);
        Assert.Equal(0, logins);
        Assert.Empty(wire.Reads);
    }

    [Fact]
    public async Task Manual_destination_must_match_discovered_sandbox()
    {
        await Send("start", new { mode = "manual", tenantId = Tenant, clientId = ClientId, approved = true,
            origin = "https://another.crm4.dynamics.com", organizationId = Org }, 403);
        Assert.Empty(wire.Reads);
        await Send("session", expected: 401);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Connection_string_pins_only_the_requested_origin_and_rechecks_on_account_change(bool includeId)
    {
        login.Options = [Other, Target];
        var input = Connection();
        input["origin"] = Origin.ToUpperInvariant() + "/";
        if (includeId) input["organizationId"] = Org;
        await Send("start", input, 204);
        Assert.EndsWith("/WhoAmI", wire.Reads[0]);
        Assert.Contains("plugintracelogs", wire.Reads[1]);
        var session = await Send("session");
        var profile = Assert.Single(session.GetProperty("profiles").EnumerateArray());
        Assert.Equal(Target.Name, profile.GetProperty("label").GetString());
        Assert.Equal(Org, session.GetProperty("activeScope").GetProperty("organizationId").GetGuid());
        Assert.False(session.GetProperty("capabilities").GetProperty("revealOriginal").GetBoolean());
        await Send("connections", new { profileKey = "org-" + Other.OrganizationId.ToString("N") }, 403);
        login.Options = [Target with { OrganizationId = Guid.NewGuid() }];
        await Send("connections", new { profileKey = profile.GetProperty("profileKey").GetString() }, 403);
        Assert.Equal(2, logins);
        Assert.Equal(Target, Assert.Single(login.Connections));
        await Send("session", expected: 401);
    }

    [Theory]
    [InlineData("tenantId", "00000000-0000-0000-0000-000000000000", 400)]
    [InlineData("clientId", "invalid", 400)]
    [InlineData("organizationId", null, 400)]
    [InlineData("organizationId", "invalid", 400)]
    [InlineData("organizationId", "00000000-0000-0000-0000-000000000000", 403)]
    [InlineData("connectionString", "AuthType=OAuth;Password=" + Secret, 400)]
    [InlineData("clientSecret", Secret, 400)]
    [InlineData("origin", null, 400)]
    [InlineData("origin", "https://test.crm4.dynamics.com:443", 403)]
    [InlineData("origin", "https://test.crm4.dynamics.com/../", 403)]
    [InlineData("origin", "https://globaldisco.crm.dynamics.com", 403)]
    [InlineData("origin", "https://test.crm4.dynamics.com/?secret=" + Secret, 403)]
    [InlineData("mode", "manual", 403)]
    public async Task Invalid_or_unexpected_connection_fields_are_rejected_before_auth(string key, string? value, int status)
    {
        var input = Connection();
        input[key] = value;
        await Send("start", input, status);
        Assert.Equal(0, logins);
        Assert.Empty(wire.Reads);
    }

    [Fact]
    public async Task Connection_string_requires_approval_and_an_unambiguous_discovered_match()
    {
        var input = Connection();
        input.Remove("approved");
        await Send("start", input, 400);
        Assert.Equal(0, logins);
        input["approved"] = true;
        login.Options = [Other];
        await Send("start", input, 403);
        login.Options = [Target];
        input["organizationId"] = Other.OrganizationId;
        await Send("start", input, 403);
        input["organizationId"] = Org;
        login.Options = [Target, Other with { Origin = Target.Origin }];
        await Send("start", input, 403);
        input.Remove("organizationId");
        await Send("start", input, 403);
        login.Options = [Target, Other with { OrganizationId = Org }];
        await Send("start", input, 403);
        login.Options = [Target with { OrganizationId = Guid.Empty }];
        await Send("start", input, 403);
        Assert.Empty(login.Connections);
        Assert.Empty(wire.Reads);
        await Send("session", expected: 401);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Mismatch_stops_before_probe(bool useConnectionString)
    {
        wire.Expected = Guid.NewGuid();
        var result = await Send("start", useConnectionString ? Connection() : Manual, 403);
        Assert.Equal("scope_denied", result.GetProperty("code").GetString());
        Assert.Single(wire.Reads);
        await Send("session", expected: 401);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Denied_probe_never_activates(bool useConnectionString)
    {
        wire.Denied = true;
        await Send("start", useConnectionString ? Connection() : Manual, 403);
        Assert.Equal(2, wire.Reads.Count);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Discovery_requires_selection_and_a_new_account_must_rediscover()
    {
        await Send("start", Discover, 204);
        var disconnected = await Send("session");
        var profile = disconnected.GetProperty("profiles")[0].GetProperty("profileKey").GetString();
        Assert.Equal(JsonValueKind.Null, disconnected.GetProperty("activeScope").ValueKind);
        await Send("connections", new { profileKey = "unknown" }, 403);
        Assert.Empty(wire.Reads);
        await Send("connections", new { profileKey = profile }, 204);
        var connected = await Send("session");
        Assert.Equal("unknown", connected.GetProperty("activeScope").GetProperty("loggingSetting").GetString());
        login.Options = [];
        await Send("connections", new { profileKey = profile }, 403);
        await Send("session", expected: 401);
        Assert.Equal(2, logins);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Live_adapter_keeps_details_masked_and_scoped_to_members(bool useConnectionString)
    {
        await Send("start", useConnectionString ? Connection() : Manual, 204);
        await Send("session");
        var search = await Send("searches", Search);
        var searchRef = search.GetProperty("readRef").GetString();
        var investigation = await Send("investigations", new { searchRef, hitId = Id });
        var investigationRef = investigation.GetProperty("readRef").GetString();
        Assert.Contains(wire.Reads, url => url.Contains("correlationid%20eq%20" + Correlation));
        var before = wire.Reads.Count;
        await Send("details", new { investigationRef, traceLogId = Guid.NewGuid(), field = "messageBlock" }, 404);
        Assert.Equal(before, wire.Reads.Count);
        var details = new { investigationRef, traceLogId = Id, field = "messageBlock" };
        var body = await Send("details", details);
        Assert.Equal("Error: [masked]", body.GetProperty("value").GetProperty("text").GetString());
        wire.DenyField = true;
        await Send("details", details, 403);
        await Send("session");
        wire.Denied = true;
        await Send("session", expected: 403);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Disconnect_cancels_pending_data_and_no_session_remains()
    {
        await Send("start", Manual, 204);
        await Send("session");
        wire.Delay = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var read = Send("searches", Search, 409);
        await wire.Delay.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await Send("disconnect", expected: 204);
        await read.WaitAsync(TimeSpan.FromSeconds(3));
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Cancelled_reauthentication_cannot_restore_a_previous_account()
    {
        await Send("start", Manual, 204);
        await Send("session");
        login.Cancel = true;
        await Send("connections", new { profileKey = "org-" + Org.ToString("N") }, 403);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Closing_during_discovery_cannot_publish_an_authenticated_session()
    {
        login.DuringDiscovery = engine.Disconnect;
        await Send("start", SignIn, 409);
        await Send("session", expected: 401);
        Assert.Empty(wire.Reads);
    }

    [Fact]
    public async Task Grant_expiry_cancels_inflight_work_without_polling_and_forces_discovery()
    {
        login.Expiry = clock.GetUtcNow().AddMinutes(5);
        await Send("start", Manual, 204);
        await Send("session");
        wire.Delay = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var read = Send("searches", Search, 409);
        await wire.Delay.Task.WaitAsync(TimeSpan.FromSeconds(3));
        clock.Advance(TimeSpan.FromMinutes(5));
        await read.WaitAsync(TimeSpan.FromSeconds(3));
        await Send("session", expected: 401);
        await Send("start", Manual, 403);
        login.Expiry = clock.GetUtcNow().AddMinutes(20);
        await Send("start", Manual, 204);
        await Send("session");
        Assert.Equal(3, logins);
    }

    [Fact]
    public async Task Picker_deadline_is_preserved_even_when_the_resource_grant_outlasts_it()
    {
        login.Expiry = clock.GetUtcNow().AddHours(2);
        await Send("start", Discover, 204);
        var picker = await Send("session");
        clock.Advance(TimeSpan.FromMinutes(55));
        await Send("connections", new { profileKey = "org-" + Org.ToString("N") }, 204);
        var active = await Send("session");
        Assert.Equal(picker.GetProperty("expiresAt").GetDateTime(), active.GetProperty("expiresAt").GetDateTime());
        clock.Advance(TimeSpan.FromMinutes(5));
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Signing_in_again_does_not_restore_the_old_handles_or_private_workspace()
    {
        await Send("start", Manual, 204);
        await Send("session");
        var old = (generation, csrf);
        var searchRef = (await Send("searches", Search)).GetProperty("readRef").GetString();
        await Send("views", new { action = "save", name = "Temporary", query = Search });
        await Send("disconnect", expected: 204);
        await Send("start", Manual, 204);
        await Send("searches", Search, 403);
        await Send("session");
        Assert.NotEqual(old.generation, generation);
        Assert.NotEqual(old.csrf, csrf);
        var current = generation;
        generation = old.generation;
        await Send("searches", Search, 409);
        generation = current;
        await Send("investigations", new { searchRef, hitId = Id }, 409);
        var views = await Send("views", new { action = "list" });
        Assert.Empty(views.GetProperty("views").EnumerateArray());
    }

    [Fact]
    public async Task Changing_organization_cancels_a_pending_read()
    {
        login.Options = [Target, Other];
        await Send("start", Discover, 204);
        await Send("session");
        await Send("connections", new { profileKey = "org-" + Org.ToString("N") }, 204);
        await Send("session");
        wire.Delay = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var read = Send("searches", Search, 409);
        await wire.Delay.Task.WaitAsync(TimeSpan.FromSeconds(3));
        wire.Expected = Other.OrganizationId;
        wire.ExpectedOrigin = Other.Origin.GetLeftPart(UriPartial.Authority);
        await Send("connections", new { profileKey = "org-" + Other.OrganizationId.ToString("N") }, 204);
        await read.WaitAsync(TimeSpan.FromSeconds(3));
        Assert.Equal(Other.OrganizationId, (await Send("session")).GetProperty("activeScope").GetProperty("organizationId").GetGuid());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Signout_or_expiry_during_resource_consent_cancels_the_pending_selection(bool signOut)
    {
        await Send("start", Discover, 204);
        await Send("session");
        login.WaitForConsent = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var connect = Send("connections", new { profileKey = "org-" + Org.ToString("N") }, 409);
        await login.WaitForConsent.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await Send("start", SignIn, 409);
        if (signOut)
        {
            var valid = csrf;
            csrf = "invalid";
            await Send("disconnect", expected: 403);
            csrf = valid;
            await Send("disconnect", expected: 204);
        }
        else clock.Advance(TimeSpan.FromHours(1));
        await connect.WaitAsync(TimeSpan.FromSeconds(3));
        await Send("session", expected: 401);
        Assert.Empty(wire.Reads);
    }

    [Theory]
    [InlineData("sales-uat", "reader")]
    [InlineData("sales-uat", "summary")]
    [InlineData("sales-uat", "denied")]
    [InlineData("service-qa", "reader")]
    [InlineData("service-qa", "summary")]
    [InlineData("service-qa", "denied")]
    public async Task Role_matrix_applies_to_direct_commands_on_both_sandboxes(string alias, string identity)
    {
        var matrix = SandboxMatrixTests.Matrix;
        Assert.True(matrix.GetProperty("environments").TryGetProperty(alias, out _));
        var rights = matrix.GetProperty("roles").GetProperty(identity);
        var investigate = rights.GetProperty("summary").GetBoolean();
        var masked = rights.GetProperty("masked").GetBoolean();
        var target = alias == "sales-uat" ? Target : Other;
        login.Options = [Target, Other];
        wire.Expected = target.OrganizationId;
        wire.ExpectedOrigin = target.Origin.GetLeftPart(UriPartial.Authority);
        var bound = new TracePrincipal(ClientId, Tenant, login.Subject, wire.Expected, wire.UserId, target.Origin);
        role = p => p != bound ? TraceAccess.Denied : identity switch
        {
            "reader" => TraceAccess.Masked,
            "summary" => TraceAccess.Summary,
            _ => TraceAccess.Denied
        };
        await Send("start", SignIn, 204);
        await Send("session");
        await Send("connections", new { profileKey = "org-" + wire.Expected.ToString("N") }, investigate ? 204 : 403);
        var snapshot = await Send("session");
        var capabilities = snapshot.GetProperty("capabilities");
        Assert.Equal(investigate, capabilities.GetProperty("investigate").GetBoolean());
        Assert.Equal(masked, capabilities.GetProperty("inspectMaskedText").GetBoolean());
        Assert.False(capabilities.GetProperty("revealOriginal").GetBoolean());
        Assert.False(capabilities.GetProperty("exportDiagnostics").GetBoolean());
        if (!investigate)
        {
            var before = wire.Reads.Count;
            await Send("searches", Search, 403);
            await Send("investigations", new { hitId = Id }, 403);
            await Send("details", new { traceLogId = Id }, 403);
            Assert.Equal(before, wire.Reads.Count);
            return;
        }
        var investigationRef = await Investigation();
        foreach (var field in new[] { "messageBlock", "exceptionDetails" })
        {
            var count = wire.Reads.Count;
            var body = await Send("details", new { investigationRef, traceLogId = Id, field }, masked ? 200 : 403);
            if (masked) Assert.Equal("Error: [masked]", body.GetProperty("value").GetProperty("text").GetString());
            else Assert.Equal(count, wire.Reads.Count);
        }
        if (!masked)
        {
            role = _ => TraceAccess.Masked;
            Assert.False((await Send("session")).GetProperty("capabilities").GetProperty("inspectMaskedText").GetBoolean());
        }
    }

    private async Task<string> Investigation()
    {
        var searchRef = (await Send("searches", Search)).GetProperty("readRef").GetString();
        var result = await Send("investigations", new { searchRef, hitId = Id });
        return result.GetProperty("readRef").GetString()!;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Incomplete_or_unavailable_policy_never_grants_access(bool unavailable)
    {
        role = _ => unavailable ? throw new IOException(PrivateText) : (TraceAccess)99;
        await Send("start", Manual, 403);
        await Send("session", expected: 401);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Revocation_before_or_during_a_detail_fetch_discards_its_result(bool late)
    {
        await Send("start", Manual, 204);
        await Send("session");
        var investigationRef = await Investigation();
        var count = wire.Reads.Count;
        void Revoke() => role = _ => TraceAccess.Summary;
        if (late) wire.DuringBody = Revoke;
        else Revoke();
        var denied = await Send("details", new { investigationRef, traceLogId = Id, field = "messageBlock" }, 403);
        Assert.Equal("trace_access_revoked", denied.GetProperty("code").GetString());
        Assert.False(denied.TryGetProperty("value", out _));
        Assert.Equal(count + (late ? 1 : 0), wire.Reads.Count);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Directory_drift_invalidates_an_established_grant_before_any_read()
    {
        await Send("start", Manual, 204);
        await Send("session");
        var count = wire.Reads.Count;
        login.CurrentTenantId = Guid.NewGuid();
        await Send("searches", Search, 403);
        Assert.Equal(count, wire.Reads.Count);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Windows_policy_is_required_even_with_a_successful_delegated_probe()
    {
        using var defaultEngine = new DesktopSession(http, (_, _) => login, ClientId, (_, _) => Task.FromResult(Tenant));
        var ctx = new DefaultHttpContext { RequestServices = services };
        ctx.Request.Method = "POST";
        ctx.Request.Path = "/desktop/start";
        ctx.Request.ContentType = "application/json";
        ctx.Request.Body = new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(Manual));
        await (await defaultEngine.Handle(ctx)).ExecuteAsync(ctx);
        Assert.Equal(403, ctx.Response.StatusCode);
        Assert.Contains(wire.Reads, url => url.Contains("$top=1"));
    }

    [Fact]
    public async Task Renewing_a_policy_cannot_extend_an_existing_session()
    {
        policyEnd = clock.GetUtcNow().AddMinutes(3);
        await Send("start", Manual, 204);
        var original = await Send("session");
        Assert.Equal(policyEnd, original.GetProperty("expiresAt").GetDateTimeOffset());
        policyEnd = policyEnd.AddMinutes(5);
        clock.Advance(TimeSpan.FromMinutes(3));
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Permission_loss_during_retry_backoff_prevents_another_field_request()
    {
        await Send("start", Manual, 204);
        await Send("session");
        var investigationRef = await Investigation();
        wire.Throttle = true;
        wire.DuringBody = () => role = _ => TraceAccess.Denied;
        var before = wire.Reads.Count;
        await Send("details", new { investigationRef, traceLogId = Id, field = "exceptionDetails" }, 403);
        Assert.Equal(before + 1, wire.Reads.Count);
        await Send("session", expected: 401);
    }

    private static string Key(Sandbox target) => "org-" + target.OrganizationId.ToString("N");
    private static string[] Keys(JsonElement result, string property) =>
        result.GetProperty(property).EnumerateArray().Select(x => x.GetString()!).ToArray();

    private async Task<JsonElement> Hints(string action = "list", Sandbox? target = null) =>
        await Send("destinations", target is null ? new { action } : new { action, profileKey = Key(target) });

    private async Task Pick(Sandbox target)
    {
        wire.Expected = target.OrganizationId;
        wire.ExpectedOrigin = target.Origin.GetLeftPart(UriPartial.Authority);
        await Send("connections", new { profileKey = Key(target) }, 204);
        await Send("session");
    }

    [Fact]
    public async Task Recent_order_favourites_removal_and_duplicate_prevention_use_only_current_profile_keys()
    {
        login.Options = [Target, Other];
        await Send("start", SignIn, 204);
        await Send("session");
        var empty = await Hints();
        Assert.Equal(generation, empty.GetProperty("generation").GetString());
        Assert.Empty(Keys(empty, "recents"));
        await Hints("favourite", Target);
        var favourite = await Hints("favourite", Target);
        Assert.Equal([Key(Target)], Keys(favourite, "favourites"));
        Assert.DoesNotContain(Origin, favourite.GetRawText());
        await Pick(Target);
        await Pick(Other);
        await Pick(Target);
        Assert.Equal(3, login.Refreshes);
        Assert.Equal([Key(Target), Key(Other)], Keys(await Hints(), "recents"));
        Assert.Equal([Key(Other)], Keys(await Hints("removeRecent", Target), "recents"));
        Assert.Empty(Keys(await Hints("unfavourite", Target), "favourites"));
        await Send("destinations", new { action = "favourite", profileKey = "unknown" }, 403);
        await Send("destinations", new { action = "favourite", profileKey = Key(Target), origin = Origin }, 400);
        await Send("destinations", new { action = "forget", profileKey = Key(Target) }, 400);
        await Send("destinations", new { action = "invalid" }, 400);
        var before = generation;
        generation = "old-generation";
        await Send("destinations", new { action = "forget" }, 409);
        generation = before;
        await Send("session");
    }

    [Fact]
    public async Task Signout_keeps_hints_isolated_by_subject_and_directory_and_forget_clears_only_the_active_owner()
    {
        var account = login.Subject;
        var second = Guid.NewGuid();
        async Task<JsonElement> Open(Guid subject, Guid tenant)
        {
            login.Subject = subject;
            login.CurrentTenantId = tenant;
            await Send("start", SignIn, 204);
            await Send("session");
            return await Hints();
        }
        await Open(account, Tenant);
        await Hints("favourite", Target);
        await Pick(Target);
        await Send("disconnect", expected: 204);
        var someone = await Open(second, Tenant);
        Assert.Empty(Keys(someone, "favourites"));
        Assert.Empty(Keys(someone, "recents"));
        await Hints("favourite", Target);
        await Send("disconnect", expected: 204);
        var other = await Open(account, Guid.NewGuid());
        Assert.Empty(Keys(other, "favourites"));
        Assert.Empty(Keys(other, "recents"));
        await Send("disconnect", expected: 204);
        var back = await Open(account, Tenant);
        Assert.Equal([Key(Target)], Keys(back, "favourites"));
        Assert.Equal([Key(Target)], Keys(back, "recents"));
        await Send("destinations", new { action = "forget" }, 204);
        await Send("session", expected: 401);
        var after = await Open(account, Tenant);
        Assert.Empty(Keys(after, "favourites"));
        Assert.Empty(Keys(after, "recents"));
        await Send("disconnect", expected: 204);
        Assert.Equal([Key(Target)], Keys(await Open(second, Tenant), "favourites"));
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("origin")]
    [InlineData("renamed")]
    [InlineData("denied")]
    public async Task Reopening_requires_fresh_discovery_and_current_permissions(string problem)
    {
        await Send("start", SignIn, 204);
        await Send("session");
        await Hints("favourite", Target);
        await Pick(Target);
        await Send("disconnect", expected: 204);
        await Send("start", SignIn, 204);
        await Send("session");
        login.Options = problem switch
        {
            "missing" => [Other],
            "origin" => [Target with { Origin = Other.Origin }],
            "renamed" => [Target with { Name = "Renamed" }],
            _ => [Target]
        };
        var count = wire.Reads.Count;
        if (problem == "denied") role = _ => TraceAccess.Denied;
        await Send("connections", new { profileKey = Key(Target) }, 403);
        if (problem == "denied")
        {
            await Send("session");
            await Send("searches", Search, 403);
            Assert.Empty(Keys(await Hints(), "favourites"));
            Assert.Empty(Keys(await Hints(), "recents"));
        }
        else
        {
            Assert.Equal(count, wire.Reads.Count);
            await Send("session", expected: 401);
        }
    }

    [Fact]
    public async Task Forget_cancels_delayed_read_and_signs_out()
    {
        await Send("start", Manual, 204);
        await Send("session");
        wire.Delay = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var read = Send("searches", Search, 409);
        await wire.Delay.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await Send("destinations", new { action = "forget" }, 204);
        await read.WaitAsync(TimeSpan.FromSeconds(3));
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Revoked_access_removes_only_that_target_on_next_sign_in()
    {
        login.Options = [Target, Other];
        await Send("start", SignIn, 204);
        await Send("session");
        await Hints("favourite", Target);
        await Hints("favourite", Other);
        await Pick(Target);
        role = _ => TraceAccess.Denied;
        await Send("searches", Search, 403);
        await Send("start", SignIn, 204);
        await Send("session");
        var hints = await Hints();
        Assert.Equal([Key(Other)], Keys(hints, "favourites"));
        Assert.Empty(Keys(hints, "recents"));
    }

    [Fact]
    public async Task Cancelled_consent_preserves_a_favourite_without_adding_a_recent()
    {
        await Send("start", SignIn, 204);
        await Send("session");
        await Hints("favourite", Target);
        login.Cancel = true;
        await Send("connections", new { profileKey = Key(Target) }, 403);
        await Send("start", SignIn, 204);
        await Send("session");
        var hints = await Hints();
        Assert.Equal([Key(Target)], Keys(hints, "favourites"));
        Assert.Empty(Keys(hints, "recents"));
    }

    [Fact]
    public async Task Recent_filter_limits_to_five_verified_connections_and_drops_a_changed_origin()
    {
        var targets = Enumerable.Range(1, 6).Select(i => Sandbox.Manual($"Example {i}",
            $"https://test{i}.crm.dynamics.com", Guid.NewGuid())).ToArray();
        login.Options = targets;
        await Send("start", SignIn, 204);
        await Send("session");
        foreach (var target in targets) await Pick(target);
        Assert.Equal(targets.Reverse().Take(5).Select(Key), Keys(await Hints(), "recents"));
        await Hints("favourite", targets[5]);
        await Send("disconnect", expected: 204);
        login.Options = [targets[5] with { Origin = Other.Origin }, targets[4]];
        await Send("start", SignIn, 204);
        await Send("session");
        var changed = await Hints();
        Assert.Equal([Key(targets[4])], Keys(changed, "recents"));
        Assert.Empty(Keys(changed, "favourites"));
    }
}
