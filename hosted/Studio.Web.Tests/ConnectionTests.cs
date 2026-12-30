using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using Studio.Catalog;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    private const string Session = "/api/v1/session";
    private const string Connections = "/api/v1/connections";
    private const string Disconnect = "/api/v1/disconnect";
    private const string Continue = "/auth/continue";
    private const string Sales = "sales-uat";
    private const string Service = "service-qa";
    private const string SalesId = "33333333-3333-4333-8333-333333333333";
    private const string ServiceId = "44444444-4444-4444-8444-444444444444";
    private const string SalesOrigin = "https://salesuat.crm4.dynamics.com";
    private const string ServiceOrigin = "https://serviceqa.crm.dynamics.com";
    private const string CookieName = "__Host-dvstudio=";
    private const string AccessToken = "synthetic-delegated-token";

    [Theory]
    [InlineData("anonymous", 401, "authentication_required")]
    [InlineData("no-origin", 403, "invalid_origin")]
    [InlineData("wrong-origin", 403, "invalid_origin")]
    [InlineData("no-csrf", 403, "invalid_csrf")]
    [InlineData("wrong-csrf", 403, "invalid_csrf")]
    [InlineData("no-generation", 400, "missing_generation")]
    [InlineData("wrong-generation", 409, "stale_generation")]
    [InlineData("missing-profile", 400, "invalid_request")]
    [InlineData("override", 400, "invalid_request")]
    [InlineData("duplicate", 400, "invalid_request")]
    [InlineData("unknown", 403, "profile_denied")]
    [InlineData("not-granted", 403, "profile_denied")]
    public async Task Reject_invalid_connections_before_sign_in(string scenario, int status, string code)
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        using var client = Client(host, scenario == "anonymous" ? null : Ticket(host, Bob));
        var body = scenario switch
        {
            "missing-profile" => "{}",
            "override" => """{"profileKey":"sales-uat","origin":"https://other.invalid"}""",
            "duplicate" => """{"profileKey":"service-qa","profileKey":"sales-uat"}""",
            "not-granted" => """{"profileKey":"service-qa"}""",
            "unknown" => """{"profileKey":"not-configured"}""",
            _ => """{"profileKey":"sales-uat"}"""
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, Connections)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json")
        };
        if (scenario != "no-origin")
            request.Headers.Add("Origin", scenario == "wrong-origin" ? "https://other.invalid" : Origin);
        if (scenario != "no-csrf")
            request.Headers.Add("X-CSRF-Token", scenario == "wrong-csrf" ? Generation : Csrf);
        if (scenario != "no-generation")
            request.Headers.Add("X-Studio-Generation", scenario == "wrong-generation" ? Csrf : Generation);

        using var response = await client.SendAsync(request);
        await RequireFault(response, status, code);
    }

    [Theory]
    [InlineData(Alice, Alice, Sales, SalesId, "all", 2)]
    [InlineData(Alice, Alice, Service, ServiceId, "all", 2)]
    [InlineData(Bob, Bob, Sales, SalesId, "unknown", 1)]
    [InlineData(Alice, Bob, Sales, SalesId, "unknown", 1)]
    public async Task A01_verified_account_owns_the_new_scope_until_disconnect(
        string initial, string selected, string profile, string organization, string setting, int profileCount)
    {
        using var upstream = new SyntheticServices(selected);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var challenge = await Begin(host, upstream, initial, profile);
        using var callback = await challenge.Submit(host, formPost: initial == Bob);
        Assert.Equal(HttpStatusCode.Redirect, callback.StatusCode);
        Assert.Equal("/", callback.Headers.Location!.OriginalString);
        Assert.Equal(1, upstream.Exchanges);
        Assert.Equal(3, upstream.Reads);
        Assert.Equal(challenge.CodeChallenge, upstream.RedeemedChallenge);
        var active = IssuedCookie(callback);
        Assert.NotEqual(challenge.Pending, active);
        await AssertRevoked(host, challenge.Pending);

        using var reader = Client(host, active);
        using var session = await reader.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
        Assert.True(session.Headers.CacheControl?.NoStore);
        var body = await session.Content.ReadAsStringAsync();
        Assert.DoesNotContain(AccessToken, body);
        Assert.DoesNotContain(SyntheticServices.DataverseUser, body);
        using var document = JsonDocument.Parse(body);
        var json = document.RootElement;
        var scope = json.GetProperty("activeScope");
        Assert.Equal(profile, scope.GetProperty("profileKey").GetString());
        Assert.Equal("Example reader", scope.GetProperty("accountLabel").GetString());
        Assert.Equal(organization, scope.GetProperty("organizationId").GetString());
        Assert.Equal(setting, scope.GetProperty("loggingSetting").GetString());
        Assert.Equal("unknown", scope.GetProperty("captureCoverage").GetString());
        var observedAt = scope.GetProperty("settingObservedAt");
        if (setting == "unknown")
            Assert.Equal(JsonValueKind.Null, observedAt.ValueKind);
        else
        {
            Assert.EndsWith("Z", observedAt.GetString());
            Assert.True(observedAt.GetDateTimeOffset() <= DateTimeOffset.UtcNow);
        }
        Assert.Equal(profileCount, json.GetProperty("profiles").GetArrayLength());
        Assert.True(json.GetProperty("capabilities").GetProperty("investigate").GetBoolean());

        var generation = json.GetProperty("generation").GetString()!;
        Assert.Equal("disabled", Assert.Single(session.Headers.GetValues("X-Studio-Trace-Reads")));
        var csrf = Assert.Single(session.Headers.GetValues("X-CSRF-Token"));
        var connected = host.Services.GetRequiredService<OperatorSessions>().Get(generation)!.Active!;
        var keys = host.Services.GetRequiredService<IDataProtectionProvider>();
        Assert.Equal(AccessToken, connected.OpenToken(keys));
        Assert.Throws<CryptographicException>(() => connected.OpenToken(new EphemeralDataProtectionProvider()));
        Assert.NotEqual(Generation, generation);
        Assert.NotEqual(Csrf, csrf);
        using var disconnect = Post(Disconnect, generation, csrf);
        using var disconnected = await reader.SendAsync(disconnect);
        Assert.Equal(HttpStatusCode.NoContent, disconnected.StatusCode);
        Assert.Empty(await disconnected.Content.ReadAsByteArrayAsync());
        Assert.Contains(disconnected.Headers.GetValues("Set-Cookie"), c =>
            c.StartsWith(CookieName + ";", StringComparison.Ordinal));
        await AssertRevoked(host, active);
    }

    [Theory]
    [InlineData("wrong-organization", 403, "scope_denied", 1)]
    [InlineData("denied-probe", 403, "trace_access_revoked", 2)]
    [InlineData("denied-account", 403, "profile_denied", 0)]
    [InlineData("grant-mismatch", 403, "profile_denied", 0)]
    [InlineData("grant-expired", 401, "authentication_required", 0)]
    [InlineData("wrong-tenant", 401, "authentication_required", 0)]
    [InlineData("wrong-nonce", 401, "authentication_required", 0)]
    public async Task A02_failed_verification_never_activates_or_returns_private_fields(
        string scenario, int status, string code, int reads)
    {
        using var upstream = new SyntheticServices(scenario == "denied-account" ? Bob : Alice, scenario);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var challenge = await Begin(host, upstream, Alice, Service);
        using var rejected = await challenge.Submit(host);
        await RequireFault(rejected, status, code);
        Assert.Equal(reads, upstream.Reads);
        await AssertDisconnected(host, challenge.Pending);
    }

    [Theory]
    [InlineData("application/json", false)]
    [InlineData("*/*", false)]
    [InlineData("text/html;q=0,application/json", false)]
    [InlineData("text/html,application/xhtml+xml,*/*;q=0.8", true)]
    public async Task Cancellation_leaves_no_active_scope_or_upstream_request(string accept, bool html)
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var challenge = await Begin(host, upstream, Alice, Sales);
        using var browser = Client(host, challenge.Cookies);
        browser.DefaultRequestHeaders.Accept.ParseAdd(accept);
        using var cancelled = await browser.GetAsync(QueryHelpers.AddQueryString(
            "/signin-oidc?error=access_denied&error_description=private", "state", challenge.State));
        if (html)
        {
            Assert.Equal(HttpStatusCode.Redirect, cancelled.StatusCode);
            Assert.Equal("/#connection-cancelled", cancelled.Headers.Location!.OriginalString);
            Assert.True(cancelled.Headers.CacheControl?.NoStore);
            Assert.Empty(await cancelled.Content.ReadAsStringAsync());
        }
        else await RequireFault(cancelled, 401, "authentication_required");
        await AssertDisconnected(host, challenge.Pending);
        Assert.Equal(0, upstream.Exchanges);
        Assert.Equal(0, upstream.Reads);
    }

    [Theory]
    [InlineData("wrong-organization", "scope_denied")]
    [InlineData("denied-probe", "trace_access_revoked")]
    [InlineData("wrong-nonce", "authentication_required")]
    [InlineData("grant-mismatch", "profile_denied")]
    public async Task Html_callback_exposes_only_a_fixed_fragment(string scenario, string expected)
    {
        using var upstream = new SyntheticServices(Alice, scenario);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var challenge = await Begin(host, upstream, Alice, Service);
        using var browser = Client(host, challenge.Cookies);
        browser.DefaultRequestHeaders.Accept.ParseAdd("text/html");
        using var failed = await browser.GetAsync(QueryHelpers.AddQueryString(
            "/signin-oidc?code=synthetic-code&returnUrl=https://other.example.test", "state", challenge.State));
        Assert.Equal(HttpStatusCode.Redirect, failed.StatusCode);
        Assert.Equal("/#connection-" + expected, failed.Headers.Location!.OriginalString);
        Assert.True(failed.Headers.CacheControl?.NoStore);
        Assert.Empty(await failed.Content.ReadAsStringAsync());
        await AssertDisconnected(host, challenge.Pending);
    }

    [Fact]
    public async Task Continue_and_callback_cannot_redeem_the_same_challenge_twice()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var challenge = await Begin(host, upstream, Alice, Sales);
        using var pending = Client(host, challenge.Pending);
        using var repeated = await pending.GetAsync(Continue);
        Assert.Equal(HttpStatusCode.Conflict, repeated.StatusCode);
        Assert.Null(repeated.Headers.Location);
        using var accepted = await challenge.Submit(host);
        Assert.Equal(HttpStatusCode.Redirect, accepted.StatusCode);
        using var replay = await challenge.Submit(host);
        Assert.InRange((int)replay.StatusCode, 400, 499);
        Assert.Null(replay.Headers.Location);
        Assert.Equal(1, upstream.Exchanges);
        Assert.Equal(3, upstream.Reads);
    }

    [Fact]
    public async Task Disconnect_invalidates_a_pending_callback_before_token_redemption()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var challenge = await Begin(host, upstream, Alice, Sales);
        await DisconnectPending(host, challenge.Pending);
        using var stale = await challenge.Submit(host);
        Assert.InRange((int)stale.StatusCode, 400, 499);
        Assert.Equal(0, upstream.Exchanges);
        Assert.Equal(0, upstream.Reads);
    }

    [Fact]
    public async Task Disconnect_during_WhoAmI_prevents_trace_probe_and_late_activation()
    {
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var upstream = new SyntheticServices(Alice)
        {
            BeforeWhoAmIReply = cancellation =>
            {
                started.SetResult();
                return release.Task.WaitAsync(cancellation);
            }
        };
        await using var deployment = upstream.Deployment();
        var host = await deployment.Start();
        var challenge = await Begin(host, upstream, Alice, Sales);
        var callback = challenge.Submit(host);
        try
        {
            await started.Task.WaitAsync(TimeSpan.FromSeconds(10));
            await DisconnectPending(host, challenge.Pending);
        }
        finally
        {
            release.SetResult();
        }
        using var stale = await callback.WaitAsync(TimeSpan.FromSeconds(10));
        await RequireFault(stale, 409, "stale_generation");
        Assert.Equal(1, upstream.Exchanges);
        Assert.Equal(1, upstream.Reads);
        await AssertRevoked(host, challenge.Pending);
    }

    private static async Task DisconnectPending(WebApplication host, string cookie)
    {
        using var pending = Client(host, cookie);
        using var response = await pending.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        using var disconnect = Post(Disconnect, document.RootElement.GetProperty("generation").GetString()!,
            Assert.Single(response.Headers.GetValues("X-CSRF-Token")));
        using var disconnected = await pending.SendAsync(disconnect);
        Assert.Equal(HttpStatusCode.NoContent, disconnected.StatusCode);
    }

    private static async Task RequireFault(HttpResponseMessage response, int status, string code)
    {
        Assert.Equal(status, (int)response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.False(response.Headers.Contains("X-CSRF-Token"));
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(["code", "diagnosticRef"], document.RootElement.EnumerateObject().Select(p => p.Name).Order());
        Assert.Equal(code, document.RootElement.GetProperty("code").GetString());
        Assert.Matches("^[A-Za-z0-9_-]{16,256}$", document.RootElement.GetProperty("diagnosticRef").GetString());
    }

    private static async Task AssertRevoked(WebApplication host, string cookie)
    {
        using var previous = Client(host, cookie);
        using var rejected = await previous.GetAsync(Session);
        Assert.Equal(HttpStatusCode.Unauthorized, rejected.StatusCode);
        Assert.False(rejected.Headers.Contains("X-CSRF-Token"));
    }

    private static async Task AssertDisconnected(WebApplication host, string cookie)
    {
        using var pending = Client(host, cookie);
        using var response = await pending.GetAsync(Session);
        if (response.StatusCode == HttpStatusCode.Unauthorized) return;
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var json = document.RootElement;
        Assert.Equal(JsonValueKind.Null, json.GetProperty("activeScope").ValueKind);
        Assert.False(json.GetProperty("capabilities").GetProperty("investigate").GetBoolean());
    }

    private static HttpRequestMessage Post(string path, string generation, string csrf)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, path);
        request.Headers.Add("Origin", Origin);
        request.Headers.Add("X-CSRF-Token", csrf);
        request.Headers.Add("X-Studio-Generation", generation);
        return request;
    }

    private static string IssuedCookie(HttpResponseMessage response) =>
        Assert.Single(response.Headers.GetValues("Set-Cookie"),
            c => c.StartsWith(CookieName, StringComparison.Ordinal)).Split(';')[0];

    private sealed record Challenge(string Pending, string Cookies, string State, string CodeChallenge)
    {
        public async Task<HttpResponseMessage> Submit(WebApplication host, bool formPost = false)
        {
            using var client = Client(host, Cookies);
            if (!formPost)
                return await client.GetAsync(QueryHelpers.AddQueryString("/signin-oidc?code=synthetic-code", "state", State));

            using var body = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["state"] = State,
                ["code"] = "synthetic-code"
            });
            return await client.PostAsync("/signin-oidc", body);
        }
    }

    private static async Task<Challenge> Begin(WebApplication host, SyntheticServices upstream,
        string initial, string profile)
    {
        upstream.ConfigureIssuer(host);
        var initialCookie = Ticket(host, initial);
        using var client = Client(host, initialCookie);
        using var response = await client.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(JsonValueKind.Null, json.RootElement.GetProperty("activeScope").ValueKind);
        using var post = Post(Connections, json.RootElement.GetProperty("generation").GetString()!,
            Assert.Single(response.Headers.GetValues("X-CSRF-Token")));
        post.Content = JsonContent.Create(new { profileKey = profile });
        using var begun = await client.SendAsync(post);
        Assert.Equal(HttpStatusCode.Accepted, begun.StatusCode);
        Assert.True(begun.Headers.CacheControl?.NoStore);
        using var started = JsonDocument.Parse(await begun.Content.ReadAsStringAsync());
        Assert.Equal(["continuePath", "expiresAt"], started.RootElement.EnumerateObject().Select(p => p.Name).Order());
        Assert.Equal(Continue, started.RootElement.GetProperty("continuePath").GetString());
        Assert.True(started.RootElement.GetProperty("expiresAt").GetDateTimeOffset() > DateTimeOffset.UtcNow);
        var pending = IssuedCookie(begun);
        Assert.NotEqual(initialCookie, pending);
        await AssertRevoked(host, initialCookie);

        using var browser = Client(host, pending);
        using var challenge = await browser.GetAsync(Continue);
        Assert.Equal(HttpStatusCode.Redirect, challenge.StatusCode);
        var location = Assert.IsType<Uri>(challenge.Headers.Location);
        Assert.Equal(LoginUrl, location.GetLeftPart(UriPartial.Path));
        var query = QueryHelpers.ParseQuery(location.Query);
        Assert.Equal("select_account", query["prompt"].ToString());
        Assert.True(!query.TryGetValue("response_mode", out var mode) || mode == "query");
        Assert.Equal(Origin + "/signin-oidc", query["redirect_uri"].ToString());
        Assert.Equal("S256", query["code_challenge_method"].ToString());
        var origin = profile == Sales ? SalesOrigin : ServiceOrigin;
        Assert.Contains(origin + "/user_impersonation", query["scope"].ToString().Split(' '));
        upstream.Nonce = query["nonce"].ToString();
        Assert.NotEmpty(upstream.Nonce);
        var cookies = challenge.Headers.GetValues("Set-Cookie").Select(c => c.Split(';')[0]);
        return new Challenge(pending, string.Join("; ", cookies.Prepend(pending)),
            query["state"].ToString(), query["code_challenge"].ToString());
    }

    // Only the external identity and Dataverse services are synthetic. Challenge state,
    // code redemption dispatch, signature validation, verification and cookies use the host.
    private sealed class SyntheticServices(string user, string scenario = "valid", int grantMinutes = 15)
        : HttpMessageHandler, IDelegatedExchange
    {
        public const string DataverseUser = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
        private const string Issuer = "https://identity.example.test/" + Tenant + "/v2.0";
        private readonly RSA rsa = RSA.Create(2048);
        internal RsaSecurityKey Key => new(rsa) { KeyId = "synthetic-delegated-issuer" };
        public int Exchanges { get; private set; }
        public int Reads { get; private set; }
        public HttpStatusCode? LaterProbeStatus { get; set; }
        public Func<CancellationToken, Task>? BeforeWhoAmIReply { get; init; }
        public string Nonce { get; set; } = "";
        public string? RedeemedChallenge { get; private set; }

        public TestDeployment Deployment(Action<IServiceCollection>? configure = null) => new()
        {
            Overrides = services =>
            {
                services.AddSingleton<IDelegatedExchange>(this);
                services.AddSingleton(_ => new HttpClient(this, disposeHandler: false));
                services.AddSingleton(s => new DataverseVerifier(s.GetRequiredService<HttpClient>()));
                configure?.Invoke(services);
            }
        };

        public void ConfigureIssuer(WebApplication host)
        {
            var options = host.Services.GetRequiredService<IOptionsMonitor<OpenIdConnectOptions>>()
                .Get(OpenIdConnectDefaults.AuthenticationScheme);
            var metadata = new OpenIdConnectConfiguration { AuthorizationEndpoint = LoginUrl, Issuer = Issuer };
            metadata.SigningKeys.Add(Key);
            options.TokenValidationParameters.IssuerValidator = null;
            options.TokenValidationParameters.IssuerValidatorUsingConfiguration = null;
            options.TokenValidationParameters.ValidIssuer = Issuer;
            options.ConfigurationManager = new StaticConfigurationManager<OpenIdConnectConfiguration>(metadata);
        }

        public Task<DelegatedGrant> RedeemAsync(ConnectionTarget target, string code, string verifier,
            CancellationToken cancellationToken)
        {
            Exchanges++;
            Assert.Equal("synthetic-code", code);
            RedeemedChallenge = WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
            var token = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Issuer = Issuer,
                Audience = ClientId,
                SigningCredentials = new SigningCredentials(Key, SecurityAlgorithms.RsaSha256),
                Claims = new Dictionary<string, object>
                {
                    ["sub"] = "synthetic-user",
                    ["name"] = "Example reader",
                    ["oid"] = user,
                    ["tid"] = Tenant,
                    ["ver"] = "2.0",
                    ["nonce"] = scenario == "wrong-nonce" ? "unexpected-nonce" : Nonce
                }
            });
            return Task.FromResult(new DelegatedGrant(token, AccessToken,
                Guid.Parse(scenario == "wrong-tenant" ? ClientId : Tenant),
                Guid.Parse(scenario == "grant-mismatch" ? Bob : user),
                DateTimeOffset.UtcNow.AddMinutes(scenario == "grant-expired" ? -1 : grantMinutes)));
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            Reads++;
            var uri = request.RequestUri!;
            var organization = uri.GetLeftPart(UriPartial.Authority) switch
            {
                SalesOrigin => SalesId,
                ServiceOrigin => ServiceId,
                _ => throw new InvalidOperationException("Unexpected organization")
            };
            Assert.Equal("Bearer " + AccessToken, request.Headers.Authorization?.ToString());
            if (Reads > 3 && LaterProbeStatus is { } code)
            {
                Assert.Equal("/api/data/v9.2/plugintracelogs?$select=plugintracelogid&$top=1", uri.PathAndQuery);
                return new HttpResponseMessage(code) { Content = new StringContent(DiagnosticMarker) };
            }
            var expected = scenario == "wrong-organization" ? Tenant : organization;
            var operation = uri.AbsolutePath.Split('/').Last();
            if (operation == "WhoAmI" && BeforeWhoAmIReply is not null)
                await BeforeWhoAmIReply(cancellationToken);
            return operation switch
            {
                "WhoAmI" => Json(new { OrganizationId = expected, UserId = DataverseUser }),
                "plugintracelogs" when scenario == "denied-probe" => new HttpResponseMessage(HttpStatusCode.Forbidden),
                "plugintracelogs" => Json(new { value = Array.Empty<object>() }),
                var path when path == $"organizations({organization})" => user == Bob
                    ? new HttpResponseMessage(HttpStatusCode.Forbidden) : Json(new { plugintracelogsetting = 2 }),
                _ => throw new InvalidOperationException("Unexpected upstream request")
            };
        }

        private static HttpResponseMessage Json(object content) => new(HttpStatusCode.OK)
        {
            Content = new StringContent(JsonSerializer.Serialize(content), Encoding.UTF8, "application/json")
        };

        protected override void Dispose(bool disposing)
        {
            if (disposing) rsa.Dispose();
            base.Dispose(disposing);
        }
    }
}
