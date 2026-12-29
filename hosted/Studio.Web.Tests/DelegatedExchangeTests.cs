using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Configuration;
using Microsoft.Identity.Client;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public class DelegatedExchangeTests
{
    private const string Authority = "https://login.microsoftonline.com/" + Tenant;
    private const string TokenUrl = Authority + "/oauth2/v2.0/token";
    private const string Scope = "https://salesuat.crm4.dynamics.com/user_impersonation";
    private const string Verifier = "synthetic-verifier-012345678901234567890123456789";

    [Theory]
    [InlineData("valid")]
    [InlineData("wrong-tenant")]
    [InlineData("empty-subject")]
    public async Task Msal_redeems_only_for_the_selected_application_and_directory(string scenario)
    {
        await using var files = new TestDeployment();
        using var deployment = new Deployment(new ConfigurationBuilder().AddInMemoryCollection(files.Settings).Build());
        var principal = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim("tid", Tenant), new Claim("oid", Bob)], "test"));
        var target = deployment.Catalog.Resolve(principal, "sales-uat")!;
        var directory = scenario == "wrong-tenant" ? TestDeployment.ClientId : Tenant;
        var subject = scenario == "empty-subject" ? Guid.Empty.ToString() : Bob;
        using var handler = new InProcessAuthority(directory, subject);
        using var client = new HttpClient(handler);
        var exchange = new DelegatedExchange(deployment, new Transport(client));

        var request = exchange.RedeemAsync(target, "synthetic-code", Verifier, CancellationToken.None);
        if (scenario == "valid")
        {
            var grant = await request;
            Assert.Equal(Guid.Parse(Tenant), grant.TenantId);
            Assert.Equal(Guid.Parse(Bob), grant.ObjectId);
            Assert.Equal("synthetic-access-token", grant.AccessToken);
            Assert.True(grant.ExpiresAt > DateTimeOffset.UtcNow);
            Assert.DoesNotContain("synthetic-access-token", JsonSerializer.Serialize(grant));
        }
        else
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => request);
        }

        var form = QueryHelpers.ParseQuery(Assert.Single(handler.Redemptions));
        Assert.Equal("authorization_code", form["grant_type"].ToString());
        Assert.Equal(TestDeployment.ClientId, form["client_id"].ToString());
        Assert.Equal(Origin + "/signin-oidc", form["redirect_uri"].ToString());
        Assert.Equal("synthetic-code", form["code"].ToString());
        Assert.Equal(Verifier, form["code_verifier"].ToString());
        var resources = form["scope"].ToString().Split(' ').Where(s => s.Contains("://", StringComparison.Ordinal));
        Assert.Equal(Scope, Assert.Single(resources));
        Assert.False(form.ContainsKey("client_secret"));
        Assert.Equal("urn:ietf:params:oauth:client-assertion-type:jwt-bearer", form["client_assertion_type"].ToString());

        // Check the actual assertion created by MSAL against this deployment's certificate.
        var assertion = await new JsonWebTokenHandler().ValidateTokenAsync(form["client_assertion"].ToString(),
            new TokenValidationParameters
            {
                IssuerSigningKey = new X509SecurityKey(deployment.LoginCertificate),
                ValidAudience = TokenUrl,
                ValidIssuer = TestDeployment.ClientId,
                ValidateIssuerSigningKey = true
            });
        Assert.True(assertion.IsValid, assertion.Exception?.Message);
    }

    private sealed class Transport(HttpClient client) : IMsalHttpClientFactory
    {
        public HttpClient GetHttpClient() => client;
    }

    private sealed class InProcessAuthority(string directory, string subject) : HttpMessageHandler
    {
        public List<string> Redemptions { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var uri = request.RequestUri!;
            Assert.Equal("https", uri.Scheme);
            Assert.Equal("login.microsoftonline.com", uri.Host);
            if (request.Method == HttpMethod.Get && uri.AbsolutePath == "/common/discovery/instance")
            {
                return Reply(new
                {
                    tenant_discovery_endpoint = Authority + "/v2.0/.well-known/openid-configuration",
                    metadata = new[] { new { preferred_network = uri.Host, preferred_cache = uri.Host, aliases = new[] { uri.Host } } }
                });
            }
            if (request.Method == HttpMethod.Get &&
                uri.AbsoluteUri == Authority + "/v2.0/.well-known/openid-configuration")
                return Reply(new { token_endpoint = TokenUrl, issuer = Authority + "/v2.0" });

            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal(TokenUrl, uri.AbsoluteUri);
            Redemptions.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            using var rsa = RSA.Create(2048);
            var idToken = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Audience = TestDeployment.ClientId,
                Issuer = Authority + "/v2.0",
                SigningCredentials = new SigningCredentials(new RsaSecurityKey(rsa), SecurityAlgorithms.RsaSha256),
                Claims = new Dictionary<string, object>
                {
                    ["tid"] = directory,
                    ["oid"] = subject,
                    ["sub"] = subject,
                    ["preferred_username"] = "synthetic@example.test",
                    ["ver"] = "2.0"
                }
            });
            var info = JsonSerializer.SerializeToUtf8Bytes(new { uid = subject, utid = directory });
            return Reply(new
            {
                access_token = "synthetic-access-token",
                id_token = idToken,
                expires_in = 3600,
                token_type = "Bearer",
                scope = Scope,
                client_info = Base64UrlEncoder.Encode(info)
            });
        }

        private static HttpResponseMessage Reply(object value) =>
            new(HttpStatusCode.OK) { Content = JsonContent.Create(value) };
    }
}
