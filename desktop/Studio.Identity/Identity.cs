using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Studio.Identity;

public interface IDesktopIdentity
{
    Account? Current { get; }
    Guid? CurrentTenantId { get; }
    Task<IReadOnlyList<Sandbox>> DiscoverAsync(CancellationToken token);
    Task<IReadOnlyList<Sandbox>> RefreshAsync(CancellationToken token);
    Task<AccessGrant> ConnectAsync(Sandbox target, bool changeAccount, CancellationToken token);
}

public sealed record Account(string Label, Guid ObjectId);

public sealed record AccessGrant(Account Account, [property: JsonIgnore] string AccessToken, DateTimeOffset ExpiresAt)
{
    public override string ToString() => nameof(AccessGrant);
}

public sealed class IdentityFailure(string code) : Exception("Studio identity verification failed.")
{
    public string Code { get; } = code switch
    {
        "cancelled" or "discovery_failed" or "profile_denied" or "tenant_discovery_failed" or
            "publisher_unavailable" or "no_sandboxes" => code,
        _ => "authentication_required"
    };
}

public sealed partial record Sandbox(string Name, Uri Origin, Guid OrganizationId)
{
    public static Sandbox Manual(string name, string origin, Guid organizationId)
    {
        if (organizationId == Guid.Empty || string.IsNullOrWhiteSpace(name) ||
            name.Length > 100 || name.Any(char.IsControl))
            throw new IdentityFailure("profile_denied");
        return new(name.Trim(), ParseOrigin(origin), organizationId);
    }

    // Validate the supplied string before Uri can normalize an explicit port or a path.
    // Only discovery can establish that the organization is an enabled sandbox.
    public static Uri ParseOrigin(string origin)
    {
        if (origin is not { Length: > 0 and <= 110 } ||
            origin.Any(c => !char.IsAscii(c)) || !Commercial().IsMatch(origin) ||
            origin.StartsWith("https://globaldisco.", StringComparison.OrdinalIgnoreCase))
            throw new IdentityFailure("profile_denied");
        return new Uri(origin.ToLowerInvariant());
    }

    [GeneratedRegex(@"\Ahttps://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.crm[0-9]{0,2}\.dynamics\.com/?\z",
        RegexOptions.CultureInvariant | RegexOptions.IgnoreCase)]
    private static partial Regex Commercial();
}
