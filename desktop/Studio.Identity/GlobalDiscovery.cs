using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;

namespace Studio.Identity;

internal static class GlobalDiscovery
{
    private const string Resource = "https://globaldisco.crm.dynamics.com";
    // Microsoft's commercial DiscoveryService/REST sample includes the resource's trailing slash.
    internal const string Scope = Resource + "//user_impersonation";
    private static readonly Uri Instances = new(Resource + "/api/discovery/v2.0/Instances");
    private const int Limit = 2 * 1024 * 1024;
    internal static readonly HttpClient Client = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        PooledConnectionLifetime = TimeSpan.FromMinutes(5)
    });

    internal static async Task<IReadOnlyList<Sandbox>> ReadAsync(HttpClient client, Guid tenantId,
        string accessToken, CancellationToken token)
    {
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(token);
        budget.CancelAfter(TimeSpan.FromSeconds(30));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, Instances);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, budget.Token);
            if (response.StatusCode != HttpStatusCode.OK ||
                response.RequestMessage?.RequestUri is { } final && final != Instances ||
                !string.Equals(response.Content.Headers.ContentType?.MediaType, "application/json", StringComparison.OrdinalIgnoreCase) ||
                response.Content.Headers.ContentLength > Limit)
                throw new IdentityFailure("discovery_failed");

            await response.Content.LoadIntoBufferAsync(Limit, budget.Token);
            using var json = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(budget.Token),
                new JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 16 });
            var root = json.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("value", out var rows) ||
                rows.ValueKind != JsonValueKind.Array || root.TryGetProperty("@odata.nextLink", out _))
                throw new IdentityFailure("discovery_failed");

            List<Sandbox> result = [];
            HashSet<Guid> ids = [];
            HashSet<Uri> origins = [];
            foreach (var row in rows.EnumerateArray())
            {
                if (row.ValueKind != JsonValueKind.Object || !IsSandbox(row) ||
                    !Number(row, "State", 0) || Id(row, "TenantId") != tenantId) continue;
                Sandbox sandbox;
                try { sandbox = Sandbox.Manual(Text(row, "FriendlyName"), Text(row, "Url"), Id(row, "Id")); }
                catch (IdentityFailure) { continue; }
                if (result.Count == 250 || !ids.Add(sandbox.OrganizationId) || !origins.Add(sandbox.Origin))
                    throw new IdentityFailure("discovery_failed");
                result.Add(sandbox);
            }
            return result;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception error) when (error is OperationCanceledException or HttpRequestException or
            IOException or JsonException or FormatException)
        {
            throw new IdentityFailure("discovery_failed");
        }
    }

    // Microsoft's REST sample uses an integer and the SDK model uses a string.
    // Both must denote exactly OrganizationType.CustomerTest (5).
    private static bool IsSandbox(JsonElement row) =>
        Number(row, "OrganizationType", 5) || Text(row, "OrganizationType") is "5" or "CustomerTest";

    private static bool Number(JsonElement row, string key, int expected) =>
        row.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.Number &&
        value.TryGetInt32(out var number) && number == expected;

    private static string Text(JsonElement row, string key) =>
        row.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString()! : "";

    private static Guid Id(JsonElement row, string key) =>
        Guid.TryParseExact(Text(row, key), "D", out var id) ? id : Guid.Empty;
}
