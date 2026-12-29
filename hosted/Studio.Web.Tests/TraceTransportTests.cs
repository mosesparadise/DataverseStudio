using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Xunit;

namespace Studio.Web.Tests;

public class TraceTransportTests
{
    private const string Origin = "https://salesuat.crm4.dynamics.com";
    private const string Endpoint = Origin + TracePlan.Path;
    private const string Cursor = "?$skiptoken=Aa%2f%2B%2F%26%2520%7e+private%3d%3d&$select=plugintracelogid";
    private const string Id = "862a5676-cb94-49d2-b97d-6e53b64db34e";
    private const string Token = "synthetic-secret-token";
    private const string Empty = """{"value":[]}""";
    private const string Row = $$"""{"plugintracelogid":"{{Id}}","createdon":"2026-12-29T12:30:00Z"}""";
    private static readonly Uri Root = new(Origin);
    private static readonly TracePlan Plan = TracePlan.Search(new TraceQuery.ById("traceLogId", Guid.Parse(Id)));

    private sealed class Upstream(Func<int, HttpResponseMessage> reply) : HttpMessageHandler
    {
        internal List<Uri> Addresses { get; } = [];
        internal TaskCompletionSource Sent { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Null(request.Content);
            Assert.Equal($"Bearer {Token}", request.Headers.Authorization?.ToString());
            Assert.Equal("application/json", request.Headers.Accept.ToString());
            Assert.Equal("4.0", Assert.Single(request.Headers.GetValues("OData-Version")));
            Assert.Equal("4.0", Assert.Single(request.Headers.GetValues("OData-MaxVersion")));
            Assert.Equal("null", Assert.Single(request.Headers.GetValues("If-None-Match")));
            Assert.Equal("odata.maxpagesize=250", Assert.Single(request.Headers.GetValues("Prefer")));
            Assert.True(cancellationToken.CanBeCanceled);
            Addresses.Add(request.RequestUri!);
            Sent.TrySetResult();
            return Task.FromResult(reply(Addresses.Count));
        }
    }

    private static HttpResponseMessage Json(string json) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(json, Encoding.UTF8, "application/json")
    };

    private static HttpResponseMessage Status(int status, int? retry = null)
    {
        var response = new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent("private") };
        if (retry is int seconds) response.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(seconds));
        return response;
    }

    private static async Task<SourceBatch> Fetch(Upstream upstream, bool ids = false, Uri? address = null,
        CancellationToken token = default)
    {
        using var client = new HttpClient(upstream, disposeHandler: false);
        var batch = await new TraceTransport(client).FetchAsync(Root, address ?? Plan.Address(Root, ids), ids, Token, token);
        Assert.Null(client.DefaultRequestHeaders.Authorization);
        return batch;
    }

    private static async Task<TraceFailure> Denied(Func<Task> request, int status = 502, string code = "source_failure")
    {
        var failure = await Assert.ThrowsAsync<TraceFailure>(request);
        Assert.Equal(status, failure.Status);
        Assert.Equal(code, failure.Code);
        Assert.Null(failure.InnerException);
        foreach (var marker in new[] { "private", Origin, Id, Token })
            Assert.DoesNotContain(marker, failure.ToString(), StringComparison.OrdinalIgnoreCase);
        return failure;
    }

    [Fact]
    public async Task Summary_and_id_projections_keep_their_own_shape_and_never_copy_sensitive_fields()
    {
        using var source = new Upstream(step => Json(step == 1
            ? $$"""{"value":[{"plugintracelogid":"{{Id}}","createdon":"2026-12-29T12:30:00Z","messageblock":"private","exceptiondetails":"private"}]}"""
            : $$"""{"value":[{"plugintracelogid":"{{Id}}","secureconfiguration":"private"}]}"""));
        var summary = await Fetch(source);
        var row = Assert.Single(summary.Rows);
        Assert.Equal(Guid.Parse(Id), row.TraceLogId);
        Assert.Null(row.HasException);
        Assert.Empty(summary.ExceptionIds);
        Assert.Null(summary.Next);
        var evidence = await Fetch(source, ids: true);
        Assert.Empty(evidence.Rows);
        Assert.Equal(Guid.Parse(Id), Assert.Single(evidence.ExceptionIds));
        Assert.Null(evidence.Next);
        Assert.DoesNotContain("private", JsonSerializer.Serialize(new[] { summary, evidence }));
        Assert.Equal([Plan.Address(Root), Plan.Address(Root, true)], source.Addresses);
    }

    [Fact]
    public async Task Follow_the_same_exact_opaque_query_with_page_preference_even_after_an_empty_page()
    {
        using var source = new Upstream(step => Json(step == 1
            ? JsonSerializer.Serialize(new Dictionary<string, object> { ["value"] = Array.Empty<int>(), ["@odata.nextLink"] = Endpoint + Cursor })
            : Empty));
        var first = await Fetch(source);
        Assert.Empty(first.Rows);
        Assert.Equal(Endpoint + Cursor, first.Next?.OriginalString);
        Assert.Equal(Endpoint + Cursor, first.Next?.AbsoluteUri);
        Assert.DoesNotContain("private", first.ToString());
        Assert.DoesNotContain("private", JsonSerializer.Serialize(first));
        Assert.Single(source.Addresses);
        var second = await Fetch(source, address: first.Next);
        Assert.Null(second.Next);
        Assert.Equal(TracePlan.Path + Cursor, source.Addresses[1].PathAndQuery);
    }

    [Theory]
    [InlineData("http://salesuat.crm4.dynamics.com" + TracePlan.Path + Cursor)]
    [InlineData("https://salesuat.crm4.dynamics.com.other.test" + TracePlan.Path + Cursor)]
    [InlineData("https://salesuat.crm4.dynamics.com@other.test" + TracePlan.Path + Cursor)]
    [InlineData("https://private@salesuat.crm4.dynamics.com" + TracePlan.Path + Cursor)]
    [InlineData(Origin + ":443" + TracePlan.Path + Cursor)]
    [InlineData(Origin + ":8443" + TracePlan.Path + Cursor)]
    [InlineData(Origin + "/../" + "api/data/v9.2/plugintracelogs" + Cursor)]
    [InlineData(Origin + "/api/data/v9.2/deleted/../plugintracelogs" + Cursor)]
    [InlineData(Origin + "/api/data/v9.2/%70lugintracelogs" + Cursor)]
    [InlineData(Origin + "/api/data/v9.2/accounts" + Cursor)]
    [InlineData(Endpoint + "/" + Cursor)]
    [InlineData(Endpoint + "(private)" + Cursor)]
    [InlineData(Endpoint + Cursor + "#private")]
    [InlineData(Endpoint + Cursor + "\r\nprivate")]
    [InlineData(Endpoint + "?")]
    [InlineData(Endpoint)]
    [InlineData(TracePlan.Path + Cursor)]
    public async Task Reject_an_unpinned_address_before_sending_and_before_retaining_a_link(string url)
    {
        using var source = new Upstream(_ => Json(JsonSerializer.Serialize(
            new Dictionary<string, object> { ["value"] = Array.Empty<int>(), ["@odata.nextLink"] = url })));
        await Denied(() => Fetch(source, address: new Uri(url, UriKind.RelativeOrAbsolute)));
        Assert.Empty(source.Addresses);
        await Denied(() => Fetch(source));
        Assert.Single(source.Addresses);
    }

    [Fact]
    public async Task Limit_retained_and_requested_continuation_urls_to_32_KiB()
    {
        var max = (Endpoint + Cursor).PadRight(32 * 1024, 'x');
        using var source = new Upstream(step => Json(JsonSerializer.Serialize(
            new Dictionary<string, object> { ["value"] = Array.Empty<int>(), ["@odata.nextLink"] = step == 1 ? max : max + "x" })));
        Assert.Equal(max, (await Fetch(source)).Next?.OriginalString);
        await Denied(() => Fetch(source, address: new Uri(max + "x")));
        Assert.Single(source.Addresses);
        await Denied(() => Fetch(source));
        Assert.Equal(2, source.Addresses.Count);
    }

    [Fact]
    public async Task Credentials_must_be_safe_and_the_supplied_origin_itself_requires_https()
    {
        using var source = new Upstream(_ => Json(Empty));
        using var client = new HttpClient(source);
        var transport = new TraceTransport(client);
        foreach (var bad in new[] { "", "private\r\n", "synthetic token" })
            await Denied(() => transport.FetchAsync(Root, Plan.Address(Root), false, bad, default), 401, "session_expired");
        var http = new Uri(Origin.Replace("https:", "http:"));
        await Denied(() => transport.FetchAsync(http, Plan.Address(http), false, Token, default));
        Assert.Empty(source.Addresses);
    }

    [Fact]
    public async Task An_apparently_successful_response_with_a_changed_final_uri_is_never_used()
    {
        using var source = new Upstream(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            RequestMessage = new HttpRequestMessage(HttpMethod.Get, Endpoint + Cursor),
            Content = new StringContent(Empty, Encoding.UTF8, "application/json")
        });
        await Denied(() => Fetch(source));
        Assert.Single(source.Addresses);
    }

    [Theory]
    [InlineData(301, 502, "source_failure")]
    [InlineData(302, 502, "source_failure")]
    [InlineData(307, 502, "source_failure")]
    [InlineData(308, 502, "source_failure")]
    [InlineData(400, 502, "source_failure")]
    [InlineData(401, 401, "session_expired")]
    [InlineData(403, 403, "trace_access_revoked")]
    [InlineData(404, 404, "selection_unavailable")]
    [InlineData(500, 502, "source_failure")]
    public async Task Terminal_failures_never_retry_follow_redirects_or_relay_source_content(int upstream, int expected, string code)
    {
        using var source = new Upstream(_ =>
        {
            var error = Status(upstream);
            error.Headers.Location = new Uri("https://other.example.test/private");
            return error;
        });
        var failure = await Denied(() => Fetch(source), expected, code);
        Assert.Null(failure.RetryAfterSeconds);
        Assert.Single(source.Addresses);
    }

    [Theory]
    [InlineData(429, 429, "throttled")]
    [InlineData(502, 502, "source_failure")]
    [InlineData(503, 502, "source_failure")]
    [InlineData(504, 504, "read_timeout")]
    public async Task At_most_two_retries_of_a_transient_response(int upstream, int expected, string code)
    {
        using var source = new Upstream(_ => Status(upstream, 0));
        var failure = await Denied(() => Fetch(source), expected, code);
        Assert.Equal(expected == 429 ? 1 : (int?)null, failure.RetryAfterSeconds);
        Assert.Equal(3, source.Addresses.Count);
        Assert.All(source.Addresses, address => Assert.Equal(Plan.Address(Root).OriginalString, address.OriginalString));
    }

    [Fact]
    public async Task Short_wait_then_transient_recovery_replays_only_the_same_opaque_page()
    {
        using var source = new Upstream(step => step switch
        {
            1 => Status(429, 0),
            2 => Status(503),
            _ => Json(Empty)
        });
        var page = await Fetch(source, ids: true, address: new Uri(Endpoint + Cursor));
        Assert.Empty(page.ExceptionIds);
        Assert.Equal(3, source.Addresses.Count);
        Assert.All(source.Addresses, uri => Assert.Equal(TracePlan.Path + Cursor, uri.PathAndQuery));
    }

    [Theory]
    [InlineData(429)]
    [InlineData(503)]
    public async Task A06_long_retry_after_is_reported_without_waiting_or_retrying(int status)
    {
        using var source = new Upstream(_ => Status(status, 120));
        var failure = await Denied(() => Fetch(source), 429, "throttled");
        Assert.Equal(120, failure.RetryAfterSeconds);
        Assert.Single(source.Addresses);
    }

    [Fact]
    public async Task Overflowing_numeric_retry_after_is_not_mistaken_for_an_immediate_retry()
    {
        using var source = new Upstream(_ =>
        {
            var response = Status(429);
            response.Headers.TryAddWithoutValidation("Retry-After", "99999999999999999999999999");
            return response;
        });
        var failure = await Denied(() => Fetch(source), 429, "throttled");
        Assert.Equal(int.MaxValue, failure.RetryAfterSeconds);
        Assert.Single(source.Addresses);
    }

    [Fact]
    public async Task Honor_both_past_and_future_retry_dates()
    {
        using var source = new Upstream(step =>
        {
            var response = Status(429);
            response.Headers.RetryAfter = new RetryConditionHeaderValue(DateTimeOffset.UtcNow.AddMinutes(step == 1 ? -1 : 3));
            return response;
        });
        var failure = await Denied(() => Fetch(source), 429, "throttled");
        Assert.InRange(failure.RetryAfterSeconds.GetValueOrDefault(), 175, 180);
        Assert.Equal(2, source.Addresses.Count);
    }

    [Fact]
    public async Task Cancellation_before_sending_and_during_backoff_never_starts_another_attempt()
    {
        using var source = new Upstream(_ => Status(429, 3));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Fetch(source, token: new CancellationToken(true)));
        Assert.Empty(source.Addresses);
        using var cancel = new CancellationTokenSource();
        var fetch = Fetch(source, token: cancel.Token);
        await source.Sent.Task.WaitAsync(TimeSpan.FromSeconds(2));
        cancel.Cancel();
        var stopped = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => fetch.WaitAsync(TimeSpan.FromSeconds(2)));
        Assert.Equal(cancel.Token, stopped.CancellationToken);
        Assert.Single(source.Addresses);
    }

    [Fact]
    public async Task Timeout_and_network_errors_are_sanitized_and_distinct_from_user_cancellation()
    {
        using var timeout = new Upstream(_ => throw new OperationCanceledException("private"));
        await Denied(() => Fetch(timeout), 504, "read_timeout");
        using var unavailable = new Upstream(_ => throw new HttpRequestException("private"));
        await Denied(() => Fetch(unavailable));
    }

    [Theory]
    [InlineData(Empty + " private")]
    [InlineData("""[]""")]
    [InlineData("""{"error":"private","value":[]}""")]
    [InlineData("""{"value":null}""")]
    [InlineData("""{"value":"private"}""")]
    [InlineData("""{"value":[],"value":[]}""")]
    [InlineData("""{"value":[null]}""")]
    [InlineData("""{"value":[{"plugintracelogid":"private"}]}""")]
    [InlineData("""{"value":[],"@odata.nextLink":null}""")]
    [InlineData("""{"value":[],"@odata.nextlink":"private"}""")]
    [InlineData("""{"value":[],"@odata.nextLink":["private"]}""")]
    [InlineData("""{"value":[],"@odata.nextLink":"private"}""")]
    public async Task Malformed_batches_fail_closed_for_both_projections(string body)
    {
        using var source = new Upstream(_ => Json(body));
        await Denied(() => Fetch(source));
        await Denied(() => Fetch(source, ids: true));
        Assert.Equal(2, source.Addresses.Count);
    }

    [Fact]
    public async Task Bound_each_projection_before_deduplication()
    {
        static string Rows(int count) => "{\"value\":[" + string.Join(',', Enumerable.Repeat(Row, count)) + "]}";
        using var source = new Upstream(step => Json(Rows(step <= 2 ? 250 : 251)));
        Assert.Equal(250, (await Fetch(source)).Rows.Length);
        Assert.Equal(250, (await Fetch(source, ids: true)).ExceptionIds.Length);
        await Denied(() => Fetch(source));
        await Denied(() => Fetch(source, ids: true));
    }

    private sealed class Chunked(byte[] bytes) : MemoryStream(bytes)
    {
        public override bool CanSeek => false;
    }

    [Fact]
    public async Task Enforce_four_MiB_even_without_declared_length_and_require_decoded_json()
    {
        const int limit = 4 * 1024 * 1024;
        var oversized = Empty.PadRight(limit + 1);
        using var source = new Upstream(step => step switch
        {
            1 => Json(oversized[..limit]),
            2 => Json(oversized),
            3 => new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StreamContent(new Chunked(Encoding.UTF8.GetBytes(oversized)))
                {
                    Headers = { ContentType = new MediaTypeHeaderValue("application/json") }
                }
            },
            _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Empty) }
        });
        Assert.Empty((await Fetch(source)).Rows);
        await Denied(() => Fetch(source));
        await Denied(() => Fetch(source));
        await Denied(() => Fetch(source));
    }
}
