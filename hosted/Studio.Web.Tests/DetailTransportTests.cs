using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Xunit;

namespace Studio.Web.Tests;

public class DetailTransportTests
{
    private const string Origin = "https://salesuat.crm4.dynamics.com";
    private const string Id = "862a5676-cb94-49d2-b97d-6e53b64db34e";
    private const string Group = "f60d32c2-d769-4d2e-ac57-9d37f1157d0d";
    private const string Token = "synthetic-private-token";
    private const string Prefix = $$"""{"plugintracelogid":"{{Id}}","correlationid":"{{Group}}" """;
    private static readonly TraceRow Row = new(Guid.Parse(Id), Guid.Parse(Group), null, "2026-12-29T09:00:00Z",
        3, "synchronous", "plugin", "Warehouse.ValidateAllocation", null, "Create", "new_allocation", null, 30, true);

    private sealed class Handler(Func<int, HttpResponseMessage> reply) : HttpMessageHandler
    {
        internal List<string> Addresses { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Null(request.Content);
            Assert.Equal($"Bearer {Token}", request.Headers.Authorization?.ToString());
            Assert.Equal("application/json", request.Headers.Accept.ToString());
            Assert.Equal("null", Assert.Single(request.Headers.GetValues("If-None-Match")));
            Assert.True(cancellationToken.CanBeCanceled);
            Addresses.Add(request.RequestUri!.OriginalString);
            return Task.FromResult(reply(Addresses.Count));
        }
    }

    private static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(body, Encoding.UTF8, "application/json")
    };

    private static async Task<DetailProjection> Read(Handler upstream, string field = "messageBlock", string origin = Origin,
        TraceRow? row = null, Func<string?, MaskedField>? masker = null, CancellationToken token = default,
        string credential = Token)
    {
        using var client = new HttpClient(upstream, disposeHandler: false);
        var adapter = masker is null ? new DetailTransport(client) : new DetailTransport(client, masker);
        var projected = await adapter.FetchAsync(new Uri(origin), row ?? Row, field, credential, token);
        Assert.Null(client.DefaultRequestHeaders.Authorization);
        return projected;
    }

    private static async Task<TraceFailure> Fails(Func<Task> action, int status = 502, string code = "source_failure")
    {
        var failure = await Assert.ThrowsAsync<TraceFailure>(action);
        Assert.Equal(status, failure.Status);
        Assert.Equal(code, failure.Code);
        Assert.Null(failure.InnerException);
        foreach (var marker in new[] { "private", Id, Group, Origin, Token })
            Assert.DoesNotContain(marker, failure.ToString(), StringComparison.OrdinalIgnoreCase);
        return failure;
    }

    [Theory]
    [InlineData("messageBlock", "messageblock")]
    [InlineData("exceptionDetails", "exceptiondetails")]
    public async Task H09_only_requested_column_is_fetched_and_masked_in_source_order(string field, string column)
    {
        const string start = "2026-12-29T08:59:59.8490000Z";
        var body = new Dictionary<string, object>
        {
            ["plugintracelogid"] = Id,
            ["correlationid"] = Group,
            ["performanceconstructorstarttime"] = start,
            ["performanceconstructorduration"] = 1,
            ["@odata.context"] = "private metadata",
            ["@odata.etag"] = "private etag",
            [column] = "Info: private\r\nWarning: <img src=x>\n\nError: " + Token + "\nprivate"
        };
        using var upstream = new Handler(_ => Json(JsonSerializer.Serialize(body)));
        var result = await Read(upstream, field);
        Assert.Equal($"{Origin}/api/data/v9.2/plugintracelogs({Id})?$select=plugintracelogid,correlationid," +
            $"performanceconstructorstarttime,performanceconstructorduration,{column}", Assert.Single(upstream.Addresses));
        Assert.Equal(start, result.ConstructorStart);
        Assert.Equal(1, result.ConstructorDurationMs);
        Assert.Equal("masked", result.Value.State);
        Assert.Equal("Info: [masked]\nWarning: [masked]\n\nError: [masked]\n[masked]", result.Value.Text);
        Assert.False(result.Value.Truncated);
        Assert.Equal(nameof(DetailProjection), result.ToString());
        Assert.DoesNotContain("private", JsonSerializer.Serialize(result));
    }

    [Theory]
    [InlineData("}", "unavailable", null)]
    [InlineData(",\"messageblock\":null}", "absent", null)]
    [InlineData(",\"messageblock\":\"\"}", "masked", "")]
    public async Task Missing_null_and_empty_remain_distinct(string suffix, string state, string? text)
    {
        using var upstream = new Handler(_ => Json(Prefix + suffix));
        var result = await Read(upstream);
        Assert.Equal(state, result.Value.State);
        Assert.Equal(text, result.Value.Text);
        Assert.Null(result.ConstructorStart);
        Assert.Null(result.ConstructorDurationMs);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("\"00000000-0000-0000-0000-000000000000\"")]
    public async Task Isolated_associations_stay_isolated(string raw)
    {
        using var upstream = new Handler(_ => Json(Prefix.Replace($"\"{Group}\"", raw) + "}"));
        await Fails(() => Read(upstream), 404, "selection_unavailable");
        var result = await Read(upstream, row: Row with { CorrelationId = null });
        Assert.Equal("unavailable", result.Value.State);
    }

    [Fact]
    public async Task Mismatched_member_never_reaches_the_masker()
    {
        var count = 0;
        MaskedField Observe(string? raw) { count++; return MaskedField.FromSource(raw); }
        using var upstream = new Handler(_ => Json(Prefix + ",\"messageblock\":\"private\"}"));
        foreach (var changed in new[] { Row with { TraceLogId = Guid.Parse(Group) }, Row with { CorrelationId = Guid.Parse(Id) } })
            await Fails(() => Read(upstream, row: changed, masker: Observe), 404, "selection_unavailable");
        Assert.Equal(0, count);
    }

    [Theory]
    [InlineData(",\"messageblock\":\"private\",\"exceptiondetails\":\"private\"}")]
    [InlineData(",\"secureconfiguration\":\"private\"}")]
    [InlineData(",\"messageblock\":true}")]
    [InlineData(",\"messageblock\":null,\"messageblock\":\"private\"}")]
    [InlineData(",\"PluginTraceLogId\":null}")]
    [InlineData(",\"performanceconstructorstarttime\":\"private\"}")]
    [InlineData(",\"performanceconstructorduration\":-1}")]
    [InlineData(",\"performanceconstructorduration\":0.2}")]
    [InlineData(",\"@odata.nextLink\":\"private\"}")]
    [InlineData(",\"messageblock\":")]
    public async Task Unexpected_columns_or_malformed_fields_fail_closed(string invalid)
    {
        using var upstream = new Handler(_ => Json(Prefix + invalid));
        await Fails(() => Read(upstream));
    }

    [Fact]
    public async Task Missing_or_malformed_membership_is_not_a_null_correlation()
    {
        foreach (var body in new[] { "{}", Prefix.Replace(Group, "private") + "}", Prefix.Split(',')[0] + "}" })
        {
            using var upstream = new Handler(_ => Json(body));
            await Fails(() => Read(upstream, row: Row with { CorrelationId = null }));
        }
    }

    [Fact]
    public async Task Invalid_selection_and_origin_are_rejected_before_bearer_use()
    {
        using var upstream = new Handler(_ => throw new InvalidOperationException());
        foreach (var origin in new[] { "http://example.test", Origin + "/extra", Origin + ":123", Origin + "?private", "https://private@example.test" })
            await Fails(() => Read(upstream, origin: origin));
        await Fails(() => Read(upstream, row: Row with { TraceLogId = Guid.Empty }));
        await Fails(() => Read(upstream, "messageblock,secureconfiguration"), 403, "capability_denied");
        await Fails(() => Read(upstream, credential: "private\n"), 401, "session_expired");
        Assert.Empty(upstream.Addresses);
    }

    [Fact]
    public async Task Masker_unavailable_or_throwing_returns_no_values_or_diagnostics()
    {
        using var upstream = new Handler(_ => Json(Prefix + ",\"messageblock\":\"private\"}"));
        await Fails(() => Read(upstream, masker: _ => throw new Exception(Token)), 503, "masking_unavailable");
        await Fails(() => Read(upstream, masker: _ => MaskedField.Unavailable()), 503, "masking_unavailable");
        await Fails(() => Read(upstream, masker: _ => null!), 503, "masking_unavailable");
    }

    private sealed class Chunked(byte[] bytes) : MemoryStream(bytes)
    {
        public override bool CanSeek => false;
    }

    [Fact]
    public async Task Field_limit_and_decoded_response_ceiling_are_independent()
    {
        var body = Prefix + ",\"messageblock\":\"" + new string('x', 100001) + "\"}";
        var large = body.PadRight(4 * 1024 * 1024 + 1);
        using var upstream = new Handler(step => step switch
        {
            1 => Json(large[..^1]),
            2 => Json(large),
            3 => new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StreamContent(new Chunked(Encoding.UTF8.GetBytes(large)))
                {
                    Headers = { ContentType = new MediaTypeHeaderValue("application/json") }
                }
            },
            _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body) }
        });
        var result = await Read(upstream);
        Assert.True(result.Value.Truncated);
        Assert.Equal("[masked]", result.Value.Text);
        for (var i = 0; i < 3; i++) await Fails(() => Read(upstream));
    }

    [Theory]
    [InlineData(401, 401, "session_expired")]
    [InlineData(403, 403, "trace_access_revoked")]
    [InlineData(404, 404, "selection_unavailable")]
    [InlineData(302, 502, "source_failure")]
    [InlineData(429, 429, "throttled")]
    public async Task Http_failure_is_sanitized_without_reading_any_error_body(int status, int expected, string code)
    {
        using var upstream = new Handler(_ => new HttpResponseMessage((HttpStatusCode)status)
        {
            Headers = { RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(120)) },
            Content = new StringContent(Token)
        });
        var failure = await Fails(() => Read(upstream), expected, code);
        if (expected == 429) Assert.Equal(120, failure.RetryAfterSeconds);
        Assert.Single(upstream.Addresses);
    }

    [Fact]
    public async Task Timeout_cancellation_and_transport_errors_never_retain_content()
    {
        using var upstream = new Handler(step => step == 1 ? throw new OperationCanceledException(Token) : throw new HttpRequestException(Token));
        await Fails(() => Read(upstream), 504, "read_timeout");
        await Fails(() => Read(upstream));
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Read(upstream, token: cancellation.Token));
        Assert.Equal(2, upstream.Addresses.Count);
    }
}
