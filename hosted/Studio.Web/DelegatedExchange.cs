using System.Text.Json.Serialization;
using Microsoft.Identity.Client;
using Studio.Catalog;

namespace Studio.Web;

public interface IDelegatedExchange
{
    Task<DelegatedGrant> RedeemAsync(ConnectionTarget target, string code, string verifier,
        CancellationToken cancellationToken);
}

// Kept only for the callback. The server-side session retains the access token, never the ID token.
public sealed class DelegatedGrant(string idToken, string accessToken, Guid tenantId, Guid objectId,
    DateTimeOffset expiresAt)
{
    [JsonIgnore] public string IdToken { get; } = idToken;
    [JsonIgnore] public string AccessToken { get; } = accessToken;
    public Guid TenantId { get; } = tenantId;
    public Guid ObjectId { get; } = objectId;
    public DateTimeOffset ExpiresAt { get; } = expiresAt;
}

internal sealed class DelegatedExchange(Deployment deployment, IMsalHttpClientFactory? transport = null) : IDelegatedExchange
{
    public async Task<DelegatedGrant> RedeemAsync(ConnectionTarget target, string code, string verifier,
        CancellationToken cancellationToken)
    {
        // Build per attempt so no previous account can supply a cached token to a new connection.
        var builder = ConfidentialClientApplicationBuilder.Create(target.ClientId.ToString())
            .WithAuthority(AzureCloudInstance.AzurePublic, target.TenantId.ToString())
            .WithCertificate(deployment.CertificateFor(target))
            .WithRedirectUri(deployment.Origin + "/signin-oidc");
        if (transport is not null) builder.WithHttpClientFactory(transport);
        var client = builder.Build();
        var result = await client.AcquireTokenByAuthorizationCode([Scope(target)], code)
            .WithPkceCodeVerifier(verifier)
            .ExecuteAsync(cancellationToken);
        if (!Guid.TryParse(result.TenantId, out var tenant) || tenant != target.TenantId ||
            !Guid.TryParse(result.UniqueId, out var subject) || subject == Guid.Empty ||
            string.IsNullOrWhiteSpace(result.Account?.HomeAccountId?.Identifier) ||
            string.IsNullOrEmpty(result.IdToken) || string.IsNullOrEmpty(result.AccessToken))
            throw new InvalidOperationException("A verified delegated identity is required.");
        return new DelegatedGrant(result.IdToken, result.AccessToken, tenant, subject, result.ExpiresOn);
    }

    public static string Scope(ConnectionTarget target) => new Uri(target.Origin, "user_impersonation").AbsoluteUri;
}
