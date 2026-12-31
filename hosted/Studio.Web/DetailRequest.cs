using System.Text.Json;

namespace Studio.Web;

public static partial class StudioHost
{
    private sealed record DetailRequest(string InvestigationRef, Guid TraceLogId, string Field);

    private static async Task<DetailRequest?> ReadDetail(HttpRequest request)
    {
        if (!request.HasJsonContentType() || request.ContentLength is > 1024) return null;
        var bytes = new byte[1025];
        var count = await request.Body.ReadAtLeastAsync(bytes, bytes.Length, false, request.HttpContext.RequestAborted);
        if (count > 1024) return null;
        try
        {
            using var json = JsonDocument.Parse(bytes.AsMemory(0, count),
                new JsonDocumentOptions { MaxDepth = 2, AllowDuplicateProperties = false });
            var body = json.RootElement;
            if (body.ValueKind == JsonValueKind.Object && body.EnumerateObject().Count() == 3 &&
                body.TryGetProperty("field", out var field) && field.ValueKind == JsonValueKind.String &&
                field.GetString() is "messageBlock" or "exceptionDetails" &&
                body.TryGetProperty("traceLogId", out var id) && id.ValueKind == JsonValueKind.String &&
                id.TryGetGuid(out var row) && row != Guid.Empty &&
                body.TryGetProperty("investigationRef", out var reference) && reference.ValueKind == JsonValueKind.String &&
                OpaqueHandle().IsMatch(reference.GetString()!))
                return new DetailRequest(reference.GetString()!, row, field.GetString()!);
            return null;
        }
        catch (JsonException) { return null; }
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"\A[A-Za-z0-9_-]{16,256}\z")]
    private static partial System.Text.RegularExpressions.Regex OpaqueHandle();
}
