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
    private static readonly object Manual = new
    {
        mode = "manual", tenantId = Tenant, clientId = ClientId, approved = true, origin = Origin, organizationId = Org
    };
    private static readonly object Discover = new { mode = "discover", tenantId = Tenant, clientId = ClientId, approved = true };
    private static readonly object Search = new { kind = "traceLogId", id = Id };

    private sealed class Login : IDesktopIdentity
    {
        public Account? Current { get; private set; }
        public bool Empty;
        public bool Cancel;
        public Task<IReadOnlyList<Sandbox>> DiscoverAsync(CancellationToken token)
        {
            Current = new Account("Demo", Guid.NewGuid());
            return Task.FromResult<IReadOnlyList<Sandbox>>(Empty ? [] : [Sandbox.Manual("Example", Origin, Org)]);
        }
        public Task<AccessGrant> ConnectAsync(Sandbox target, bool changeAccount, CancellationToken token)
        {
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
    private int logins;

    public SessionTests()
    {
        http = new HttpClient(wire);
        engine = new DesktopSession(http, (tenant, client) =>
        {
            Assert.Equal(Tenant, tenant);
            Assert.Equal(ClientId, client);
            logins++;
            return login;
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
        request.Path = route == "start" ? "/desktop/start" : "/api/v1/" + route;
        request.Method = route == "session" ? "GET" : "POST";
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

    [Fact]
    public async Task Mismatch_stops_before_probe()
    {
        wire.Expected = Guid.NewGuid();
        var result = await Send("start", Manual, 403);
        Assert.Equal("scope_denied", result.GetProperty("code").GetString());
        Assert.Single(wire.Reads);
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task Denied_probe_never_activates()
    {
        wire.Denied = true;
        await Send("start", Manual, 403);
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
        login.Empty = true;
        await Send("connections", new { profileKey = profile }, 403);
        await Send("session", expected: 401);
        Assert.Equal(2, logins);
    }

    [Fact]
    public async Task Live_adapter_keeps_details_masked_and_scoped_to_members()
    {
        await Send("start", Manual, 204);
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
