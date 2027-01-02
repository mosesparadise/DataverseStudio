using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Studio.Web;

internal interface ITraceTransport
{
    Task<SourceBatch> FetchAsync(Uri origin, Uri address, bool exceptionIds, string accessToken, CancellationToken token);
}

internal sealed record SourceBatch(TraceRow[] Rows, Guid[] ExceptionIds, [property: JsonIgnore] Uri? Next)
{
    public override string ToString() => nameof(SourceBatch);
}

internal sealed class TraceFailure(int status, string code, int? retryAfterSeconds = null)
    : Exception("Trace read could not complete.")
{
    internal int Status { get; } = status;
    internal string Code { get; } = code;
    internal int? RetryAfterSeconds { get; } = retryAfterSeconds;
}

// One source page per call. The host supplies a non-redirecting, cookie-free client
// and the approved catalog origin, never an origin taken from the continuation.
internal sealed class TraceTransport(HttpClient client) : ITraceTransport
{
    private const int PageSize = 250;
    // A native permission may change during a retry delay.
    internal Action? BeforeSend { get; init; }

    private const int MaximumBytes = 4 * 1024 * 1024;
    private const int MaximumUriBytes = 32 * 1024;

    public async Task<SourceBatch> FetchAsync(Uri origin, Uri address, bool exceptionIds, string accessToken,
        CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(token);
        budget.CancelAfter(TimeSpan.FromSeconds(45));
        try
        {
            var destination = PinnedAddress(origin, address);
            if (string.IsNullOrEmpty(accessToken) || accessToken.Any(c => c <= ' ' || c > '~'))
                throw new TraceFailure(401, "session_expired");

            for (var attempt = 0; ; attempt++)
            {
                budget.Token.ThrowIfCancellationRequested();
                using var request = new HttpRequestMessage(HttpMethod.Get, destination);
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
                request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                request.Headers.Add("OData-Version", "4.0");
                request.Headers.Add("OData-MaxVersion", "4.0");
                request.Headers.Add("Prefer", $"odata.maxpagesize={PageSize}");
                request.Headers.TryAddWithoutValidation("If-None-Match", "null");

                TimeSpan delay;
                BeforeSend?.Invoke();
                using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, budget.Token))
                {
                    budget.Token.ThrowIfCancellationRequested();
                    if (response.RequestMessage?.RequestUri is { } final && final.OriginalString != destination.OriginalString)
                        throw InvalidSource();
                    if (response.StatusCode == HttpStatusCode.OK)
                        return await Decode(response.Content, origin, exceptionIds, budget.Token);
                    delay = RetryDelay(response, attempt);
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
            // Never propagate the request URI, a response body or the original exception.
            throw InvalidSource();
        }
    }

    private static Uri PinnedAddress(Uri origin, Uri address)
    {
        if (!origin.IsAbsoluteUri || origin.Scheme != Uri.UriSchemeHttps || !origin.IsDefaultPort ||
            origin.UserInfo.Length != 0 || !address.IsAbsoluteUri)
            throw InvalidSource();
        var authority = origin.GetLeftPart(UriPartial.Authority);
        var raw = address.OriginalString;
        // Check the literal path before URI normalization can hide dot segments,
        // alternate escaping, a user-info component, a port or a backslash.
        if (raw.Length > MaximumUriBytes ||
            (origin.OriginalString != authority && origin.OriginalString != authority + "/") ||
            !raw.StartsWith(authority + TracePlan.Path + "?", StringComparison.Ordinal) ||
            raw.Length <= authority.Length + TracePlan.Path.Length + 1 ||
            raw.Any(c => c <= ' ' || c > '~' || c == '#') || !Uri.IsWellFormedUriString(raw, UriKind.Absolute))
            throw InvalidSource();

        // System.Uri otherwise rewrites escaped unreserved bytes in skip tokens.
        // The validated prefix fixes the entire authority and path before this step.
        if (address.AbsoluteUri == raw) return address;
        return new Uri(raw, new UriCreationOptions { DangerousDisablePathAndQueryCanonicalization = true });
    }

    internal static TimeSpan RetryDelay(HttpResponseMessage response, int attempt)
    {
        var status = (int)response.StatusCode;
        if (status == 401) throw new TraceFailure(401, "session_expired");
        if (status == 403) throw new TraceFailure(403, "trace_access_revoked");
        if (status == 404) throw new TraceFailure(404, "selection_unavailable");
        if (status is not (429 or 502 or 503 or 504)) throw InvalidSource();

        var after = response.Headers.RetryAfter;
        // The typed HTTP parser treats an overflowing decimal delay as missing.
        // Never turn an unrepresentably long wait into a short automatic retry.
        if (after is null && response.Headers.NonValidated.TryGetValues("Retry-After", out var values))
        {
            var raw = values.ToString().Trim();
            if (raw.Length > 0 && raw.All(char.IsAsciiDigit) && !int.TryParse(raw, out _))
                throw new TraceFailure(429, "throttled", int.MaxValue);
        }
        var delay = after?.Delta ?? (after?.Date - DateTimeOffset.UtcNow) ??
            TimeSpan.FromMilliseconds((300 << attempt) + Random.Shared.Next(120));
        if (delay > TimeSpan.FromSeconds(3) || (attempt == 2 && status == 429))
        {
            var seconds = (int)Math.Clamp(Math.Ceiling(delay.TotalSeconds), 1, int.MaxValue);
            throw new TraceFailure(429, "throttled", seconds);
        }
        if (attempt == 2)
            throw status == 504 ? new TraceFailure(504, "read_timeout") : InvalidSource();
        return delay < TimeSpan.Zero ? TimeSpan.Zero : delay;
    }

    private static async Task<SourceBatch> Decode(HttpContent content, Uri origin, bool exceptionIds,
        CancellationToken token)
    {
        if (content.Headers.ContentLength is > MaximumBytes || content.Headers.ContentEncoding.Count != 0 ||
            !string.Equals(content.Headers.ContentType?.MediaType, "application/json", StringComparison.OrdinalIgnoreCase))
            throw InvalidSource();

        // Enforce the decoded limit even without a trustworthy Content-Length.
        await content.LoadIntoBufferAsync(MaximumBytes, token);
        var bytes = await content.ReadAsByteArrayAsync(token);
        using var document = JsonDocument.Parse(bytes, new JsonDocumentOptions
        {
            AllowDuplicateProperties = false,
            MaxDepth = 16
        });
        var body = document.RootElement;
        if (body.ValueKind != JsonValueKind.Object || body.TryGetProperty("error", out _) ||
            !body.TryGetProperty("value", out var values) || values.ValueKind != JsonValueKind.Array ||
            values.GetArrayLength() > PageSize)
            throw InvalidSource();

        Uri? next = null;
        foreach (var property in body.EnumerateObject())
        {
            // An ambiguous continuation must not turn a partial read into a completed one.
            if (!property.Name.Equals("@odata.nextLink", StringComparison.OrdinalIgnoreCase)) continue;
            if (!property.NameEquals("@odata.nextLink") || property.Value.ValueKind != JsonValueKind.String ||
                property.Value.GetString() is not { Length: <= MaximumUriBytes } raw ||
                !Uri.TryCreate(raw, UriKind.Absolute, out var parsed))
                throw InvalidSource();
            next = PinnedAddress(origin, parsed);
        }

        var count = values.GetArrayLength();
        TraceRow[] rows = exceptionIds ? [] : new TraceRow[count];
        Guid[] ids = exceptionIds ? new Guid[count] : [];
        for (var i = 0; i < count; i++)
        {
            token.ThrowIfCancellationRequested();
            if (exceptionIds) ids[i] = SummaryProjection.ReadExceptionId(values[i]);
            else rows[i] = SummaryProjection.Read(values[i]);
        }
        token.ThrowIfCancellationRequested();
        return new SourceBatch(rows, ids, next);
    }

    private static TraceFailure InvalidSource() => new(502, "source_failure");
}
