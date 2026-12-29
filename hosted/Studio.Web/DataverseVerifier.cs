using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Studio.Catalog;

namespace Studio.Web;

public sealed record VerifiedOrganization(Guid OrganizationId, Guid UserId, string LoggingSetting,
    DateTimeOffset? SettingObservedAt);

public sealed class VerificationException(string code) : Exception("Dataverse verification failed.")
{
    public string Code { get; } = code switch
    {
        "organization_mismatch" or "trace_access_denied" or "authentication_required" => code,
        _ => "service_unavailable"
    };
}

/// <summary>Read-only activation checks using one approved target and one delegated access token.</summary>
public sealed class DataverseVerifier(HttpClient client)
{
    private const int MaximumProbeBytes = 64 * 1024;
    private const string Api = "/api/data/v9.2/";

    public async Task<VerifiedOrganization> VerifyAsync(ConnectionTarget target, string accessToken,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (string.IsNullOrEmpty(accessToken) || accessToken.Any(c => c <= ' ' || c > '~'))
            throw new VerificationException("authentication_required");

        using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        budget.CancelAfter(TimeSpan.FromSeconds(45));
        try
        {
            using var identity = await ReadAsync(target, accessToken, budget.Token, "WhoAmI");
            var organization = Id(identity!.RootElement, "OrganizationId");
            var user = Id(identity.RootElement, "UserId");
            if (organization != target.OrganizationId)
                throw new VerificationException("organization_mismatch");

            await ProbeAsync(target, accessToken, budget.Token);

            using var settings = await ReadAsync(target, accessToken, budget.Token, $"organizations({organization:D})?$select=plugintracelogsetting",
                optionalSetting: true);
            budget.Token.ThrowIfCancellationRequested();
            if (settings is null)
                return new(organization, user, "unknown", null);
            if (!settings.RootElement.TryGetProperty("plugintracelogsetting", out var option) ||
                option.ValueKind != JsonValueKind.Number || !option.TryGetInt32(out var setting))
                throw Unavailable();
            var label = setting switch { 0 => "off", 1 => "exceptions", 2 => "all", _ => "unknown" };
            return new(organization, user, label, label == "unknown" ? null : DateTimeOffset.UtcNow);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw new OperationCanceledException(cancellationToken);
        }
        catch (Exception e) when (e is OperationCanceledException or HttpRequestException or IOException
            or JsonException or FormatException or InvalidOperationException)
        {
            // Omit upstream bodies, URLs, token material and exception messages.
            throw Unavailable();
        }

    }

    internal async Task ProbeAsync(ConnectionTarget target, string accessToken, CancellationToken token)
    {
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(token);
        budget.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            using var probe = await ReadAsync(target, accessToken, budget.Token, "plugintracelogs?$select=plugintracelogid&$top=1");
            if (!probe!.RootElement.TryGetProperty("value", out var rows) ||
                rows.ValueKind != JsonValueKind.Array || rows.GetArrayLength() > 1)
                throw Unavailable();
            // An empty successful query proves access even in a newly provisioned sandbox.
            if (rows.GetArrayLength() == 1)
                _ = Id(rows[0], "plugintracelogid");
            budget.Token.ThrowIfCancellationRequested();
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested)
        {
            throw new OperationCanceledException(token);
        }
        catch (Exception ex) when (ex is OperationCanceledException or HttpRequestException or IOException
            or JsonException or FormatException or InvalidOperationException)
        {
            throw Unavailable();
        }
    }

    private async Task<JsonDocument?> ReadAsync(ConnectionTarget target, string accessToken, CancellationToken token,
        string path, bool optionalSetting = false)
    {
        token.ThrowIfCancellationRequested();
        var address = new Uri(target.Origin, Api + path);
        using var request = new HttpRequestMessage(HttpMethod.Get, address);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Add("OData-Version", "4.0");
        request.Headers.Add("OData-MaxVersion", "4.0");
        request.Headers.TryAddWithoutValidation("If-None-Match", "null");

        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
        if (response.RequestMessage?.RequestUri is { } final && final != address)
            throw Unavailable();
        if (response.StatusCode == HttpStatusCode.Unauthorized)
            throw new VerificationException("authentication_required");
        if (response.StatusCode == HttpStatusCode.Forbidden)
        {
            if (optionalSetting) return null;
            throw new VerificationException("trace_access_denied");
        }
        if (response.StatusCode != HttpStatusCode.OK ||
            response.Content.Headers.ContentLength is > MaximumProbeBytes ||
            !string.Equals(response.Content.Headers.ContentType?.MediaType, "application/json",
                StringComparison.OrdinalIgnoreCase))
            throw Unavailable();

        // Also enforce the cap for chunked or decoded bodies without a declared length.
        await response.Content.LoadIntoBufferAsync(MaximumProbeBytes, token);
        var bytes = await response.Content.ReadAsByteArrayAsync(token);
        return JsonDocument.Parse(bytes, new JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 16 });
    }

    private static Guid Id(JsonElement row, string field)
    {
        if (row.ValueKind != JsonValueKind.Object || !row.TryGetProperty(field, out var item) ||
            item.ValueKind != JsonValueKind.String || !item.TryGetGuid(out var id) || id == Guid.Empty)
            throw Unavailable();
        return id;
    }

    private static VerificationException Unavailable() => new("service_unavailable");
}
