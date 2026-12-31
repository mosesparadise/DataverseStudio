using System.Net;
using Xunit;

namespace Studio.Identity.Tests;

public sealed class SandboxTenantTests
{
    private const string Url = "https://test.crm4.dynamics.com";
    private const string Tenant = "aaaaaaaa-1111-4111-8111-123456789abc";
    private const string Login = "https://login.microsoftonline.com/";
    private const string Authority = Login + Tenant + "/oauth2/authorize";
    private const string Challenge = "Bearer authorization_uri=" + Authority + ", resource_id=" + Url;
    private const string Hidden = "synthetic-never-display";
    private static readonly Uri Origin = new(Url);

    private sealed class Probe(Func<HttpResponseMessage> response) : HttpMessageHandler
    {
        public int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Calls++;
            Assert.True(token.CanBeCanceled);
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal(Url + "/api/data/v9.2/WhoAmI", request.RequestUri!.AbsoluteUri);
            Assert.Empty(request.Headers);
            Assert.Null(request.Content);
            return Task.FromResult(response());
        }
    }

    private static HttpResponseMessage Reply(params string[] headers)
    {
        var response = new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent(Hidden) };
        foreach (var value in headers)
            Assert.True(response.Headers.TryAddWithoutValidation("WWW-Authenticate", value));
        return response;
    }

    [Theory]
    [InlineData(Challenge)]
    [InlineData("Bearer authorization_uri=" + Login + Tenant + "/, resource_id=" + Url + "/")]
    [InlineData("BeArEr\t RESOURCE_ID = \"HTTPS://TEST.CRM4.DYNAMICS.COM/\", Authorization_URI = \"" + Authority + "\"")]
    [InlineData("Bearer authorization_uri=https://login.windows.net/" + Tenant + "/oauth2/authorize, resource_id=" + Url)]
    [InlineData("Bearer authorization_uri=" + Login + Tenant + "/oauth2/v2.0/authorize/, resource_id=" + Url)]
    public async Task Anonymous_challenge_returns_only_a_tenant_guid(string challenge)
    {
        var probe = new Probe(() => Reply(challenge));
        using var client = new HttpClient(probe);
        Assert.Equal(Guid.Parse(Tenant), await SandboxTenant.ResolveAsync(client, new Uri(Url.ToUpperInvariant() + "/"), default));
        Assert.Equal(1, probe.Calls);
    }

    [Theory]
    [InlineData(Url + ":443")]
    [InlineData(Url + "/../")]
    [InlineData(Url + "/?secret=" + Hidden)]
    [InlineData("https://test.crm4.dynamics.com.other.invalid")]
    [InlineData("https://globaldisco.crm.dynamics.com")]
    [InlineData("http://test.crm4.dynamics.com")]
    public async Task Original_input_is_checked_before_any_request(string url)
    {
        var probe = new Probe(() => Reply(Challenge));
        using var client = new HttpClient(probe);
        var failure = await Assert.ThrowsAsync<IdentityFailure>(() =>
            SandboxTenant.ResolveAsync(client, new Uri(url), default));
        Assert.Equal("tenant_discovery_failed", failure.Code);
        Assert.Equal(0, probe.Calls);
    }

    [Fact]
    public async Task Reject_unrelated_or_ambiguous_authorities_and_resources()
    {
        foreach (var bad in new[]
        {
            "Basic", "Bearer authorization_uri=" + Authority, "Bearer resource_id=" + Url,
            Challenge.Replace("Bearer", "BearerX"), Challenge + ", Basic foo=bar",
            Challenge + ",AUTHORIZATION_URI=" + Authority, Challenge + ",resource_id=" + Url,
            Challenge + ", " + Challenge, Challenge.Replace("resource_id=", "authorization_uri="),
            Challenge.Replace(Url, "https://other.crm4.dynamics.com"), Challenge + ":443", Challenge + "/../",
            Challenge.Replace(Authority, "\"" + Authority), Challenge.Replace(Tenant, "common"),
            Challenge.Replace(Tenant, "organizations"), Challenge.Replace(Tenant, Guid.Empty.ToString()),
            Challenge.Replace(Tenant, Tenant.Replace("-", "")), Challenge.Replace(Tenant, Tenant + "/other"),
            Challenge.Replace(Login, "https://login.microsoftonline.com.other.invalid/"),
            Challenge.Replace(Login, "https://user@login.microsoftonline.com/"),
            Challenge.Replace(Login, "http://login.microsoftonline.com/"),
            Challenge.Replace(Login, "https://login.microsoftonline.com:443/"),
            Challenge.Replace(Login, Login + "other/../"), Challenge.Replace(Authority, Authority + "?" + Hidden),
            Challenge.Replace(Authority, Authority + "#"), Challenge + new string(' ', 4096)
        })
            await Rejected(() => Reply(bad));
        await Rejected(() => Reply());
        await Rejected(() => Reply(Challenge, Challenge));
    }

    [Fact]
    public async Task Fail_closed_on_redirect_unexpected_status_or_network_failure()
    {
        await Rejected(() => new HttpResponseMessage(HttpStatusCode.Redirect)
        {
            Headers = { Location = new Uri("https://other.invalid/" + Hidden) }
        });
        await Rejected(() =>
        {
            var response = Reply(Challenge);
            response.StatusCode = HttpStatusCode.OK;
            return response;
        });
        await Rejected(() =>
        {
            var response = Reply(Challenge);
            response.RequestMessage = new HttpRequestMessage(HttpMethod.Get, "https://other.invalid/" + Hidden);
            return response;
        });
        await Rejected(() => throw new HttpRequestException(Hidden));
        await Rejected(() => throw new OperationCanceledException(Hidden));
    }

    private static async Task Rejected(Func<HttpResponseMessage> response)
    {
        var probe = new Probe(response);
        using var client = new HttpClient(probe);
        var failure = await Assert.ThrowsAsync<IdentityFailure>(() => SandboxTenant.ResolveAsync(client, Origin, default));
        Assert.Equal("tenant_discovery_failed", failure.Code);
        Assert.DoesNotContain(Hidden, failure.ToString());
        Assert.Equal(1, probe.Calls);
    }

    [Fact]
    public async Task Caller_cancellation_wins_even_if_a_valid_challenge_arrives()
    {
        using var stop = new CancellationTokenSource();
        var probe = new Probe(() => { stop.Cancel(); return Reply(Challenge); });
        using var client = new HttpClient(probe);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => SandboxTenant.ResolveAsync(client, Origin, stop.Token));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => SandboxTenant.ResolveAsync(client, Origin, stop.Token));
        Assert.Equal(1, probe.Calls);
    }
}
