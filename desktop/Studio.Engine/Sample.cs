using System.Globalization;
using System.Text.Json;
using Studio.Web.Tests;

namespace Studio.Web;

// Same plan, ledger and correlation worker, with no identity or HTTP client.
internal sealed class Sample
{
    private readonly TraceRow[] rows;

    public Sample(string alias)
    {
        string[] files = alias switch
        {
            "sales-uat" => ["contoso", "extra"],
            "service-qa" => ["wingtip"],
            _ => throw new QueryException()
        };
        var shift = DateTimeOffset.UtcNow - new DateTimeOffset(2026, 12, 29, 9, 33, 0, TimeSpan.Zero);
        string Move(string time)
        {
            var timestamp = DateTimeOffset.Parse(time, CultureInfo.InvariantCulture);
            if (time.Contains("T10:00:00", StringComparison.Ordinal)) timestamp -= TimeSpan.FromHours(2);
            return (timestamp + shift).UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
        }
        rows = files.SelectMany(file =>
        {
            var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", file + ".json");
            return JsonSerializer.Deserialize<JsonElement[]>(File.ReadAllBytes(path))!;
        }).Select(item =>
        {
            var row = SummaryProjection.Read(item, item.GetProperty("exceptiondetails").ValueKind != JsonValueKind.Null);
            return row with
            {
                CreatedOn = Move(row.CreatedOn),
                ExecutionStart = row.ExecutionStart is null ? null : Move(row.ExecutionStart)
            };
        }).OrderByDescending(row => row.CreatedOn, StringComparer.Ordinal).ThenBy(row => row.TraceLogId).ToArray();
    }

    public Task<SourceBatch> Fetch(TracePlan plan, Uri? next, bool ids, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        int offset = next is null ? 0 : int.Parse(next.AbsolutePath[1..], CultureInfo.InvariantCulture);
        var matches = rows.Where(row => plan.Matches(row) && (!ids || row.HasException == true)).ToArray();
        var page = matches.Skip(offset).Take(8).ToArray();
        var more = offset + page.Length < matches.Length ? new Uri($"https://sample.invalid/{offset + page.Length}") : null;
        return Task.FromResult(ids
            ? new SourceBatch([], page.Select(row => row.TraceLogId).ToArray(), more)
            : new SourceBatch(page.Select(row => row with { HasException = null }).ToArray(), [], more));
    }

    private sealed class Field(string text) : IDetailField
    {
        public string State => "synthetic";
        public string Text => text;
        public bool Truncated => false;
    }

    public DetailProjection Inspect(TraceRow row, string field)
    {
        var failed = rows.Single(item => item.TraceLogId == row.TraceLogId).HasException == true;
        var text = SampleDetails.Read(row.TypeName ?? "", failed, field);
        var start = row.ExecutionStart is null ? (DateTime?)null :
            DateTimeOffset.Parse(row.ExecutionStart, CultureInfo.InvariantCulture).AddMilliseconds(-3).UtcDateTime;
        return new(text is null ? MaskedField.FromSource(null) : new Field(text),
            start?.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture), start is null ? null : 3);
    }
}
