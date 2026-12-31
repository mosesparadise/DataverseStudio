using Microsoft.Identity.Client;
using System.Net;

namespace Studio.Identity;

/// <summary>One in-memory MSAL cache per desktop sign-in. Discard this object on disconnect.</summary>
public sealed class DesktopIdentity : IDesktopIdentity
{
    private readonly Guid tenantId;
    private readonly ITokenSource tokens;
    private readonly HttpClient discovery;
    private readonly SemaphoreSlim operation = new(1, 1);
    private sealed record Selected(Account Account, IAccount MsalAccount);
    private volatile Selected? selected;

    public Account? Current => selected?.Account;

    public DesktopIdentity(Guid tenantId, Guid clientId)
        : this(tenantId, new SystemBrowser(tenantId, clientId), GlobalDiscovery.Client) { }

    internal DesktopIdentity(Guid tenantId, ITokenSource tokens, HttpClient discovery)
    {
        if (tenantId == Guid.Empty) throw new ArgumentException("A directory ID is required.", nameof(tenantId));
        this.tenantId = tenantId;
        this.tokens = tokens;
        this.discovery = discovery;
    }

    public async Task<IReadOnlyList<Sandbox>> DiscoverAsync(CancellationToken token)
    {
        await operation.WaitAsync(token);
        try
        {
            selected = null;
            var (account, grant) = await Acquire(GlobalDiscovery.Scope, null, token);
            var targets = await GlobalDiscovery.ReadAsync(discovery, tenantId, grant.AccessToken, token);
            token.ThrowIfCancellationRequested();
            selected = account;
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
            if (changeAccount) selected = null;
            var scope = new Uri(sandbox.Origin, "user_impersonation").AbsoluteUri;
            var (account, grant) = await Acquire(scope, selected, token);
            token.ThrowIfCancellationRequested();
            selected = account;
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
                result = await tokens.Interactive(scope, deadline.Token);
            else
            {
                try { result = await tokens.Silent(scope, expected.MsalAccount, deadline.Token); }
                catch (MsalUiRequiredException)
                {
                    deadline.Token.ThrowIfCancellationRequested();
                    result = await tokens.Interactive(scope, deadline.Token);
                }
            }

            deadline.Token.ThrowIfCancellationRequested();
            if (!Guid.TryParse(result.TenantId, out var tenant) || tenant != tenantId ||
                !Guid.TryParse(result.UniqueId, out var subject) || subject == Guid.Empty ||
                string.IsNullOrWhiteSpace(result.Account?.HomeAccountId?.Identifier) ||
                result.ExpiresOn <= DateTimeOffset.UtcNow || string.IsNullOrEmpty(result.AccessToken) ||
                result.AccessToken.Any(c => c <= ' ' || c > '~'))
                throw new IdentityFailure("authentication_required");

            // UI-required fallback can select a different account. A switch must be explicit.
            if (expected is not null && (subject != expected.Account.ObjectId ||
                result.Account.HomeAccountId.Identifier != expected.MsalAccount.HomeAccountId.Identifier))
                throw new IdentityFailure("profile_denied");

            var label = result.Account.Username;
            if (string.IsNullOrWhiteSpace(label) || label.Length > 320 || label.Any(char.IsControl))
                label = "Microsoft account";
            var account = new Account(label, subject);
            return (new Selected(account, result.Account), new AccessGrant(account, result.AccessToken, result.ExpiresOn));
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
    Task<AuthenticationResult> Interactive(string scope, CancellationToken token);
    Task<AuthenticationResult> Silent(string scope, IAccount account, CancellationToken token);
}

internal sealed class SystemBrowser : ITokenSource
{
    private readonly IPublicClientApplication app;

    public SystemBrowser(Guid tenantId, Guid clientId)
    {
        if (tenantId == Guid.Empty || clientId == Guid.Empty)
            throw new ArgumentException("The directory and application IDs must be nonzero.");
        app = PublicClientApplicationBuilder.Create(clientId.ToString("D"))
            .WithAuthority(AzureCloudInstance.AzurePublic, tenantId.ToString("D"))
            .WithRedirectUri("http://localhost")
            .Build();
    }

    public Task<AuthenticationResult> Interactive(string scope, CancellationToken token) =>
        app.AcquireTokenInteractive([scope]).WithUseEmbeddedWebView(false)
            .WithPrompt(Prompt.SelectAccount).ExecuteAsync(token);

    public Task<AuthenticationResult> Silent(string scope, IAccount account, CancellationToken token) =>
        app.AcquireTokenSilent([scope], account).ExecuteAsync(token);
}
