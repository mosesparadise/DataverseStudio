using Microsoft.Identity.Client;
using System.Net;

namespace Studio.Identity;

/// <summary>One in-memory MSAL cache per desktop sign-in. Discard this object on disconnect.</summary>
public sealed class DesktopIdentity : IDesktopIdentity
{
    private static readonly Guid PersonalTenant = Guid.Parse("9188040d-6c67-4c5b-b112-36a304b66dad");
    private readonly Guid? configuredTenant;
    private readonly ITokenSource tokens;
    private readonly HttpClient discovery;
    private readonly SemaphoreSlim operation = new(1, 1);
    private sealed record Selected(Account Account, IAccount MsalAccount, string HomeIdentifier,
        Guid TenantId, Sandbox[]? Targets = null);
    private volatile Selected? selected;
    // After successful discovery, even a failed refresh must not allow a direct URL fallback.
    private bool discoveryRequired;

    public Account? Current => selected?.Account;
    public Guid? CurrentTenantId => selected?.TenantId;

    // The work/school authority is used only for initial Global Discovery. The
    // application configuration contains a public client ID, never a tenant hint.
    public static DesktopIdentity ForOrganizations(Guid clientId) =>
        new(null, new SystemBrowser(null, clientId), GlobalDiscovery.Client);

    public DesktopIdentity(Guid tenantId, Guid clientId)
        : this(tenantId, new SystemBrowser(tenantId, clientId), GlobalDiscovery.Client) { }

    internal DesktopIdentity(Guid? tenantId, ITokenSource tokens, HttpClient discovery)
    {
        if (tenantId == Guid.Empty) throw new ArgumentException("A directory ID is required.", nameof(tenantId));
        configuredTenant = tenantId;
        this.tokens = tokens;
        this.discovery = discovery;
    }

    public Task<IReadOnlyList<Sandbox>> DiscoverAsync(CancellationToken token) => Discover(false, token);

    public Task<IReadOnlyList<Sandbox>> RefreshAsync(CancellationToken token) => Discover(true, token);

    private async Task<IReadOnlyList<Sandbox>> Discover(bool refresh, CancellationToken token)
    {
        await operation.WaitAsync(token);
        try
        {
            var expected = refresh ? selected : null;
            selected = null;
            if (refresh && expected?.Targets is null) throw new IdentityFailure("authentication_required");
            var (account, grant) = await Acquire(GlobalDiscovery.Scope, expected, token);
            var targets = await GlobalDiscovery.ReadAsync(discovery, account.TenantId, grant.AccessToken, token);
            token.ThrowIfCancellationRequested();
            discoveryRequired = true;
            selected = account with { Targets = targets.ToArray() };
            return targets;
        }
        finally { operation.Release(); }
    }

    public async Task<AccessGrant> ConnectAsync(Sandbox target, bool changeAccount, CancellationToken token)
    {
        if (target?.Origin is null) throw new IdentityFailure("profile_denied");
        var sandbox = Sandbox.Manual(target.Name, target.Origin.OriginalString, target.OrganizationId);
        await operation.WaitAsync(token);
        try
        {
            // Manual URL discovery also binds its directory to the returned targets.
            // Changing users invalidates the previous account's choices.
            var discovered = configuredTenant is null || discoveryRequired;
            if (changeAccount) selected = null;
            var expected = selected;
            if (discovered && expected?.Targets?.Contains(sandbox) != true)
                throw new IdentityFailure("profile_denied");
            var scope = new Uri(sandbox.Origin, "user_impersonation").AbsoluteUri;
            var (account, grant) = await Acquire(scope, expected, token);
            token.ThrowIfCancellationRequested();
            selected = account with { Targets = expected?.Targets };
            return grant;
        }
        finally { operation.Release(); }
    }

    private async Task<(Selected, AccessGrant)> Acquire(string scope, Selected? expected, CancellationToken token)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromMinutes(5));
        try
        {
            AuthenticationResult result;
            if (expected is null)
                result = await tokens.Interactive(scope, configuredTenant, deadline.Token);
            else
            {
                try { result = await tokens.Silent(scope, expected.MsalAccount, expected.TenantId, deadline.Token); }
                catch (MsalUiRequiredException)
                {
                    deadline.Token.ThrowIfCancellationRequested();
                    result = await tokens.Interactive(scope, expected.TenantId, deadline.Token);
                }
            }

            deadline.Token.ThrowIfCancellationRequested();
            // Guest users may have a different home directory. Both identities
            // must be organizational, and must remain stable if MSAL prompts.
            var principal = result.Account ?? throw new IdentityFailure("authentication_required");
            var homeId = principal.HomeAccountId;
            if (!Guid.TryParseExact(result.TenantId, "D", out var tenant) || tenant == Guid.Empty ||
                tenant == PersonalTenant || (configuredTenant.HasValue && tenant != configuredTenant) ||
                !Guid.TryParse(result.UniqueId, out var subject) || subject == Guid.Empty ||
                homeId is null || !Guid.TryParseExact(homeId.TenantId, "D", out var home) ||
                home == Guid.Empty || home == PersonalTenant ||
                !Guid.TryParseExact(homeId.ObjectId, "D", out var homeSubject) || homeSubject == Guid.Empty ||
                !string.Equals(homeId.Identifier, $"{homeSubject:D}.{home:D}", StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(result.TokenType, "Bearer", StringComparison.OrdinalIgnoreCase) ||
                result.ExpiresOn <= DateTimeOffset.UtcNow || string.IsNullOrEmpty(result.AccessToken) ||
                result.AccessToken.Any(c => c <= ' ' || c > '~'))
                throw new IdentityFailure("authentication_required");

            // UI-required fallback can select a different account. A switch must be explicit.
            if (expected is not null && (tenant != expected.TenantId || subject != expected.Account.ObjectId ||
                !string.Equals(homeId.Identifier, expected.HomeIdentifier, StringComparison.OrdinalIgnoreCase)))
                throw new IdentityFailure("profile_denied");

            var label = principal.Username;
            if (string.IsNullOrWhiteSpace(label) || label.Length > 320 || label.Any(char.IsControl))
                label = "Microsoft account";
            var account = new Account(label, subject);
            return (new Selected(account, principal, homeId.Identifier, tenant),
                new AccessGrant(account, result.AccessToken, result.ExpiresOn));
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (OperationCanceledException) { throw new IdentityFailure("cancelled"); }
        catch (MsalException error) when (error.ErrorCode == MsalError.AuthenticationCanceledError)
        {
            throw new IdentityFailure("cancelled");
        }
        catch (Exception error) when (error is MsalException or HttpRequestException or IOException or
            InvalidOperationException or HttpListenerException or System.ComponentModel.Win32Exception)
        {
            // Never surface raw Microsoft sign-in errors, callback URLs or response payloads.
            throw new IdentityFailure("authentication_required");
        }
    }
}

internal interface ITokenSource
{
    Task<AuthenticationResult> Interactive(string scope, Guid? tenantId, CancellationToken token);
    Task<AuthenticationResult> Silent(string scope, IAccount account, Guid tenantId, CancellationToken token);
}

internal sealed class SystemBrowser : ITokenSource
{
    private readonly IPublicClientApplication app;

    private readonly ProtectedCache? cache;
    internal bool IsPersistent => cache is not null;
    internal void Forget() => cache?.Forget();

    public SystemBrowser(Guid? tenantId, Guid clientId, CachePartition? profile = null, bool consent = false)
    {
        if (tenantId == Guid.Empty || clientId == Guid.Empty)
            throw new ArgumentException("The directory and application IDs must be nonzero.");
        var builder = PublicClientApplicationBuilder.Create(clientId.ToString("D"))
            .WithRedirectUri("http://localhost");
        if (tenantId is Guid tenant)
            builder.WithAuthority(AzureCloudInstance.AzurePublic, tenant);
        else
            builder.WithAuthority(AzureCloudInstance.AzurePublic, AadAuthorityAudience.AzureAdMultipleOrgs);
        app = builder.Build();
        if (profile is not null && consent)
        {
            if (tenantId != profile.DirectoryId || clientId != profile.ClientId)
                throw new IdentityFailure("profile_denied");
            cache = ProtectedCache.Open(profile, consent);
            cache?.Attach(app.UserTokenCache);
        }
    }

    public Task<AuthenticationResult> Interactive(string scope, Guid? tenantId, CancellationToken token)
    {
        var request = app.AcquireTokenInteractive([scope]).WithUseEmbeddedWebView(false).WithPrompt(Prompt.SelectAccount);
        if (tenantId is Guid tenant) request.WithTenantId(tenant.ToString("D"));
        return request.ExecuteAsync(token);
    }

    public Task<AuthenticationResult> Silent(string scope, IAccount account, Guid tenantId, CancellationToken token) =>
        app.AcquireTokenSilent([scope], account).WithTenantId(tenantId.ToString("D")).ExecuteAsync(token);
}
