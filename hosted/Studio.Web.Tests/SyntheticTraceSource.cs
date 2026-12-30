using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Xunit;
using Xunit.Sdk;

namespace Studio.Web.Tests;

// Interpret the actual HTTP request against the raw fixtures. No product query,
// projection, ordering or cursor code participates in computing these responses.
internal sealed class SyntheticTraceSource(string dataset, string origin, JsonElement[]? sample = null) : HttpMessageHandler
{
    private const string Entity = "/api/data/v9.2/plugintracelogs";
    private const string Id = "plugintracelogid";
    private const string Summary = "plugintracelogid,correlationid,requestid,createdon,depth,mode,operationtype," +
        "typename,pluginstepid,messagename,primaryentity,performanceexecutionstarttime,performanceexecutionduration";

    private sealed record Page(string[] Fields, Func<JsonElement, bool> Matches, int Offset = 0,
        Guid? PreviousLast = null, bool Fail = false);

    private readonly JsonElement[] records = sample ?? Load(dataset, origin);
    private readonly Dictionary<string, Page> links = new(StringComparer.Ordinal);
    private readonly Lock gate = new();

    internal int RetrySeconds { get; init; } = 120;
    internal int LargePageSize { get; init; } = 2;
    internal int Requests { get; private set; }
    internal int Overlaps { get; private set; }
    internal bool FailAfterExceptionIds { get; set; }
    internal HashSet<Guid> Excluded { get; } = [];
    internal int? FailNextStatus { get; set; }

    private static JsonElement[] Load(string name, string expectedOrigin)
    {
        var (file, host) = name switch
        {
            "contoso" or "contoso.json" => ("contoso.json", "https://salesuat.crm4.dynamics.com"),
            "wingtip" or "wingtip.json" => ("wingtip.json", "https://serviceqa.crm.dynamics.com"),
            _ => throw new XunitException("Unrecognized trace dataset.")
        };
        Assert.Equal(host, expectedOrigin);
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", file);
        return JsonSerializer.Deserialize<JsonElement[]>(File.ReadAllBytes(path))!;
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        lock (gate)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Requests++;
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Null(request.Content);
            Assert.Equal("Bearer", request.Headers.Authorization?.Scheme);
            Assert.False(string.IsNullOrWhiteSpace(request.Headers.Authorization?.Parameter));
            Assert.Equal("odata.maxpagesize=250", Assert.Single(request.Headers.GetValues("Prefer")));

            var prefix = origin + Entity + "?";
            var url = request.RequestUri!.OriginalString;
            Assert.StartsWith(prefix, url, StringComparison.Ordinal);
            Assert.DoesNotContain('#', url);
            var page = links.TryGetValue(url, out var continuation) ? continuation : Initial(url[prefix.Length..]);
            if (FailNextStatus is int status)
            {
                FailNextStatus = null;
                var error = new HttpResponseMessage((HttpStatusCode)status);
                if (status == 429) error.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(RetrySeconds));
                return Task.FromResult(error);
            }
            if (page.Fail) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.BadRequest));
            return Task.FromResult(Read(page, prefix));
        }
    }

    private HttpResponseMessage Read(Page page, string prefix)
    {
        var matches = records.Where(row => !Excluded.Contains(row.GetProperty(Id).GetGuid()) && page.Matches(row))
            .OrderByDescending(row => row.GetProperty("createdon").GetDateTimeOffset())
            .ThenBy(row => row.GetProperty(Id).GetString(), StringComparer.Ordinal)
            .ToArray();
        var batchSize = matches.Length > LargePageSize ? LargePageSize : 2;
        var batch = matches.Skip(page.Offset).Take(batchSize).ToArray();
        if (batch.Length > 0 && page.PreviousLast == batch[0].GetProperty(Id).GetGuid()) Overlaps++;

        var body = new Dictionary<string, object>
        {
            ["value"] = batch.Select(row => page.Fields.ToDictionary(field => field, row.GetProperty)).ToArray()
        };
        // Stock has three exception IDs. After [D,B] and [B,C], interrupt one
        // final request so the unobserved A cannot be classified as an absence.
        var failNext = FailAfterExceptionIds && page.Fields.Length == 1 && matches.Length == 3 && page.Offset == 1;
        if (page.Offset + batchSize < matches.Length || failNext)
        {
            var next = prefix + "$skiptoken=fixture%2b%7e" + links.Count.ToString(CultureInfo.InvariantCulture) + "%253D";
            links.Add(next, page with
            {
                Offset = page.Offset + batchSize - 1,
                PreviousLast = batch[^1].GetProperty(Id).GetGuid(),
                Fail = failNext
            });
            body["@odata.nextLink"] = next;
        }

        var json = JsonSerializer.Serialize(body);
        foreach (var forbidden in new[] { "exceptiondetails", "messageblock", "configuration", "synthetic" })
            Assert.DoesNotContain(forbidden, json, StringComparison.OrdinalIgnoreCase);
        return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
    }

    private static Page Initial(string query)
    {
        var options = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var part in query.Split('&'))
        {
            var pair = part.Split('=', 2);
            Assert.Equal(2, pair.Length);
            Assert.Contains(pair[0], new[] { "$select", "$filter", "$orderby" });
            Assert.True(options.TryAdd(pair[0], Uri.UnescapeDataString(pair[1])), "Duplicate query option.");
        }
        Assert.Equal(3, options.Count);
        Assert.Equal("createdon desc,plugintracelogid asc", options["$orderby"]);
        var projection = options["$select"];
        Assert.True(projection is Summary or Id, "Unexpected or sensitive source projection.");
        return new Page(projection.Split(','), ParseFilter(options["$filter"], projection == Id));
    }

    private static Func<JsonElement, bool> ParseFilter(string expression, bool idsOnly)
    {
        var tests = new Dictionary<string, Func<JsonElement, bool>>(StringComparer.Ordinal);
        const string prefix = "startswith(typename,";
        foreach (var term in Terms(expression))
        {
            if (term.StartsWith(prefix, StringComparison.Ordinal) && term.EndsWith(')'))
            {
                var literal = Literal(term[prefix.Length..^1]);
                Add("typename", row => row.GetProperty("typename").GetString()!
                    .StartsWith(literal, StringComparison.OrdinalIgnoreCase));
                continue;
            }

            var parts = term.Split(' ', 3);
            Assert.Equal(3, parts.Length);
            var (field, comparison, value) = (parts[0], parts[1], parts[2]);
            switch (field, comparison)
            {
                case (Id or "correlationid" or "requestid" or "pluginstepid", "eq"):
                    Assert.True(Guid.TryParseExact(value, "D", out var id) && id != Guid.Empty);
                    Add(field == "pluginstepid" ? field : "identifier", row => row.GetProperty(field).ValueKind == JsonValueKind.String &&
                        row.GetProperty(field).GetGuid() == id);
                    break;
                case ("createdon", "ge" or "lt"):
                    Assert.True(DateTimeOffset.TryParseExact(value, "yyyy-MM-dd'T'HH:mm:ss.FFFFFFF'Z'",
                        CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var instant));
                    Add(comparison, row => comparison == "ge" ? row.GetProperty(field).GetDateTimeOffset() >= instant :
                        row.GetProperty(field).GetDateTimeOffset() < instant);
                    break;
                case ("messagename" or "primaryentity", "eq"):
                    var text = Literal(value);
                    Add(field, row => string.Equals(row.GetProperty(field).GetString(), text, StringComparison.OrdinalIgnoreCase));
                    break;
                case ("mode", "eq"):
                    Assert.True(value is "0" or "1");
                    Add(field, row => row.GetProperty(field).GetRawText() == value);
                    break;
                case ("depth" or "performanceexecutionduration", "ge"):
                    Assert.True(int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var minimum));
                    Assert.True(field != "depth" || minimum > 0);
                    Add(field, row => row.GetProperty(field).ValueKind == JsonValueKind.Number &&
                        row.GetProperty(field).GetInt32() >= minimum);
                    break;
                case ("depth", "le"):
                    Assert.True(int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var maximum));
                    Assert.True(maximum > 0);
                    Add("maxDepth", row => row.GetProperty(field).ValueKind == JsonValueKind.Number &&
                        row.GetProperty(field).GetInt32() <= maximum);
                    break;
                case ("exceptiondetails", "ne" or "eq"):
                    Assert.Equal("null", value);
                    if (idsOnly) Assert.Equal("ne", comparison);
                    Add(field, row => (row.GetProperty(field).ValueKind == JsonValueKind.Null) == (comparison == "eq"));
                    break;
                default:
                    throw new XunitException("Unsupported OData condition.");
            }
        }

        if (idsOnly) Assert.Contains("exceptiondetails", tests.Keys);
        if (tests.ContainsKey("identifier")) Assert.Equal(idsOnly ? 2 : 1, tests.Count);
        else
        {
            Assert.Contains("ge", tests.Keys);
            Assert.Contains("lt", tests.Keys);
        }
        return row => tests.Values.All(test => test(row));

        void Add(string key, Func<JsonElement, bool> predicate) =>
            Assert.True(tests.TryAdd(key, predicate), "Duplicate OData condition.");
    }

    // Split conjunctions only outside quoted strings. Two consecutive apostrophes
    // toggle quote state twice and are decoded as one literal apostrophe below.
    private static IEnumerable<string> Terms(string expression)
    {
        var quoted = false;
        int start = 0;
        for (int i = 0; i < expression.Length; i++)
        {
            if (expression[i] == '\'') quoted = !quoted;
            if (quoted || !expression.AsSpan(i).StartsWith(" and ", StringComparison.Ordinal)) continue;
            yield return expression[start..i];
            start = i + 5;
            i += 4;
        }
        Assert.False(quoted);
        yield return expression[start..];
    }

    private static string Literal(string value)
    {
        Assert.True(value.Length > 2 && value[0] == '\'' && value[^1] == '\'');
        var inner = value[1..^1];
        Assert.DoesNotContain('\'', inner.Replace("''", "", StringComparison.Ordinal));
        return inner.Replace("''", "'", StringComparison.Ordinal);
    }
}
