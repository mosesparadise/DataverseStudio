using System.Net;
using System.Net.Http.Json;
using Studio.Web;
using Xunit;

namespace Studio.Engine.Tests;

// T44. C06 shows the complete fictional incident in sample mode. Sending
// those same bytes through the Dataverse adapter must return only markers.
// L01 permits masked bodies for verified readers only. L02 discards late,
// stale and unmaskable responses without returning the source or error text.
public sealed partial class SessionTests
{
    private sealed class DiagnosticSource(TraceRow row, string? text) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            var column = request.RequestUri!.Query.Split(',')[^1];
            Assert.True(column is "messageblock" or "exceptiondetails");
            var body = new Dictionary<string, object?>
            {
                ["plugintracelogid"] = row.TraceLogId, ["correlationid"] = row.CorrelationId, [column] = text
            };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(body) });
        }
    }

    private static TraceRow DiagnosticRow => new(Id, Correlation, null, "2026-01-01T00:00:00Z", 2,
        "synchronous", "plugin", "Example.Action", null, "Update", null, null, null, true);

    [Fact]
    public async Task C06_literal_diagnostics_are_confined_to_offline_samples()
    {
        await Send("start", new { mode = "sample" }, 204);
        await Send("session");
        await Send("connections", new { profileKey = "sales-uat" }, 204);
        await Send("session");
        var traceLogId = SandboxMatrixTests.Matrix.GetProperty("hit").GetGuid();
        var search = await Send("searches", new { kind = "traceLogId", id = traceLogId });
        var expansion = await Send("investigations", new { searchRef = search.GetProperty("readRef"), hitId = traceLogId });
        var investigationRef = expansion.GetProperty("readRef");
        var row = DiagnosticRow with
        {
            TraceLogId = traceLogId, CorrelationId = SandboxMatrixTests.Matrix.GetProperty("correlation").GetGuid()
        };
        foreach (var field in new[] { "messageBlock", "exceptionDetails" })
        {
            var sample = await Send("details", new { investigationRef, traceLogId, field });
            var value = sample.GetProperty("value");
            Assert.Equal("synthetic", value.GetProperty("state").GetString());
            var literal = Assert.IsType<string>(value.GetProperty("text").GetString());
            Assert.Contains("Requested units = 8", literal);
            Assert.Contains("Available units = 5", literal);
            if (field == "exceptionDetails")
            {
                Assert.Contains("0x80040265", literal);
                Assert.Contains("StockPolicy.CheckQuantity", literal);
                Assert.Equal(6, literal.Split('\n').Count(line => line.TrimStart().StartsWith("at ")));
            }
            Assert.Empty(wire.Reads);

            using var source = new HttpClient(new DiagnosticSource(row, literal));
            var masked = (await new DetailTransport(source).FetchAsync(new Uri(Origin), row, field, Secret, default)).Value;
            Assert.Equal("masked", masked.State);
            Assert.False(masked.Truncated);
            var markers = Assert.IsType<string>(masked.Text).Split('\n');
            Assert.Equal(literal.Split('\n').Length, markers.Length);
            Assert.All(markers, marker => Assert.True(marker is "" or "[masked]"));
        }
    }

    [Fact]
    public async Task L01_role_changes_and_reused_trace_ids_do_not_transfer_field_access()
    {
        login.Options = [Target, Other];
        role = principal => principal.Organization == Org ? TraceAccess.Masked : TraceAccess.Summary;
        await Send("start", SignIn, 204);
        await Send("session");
        await Pick(Target);
        var first = await Investigation();
        var command = new { investigationRef = first, traceLogId = Id, field = "exceptionDetails" };
        Assert.Equal("masked", (await Send("details", command)).GetProperty("value").GetProperty("state").GetString());

        await Pick(Other);
        var second = await Investigation(); // Same synthetic trace and correlation IDs.
        var count = wire.Reads.Count;
        foreach (var investigationRef in new[] { first, second })
            foreach (var field in new[] { "messageBlock", "exceptionDetails" })
                await Send("details", new { investigationRef, traceLogId = Id, field }, 403);
        Assert.Equal(count, wire.Reads.Count);

        await Pick(Target);
        var fresh = await Investigation();
        count = wire.Reads.Count;
        foreach (var investigationRef in new[] { first, second })
        {
            var result = await Send("details", new { investigationRef, traceLogId = Id, field = "messageBlock" }, 409);
            Assert.Equal("stale_read", result.GetProperty("code").GetString());
        }
        Assert.Equal(count, wire.Reads.Count);
        await Send("details", new { investigationRef = fresh, traceLogId = Id, field = "messageBlock" });
        role = _ => TraceAccess.Denied;
        count = wire.Reads.Count;
        await Send("details", new { investigationRef = fresh, traceLogId = Id, field = "messageBlock" }, 403);
        await Send("details", command, 401);
        Assert.Equal(count, wire.Reads.Count);
    }

    [Fact]
    public async Task L01_original_field_requests_are_rejected_before_transport_even_for_masked_readers()
    {
        await Send("start", Manual, 204);
        await Send("session");
        var investigationRef = await Investigation();
        var count = wire.Reads.Count;
        foreach (var request in new object[]
        {
            new { investigationRef, traceLogId = Id, field = "messageBlock", revealOriginal = true },
            new { investigationRef, traceLogId = Id, field = "exceptionDetails", mode = "sample" },
            new { investigationRef, traceLogId = Id, field = "original" }
        })
        {
            var rejected = await Send("details", request, 403);
            Assert.Equal("capability_denied", rejected.GetProperty("code").GetString());
            Assert.False(rejected.TryGetProperty("value", out _));
        }
        Assert.Equal(count, wire.Reads.Count);
    }

    [Fact]
    public async Task L02_expired_investigations_and_sessions_reject_late_bodies()
    {
        login.Expiry = clock.GetUtcNow().AddMinutes(12);
        await Send("start", Manual, 204);
        await Send("session");
        var investigationRef = await Investigation();
        wire.DuringBody = () => clock.Advance(TimeSpan.FromMinutes(10));
        var stale = await Send("details", new { investigationRef, traceLogId = Id, field = "messageBlock" }, 409);
        Assert.Equal("stale_read", stale.GetProperty("code").GetString());
        Assert.False(stale.TryGetProperty("value", out _));
        await Send("session");

        investigationRef = await Investigation();
        wire.DuringBody = () => clock.Advance(TimeSpan.FromMinutes(2));
        var expired = await Send("details", new { investigationRef, traceLogId = Id, field = "exceptionDetails" }, 409);
        Assert.Equal("stale_generation", expired.GetProperty("code").GetString());
        Assert.False(expired.TryGetProperty("value", out _));
        await Send("session", expected: 401);
    }

    [Fact]
    public async Task L02_masking_failure_releases_no_original_or_diagnostic_text()
    {
        using var source = new HttpClient(new DiagnosticSource(DiagnosticRow, PrivateText));
        foreach (var field in new[] { "messageBlock", "exceptionDetails" })
        {
            var transport = new DetailTransport(source, input => throw new InvalidOperationException(input));
            var failure = await Assert.ThrowsAsync<TraceFailure>(() =>
                transport.FetchAsync(new Uri(Origin), DiagnosticRow, field, Secret, default));
            Assert.Equal(503, failure.Status);
            Assert.Equal("masking_unavailable", failure.Code);
            Assert.Null(failure.InnerException);
            Assert.DoesNotContain(PrivateText, failure.ToString());
            Assert.DoesNotContain(Secret, failure.ToString());
        }
    }

    [Fact]
    public async Task L02_markup_and_overlong_fields_return_only_safe_truncated_markers()
    {
        var markup = $"Warning: <b>{PrivateText}</b>\r\nError: &lt;{PrivateText}&gt;\r" + new string('x', 100_001);
        using var source = new HttpClient(new DiagnosticSource(DiagnosticRow, markup));
        var transport = new DetailTransport(source);
        foreach (var field in new[] { "messageBlock", "exceptionDetails" })
        {
            var projection = await transport.FetchAsync(new Uri(Origin), DiagnosticRow, field, Secret, default);
            Assert.Equal("masked", projection.Value.State);
            Assert.True(projection.Value.Truncated);
            Assert.Equal("Warning: [masked]\nError: [masked]\n[masked]", projection.Value.Text);
        }
    }
}
