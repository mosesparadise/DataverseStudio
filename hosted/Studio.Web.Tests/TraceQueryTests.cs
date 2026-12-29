using System.Text;
using System.Text.Json;
using Xunit;

namespace Studio.Web.Tests;

public class TraceQueryTests
{
    private const string Search = "/api/v1/searches";
    private const string Expand = "/api/v1/investigations";
    private const string Page = "/api/v1/pages";
    private const string Id = "96415b00-4235-4a9c-92cc-0aac923c9bbd";
    private const string Handle = "Private_opaque-A";
    private const string Start = "2026-01-31T23:00:00Z";
    private const string End = "2026-02-01T00:00:00Z";

    private static TraceQuery Parse(string json, string route = Search) =>
        TraceQuery.Parse(route, Encoding.UTF8.GetBytes(json));

    private static string Window(string from = Start, string to = End, string? predicates = null)
    {
        var body = JsonSerializer.Serialize(new { kind = "createdOn", from, to });
        return predicates is null ? body : body[..^1] + ",\"predicates\":" + predicates + "}";
    }

    private static void Reject(string json, string route = Search, string code = "invalid_request")
    {
        var error = Assert.Throws<QueryException>(() => Parse(json, route));
        Assert.Equal(code, error.Code);
        Assert.Null(error.InnerException);
        Assert.DoesNotContain("private", error.ToString(), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(Id, error.ToString());
    }

    [Theory]
    [InlineData("correlationId")]
    [InlineData("requestId")]
    [InlineData("traceLogId")]
    public void Exact_identifier_keeps_its_kind_and_normalizes_the_guid(string kind)
    {
        var query = Parse(JsonSerializer.Serialize(new { id = Id.ToUpperInvariant(), kind }));
        Assert.Equal(new TraceQuery.ById(kind, Guid.Parse(Id)), query);
        Assert.DoesNotContain(Id, query.ToString());
    }

    [Theory]
    [InlineData("")]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("{}")]
    [InlineData("""{"kind":"private"}""")]
    [InlineData("""{"kind":"createdOn","from":"2026-01-31T23:00:00Z"}""")]
    [InlineData("""{"kind":"createdOn","from":true,"to":null}""")]
    [InlineData("""{"kind":"traceLogId","id":null}""")]
    [InlineData("""{"kind":null,"id":"private"}""")]
    [InlineData("""{"kind":"correlationId","id":"private"} trailing""")]
    [InlineData("""{"kind":"private","kind":"requestId","id":"96415b00-4235-4a9c-92cc-0aac923c9bbd"}""")]
    [InlineData("""{"kind":"correlationId","id":"private","i\u0064":"96415b00-4235-4a9c-92cc-0aac923c9bbd"}""")]
    [InlineData("""{"kind":"traceLogId","id":"96415b00-4235-4a9c-92cc-0aac923c9bbd",}""")]
    [InlineData("""{"kind":"traceLogId",/*private*/"id":"96415b00-4235-4a9c-92cc-0aac923c9bbd"}""")]
    public void Malformed_or_ambiguous_requests_are_sanitized(string json) => Reject(json);

    [Theory]
    [InlineData("00000000-0000-0000-0000-000000000000")]
    [InlineData("96415b0042354a9c92cc0aac923c9bbd")]
    [InlineData("{" + Id + "}")]
    [InlineData(" " + Id)]
    [InlineData(Id + "\n")]
    [InlineData(Id + "," + Id)]
    public void Identifiers_are_single_nonzero_hyphenated_guids(string id)
    {
        Reject(JsonSerializer.Serialize(new { kind = "traceLogId", id }));
        Reject(JsonSerializer.Serialize(new { searchRef = Handle, hitId = id }), Expand);
        Reject(Window(predicates: JsonSerializer.Serialize(new { stepId = id })));
    }

    [Fact]
    public void One_search_kind_only_and_no_caller_chosen_projection_or_scope()
    {
        Reject(JsonSerializer.Serialize(new { kind = "requestId", id = Id, traceLogId = Id }));
        Reject(JsonSerializer.Serialize(new { kind = "CorrelationId", id = Id }));
        Reject(JsonSerializer.Serialize(new { kind = "traceLogId", id = Id, from = Start, to = End }));
        Reject(JsonSerializer.Serialize(new { kind = "traceLogId", id = Id, predicates = new { } }));
        Reject(JsonSerializer.Serialize(new { kind = "createdOn", id = Id, from = Start, to = End }));
        Reject(JsonSerializer.Serialize(new { kind = "createdOn", from = Start, to = End, profileKey = "private" }));
        Reject(Window()[..^1] + ""","$select":"private"}""");
        Reject(Window(), "/api/v1/details");
        Reject(Window(), "/searches");
    }

    [Fact]
    public void Positive_half_open_interval_supports_one_tick_through_exactly_one_day()
    {
        var start = new DateTimeOffset(2026, 1, 31, 23, 0, 0, TimeSpan.Zero);
        Assert.Equal(new TraceQuery.ByTime(start, start.AddTicks(1), new()),
            Parse(Window(to: "2026-01-31T23:00:00.0000001Z")));
        Assert.Equal(new TraceQuery.ByTime(start.AddMilliseconds(100), start.AddDays(1).AddMilliseconds(100), new()),
            Parse(Window("2026-01-31T23:00:00.1Z", "2026-02-01T23:00:00.1000000Z", "{}")));
        Reject(Window(to: Start), code: "invalid_interval");
        Reject(Window(End, Start), code: "invalid_interval");
        Reject(Window(to: "2026-02-01T23:00:00.0000001Z"), code: "invalid_interval");
    }

    [Theory]
    [InlineData("2026-02-30T09:00:00Z")]
    [InlineData("2026-01-31T23:00:00+00:00")]
    [InlineData("2026-01-31T23:00:00")]
    [InlineData("2026-01-31T23:00:00.12345678Z")]
    [InlineData("2026-01-31T23:00:00.Z")]
    [InlineData("2026-01-31T23:00Z")]
    [InlineData("2026-01-31 23:00:00Z")]
    [InlineData("2026-01-31T23:00:00z")]
    [InlineData("2026-01-31T23:00:00Z\n")]
    public void Dates_need_explicit_utc_seconds_and_valid_calendar_values(string instant)
    {
        Reject(Window(from: instant));
        Reject(Window(to: instant));
    }

    [Fact]
    public void Literal_predicates_preserve_text_zero_duration_and_distinct_enum_values()
    {
        var terms = new
        {
            classPrefix = "O'Brien & Sons + 100% / $select",
            message = " Create ",
            primaryTable = "new_order",
            mode = "synchronous",
            minDepth = 1,
            minDurationMs = 0,
            exceptionPresence = "absent"
        };
        var query = Assert.IsType<TraceQuery.ByTime>(Parse(Window(predicates: JsonSerializer.Serialize(terms))));
        Assert.Equal(new TracePredicates(terms.classPrefix, terms.message, terms.primaryTable,
            "synchronous", 1, 0, "absent"), query.Predicates);
        Assert.DoesNotContain(terms.classPrefix, query.ToString());
        Assert.DoesNotContain(terms.classPrefix, query.Predicates.ToString());
        var other = Assert.IsType<TraceQuery.ByTime>(Parse(Window(predicates: """
            {"minDepth":2147483647,"minDurationMs":2147483647,"mode":"asynchronous","exceptionPresence":"present"}
            """)));
        Assert.Equal(new TracePredicates(Mode: "asynchronous", MinDepth: int.MaxValue,
            MinDurationMs: int.MaxValue, ExceptionPresence: "present"), other.Predicates);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("""{"$filter":"private"}""")]
    [InlineData("""{"classPrefix":null}""")]
    [InlineData("""{"message":12}""")]
    [InlineData("""{"primaryTable":""}""")]
    [InlineData("""{"classPrefix":"private\uD800"}""")]
    [InlineData("""{"classPrefix":"private\nvalue"}""")]
    [InlineData("""{"message":"private","m\u0065ssage":"other"}""")]
    [InlineData("""{"minDepth":1,"MinDepth":2}""")]
    [InlineData("""{"minDepth":0}""")]
    [InlineData("""{"minDepth":1.5}""")]
    [InlineData("""{"minDepth":"1"}""")]
    [InlineData("""{"minDepth":2147483648}""")]
    [InlineData("""{"maxDepth":0}""")]
    [InlineData("""{"maxDepth":null}""")]
    [InlineData("""{"maxDepth":1.5}""")]
    [InlineData("""{"maxDepth":"2"}""")]
    [InlineData("""{"maxDepth":2147483648}""")]
    [InlineData("""{"minDepth":3,"maxDepth":2}""")]
    [InlineData("""{"stepId":null}""")]
    [InlineData("""{"stepId":"private"}""")]
    [InlineData("""{"stepId":"96415b00-4235-4a9c-92cc-0aac923c9bbd or depth gt 0"}""")]
    [InlineData("""{"minDurationMs":-1}""")]
    [InlineData("""{"minDurationMs":false}""")]
    [InlineData("""{"minDurationMs":null}""")]
    [InlineData("""{"minDurationMs":2147483648}""")]
    [InlineData("""{"mode":"Synchronous"}""")]
    [InlineData("""{"exceptionPresence":"unknown"}""")]
    [InlineData("""{"exceptionPresence":true}""")]
    public void Predicates_are_closed_typed_and_bounded(string criteria) => Reject(Window(predicates: criteria));

    [Fact]
    public void T21_step_identifier_and_inclusive_depth_range_are_optional_typed_predicates()
    {
        var terms = new { stepId = Id.ToUpperInvariant(), minDepth = 3, maxDepth = 3 };
        var query = Assert.IsType<TraceQuery.ByTime>(Parse(Window(predicates: JsonSerializer.Serialize(terms))));
        Assert.Equal(new TracePredicates(MinDepth: 3, MaxDepth: 3, StepId: Guid.Parse(Id)), query.Predicates);
        Assert.DoesNotContain(Id, query.Predicates.ToString());
        var ceiling = Assert.IsType<TraceQuery.ByTime>(Parse(Window(predicates: """{"maxDepth":1}""")));
        Assert.Equal(new TracePredicates(MaxDepth: 1), ceiling.Predicates);
    }

    [Theory]
    [InlineData("classPrefix", 256)]
    [InlineData("message", 128)]
    [InlineData("primaryTable", 128)]
    public void Predicate_lengths_count_unicode_code_points(string key, int limit)
    {
        string With(string text) => Window(predicates: JsonSerializer.Serialize(new Dictionary<string, string> { [key] = text }));
        var max = new string('x', limit - 1) + "\U00010400";
        Assert.IsType<TraceQuery.ByTime>(Parse(With(max)));
        Reject(With(max + "x"));
        Reject(With(""));
    }

    [Fact]
    public void Reference_requests_accept_only_their_own_fields()
    {
        foreach (var handle in new[] { Handle, new string('_', 256) })
        {
            var hit = JsonSerializer.Serialize(new { searchRef = handle, hitId = Id });
            var cursor = JsonSerializer.Serialize(new { cursor = handle });
            var expansion = Parse(hit, Expand);
            Assert.Equal(new TraceQuery.Expansion(handle, Guid.Parse(Id)), expansion);
            Assert.DoesNotContain(handle, expansion.ToString());
            var page = Parse(cursor, Page);
            Assert.Equal(new TraceQuery.Continuation(handle), page);
            Assert.DoesNotContain(handle, page.ToString());
            Reject(hit, Page);
            Reject(cursor, Expand);
            Reject(cursor, Search);
        }
        Reject(JsonSerializer.Serialize(new { searchRef = Handle, hitId = Id, correlationId = Id }), Expand);
        Reject(JsonSerializer.Serialize(new { cursor = Handle, profileKey = "private" }), Page);
        Reject(JsonSerializer.Serialize(new { cursor = Handle, predicates = new { } }), Page);
    }

    [Theory]
    [InlineData("https://example.invalid/next")]
    [InlineData("Private_opaque-")]
    [InlineData(Handle + "=")]
    [InlineData(Handle + "\n")]
    [InlineData(Handle + "é")]
    public void References_are_bounded_opaque_handles(string value)
    {
        Reject(JsonSerializer.Serialize(new { searchRef = value, hitId = Id }), Expand);
        Reject(JsonSerializer.Serialize(new { cursor = value }), Page);
        Reject(JsonSerializer.Serialize(new { cursor = new string('a', 257) }), Page);
    }
}
