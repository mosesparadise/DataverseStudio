using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    // C06's offline demonstration displays raw synthetic text. In hosted mode that
    // evidence ends at the source adapter, even for an operator with detail access.
    private const string AllocationTrace =
        "Checking requested quantity.\nRequested units = 8\nAvailable units = 5\nRejected allocation.";
    private const string AllocationFailure = "Insufficient stock.";

    private sealed class AllocationDetailSource(Guid id, Guid correlation) : HttpMessageHandler
    {
        internal List<string> Requested { get; } = [];
        internal bool Expired { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal($"Bearer {AccessToken}", request.Headers.Authorization?.ToString());
            var prefix = $"{SalesOrigin}/api/data/v9.2/plugintracelogs({id:D})?$select=plugintracelogid," +
                "correlationid,performanceconstructorstarttime,performanceconstructorduration,";
            var url = request.RequestUri!.OriginalString;
            Assert.StartsWith(prefix, url, StringComparison.Ordinal);
            var column = url[prefix.Length..];
            Assert.Contains(column, new[] { "messageblock", "exceptiondetails" });
            Requested.Add(column);
            if (Expired) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
            var body = new Dictionary<string, object>
            {
                ["plugintracelogid"] = id,
                ["correlationid"] = correlation,
                ["performanceconstructorstarttime"] = ConstructorTime,
                ["performanceconstructorduration"] = 3,
                [column] = column == "messageblock" ? AllocationTrace : AllocationFailure
            };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(body) });
        }
    }

    [Fact]
    public async Task T16_C06_H09_stock_walkthrough_masks_both_fields_and_rechecks_retention()
    {
        var query = Case("child");
        var stock = Case("stock");
        var hit = Assert.Single(query.Rows);
        Assert.Equal("Warehouse.ValidateAllocation", Assert.Single(query.Classes));
        var correlation = stock.Query.GetProperty("id").GetGuid();
        using var identity = new SyntheticServices(Alice);
        using var rows = new SyntheticTraceSource("contoso", SalesOrigin);
        using var fields = new AllocationDetailSource(hit, correlation);
        using var summaryWire = new HttpClient(rows, disposeHandler: false);
        using var detailWire = new HttpClient(fields, disposeHandler: false);
        await using var deployment = identity.Deployment(services =>
        {
            services.AddSingleton<ITraceTransport>(new TraceTransport(summaryWire));
            services.AddSingleton<IDetailTransport>(new DetailTransport(detailWire));
        });
        deployment.Settings["Studio:EnableTraceReads"] = "true";
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, identity, Alice, true);
        var search = await ReadPage(browser, Searches, query.Query);
        await ComparePages(browser, search, query);
        var first = await Expand(browser, search, hit);
        Assert.NotNull(Cursor(first));
        var last = await ComparePages(browser, first, stock);
        var read = last.GetProperty("readRef").GetString()!;
        Assert.Empty(fields.Requested);
        var excerpts = AllocationTrace.Split('\n').Append(AllocationFailure);
        var revision = 0;
        foreach (var (field, expected) in new[]
        {
            ("messageBlock", "[masked]\n[masked]\n[masked]\n[masked]"),
            ("exceptionDetails", "[masked]")
        })
        {
            browser.DefaultRequestHeaders.Remove("X-Request-Revision");
            browser.DefaultRequestHeaders.Add("X-Request-Revision", (++revision).ToString());
            using var response = await browser.PostAsJsonAsync(Details, Inspect(read, hit, field));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.True(response.Headers.CacheControl?.NoStore);
            var detail = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(read, detail.GetProperty("investigationRef").GetString());
            Assert.Equal(hit, detail.GetProperty("traceLogId").GetGuid());
            Assert.Equal(field, detail.GetProperty("field").GetString());
            Assert.Equal(revision, detail.GetProperty("requestRevision").GetInt32());
            Assert.Equal(ConstructorTime, detail.GetProperty("constructorStart").GetString());
            Assert.Equal(3, detail.GetProperty("constructorDurationMs").GetInt32());
            var value = detail.GetProperty("value");
            Assert.Equal("masked", value.GetProperty("state").GetString());
            Assert.Equal(expected, value.GetProperty("text").GetString());
            Assert.False(value.GetProperty("truncated").GetBoolean());
            foreach (var excerpt in excerpts) Assert.DoesNotContain(excerpt, detail.GetRawText());
        }

        fields.Expired = true;
        browser.DefaultRequestHeaders.Remove("X-Request-Revision");
        browser.DefaultRequestHeaders.Add("X-Request-Revision", "3");
        await RejectRead(browser, Details, Inspect(read, hit), 404, "selection_unavailable");
        Assert.Equal(["messageblock", "exceptiondetails", "messageblock"], fields.Requested);
        AssertSafe(logs);
        var logged = string.Join('\n', logs.Messages);
        foreach (var secret in excerpts.Concat([read, hit.ToString(), correlation.ToString(), "[masked]"]))
            Assert.DoesNotContain(secret, logged, StringComparison.OrdinalIgnoreCase);
    }
}
