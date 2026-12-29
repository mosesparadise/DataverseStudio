using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.WebUtilities;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public class OperatorSessionTests
{
    private const string Session = "/api/v1/session";

    [Fact]
    public async Task Session_and_login_use_private_cookies_and_fixed_authorization_target()
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        var cookie = CookieSettings(host).Cookie;
        Assert.Equal("__Host-dvstudio", cookie.Name);
        Assert.True(cookie.HttpOnly);
        Assert.Equal(CookieSecurePolicy.Always, cookie.SecurePolicy);
        Assert.Equal(SameSiteMode.Lax, cookie.SameSite);
        Assert.Equal("/", cookie.Path);
        Assert.Null(cookie.Domain);

        using var client = Client(host);
        using var challenge = await client.GetAsync("/auth/login");
        Assert.Equal(HttpStatusCode.Redirect, challenge.StatusCode);
        var login = Assert.Single(challenge.Headers.GetValues("Set-Cookie"),
            h => h.StartsWith("__Host-dvstudio-login=", StringComparison.Ordinal));
        Assert.Contains("; secure", login, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("; httponly", login, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("; samesite=lax", login, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("; path=/", login, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("; max-age=300", login, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("; domain=", login, StringComparison.OrdinalIgnoreCase);
        var redirect = Assert.IsType<Uri>(challenge.Headers.Location);
        Assert.Equal(LoginUrl, redirect.GetLeftPart(UriPartial.Path));
        var query = QueryHelpers.ParseQuery(redirect.Query);
        Assert.Equal(Origin + "/signin-oidc", query["redirect_uri"].ToString());
        Assert.Equal(ClientId, query["client_id"].ToString());
        Assert.Equal("code", query["response_type"].ToString());
        Assert.Equal("S256", query["code_challenge_method"].ToString());
        foreach (var required in new[] { "nonce", "state", "code_challenge" })
            Assert.False(string.IsNullOrEmpty(query[required]));
        Assert.False(query.ContainsKey("client_secret"));
        Assert.False(query.ContainsKey("code_verifier"));
    }

    [Fact]
    public async Task Only_the_trusted_proxy_can_assert_https_for_plain_http()
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        async Task<int> From(string remote, string domain, string scheme)
        {
            var response = await host.GetTestServer().SendAsync(context =>
            {
                context.Connection.RemoteIpAddress = IPAddress.Parse(remote);
                context.Request.Scheme = "http";
                context.Request.Method = "GET";
                context.Request.Host = new HostString(domain);
                context.Request.Path = "/healthz";
                context.Request.Headers["X-Forwarded-Proto"] = scheme;
                context.Request.Headers["X-Forwarded-For"] = "192.0.2.37";
            });
            return response.Response.StatusCode;
        }

        Assert.Equal(200, await From(Proxy, "studio.example.test", "https"));
        Assert.InRange(await From("172.30.0.99", "studio.example.test", "https"), 400, 499);
        Assert.InRange(await From(Proxy, "unexpected.example.test", "https"), 400, 499);
        Assert.InRange(await From(Proxy, "studio.example.test", "http"), 400, 499);
    }

    [Theory]
    [InlineData("anonymous")]
    [InlineData("untrusted-cookie")]
    [InlineData("wrong-tenant")]
    [InlineData("expired")]
    [InlineData("missing-object-id")]
    [InlineData("duplicate-object-id")]
    [InlineData("zero-object-id")]
    public async Task Reject_unverified_or_invalid_session_without_browser_redirect(string test)
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        var ticket = test switch
        {
            "anonymous" => null,
            "untrusted-cookie" => "__Host-dvstudio=invalid",
            "wrong-tenant" => Ticket(host, tenant: ClientId),
            "expired" => Ticket(host, expired: true),
            "missing-object-id" => Ticket(host, user: null),
            "duplicate-object-id" => Ticket(host, duplicateId: true),
            "zero-object-id" => Ticket(host, user: Guid.Empty.ToString()),
            _ => throw new ArgumentOutOfRangeException(nameof(test))
        };
        using var client = Client(host, ticket);
        using var response = await client.GetAsync(Session);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.False(response.Headers.Contains("X-CSRF-Token"));
        RequirePrivateResponse(response);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(["code", "diagnosticRef"], Names(body.RootElement));
        Assert.Contains(body.RootElement.GetProperty("code").GetString(), new[] { "authentication_required", "session_expired" });
        Assert.Matches("^[A-Za-z0-9_-]{16,256}$", body.RootElement.GetProperty("diagnosticRef").GetString());
    }

    [Fact]
    public async Task Foreign_origin_cannot_obtain_a_session_even_with_a_protected_cookie()
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        using var client = Client(host, Ticket(host));
        client.DefaultRequestHeaders.Add("Origin", "https://elsewhere.example.test");
        using var response = await client.GetAsync(Session);
        RequirePrivateResponse(response);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.False(response.Headers.Contains("X-CSRF-Token"));
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(["code", "diagnosticRef"], Names(body.RootElement));
        Assert.Equal("invalid_origin", body.RootElement.GetProperty("code").GetString());
    }

    [Theory]
    [InlineData(Alice, "sales-uat,service-qa")]
    [InlineData(Bob, "sales-uat")]
    [InlineData("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "")]
    public async Task Disconnected_catalog_follows_authenticated_identity_and_closed_session_contract(
        string user, string allowedKeys)
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        using var client = Client(host, Ticket(host, user));
        using var response = await client.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        RequirePrivateResponse(response);
        Assert.Equal(Csrf, Assert.Single(response.Headers.GetValues("X-CSRF-Token")));

        var json = await response.Content.ReadAsStringAsync();
        using var document = JsonDocument.Parse(json);
        var session = document.RootElement;
        Assert.Equal(["activeScope", "capabilities", "expiresAt", "generation", "operatorLabel", "profiles"], Names(session));
        Assert.Equal(JsonValueKind.Null, session.GetProperty("activeScope").ValueKind);
        Assert.Equal(Generation, session.GetProperty("generation").GetString());
        Assert.Equal("Example operator", session.GetProperty("operatorLabel").GetString());
        Assert.EndsWith("Z", session.GetProperty("expiresAt").GetString());
        Assert.True(session.GetProperty("expiresAt").GetDateTimeOffset() > DateTimeOffset.UtcNow);
        var capabilities = session.GetProperty("capabilities");
        Assert.Equal(["exportDiagnostics", "inspectMaskedText", "investigate", "readRegistration", "revealOriginal"],
            Names(capabilities));
        Assert.All(capabilities.EnumerateObject(), flag => Assert.False(flag.Value.GetBoolean()));

        var profiles = session.GetProperty("profiles").EnumerateArray().ToArray();
        Assert.Equal(allowedKeys.Split(',', StringSplitOptions.RemoveEmptyEntries),
            profiles.Select(p => p.GetProperty("profileKey").GetString()));
        Assert.All(profiles, p =>
        {
            Assert.Equal(["environmentType", "label", "profileKey", "tenantLabel"], Names(p));
            Assert.Equal("Sandbox", p.GetProperty("environmentType").GetString());
            Assert.Equal("Example", p.GetProperty("tenantLabel").GetString());
        });
        foreach (var restricted in new[] { "pilot-certificate", Tenant, ClientId, user, Csrf })
            Assert.DoesNotContain(restricted, json);
    }

    private static string[] Names(JsonElement element) =>
        element.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal).ToArray();

    private static void RequirePrivateResponse(HttpResponseMessage response)
    {
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.Equal("no-referrer", Assert.Single(response.Headers.GetValues("Referrer-Policy")));
        Assert.Contains("frame-ancestors 'none'", Assert.Single(response.Headers.GetValues("Content-Security-Policy")));
    }
}
