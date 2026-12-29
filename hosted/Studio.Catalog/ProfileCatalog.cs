using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Studio.Catalog;

public sealed class CatalogConfigurationException(string reason) : Exception(reason);

// This is the only catalog projection for the browser. The API uses JSON web defaults.
public sealed record Profile(string ProfileKey, string Label, string TenantLabel, string EnvironmentType);

// Server-side connection settings. A credential reference never contains key material.
public sealed class ConnectionTarget
{
    internal ConnectionTarget(Profile profile, Uri origin, Guid tenant, Guid client, Guid organization, string reference)
    {
        Profile = profile;
        Origin = origin;
        TenantId = tenant;
        ClientId = client;
        OrganizationId = organization;
        CredentialRef = reference;
    }

    public Profile Profile { get; }
    [JsonIgnore] public Uri Origin { get; }
    [JsonIgnore] public Guid TenantId { get; }
    [JsonIgnore] public Guid ClientId { get; }
    [JsonIgnore] public Guid OrganizationId { get; }
    [JsonIgnore] public string CredentialRef { get; }
}

public delegate bool CertificateAvailable(Guid tenantId, Guid clientId, string credentialRef);

/// <summary>
/// An immutable deployment snapshot. Both inputs come from server configuration.
/// The caller supplies one authenticated identity from the trusted Entra scheme,
/// with inbound claim mapping disabled. Never bind these methods to request bodies.
/// </summary>
public sealed partial class ProfileCatalog
{
    private sealed record Document(Entry[] Profiles);
    private sealed record Entry(string ProfileKey, string Label, string TenantLabel,
        string EnvironmentType, string Origin, Guid OrganizationId, Guid TenantId,
        Guid ClientId, string CredentialRef, Guid[] OperatorIds);
    private sealed record Grant(ConnectionTarget Target, HashSet<Guid> Operators);

    private readonly Grant[] grants;
    private readonly CertificateAvailable certificateAvailable;

    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        AllowDuplicateProperties = false,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true
    };

    private ProfileCatalog(Grant[] grants, CertificateAvailable certificateAvailable)
    {
        this.grants = grants;
        this.certificateAvailable = certificateAvailable;
    }

    public static ProfileCatalog Load(string json, IReadOnlyCollection<string> approvedOrigins,
        CertificateAvailable certificateAvailable)
    {
        ArgumentNullException.ThrowIfNull(certificateAvailable);
        Document? document;
        try
        {
            document = JsonSerializer.Deserialize<Document>(json, Options);
        }
        catch (JsonException)
        {
            // Do not include a value, a secret-bearing field name or the original JSON exception.
            throw new CatalogConfigurationException("Catalog does not match the deployment schema.");
        }

        if (document?.Profiles is not { Length: >= 1 and <= 250 })
            throw new CatalogConfigurationException("Configure between 1 and 250 profiles.");

        HashSet<string> approved = new(StringComparer.Ordinal);
        foreach (var origin in approvedOrigins)
            if (!IsCommercialOrigin(origin) || !approved.Add(origin))
                throw new CatalogConfigurationException("Invalid or duplicate deployment origin.");

        HashSet<string> keys = new(StringComparer.Ordinal);
        HashSet<Guid> organizations = [];
        HashSet<string> origins = new(StringComparer.Ordinal);
        List<Grant> validated = [];

        foreach (var entry in document.Profiles)
        {
            if (entry is null || !Alias().IsMatch(entry.ProfileKey) || !keys.Add(entry.ProfileKey))
                throw new CatalogConfigurationException("Invalid or duplicate profile key.");
            if (!ValidLabel(entry.Label) || !ValidLabel(entry.TenantLabel) ||
                entry.EnvironmentType is not ("Development" or "Sandbox" or "Production"))
                throw new CatalogConfigurationException("Invalid profile display metadata.");
            if (!approved.Contains(entry.Origin) || !origins.Add(entry.Origin))
                throw new CatalogConfigurationException("Unapproved or duplicate organization origin.");
            if (entry.OrganizationId == Guid.Empty || !organizations.Add(entry.OrganizationId) ||
                entry.TenantId == Guid.Empty || entry.ClientId == Guid.Empty)
                throw new CatalogConfigurationException("Invalid deployment identity.");
            if (!Reference().IsMatch(entry.CredentialRef))
                throw new CatalogConfigurationException("Invalid certificate reference.");

            HashSet<Guid> operators = new(entry.OperatorIds);
            if (operators.Contains(Guid.Empty) || operators.Count != entry.OperatorIds.Length)
                throw new CatalogConfigurationException("Invalid operator grant.");

            var profile = new Profile(entry.ProfileKey, entry.Label, entry.TenantLabel, entry.EnvironmentType);
            var target = new ConnectionTarget(profile, new Uri(entry.Origin), entry.TenantId,
                entry.ClientId, entry.OrganizationId, entry.CredentialRef);
            validated.Add(new Grant(target, operators));
        }

        var catalog = new ProfileCatalog([.. validated], certificateAvailable);
        if (validated.Any(g => !catalog.IsProvisioned(g.Target)))
            throw new CatalogConfigurationException("A configured application certificate is unavailable.");
        return catalog;
    }

    public IReadOnlyList<Profile> VisibleTo(ClaimsPrincipal principal) =>
        Authorized(principal).Select(t => t.Profile).ToArray();

    public ConnectionTarget? Resolve(ClaimsPrincipal principal, string key) =>
        string.IsNullOrEmpty(key) ? null : Authorized(principal, key).SingleOrDefault();

    private IEnumerable<ConnectionTarget> Authorized(ClaimsPrincipal principal, string? selectedKey = null)
    {
        var identities = principal.Identities.Take(2).ToArray();
        if (identities is not [{ IsAuthenticated: true } identity] ||
            !ReadUniqueId(identity, "tid", out var tenant) ||
            !ReadUniqueId(identity, "oid", out var subject))
            yield break;
        foreach (var grant in grants)
        {
            var target = grant.Target;
            if (selectedKey is not null && selectedKey != target.Profile.ProfileKey)
                continue;
            if (target.TenantId == tenant && grant.Operators.Contains(subject) && IsProvisioned(target))
                yield return target;
        }
    }

    private bool IsProvisioned(ConnectionTarget target)
    {
        try
        {
            return certificateAvailable(target.TenantId, target.ClientId, target.CredentialRef);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Providers can include names and paths in messages and nested exceptions.
            throw new CatalogConfigurationException("Certificate inventory is unavailable.");
        }
    }

    private static bool ReadUniqueId(ClaimsIdentity identity, string type, out Guid id)
    {
        id = Guid.Empty;
        var matches = identity.FindAll(type).Take(2).ToArray();
        return matches.Length == 1 && Guid.TryParseExact(matches[0].Value, "D", out id) && id != Guid.Empty;
    }

    private static bool ValidLabel(string label) =>
        label.Length is > 0 and <= 100 && label == label.Trim() && !label.Any(char.IsControl);

    // Match the original text, before URI parsing can normalize a port, path or escape.
    private static bool IsCommercialOrigin(string origin) =>
        origin is { Length: <= 110 } && Commercial().IsMatch(origin);

    [GeneratedRegex(@"\Ahttps://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.crm[0-9]{0,2}\.dynamics\.com\z")]
    private static partial Regex Commercial();

    [GeneratedRegex(@"\A[a-z][a-z0-9-]{0,39}\z")]
    private static partial Regex Alias();

    [GeneratedRegex(@"\A[a-z][a-z0-9-]{0,62}\z")]
    private static partial Regex Reference();
}
