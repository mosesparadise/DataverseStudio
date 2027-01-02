using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;

namespace Studio.Web;

internal interface IDetailTransport
{
    Task<DetailProjection> FetchAsync(Uri origin, TraceRow row, string field, string accessToken, CancellationToken token);
}

internal interface IDetailField
{
    string State { get; }
    string? Text { get; }
    bool Truncated { get; }
}

internal sealed record DetailProjection(IDetailField Value, string? ConstructorStart, int? ConstructorDurationMs)
{
    public override string ToString() => nameof(DetailProjection);
}

// The caller supplies the verified catalog origin and a member of the current
// investigation. No raw field, upstream response or error text leaves this adapter.
internal sealed class DetailTransport(HttpClient client) : IDetailTransport
{
    // A native permission may change during a retry delay.
    internal Action? BeforeSend { get; init; }

    private const int MaximumBytes = 4 * 1024 * 1024;
    private const string Started = "performanceconstructorstarttime";
    private const string Elapsed = "performanceconstructorduration";
    private readonly Func<string?, MaskedField> mask = MaskedField.FromSource;

    internal DetailTransport(HttpClient client, Func<string?, MaskedField> masker) : this(client) => mask = masker;

    public async Task<DetailProjection> FetchAsync(Uri origin, TraceRow row, string field, string accessToken,
        CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(token);
        budget.CancelAfter(TimeSpan.FromSeconds(45));
        try
        {
            if (!origin.IsAbsoluteUri || origin.Scheme != Uri.UriSchemeHttps || !origin.IsDefaultPort ||
                origin.UserInfo.Length != 0 || row.TraceLogId == Guid.Empty)
                throw InvalidSource();
            var root = origin.GetLeftPart(UriPartial.Authority);
            if (origin.OriginalString != root && origin.OriginalString != root + "/") throw InvalidSource();
            var column = field switch
            {
                "messageBlock" => "messageblock",
                "exceptionDetails" => "exceptiondetails",
                _ => throw new TraceFailure(403, "capability_denied")
            };
            var address = new Uri($"{root}{TracePlan.Path}({row.TraceLogId:D})?$select=plugintracelogid,correlationid,{Started},{Elapsed},{column}");
            if (string.IsNullOrEmpty(accessToken) || accessToken.Any(c => c <= ' ' || c > '~'))
                throw new TraceFailure(401, "session_expired");

            for (var attempt = 0; ; attempt++)
            {
                budget.Token.ThrowIfCancellationRequested();
                using var request = new HttpRequestMessage(HttpMethod.Get, address);
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
                request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                request.Headers.Add("OData-Version", "4.0");
                request.Headers.Add("OData-MaxVersion", "4.0");
                request.Headers.TryAddWithoutValidation("If-None-Match", "null");
                TimeSpan delay;
                BeforeSend?.Invoke();
                using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, budget.Token))
                {
                    budget.Token.ThrowIfCancellationRequested();
                    if (response.RequestMessage?.RequestUri is { } final && final.OriginalString != address.OriginalString)
                        throw InvalidSource();
                    if (response.StatusCode == HttpStatusCode.OK)
                        return await Project(response.Content, row, column, budget.Token);
                    delay = TraceTransport.RetryDelay(response, attempt);
                }
                await Task.Delay(delay, budget.Token);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested)
        {
            throw new OperationCanceledException(token);
        }
        catch (OperationCanceledException)
        {
            throw new TraceFailure(504, "read_timeout");
        }
        catch (Exception e) when (e is HttpRequestException or IOException or InvalidDataException or JsonException
            or ArgumentException or InvalidOperationException or FormatException)
        {
            throw InvalidSource();
        }
    }

    private async Task<DetailProjection> Project(HttpContent content, TraceRow row, string column, CancellationToken token)
    {
        if (content.Headers.ContentLength is > MaximumBytes || content.Headers.ContentEncoding.Count != 0 ||
            !string.Equals(content.Headers.ContentType?.MediaType, "application/json", StringComparison.OrdinalIgnoreCase))
            throw InvalidSource();
        await content.LoadIntoBufferAsync(MaximumBytes, token);
        using var document = JsonDocument.Parse(await content.ReadAsByteArrayAsync(token),
            new JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 2 });
        var body = document.RootElement;
        var id = SummaryProjection.ReadExceptionId(body);
        foreach (var property in body.EnumerateObject())
        {
            if (property.Name is "@odata.etag" or "@odata.context" && property.Value.ValueKind == JsonValueKind.String) continue;
            if (property.Name is not ("plugintracelogid" or "correlationid" or Started or Elapsed) &&
                !property.NameEquals(column)) throw InvalidSource();
        }

        if (!body.TryGetProperty("correlationid", out var association)) throw InvalidSource();
        Guid? correlation = null;
        if (association.ValueKind != JsonValueKind.Null)
        {
            if (association.ValueKind != JsonValueKind.String || !association.TryGetGuid(out var value)) throw InvalidSource();
            if (value != Guid.Empty) correlation = value;
        }
        if (id != row.TraceLogId || row.CorrelationId != correlation) throw new TraceFailure(404, "selection_unavailable");
        var start = SummaryProjection.Instant(body, Started);
        var duration = SummaryProjection.Number(body, Elapsed, 0);
        token.ThrowIfCancellationRequested();

        // Explicit null is evidence of absence. An omitted field is unread.
        if (!body.TryGetProperty(column, out var field)) return new(MaskedField.Unavailable(), start, duration);
        if (field.ValueKind is not (JsonValueKind.Null or JsonValueKind.String)) throw InvalidSource();
        var raw = field.GetString();
        MaskedField result;
        try
        {
            result = mask(raw);
            if (result is null || result.State == "unavailable") throw new InvalidOperationException();
        }
        catch (Exception)
        {
            throw new TraceFailure(503, "masking_unavailable");
        }
        token.ThrowIfCancellationRequested();
        return new(result, start, duration);
    }

    private static TraceFailure InvalidSource() => new(502, "source_failure");
}
