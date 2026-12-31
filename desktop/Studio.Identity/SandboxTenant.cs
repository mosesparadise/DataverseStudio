using System.Net;
using System.Text.RegularExpressions;

namespace Studio.Identity;

/// <summary>Get a tenant hint from Dataverse before opening the Microsoft account picker.</summary>
public static partial class SandboxTenant
{
    private static readonly HttpClient Anonymous = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false, UseCookies = false, Credentials = null,
        PooledConnectionLifetime = TimeSpan.FromMinutes(5)
    });

    public static Task<Guid> ResolveAsync(Uri origin, CancellationToken token) =>
        ResolveAsync(Anonymous, origin, token);

    internal static async Task<Guid> ResolveAsync(HttpClient client, Uri origin, CancellationToken token)
    {
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(token);
        budget.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            token.ThrowIfCancellationRequested();
            var root = Sandbox.ParseOrigin(origin?.OriginalString ?? "");
            var endpoint = new Uri(root, "api/data/v9.2/WhoAmI");
            using var response = await client.GetAsync(endpoint, HttpCompletionOption.ResponseHeadersRead, budget.Token);
            budget.Token.ThrowIfCancellationRequested();
            if (response.StatusCode != HttpStatusCode.Unauthorized ||
                response.RequestMessage?.RequestUri is { } final && final != endpoint ||
                !response.Headers.NonValidated.TryGetValues("WWW-Authenticate", out var values) || values.Count != 1)
                throw Failure();

            return Parse(values.Single(), root);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception error) when (error is OperationCanceledException or HttpRequestException or
            IOException or IdentityFailure or FormatException)
        {
            throw Failure();
        }
    }

    // Dataverse can send unquoted URIs, which a generic HTTP challenge parser can reject.
    // As in the SDK's AuthorityResolver, require both parameters of one Bearer challenge.
    private static Guid Parse(string header, Uri root)
    {
        if (header.Length > 4096 || header.Any(c => c != '\t' && (c < ' ' || c > '~'))) throw Failure();
        var text = header.Trim();
        if (text.Length <= 7 || !text.StartsWith("Bearer", StringComparison.OrdinalIgnoreCase) ||
            !char.IsWhiteSpace(text[6])) throw Failure();

        var parts = text[7..].Split(',');
        if (parts.Length != 2) throw Failure();
        var fields = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var part in parts)
        {
            var pair = part.Split('=', 2, StringSplitOptions.TrimEntries);
            if (pair.Length != 2) throw Failure();
            var value = pair[1];
            if (value.Length >= 2 && value[0] == '"' && value[^1] == '"') value = value[1..^1];
            if (!fields.TryAdd(pair[0], value)) throw Failure();
        }

        if (!fields.TryGetValue("resource_id", out var resource) ||
            !fields.TryGetValue("authorization_uri", out var authority) ||
            Sandbox.ParseOrigin(resource) != root ||
            !Guid.TryParseExact(Authority().Match(authority).Groups[1].Value, "D", out var tenant) ||
            tenant == Guid.Empty) throw Failure();

        // Only the GUID leaves this method. MSAL constructs its own trusted authority
        // and Global Discovery still has to match the tenant, sandbox and requested URL.
        return tenant;
    }

    [GeneratedRegex(@"\Ahttps://login\.(?:microsoftonline\.com|windows\.net)/([0-9a-f-]{36})(?:/oauth2/(?:v2\.0/)?authorize)?/?\z",
        RegexOptions.CultureInvariant | RegexOptions.IgnoreCase)]
    private static partial Regex Authority();

    private static IdentityFailure Failure() => new("tenant_discovery_failed");
}
