using System.Globalization;

namespace Studio.Web;

// Only the API boundary can accept a query. Lookup and paging arguments
// identify a server-side read and can never supply an OData expression.
internal sealed class TracePlan
{
    internal const string Path = "/api/data/v9.2/plugintracelogs";
    internal const string Order = "createdon desc,plugintracelogid asc";
    internal TraceQuery Query { get; }
    internal string Filter { get; }
    internal bool? ExceptionMatch { get; }
    internal Guid? IsolatedId { get; }

    private TracePlan(TraceQuery query, string filter, bool? exceptionMatch = null, Guid? isolatedId = null)
    {
        Query = query;
        Filter = filter;
        ExceptionMatch = exceptionMatch;
        IsolatedId = isolatedId;
    }

    internal static TracePlan Expand(TraceRow hit) => hit.CorrelationId is Guid correlation && correlation != Guid.Empty
        ? Search(new TraceQuery.ById("correlationId", correlation))
        : new(new TraceQuery.ById("traceLogId", hit.TraceLogId), $"plugintracelogid eq {hit.TraceLogId:D}",
            isolatedId: hit.TraceLogId);

    internal static TracePlan Search(TraceQuery query)
    {
        if (query is TraceQuery.Link link && link.TraceLogId != Guid.Empty)
            return new(query, $"plugintracelogid eq {link.TraceLogId:D}");

        if (query is TraceQuery.ById exact && exact.Id != Guid.Empty)
        {
            var name = exact.Kind switch
            {
                "traceLogId" => "plugintracelogid",
                "requestId" => "requestid",
                "correlationId" => "correlationid",
                _ => throw new QueryException("invalid_request")
            };
            return new(query, $"{name} eq {exact.Id:D}");
        }

        if (query is not TraceQuery.ByTime range) throw new QueryException("invalid_request");
        var conditions = new List<string>
        {
            "createdon ge " + Format(range.From), "createdon lt " + Format(range.To)
        };
        var p = range.Predicates;
        if (p.ClassPrefix is { } prefix) conditions.Add($"startswith(typename,{Literal(prefix)})");
        if (p.Message is { } message) conditions.Add("messagename eq " + Literal(message));
        if (p.PrimaryTable is { } table) conditions.Add("primaryentity eq " + Literal(table));
        if (p.Mode is { } mode) conditions.Add(mode switch
        {
            "synchronous" => "mode eq 0",
            "asynchronous" => "mode eq 1",
            _ => throw new QueryException("invalid_request")
        });
        if (p.StepId is Guid step) conditions.Add($"pluginstepid eq {step:D}");
        if (p.MinDepth is int depth) conditions.Add("depth ge " + depth.ToString(CultureInfo.InvariantCulture));
        if (p.MaxDepth is int maximum) conditions.Add("depth le " + maximum.ToString(CultureInfo.InvariantCulture));
        if (p.MinDurationMs is int ms)
            conditions.Add("performanceexecutionduration ge " + ms.ToString(CultureInfo.InvariantCulture));
        bool? exceptionMatch = p.ExceptionPresence switch
        {
            null => null,
            "present" => true,
            "absent" => false,
            _ => throw new QueryException("invalid_request")
        };
        if (exceptionMatch.HasValue)
            conditions.Add(exceptionMatch.Value ? "exceptiondetails ne null" : "exceptiondetails eq null");
        return new(query, string.Join(" and ", conditions), exceptionMatch);
    }

    // A successful source-side null predicate already determines classification for
    // matching rows. Never ask for a contradictory follow-up projection in that case.
    internal Uri Address(Uri origin, bool exceptionIds = false)
    {
        if (exceptionIds && ExceptionMatch.HasValue) throw new InvalidOperationException("Already classified.");
        var select = exceptionIds ? SummaryProjection.ExceptionSelect : SummaryProjection.SummarySelect;
        var filter = exceptionIds ? Filter + " and exceptiondetails ne null" : Filter;
        return new Uri(origin, $"{Path}?$select={select}&$filter={Uri.EscapeDataString(filter)}&$orderby={Uri.EscapeDataString(Order)}");
    }

    private static string Literal(string value) => "'" + value.Replace("'", "''", StringComparison.Ordinal) + "'";
    private static string Format(DateTimeOffset value) =>
        value.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.FFFFFFF'Z'", CultureInfo.InvariantCulture);

    // Use the same clock and single-row semantics when verifying controlled input.
    // A summary without positive evidence of absence cannot satisfy an absence filter.
    internal bool Matches(TraceRow row)
    {
        if (Query is TraceQuery.Link link)
            return row.TraceLogId == link.TraceLogId && row.CorrelationId == link.CorrelationId;
        if (Query is TraceQuery.ById exact) return exact.Kind switch
        {
            "requestId" => row.RequestId == exact.Id,
            "correlationId" => row.CorrelationId == exact.Id,
            "traceLogId" => row.TraceLogId == exact.Id && (IsolatedId is null || row.CorrelationId is null),
            _ => false
        };
        var time = (TraceQuery.ByTime)Query;
        var p = time.Predicates;
        var created = DateTimeOffset.Parse(row.CreatedOn, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal);
        return created >= time.From && created < time.To &&
            (p.ClassPrefix is null || row.TypeName?.StartsWith(p.ClassPrefix, StringComparison.OrdinalIgnoreCase) is true) &&
            (p.Message is null || string.Equals(row.Message, p.Message, StringComparison.OrdinalIgnoreCase)) &&
            (p.PrimaryTable is null || string.Equals(row.PrimaryTable, p.PrimaryTable, StringComparison.OrdinalIgnoreCase)) &&
            (p.Mode is null || row.Mode == p.Mode) &&
            (p.StepId is null || row.PluginStepId == p.StepId) &&
            (p.MinDepth is null || row.Depth >= p.MinDepth) &&
            (p.MaxDepth is null || row.Depth <= p.MaxDepth) &&
            (p.MinDurationMs is null || row.ExecutionDurationMs >= p.MinDurationMs) &&
            (ExceptionMatch is null || row.HasException == ExceptionMatch);
    }
}

public static partial class StudioHost
{
    private static async Task<TraceQuery> ReadTraceQuery(HttpRequest request, string route)
    {
        const int maximumBytes = 8192;
        if (!request.HasJsonContentType() || request.ContentLength > maximumBytes)
            throw new QueryException("invalid_request");
        var buffer = new byte[maximumBytes + 1];
        var size = await request.Body.ReadAtLeastAsync(buffer, buffer.Length, false, request.HttpContext.RequestAborted);
        if (size > maximumBytes) throw new QueryException("invalid_request");
        return TraceQuery.Parse(route, buffer.AsMemory(0, size));
    }
}
