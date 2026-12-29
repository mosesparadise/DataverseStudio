using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public class LoginTests
{
    private const string LoginMarker = "__Host-dvstudio-login=";

    [Theory]
    [InlineData("valid")]
    [InlineData("wrong-nonce")]
    [InlineData("wrong-tenant")]
    [InlineData("wrong-state")]
    [InlineData("wrong-audience")]
    [InlineData("wrong-issuer")]
    [InlineData("missing-login-cookie")]
    [InlineData("superseded")]
    [InlineData("superseded-during-exchange")]
    public async Task Signed_callback_only_issues_a_session_for_the_expected_login(string scenario)
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        using var client = Client(host);
        using var signingKey = RSA.Create(2048);
        var key = new RsaSecurityKey(signingKey) { KeyId = "synthetic-issuer" };
        var issuer = $"https://identity.example.test/{Tenant}/v2.0";
        var options = host.Services.GetRequiredService<IOptionsMonitor<OpenIdConnectOptions>>()
            .Get(OpenIdConnectDefaults.AuthenticationScheme);
        var metadata = new OpenIdConnectConfiguration { AuthorizationEndpoint = LoginUrl, Issuer = issuer };
        metadata.SigningKeys.Add(key);
        // Microsoft.Identity.Web separately discovers Entra's issuer. Pin this synthetic
        // issuer for the in-process exchange so even that discovery remains offline.
        Assert.True(options.TokenValidationParameters.ValidateIssuer);
        options.TokenValidationParameters.IssuerValidator = null;
        options.TokenValidationParameters.IssuerValidatorUsingConfiguration = null;
        options.TokenValidationParameters.ValidIssuer = issuer;
        options.ConfigurationManager = new StaticConfigurationManager<OpenIdConnectConfiguration>(metadata);

        using var challenge = await client.GetAsync("/auth/login");
        Assert.Equal(HttpStatusCode.Redirect, challenge.StatusCode);
        var query = QueryHelpers.ParseQuery(challenge.Headers.Location!.Query);
        var nonce = query["nonce"].ToString();
        Assert.NotEmpty(nonce);
        var cookies = challenge.Headers.GetValues("Set-Cookie").Select(h => h.Split(';')[0]).ToList();
        if (scenario == "missing-login-cookie")
            cookies.RemoveAll(c => c.StartsWith(LoginMarker, StringComparison.Ordinal));

        async Task StartNewLogin(bool keepOldRequest)
        {
            using var tab = Client(host, string.Join("; ", cookies));
            using var newer = await tab.GetAsync("/auth/login");
            Assert.Equal(HttpStatusCode.Redirect, newer.StatusCode);
            if (keepOldRequest) return;
            var marker = Assert.Single(newer.Headers.GetValues("Set-Cookie"),
                c => c.StartsWith(LoginMarker, StringComparison.Ordinal)).Split(';')[0];
            cookies.RemoveAll(c => c.StartsWith(LoginMarker, StringComparison.Ordinal));
            cookies.Add(marker);
        }

        if (scenario == "superseded") await StartNewLogin(keepOldRequest: false);

        // Simulate only Entra's token exchange. Leave signature, state, nonce, correlation,
        // claims validation, cookie issuance and the session endpoint on the actual handlers.
        var idToken = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            SigningCredentials = new SigningCredentials(key, SecurityAlgorithms.RsaSha256),
            Issuer = scenario == "wrong-issuer" ? "https://other.example.test" : issuer,
            Audience = scenario == "wrong-audience" ? Tenant : ClientId,
            Claims = new Dictionary<string, object>
            {
                ["sub"] = "synthetic-user",
                ["name"] = "Example operator",
                ["oid"] = Bob,
                ["tid"] = scenario == "wrong-tenant" ? ClientId : Tenant,
                ["ver"] = "2.0",
                ["nonce"] = scenario == "wrong-nonce" ? "unmatched-nonce" : nonce
            }
        });
        // Microsoft.Identity.Web uses custom code redemption. Replicate that behavior
        // rather than relying on ASP.NET's separate built-in token endpoint exchange.
        var redeemed = false;
        options.Events.OnAuthorizationCodeReceived = async context =>
        {
            redeemed = true;
            if (scenario == "superseded-during-exchange") await StartNewLogin(keepOldRequest: true);
            context.HandleCodeRedemption("test-access-token", idToken);
        };
        Exception? remoteFailure = null;
        var onFailure = options.Events.OnRemoteFailure;
        options.Events.OnRemoteFailure = failure =>
        {
            remoteFailure = failure.Failure;
            return onFailure(failure);
        };
        using var callback = new HttpRequestMessage(HttpMethod.Get, QueryHelpers.AddQueryString(
            "/signin-oidc?code=synthetic-code", "state", scenario == "wrong-state" ? "invalid" : query["state"].ToString()));
        callback.Headers.Add("Cookie", string.Join("; ", cookies));
        using var response = await client.SendAsync(callback);
        var issued = response.Headers.TryGetValues("Set-Cookie", out var values)
            ? values.Where(h => h.StartsWith("__Host-dvstudio=", StringComparison.Ordinal)).ToArray() : [];
        Assert.Equal(scenario != "wrong-state", redeemed);
        if (scenario != "valid")
        {
            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
            Assert.Empty(issued);
            Assert.DoesNotContain(values ?? [], h => h.StartsWith(LoginMarker, StringComparison.Ordinal));
            using var denied = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Equal("authentication_required", denied.RootElement.GetProperty("code").GetString());
            return;
        }

        Assert.Null(remoteFailure);
        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.Equal("/api/v1/session", response.Headers.Location!.OriginalString);
        Assert.Contains(response.Headers.GetValues("Set-Cookie"),
            c => c.StartsWith(LoginMarker + ";", StringComparison.Ordinal));
        var cookie = Assert.Single(issued);
        Assert.Contains("; secure", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("; httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("; samesite=lax", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("; domain=", cookie, StringComparison.OrdinalIgnoreCase);

        using var authenticated = Client(host, cookie.Split(';')[0]);
        using var session = await authenticated.GetAsync("/api/v1/session");
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
        var csrf = Assert.Single(session.Headers.GetValues("X-CSRF-Token"));
        var content = await session.Content.ReadAsStringAsync();
        using var json = JsonDocument.Parse(content);
        var generation = json.RootElement.GetProperty("generation").GetString();
        Assert.Matches("^[A-Za-z0-9_-]{16,256}$", generation);
        Assert.Matches("^[A-Za-z0-9_-]{16,256}$", csrf);
        Assert.NotEqual(generation, csrf);
        Assert.DoesNotContain(csrf, content);
        Assert.DoesNotContain("test-access-token", content);
        var only = Assert.Single(json.RootElement.GetProperty("profiles").EnumerateArray());
        Assert.Equal("sales-uat", only.GetProperty("profileKey").GetString());
    }
}
