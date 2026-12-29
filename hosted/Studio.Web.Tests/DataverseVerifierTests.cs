using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using Studio.Catalog;
using Xunit;

namespace Studio.Web.Tests;

public class DataverseVerifierTests
{
    private const string Origin = "https://salesuat.crm4.dynamics.com";
    private const string Organization = "33333333-3333-4333-8333-333333333333";
    private const string DataverseUser = "ff30ccba-55ab-41b8-bb54-b93c354d4488";
    private const string Token = "synthetic-access-token";
    private const string Identity = $$"""{"OrganizationId":"{{Organization}}","UserId":"{{DataverseUser}}"}""";
    private const string Empty = """{"value":[]}""";
    private const string Setting = """{"plugintracelogsetting":2}""";

    private static ConnectionTarget Target()
    {
        var profiles = ProfileCatalog.Load(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "catalog.fixture.json")),
            [Origin, "https://serviceqa.crm.dynamics.com"], (_, _, _) => true);
        var identity = new ClaimsIdentity(
            [new Claim("tid", TestDeployment.Tenant), new Claim("oid", TestDeployment.Alice)], "test");
        return profiles.Resolve(new ClaimsPrincipal(identity), "sales-uat")!;
    }

    private static HttpResponseMessage Json(string content) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(content, Encoding.UTF8, "application/json")
    };

    private sealed class Upstream(Func<int, CancellationToken, HttpResponseMessage> reply) : HttpMessageHandler
    {
        public List<Uri> Addresses { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Null(request.Content);
            Assert.Equal($"Bearer {Token}", request.Headers.Authorization?.ToString());
            Assert.Equal("application/json", request.Headers.Accept.ToString());
            Assert.Equal("4.0", Assert.Single(request.Headers.GetValues("OData-Version")));
            Assert.Equal("4.0", Assert.Single(request.Headers.GetValues("OData-MaxVersion")));
            Assert.Equal("null", Assert.Single(request.Headers.GetValues("If-None-Match")));
            Addresses.Add(request.RequestUri!);
            return Task.FromResult(reply(Addresses.Count, cancellationToken));
        }
    }

    private static HttpResponseMessage Success(int step) =>
        Json(step switch { 1 => Identity, 2 => Empty, 3 => Setting, _ => throw new InvalidOperationException() });

    [Theory]
    [InlineData(0, "off")]
    [InlineData(1, "exceptions")]
    [InlineData(2, "all")]
    public async Task Bind_identity_and_check_only_the_trace_id_before_reporting_the_setting(int value, string expected)
    {
        var upstream = new Upstream((step, _) => step switch
        {
            2 => Json("""{"value":[{"@odata.etag":"W/\"1\"","plugintracelogid":"11877F36-0460-435C-A363-F76363A15542"}]}"""),
            3 => Json($$"""{"plugintracelogsetting":{{value}}}"""),
            _ => Success(step)
        });
        using var client = new HttpClient(upstream);
        var started = DateTimeOffset.UtcNow;
        var verified = await new DataverseVerifier(client).VerifyAsync(Target(), Token, CancellationToken.None);

        Assert.Equal(Guid.Parse(Organization), verified.OrganizationId);
        Assert.Equal(Guid.Parse(DataverseUser), verified.UserId);
        Assert.Equal(expected, verified.LoggingSetting);
        Assert.InRange(verified.SettingObservedAt!.Value, started, DateTimeOffset.UtcNow);
        Assert.Null(client.DefaultRequestHeaders.Authorization);
        const string api = Origin + "/api/data/v9.2/";
        Assert.Equal([api + "WhoAmI", api + "plugintracelogs?$select=plugintracelogid&$top=1",
            api + $"organizations({Organization})?$select=plugintracelogsetting"],
            upstream.Addresses.Select(address => address.AbsoluteUri));
    }

    [Fact]
    public async Task A01_empty_probe_and_denied_setting_still_allow_an_investigation()
    {
        var upstream = new Upstream((step, _) => step == 3 ? new HttpResponseMessage(HttpStatusCode.Forbidden) : Success(step));
        using var client = new HttpClient(upstream);
        var result = await new DataverseVerifier(client).VerifyAsync(Target(), Token, CancellationToken.None);

        Assert.Equal("unknown", result.LoggingSetting);
        Assert.Null(result.SettingObservedAt);
        Assert.Equal(Guid.Parse(DataverseUser), result.UserId);
        Assert.Equal(3, upstream.Addresses.Count);
    }

    [Fact]
    public async Task Unknown_numeric_setting_is_not_evidence_of_success_or_coverage()
    {
        var upstream = new Upstream((step, _) => step == 3 ? Json("""{"plugintracelogsetting":99}""") : Success(step));
        using var client = new HttpClient(upstream);
        var result = await new DataverseVerifier(client).VerifyAsync(Target(), Token, CancellationToken.None);
        Assert.Equal("unknown", result.LoggingSetting);
        Assert.Null(result.SettingObservedAt);
    }

    [Theory]
    [InlineData("")]
    [InlineData("private-message\r\n")]
    public async Task Missing_or_invalid_token_never_leaves_the_server(string badToken)
    {
        var upstream = new Upstream((step, _) => Success(step));
        using var client = new HttpClient(upstream);
        var error = await Assert.ThrowsAsync<VerificationException>(
            () => new DataverseVerifier(client).VerifyAsync(Target(), badToken, CancellationToken.None));
        Assert.Equal("authentication_required", error.Code);
        Assert.DoesNotContain("private-message", error.ToString());
        Assert.Empty(upstream.Addresses);
    }

    [Theory]
    [InlineData(1, 401, "authentication_required")]
    [InlineData(2, 401, "authentication_required")]
    [InlineData(3, 401, "authentication_required")]
    [InlineData(2, 403, "trace_access_denied")]
    [InlineData(1, 302, "service_unavailable")]
    [InlineData(2, 307, "service_unavailable")]
    [InlineData(2, 429, "service_unavailable")]
    [InlineData(3, 500, "service_unavailable")]
    public async Task Required_reads_stop_on_error_and_never_follow_redirects(int step, int status, string expected)
    {
        await Reject(step, () => new HttpResponseMessage((HttpStatusCode)status)
        {
            Headers = { Location = new Uri("https://other.example.test/redirect") },
            Content = new StringContent("private-message")
        }, expected);
    }

    [Fact]
    public async Task A02_wrong_organization_stops_before_the_first_trace_read() =>
        await Reject(1, () => Json(Identity.Replace(Organization, TestDeployment.ClientId)), "organization_mismatch");

    [Theory]
    [InlineData(1, """{"OrganizationId":"33333333-3333-4333-8333-333333333333"}""")]
    [InlineData(1, """{"OrganizationId":"33333333-3333-4333-8333-333333333333","UserId":"00000000-0000-0000-0000-000000000000"}""")]
    [InlineData(1, """{"OrganizationId":"private-message","UserId":"ff30ccba-55ab-41b8-bb54-b93c354d4488"}""")]
    [InlineData(1, "[]")]
    [InlineData(2, "private-message")]
    [InlineData(2, """{"value":null}""")]
    [InlineData(2, """{"value":[],"value":[]}""")]
    [InlineData(2, """{"value":[null]}""")]
    [InlineData(2, """{"value":[{"plugintracelogid":"11877F36-0460-435C-A363-F76363A15542"},{}]}""")]
    [InlineData(2, """{"value":[{"plugintracelogid":"invalid"}]}""")]
    [InlineData(2, """{"value":[{"messageblock":"private-message"}]}""")]
    [InlineData(3, """{"plugintracelogsetting":"all"}""")]
    public async Task Malformed_payloads_do_not_activate_a_session(int step, string content) =>
        await Reject(step, () => Json(content));

    [Fact]
    public async Task Reject_oversized_prebuffered_reply()
    {
        var response = Json(Identity.PadRight(70 * 1024));
        await response.Content.LoadIntoBufferAsync();
        await Reject(1, () => response);
    }

    [Fact]
    public async Task Enforce_body_limit_even_without_content_length()
    {
        var bytes = Encoding.UTF8.GetBytes(Empty.PadRight(70 * 1024));
        await Reject(2, () => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StreamContent(new UnseekableStream(bytes))
            {
                Headers = { ContentType = new MediaTypeHeaderValue("application/json") }
            }
        });
    }

    private sealed class UnseekableStream(byte[] bytes) : MemoryStream(bytes)
    {
        public override bool CanSeek => false;
    }

    [Fact]
    public async Task Network_and_timeout_errors_are_sanitized()
    {
        await Reject(1, () => throw new HttpRequestException("private-message"));
        await Reject(3, () => throw new TaskCanceledException("private-message"));
    }

    [Fact]
    public async Task Caller_cancellation_stops_verification()
    {
        using var cancellation = new CancellationTokenSource();
        var upstream = new Upstream((step, token) =>
        {
            cancellation.Cancel();
            token.ThrowIfCancellationRequested();
            return Success(step);
        });
        using var client = new HttpClient(upstream);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => new DataverseVerifier(client).VerifyAsync(Target(), Token, cancellation.Token));
        Assert.Single(upstream.Addresses);
    }

    private static async Task Reject(int step, Func<HttpResponseMessage> failure, string code = "service_unavailable")
    {
        var upstream = new Upstream((index, _) => index == step ? failure() : Success(index));
        using var client = new HttpClient(upstream);
        var error = await Assert.ThrowsAsync<VerificationException>(
            () => new DataverseVerifier(client).VerifyAsync(Target(), Token, CancellationToken.None));
        Assert.Equal(code, error.Code);
        Assert.Equal(step, upstream.Addresses.Count);
        Assert.Null(error.InnerException);
        Assert.DoesNotContain("private-message", error.ToString());
        Assert.DoesNotContain(Token, error.ToString());
    }
}
