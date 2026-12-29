using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    [Fact]
    public async Task H11_telemetry_has_a_closed_vocabulary_for_success_partial_denial_and_throttle()
    {
        var row = Stock()[0];
        var source = new PageSource(
            () => new([row], [], null),
            () => throw new TraceFailure(429, DiagnosticMarker, 12),
            () => throw new TraceFailure(502, "source_failure"));
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, source);
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, upstream, Alice, true);
        using var outsider = Client(host);
        using var denied = await outsider.PostAsJsonAsync(Details, new { secret = DiagnosticMarker });
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        browser.DefaultRequestHeaders.Add("X-Request-ID", DiagnosticMarker);
        var first = await ReadPage(browser, Searches, new { kind = "traceLogId", id = row.TraceLogId });
        var resume = new { cursor = Cursor(first) };
        using var throttle = await browser.PostAsJsonAsync(Pages, resume);
        Assert.Equal(HttpStatusCode.TooManyRequests, throttle.StatusCode);
        var fault = await throttle.Content.ReadFromJsonAsync<JsonElement>();
        var last = await ReadPage(browser, Pages, resume);
        Assert.Equal("unavailable", last.GetProperty("exceptionState").GetString());
        AssertSafe(logs);
        var events = logs.Messages.Where(m => m.StartsWith("STUDIO_READ ")).ToArray();
        Assert.Equal(4, events.Length);
        Assert.All(events, message => Assert.Matches(
            "^STUDIO_READ v1 (search|page|detail) (denied|ok|throttled|partial) (lt200|lt1000|lt3000|lt5000|slow) [01] [01] [a-zA-Z0-9_-]{43}$", message));
        Assert.Contains("detail denied", events[0]);
        Assert.Contains("search ok", events[1]);
        Assert.Contains(" 1 1 ", events[1]);
        Assert.Contains("page throttled", events[2]);
        Assert.EndsWith(fault.GetProperty("diagnosticRef").GetString(), events[2]);
        Assert.Contains("page partial", events[3]);
        Assert.DoesNotContain(row.TraceLogId.ToString(), string.Join('\n', events));
    }

    [Fact]
    public async Task H11_unexpected_exceptions_only_report_a_generated_diagnostic_reference()
    {
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = Paging(upstream, new PageSource(() => throw new InvalidOperationException(DiagnosticMarker)));
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, upstream, Alice, true);
        using var failure = await browser.PostAsJsonAsync(Searches, new { kind = "traceLogId", id = Stock()[0].TraceLogId });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, failure.StatusCode);
        var reply = await failure.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("service_unavailable", reply.GetProperty("code").GetString());
        AssertSafe(logs);
        var entry = Assert.Single(logs.Messages, m => m.StartsWith("STUDIO_READ "));
        Assert.Contains("search error", entry);
        Assert.EndsWith(reply.GetProperty("diagnosticRef").GetString(), entry);
    }
}
