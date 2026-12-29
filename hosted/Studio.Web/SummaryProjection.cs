using System.Text.Json;

namespace Studio.Web;

// Explicitly copy the closed wire contract. Never retain a JsonElement or dynamic
// property bag in a response, even when the source adds annotations or fields.
internal sealed record TraceRow(Guid TraceLogId, Guid? CorrelationId, Guid? RequestId, string CreatedOn,
    int? Depth, string Mode, string OperationType, string? TypeName, Guid? PluginStepId,
    string? Message, string? PrimaryTable, string? ExecutionStart, int? ExecutionDurationMs, bool? HasException)
{
    public override string ToString() => nameof(TraceRow);
}

internal static class SummaryProjection
{
    internal const string ExceptionSelect = "plugintracelogid";
    internal const string SummarySelect = ExceptionSelect +
        ",correlationid,requestid,createdon,depth,mode,operationtype,typename,pluginstepid,messagename,primaryentity" +
        ",performanceexecutionstarttime,performanceexecutionduration";

    // hasException comes from the separate, scope-checked ID projection. The caller
    // may supply false only after classification finished for this row.
    internal static TraceRow Read(JsonElement row, bool? hasException = null)
    {
        try
        {
            var id = ReadExceptionId(row);
            return new TraceRow(
                id, Association(row, "correlationid"), Association(row, "requestid"),
                Instant(row, "createdon") ?? throw Invalid(),
                Number(row, "depth", 1),
                Number(row, "mode") switch { 0 => "synchronous", 1 => "asynchronous", _ => "unknown" },
                Number(row, "operationtype") switch { 1 => "plugin", 2 => "workflowActivity", _ => "unknown" },
                Label(row, "typename", 1024), Association(row, "pluginstepid"),
                Label(row, "messagename", 256), Label(row, "primaryentity", 256),
                Instant(row, "performanceexecutionstarttime"),
                Number(row, "performanceexecutionduration", 0), hasException);
        }
        catch (Exception e) when (e is InvalidOperationException or JsonException or FormatException or ArgumentException)
        {
            throw Invalid();
        }
    }

    internal static Guid ReadExceptionId(JsonElement row)
    {
        try
        {
            if (row.ValueKind != JsonValueKind.Object) throw Invalid();
            // TryGetProperty otherwise accepts the last occurrence of a repeated key.
            HashSet<string> names = new(StringComparer.OrdinalIgnoreCase);
            foreach (var property in row.EnumerateObject())
                if (!names.Add(property.Name)) throw Invalid();

            return Association(row, ExceptionSelect) ?? throw Invalid();
        }
        catch (Exception e) when (e is InvalidOperationException or JsonException or FormatException or ArgumentException)
        {
            throw Invalid();
        }
    }

    private static bool Present(JsonElement row, string field, out JsonElement value) =>
        row.TryGetProperty(field, out value) && value.ValueKind != JsonValueKind.Null;

    private static Guid? Association(JsonElement row, string field)
    {
        if (!Present(row, field, out var value)) return null;
        if (value.ValueKind != JsonValueKind.String) throw Invalid();
        // A malformed optional association must not join unrelated executions.
        return value.TryGetGuid(out var id) && id != Guid.Empty ? id : null;
    }

    internal static int? Number(JsonElement row, string field, int minimum = int.MinValue)
    {
        if (!Present(row, field, out var value)) return null;
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var number) || number < minimum)
            throw Invalid();
        return number;
    }

    private static string? Label(JsonElement row, string field, int limit)
    {
        if (!Present(row, field, out var value)) return null;
        if (value.ValueKind != JsonValueKind.String || value.GetString() is not { Length: > 0 } text ||
            text.Length > limit || text.Any(char.IsControl)) throw Invalid();
        return text;
    }

    internal static string? Instant(JsonElement row, string field)
    {
        if (!Present(row, field, out var value)) return null;
        // Preserve all supplied fractional digits, including trailing zeroes. Parsing
        // and formatting a DateTime would lose evidence about source precision.
        if (value.ValueKind != JsonValueKind.String || value.GetString() is not { } text ||
            text.Length is not (20 or >= 22 and <= 28) || !text.EndsWith('Z') ||
            !value.TryGetDateTime(out var instant) || instant.Kind != DateTimeKind.Utc)
            throw Invalid();
        return text;
    }

    // No upstream values, property names or parser exception chains leave this boundary.
    private static InvalidDataException Invalid() => new("Invalid Dataverse trace summary.");
}
