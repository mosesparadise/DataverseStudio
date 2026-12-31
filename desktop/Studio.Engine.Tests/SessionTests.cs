using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Studio.Identity;
using Studio.Web;
using Xunit;

namespace Studio.Engine.Tests;

public sealed class SessionTests : IDisposable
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
        public IReadOnlyList<Sandbox> Options = [Target];
        public List<Sandbox> Connections { get; } = [];
        public bool Cancel;
        public Task<IReadOnlyList<Sandbox>> DiscoverAsync(CancellationToken token)
        {
            Current = new Account("Demo", Guid.NewGuid());
            return Task.FromResult(Options);
        }
        public Task<AccessGrant> ConnectAsync(Sandbox target, bool changeAccount, CancellationToken token)
        {
            Connections.Add(target);
            if (Cancel) throw new IdentityFailure("cancelled");
            Current ??= new Account("Demo", Guid.NewGuid());
            return Task.FromResult(new AccessGrant(Current, Secret, DateTimeOffset.UtcNow.AddMinutes(20)));
        }
    }

    private sealed class Wire : HttpMessageHandler
    {
        public Guid Expected = Org;
        public bool Denied;
        public bool DenyField;
        public List<string> Reads { get; } = [];
        public TaskCompletionSource? Delay;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal(Origin, request.RequestUri!.GetLeftPart(UriPartial.Authority));
            Assert.Equal("Bearer " + Secret, request.Headers.Authorization?.ToString());
            var url = request.RequestUri.PathAndQuery;
            Reads.Add(url);
            HttpResponseMessage Ok(object body) => new(HttpStatusCode.OK) { Content = JsonContent.Create(body, options: new JsonSerializerOptions()) };
            if (url.EndsWith("/WhoAmI")) return Ok(new { OrganizationId = Expected, UserId = ClientId });
            if (url.Contains("/organizations(")) return new(HttpStatusCode.Forbidden);
            Assert.StartsWith("/api/data/v9.2/plugintracelogs", url);
            if (Denied) return new(HttpStatusCode.Forbidden);
            if (url.Contains("$top=1")) return Ok(new { value = Array.Empty<object>() });
            if (url.Contains($"({Id})"))
            {
                if (DenyField) return new(HttpStatusCode.Forbidden);
                Assert.EndsWith(",messageblock", url);
                return Ok(new { plugintracelogid = Id, correlationid = Correlation, messageblock = "Error: " + PrivateText });
            }
            if (Delay != null)
            {
                Delay.TrySetResult();
                await Task.Delay(Timeout.InfiniteTimeSpan, token);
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
    private readonly Wire wire = new();
    private readonly Login login = new();
    private readonly HttpClient http;
    private readonly DesktopSession engine;
    private string? generation, csrf;
    private int logins, probes;
    private Guid resolvedTenant = Tenant;

    public SessionTests()
    {
        http = new HttpClient(wire);
        engine = new DesktopSession(http, (tenant, client) =>
        {
            Assert.Equal(Tenant, tenant);
            Assert.Equal(ClientId, client);
            logins++;
            return login;
        }, ClientId, (origin, token) =>
        {
            Assert.Equal(Target.Origin, origin);
            token.ThrowIfCancellationRequested();
            probes++;
            return Task.FromResult(resolvedTenant);
        });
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
        var reply = JsonSerializer.Deserialize<JsonElement>(text);
        if (route == "session" && expected == 200)
        {
            generation = reply.GetProperty("generation").GetString();
            csrf = context.Response.Headers["X-CSRF-Token"];
        }
        return reply;
    }

    [Fact]
    public async Task Url_uses_publisher_and_resolved_directory_pins_one_sandbox_and_rechecks_on_switch()
    {
        var options = await Send("options");
        Assert.True(Assert.Single(options.EnumerateObject()).Value.GetBoolean());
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
}
