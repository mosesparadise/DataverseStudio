using System.Text;
using System.Text.Json;

namespace Studio.Web;

internal sealed class QueryException(string code = "invalid_request") : Exception("Invalid trace query.")
{
    internal string Code { get; } = code == "invalid_interval" ? code : "invalid_request";
}

internal sealed record TracePredicates(string? ClassPrefix = null, string? Message = null, string? PrimaryTable = null,
    string? Mode = null, int? MinDepth = null, int? MinDurationMs = null, string? ExceptionPresence = null,
    Guid? StepId = null, int? MaxDepth = null)
{
    public override string ToString() => nameof(TracePredicates);
}

internal abstract record TraceQuery
{
    internal sealed record ById(string Kind, Guid Id) : TraceQuery;
    internal sealed record ByTime(DateTimeOffset From, DateTimeOffset To, TracePredicates Predicates) : TraceQuery;
    internal sealed record Link(string ProfileKey, Guid OrganizationId, Guid TraceLogId, Guid? CorrelationId) : TraceQuery;
    internal sealed record Expansion(string SearchRef, Guid HitId) : TraceQuery;
    internal sealed record Continuation(string Cursor) : TraceQuery;

    // Do not let generated record formatters log search values, identifiers or handles.
    public sealed override string ToString() => GetType().Name;

    internal static TraceQuery Parse(string route, ReadOnlyMemory<byte> utf8)
    {
        try
        {
            using var document = JsonDocument.Parse(utf8, new JsonDocumentOptions
            {
                MaxDepth = 2,
                AllowDuplicateProperties = false
            });
            var body = document.RootElement;
            switch (route)
            {
                case "/api/v1/searches":
                    return Search(body);
                case "/api/v1/resolve":
                    Only(body, "profileKey", "organizationId", "traceLogId", "correlationId");
                    // Null explicitly requests an isolated row. Omission is never a wildcard.
                    if (!body.TryGetProperty("correlationId", out var correlation)) throw new QueryException();
                    return new Link(Required(body, "profileKey").GetString()!, Identifier(body, "organizationId"),
                        Identifier(body, "traceLogId"), correlation.ValueKind == JsonValueKind.Null
                            ? null : Identifier(body, "correlationId"));
                case "/api/v1/investigations":
                    Only(body, "searchRef", "hitId");
                    return new Expansion(Handle(body, "searchRef"), Identifier(body, "hitId"));
                case "/api/v1/pages":
                    Only(body, "cursor");
                    return new Continuation(Handle(body, "cursor"));
                default:
                    throw new QueryException();
            }
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or ArgumentException or FormatException)
        {
            // Parsing errors may include raw keys, invalid UTF-8 or request content.
            throw new QueryException();
        }
    }

    private static TraceQuery Search(JsonElement body)
    {
        var kind = Required(body, "kind").GetString();
        if (kind is "correlationId" or "requestId" or "traceLogId")
        {
            Only(body, "kind", "id");
            return new ById(kind, Identifier(body, "id"));
        }

        if (kind != "createdOn") throw new QueryException();
        Only(body, "kind", "from", "to", "predicates");
        var from = Instant(body, "from");
        var to = Instant(body, "to");
        var predicates = body.TryGetProperty("predicates", out var criteria)
            ? ParsePredicates(criteria) : new TracePredicates();
        if (to <= from || to - from > TimeSpan.FromDays(1)) throw new QueryException("invalid_interval");
        return new ByTime(from, to, predicates);
    }

    private static TracePredicates ParsePredicates(JsonElement body)
    {
        Only(body, "classPrefix", "message", "primaryTable", "mode", "stepId",
            "minDepth", "maxDepth", "minDurationMs", "exceptionPresence");
        var mode = Literal(body, "mode", 12);
        var presence = Literal(body, "exceptionPresence", 7);
        var minimum = Integer(body, "minDepth", 1);
        var maximum = Integer(body, "maxDepth", 1);
        if (minimum > maximum || mode is not (null or "synchronous" or "asynchronous") ||
            presence is not (null or "present" or "absent"))
            throw new QueryException();
        return new TracePredicates(Literal(body, "classPrefix", 256), Literal(body, "message", 128),
            Literal(body, "primaryTable", 128), mode, minimum, Integer(body, "minDurationMs", 0),
            presence, body.TryGetProperty("stepId", out _) ? Identifier(body, "stepId") : null, maximum);
    }

    private static void Only(JsonElement body, params ReadOnlySpan<string> allowed)
    {
        if (body.ValueKind != JsonValueKind.Object) throw new QueryException();
        foreach (var property in body.EnumerateObject())
            if (!allowed.Contains(property.Name)) throw new QueryException();
    }

    private static JsonElement Required(JsonElement body, string field) =>
        body.ValueKind == JsonValueKind.Object && body.TryGetProperty(field, out var value) &&
        value.ValueKind == JsonValueKind.String ? value : throw new QueryException();

    private static Guid Identifier(JsonElement body, string field) =>
        Required(body, field).TryGetGuid(out var id) && id != Guid.Empty ? id : throw new QueryException();

    private static string Handle(JsonElement body, string field)
    {
        var handle = Required(body, field).GetString()!;
        if (handle.Length is < 16 or > 256 ||
            handle.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_')))
            throw new QueryException();
        return handle;
    }

    private static DateTimeOffset Instant(JsonElement body, string field)
    {
        var value = Required(body, field);
        var text = value.GetString()!;
        // The JSON reader also accepts offsets, omitted seconds and excess precision.
        // Require UTC seconds and at most seven fractional digits before conversion.
        if (text.Length is not (20 or >= 22 and <= 28) || !text.EndsWith('Z') ||
            !value.TryGetDateTimeOffset(out var instant))
            throw new QueryException();
        return instant;
    }

    private static string? Literal(JsonElement body, string field, int limit)
    {
        if (!body.TryGetProperty(field, out var value)) return null;
        if (value.ValueKind != JsonValueKind.String || value.GetString() is not { Length: > 0 } text ||
            text.EnumerateRunes().Count() > limit || text.Any(char.IsControl))
            throw new QueryException();
        // Keep apostrophes and whitespace literal. Encoding belongs to the transport.
        return text;
    }

    private static int? Integer(JsonElement body, string field, int minimum)
    {
        if (!body.TryGetProperty(field, out var value)) return null;
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var number) || number < minimum)
            throw new QueryException();
        return number;
    }
}
