using System.Text.Json;
using Xunit;

namespace Studio.Web.Tests;

public class SummaryProjectionTests
{
    private const string Id = "7419320f-d382-46ce-af89-01b6cfd94b21";
    private const string Correlation = "c87dd1f8-2da3-4a71-a276-da5d1151a640";
    private const string Request = "7b079874-76eb-4a82-a1d9-b035c705639d";
    private const string Step = "08140add-9c84-4a72-a791-0db8eb508b79";
    private const string Created = "2026-12-29T10:41:00.0250000Z";
    private const string Started = "2026-12-29T10:41:00.000Z";
    private const string Minimal = $$"""{"plugintracelogid":"{{Id}}","createdon":"{{Created}}"}""";

    private static TraceRow Project(string json, bool? classified = null)
    {
        using var document = JsonDocument.Parse(json);
        return SummaryProjection.Read(document.RootElement, classified);
    }

    [Fact]
    public void Selects_only_the_public_summary_fields_and_an_independent_exception_id()
    {
        Assert.Equal("plugintracelogid", SummaryProjection.ExceptionSelect);
        Assert.Equal(["plugintracelogid", "correlationid", "requestid", "createdon", "depth", "mode",
            "operationtype", "typename", "pluginstepid", "messagename", "primaryentity",
            "performanceexecutionstarttime", "performanceexecutionduration"],
            SummaryProjection.SummarySelect.Split(','));
    }

    [Fact]
    public void Summary_is_a_closed_projection_even_if_the_upstream_returns_sensitive_content()
    {
        var row = Project($$$"""
        {
          "plugintracelogid": "{{{Id.ToUpperInvariant()}}}", "correlationid": "{{{Correlation}}}",
          "requestid": "{{{Request}}}", "createdon": "{{{Created}}}", "depth": 3,
          "mode": 0, "operationtype": 1, "typename": "Warehouse.ValidateAllocation",
          "pluginstepid": "{{{Step}}}", "messagename": "Create", "primaryentity": "new_allocation",
          "performanceexecutionstarttime": "{{{Started}}}", "performanceexecutionduration": 0,
          "messageblock": "private trace", "exceptiondetails": "private error", "hasexception": true,
          "configuration": "private config", "secureconfiguration": "private secret", "profile": "private profile",
          "performanceconstructorstarttime": "private time", "performanceconstructorduration": 88,
          "parentExecutionId": "private parent", "organizationid": "private org", "parameters": ["private"],
          "Message": "private alias", "mode@OData.Community.Display.V1.FormattedValue": "private annotation",
          "private arbitrary key": {"trace": "private nested value"}, "@odata.nextLink": "private link"
        }
        """);
        // The DTO must survive disposal of the source document without retaining it.
        var json = JsonSerializer.SerializeToElement(row, JsonSerializerOptions.Web);
        Assert.Equal(["correlationId", "createdOn", "depth", "executionDurationMs", "executionStart",
            "hasException", "message", "mode", "operationType", "pluginStepId", "primaryTable",
            "requestId", "traceLogId", "typeName"], json.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));
        Assert.Equal(Id, json.GetProperty("traceLogId").GetString());
        Assert.Equal(Correlation, json.GetProperty("correlationId").GetString());
        Assert.Equal(Request, json.GetProperty("requestId").GetString());
        Assert.Equal(Created, json.GetProperty("createdOn").GetString());
        Assert.Equal(3, json.GetProperty("depth").GetInt32());
        Assert.Equal("synchronous", json.GetProperty("mode").GetString());
        Assert.Equal("plugin", json.GetProperty("operationType").GetString());
        Assert.Equal("Warehouse.ValidateAllocation", json.GetProperty("typeName").GetString());
        Assert.Equal(Step, json.GetProperty("pluginStepId").GetString());
        Assert.Equal("Create", json.GetProperty("message").GetString());
        Assert.Equal("new_allocation", json.GetProperty("primaryTable").GetString());
        Assert.Equal(Started, json.GetProperty("executionStart").GetString());
        Assert.Equal(0, json.GetProperty("executionDurationMs").GetInt32());
        Assert.Equal(JsonValueKind.Null, json.GetProperty("hasException").ValueKind);
        Assert.DoesNotContain("private", json.GetRawText());
        Assert.DoesNotContain(Id, row.ToString());
    }

    [Theory]
    [InlineData(null)]
    [InlineData(true)]
    [InlineData(false)]
    public void Only_separate_classification_can_supply_exception_evidence(bool? classification)
    {
        using var doc = JsonDocument.Parse($$"""{"plugintracelogid":"{{Id}}","exceptiondetails":"private"}""");
        Assert.Equal(Guid.Parse(Id), SummaryProjection.ReadExceptionId(doc.RootElement));
        var row = Project(Minimal[..^1] + ""","hasexception":false,"exceptiondetails":"private"}""", classification);
        Assert.Equal(classification, row.HasException);
    }

    [Fact]
    public void Absent_values_are_unknown_and_unusable_associations_cannot_join()
    {
        var minimal = Project(Minimal);
        var invalid = Project(Minimal[..^1] + """
            ,"depth":null,"correlationid":"00000000-0000-0000-0000-000000000000",
            "requestid":"private-invalid","pluginstepid":"","mode":42,"operationtype":-1,
            "typename":null,"performanceexecutionstarttime":null,"performanceexecutionduration":null}
            """);
        Assert.Equal(minimal, invalid);
        Assert.Null(minimal.CorrelationId);
        Assert.Null(minimal.RequestId);
        Assert.Null(minimal.PluginStepId);
        Assert.Null(minimal.Depth);
        Assert.Null(minimal.ExecutionDurationMs);
        Assert.Null(minimal.ExecutionStart);
        Assert.Equal("unknown", minimal.Mode);
        Assert.Equal("unknown", minimal.OperationType);
    }

    [Fact]
    public void Preserve_precise_bounds_and_distinguish_a_workflow_from_the_SDK_message()
    {
        var row = Project(Minimal[..^1] + """
            ,"depth":2147483647,"mode":1,"operationtype":2,"messagename":"Update",
            "performanceexecutionduration":2147483647,"performanceexecutionstarttime":"2026-12-01T00:00:00Z"}
            """);
        Assert.Equal("asynchronous", row.Mode);
        Assert.Equal("workflowActivity", row.OperationType);
        Assert.Equal("Update", row.Message);
        Assert.Equal(int.MaxValue, row.Depth);
        Assert.Equal(int.MaxValue, row.ExecutionDurationMs);
        Assert.Equal("2026-12-01T00:00:00Z", row.ExecutionStart);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("{}")]
    [InlineData("""{"plugintracelogid":null}""")]
    [InlineData("""{"plugintracelogid":"private-id"}""")]
    [InlineData("""{"plugintracelogid":"00000000-0000-0000-0000-000000000000"}""")]
    [InlineData("""{"plugintracelogid":{"private":"secret"}}""")]
    [InlineData("""{"plugintracelogid":"private","plugintracelogid":"7419320f-d382-46ce-af89-01b6cfd94b21"}""")]
    [InlineData("""{"plugintracelogid":"private","plugintracelog\u0069d":"7419320f-d382-46ce-af89-01b6cfd94b21"}""")]
    [InlineData("""{"plugintracelogid":"7419320f-d382-46ce-af89-01b6cfd94b21","private\uD800":0}""")]
    public void Both_projections_fail_closed_on_ambiguous_or_invalid_identity(string json)
    {
        using var document = JsonDocument.Parse(json);
        AssertSanitized(() => SummaryProjection.Read(document.RootElement));
        AssertSanitized(() => SummaryProjection.ReadExceptionId(document.RootElement));
    }

    [Theory]
    [InlineData("""{"plugintracelogid":"7419320f-d382-46ce-af89-01b6cfd94b21"}""")]
    [InlineData("""{"plugintracelogid":"7419320f-d382-46ce-af89-01b6cfd94b21","createdon":null}""")]
    [InlineData("""{"plugintracelogid":"7419320f-d382-46ce-af89-01b6cfd94b21","createdon":"private-not-time"}""")]
    public void Summary_requires_the_creation_instant(string json) => AssertSanitized(() => Project(json));

    [Theory]
    [InlineData("\"createdon\":\"2026-01-01T00:00:00Z\"")]
    [InlineData("\"private\":1,\"PRIVATE\":2")]
    [InlineData("\"correlationid\":42")]
    [InlineData("\"requestid\":false")]
    [InlineData("\"pluginstepid\":[]")]
    [InlineData("\"mode\":\"0\"")]
    [InlineData("\"operationtype\":true")]
    [InlineData("\"depth\":0")]
    [InlineData("\"depth\":-1")]
    [InlineData("\"depth\":1.5")]
    [InlineData("\"performanceexecutionduration\":-1")]
    [InlineData("\"performanceexecutionduration\":2147483648")]
    [InlineData("\"performanceexecutionstarttime\":\"2026-02-30T12:00:00Z\"")]
    [InlineData("\"performanceexecutionstarttime\":\"2026-02-01T12:00:00.12345678Z\"")]
    [InlineData("\"performanceexecutionstarttime\":\"2026-02-01T12:00:00+01:00\"")]
    [InlineData("\"performanceexecutionstarttime\":\"2026-02-01T12:00:00\"")]
    [InlineData("\"typename\":{\"private\":\"secret\"}")]
    [InlineData("\"typename\":\"private\\uD800\"")]
    [InlineData("\"messagename\":\"private\\nsecret\"")]
    [InlineData("\"primaryentity\":\"\"")]
    public void Reject_malformed_or_duplicate_metadata_without_echoing_source(string fragment) =>
        AssertSanitized(() => Project(Minimal[..^1] + ",\"messageblock\":\"private\"," + fragment + "}"));

    [Theory]
    [InlineData("typename", 1024)]
    [InlineData("primaryentity", 256)]
    [InlineData("messagename", 256)]
    public void Bound_metadata_at_the_contract_limit(string field, int limit)
    {
        string WithLength(int n) => Minimal[..^1] + $",\"{field}\":\"{new string('x', n)}\"}}";
        Project(WithLength(limit));
        AssertSanitized(() => Project(WithLength(limit + 1)));
    }

    private static void AssertSanitized(Action action)
    {
        var error = Assert.Throws<InvalidDataException>(action);
        Assert.Null(error.InnerException);
        Assert.DoesNotContain("private", error.ToString(), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(Id, error.ToString());
    }
}
