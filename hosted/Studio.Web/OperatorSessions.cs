using System.Runtime.CompilerServices;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.AspNetCore.DataProtection;
using Studio.Catalog;

[assembly: InternalsVisibleTo("Studio.Web.Tests")]

namespace Studio.Web;

internal sealed class ConnectedScope(ConnectionTarget target, Guid subject, VerifiedOrganization organization,
    string accessToken, IDataProtectionProvider protection)
{
    internal TraceLedger Reads { get; } = new(TimeProvider.System, protection);
    internal ConnectionTarget Target { get; } = target;
    internal Guid OperatorId { get; } = subject;
    internal VerifiedOrganization Organization { get; } = organization;
    // The check is shared by all tabs in this connection. A session poll during
    // Retry-After can still reject the cookie, catalog policy or generation locally.
    private readonly Lock probeLock = new();
    private DateTimeOffset nextProbe;
    internal void DeferProbes(DateTimeOffset until)
    {
        lock (probeLock) if (until > nextProbe) nextProbe = until;
    }
    internal bool CanProbe(DateTimeOffset now)
    {
        lock (probeLock) return now >= nextProbe;
    }

    private static IDataProtector Protector(IDataProtectionProvider provider, ConnectionTarget target, Guid subject,
        VerifiedOrganization organization) => provider.CreateProtector("DataverseStudio.Delegation.v1",
            target.TenantId.ToString("D"), target.ClientId.ToString("D"), subject.ToString("D"),
            target.Profile.ProfileKey, organization.OrganizationId.ToString("D"), organization.UserId.ToString("D"));
    private readonly string ciphertext = Protector(protection, target, subject, organization).Protect(accessToken);

    internal string OpenToken(IDataProtectionProvider provider) =>
        Protector(provider, Target, OperatorId, Organization).Unprotect(ciphertext);
}

internal sealed record PendingConnection(ConnectionTarget Target, DateTimeOffset Deadline);
internal sealed record SessionState(ConnectedScope? Active = null, PendingConnection? Pending = null,
    bool Started = false, bool Redeemed = false)
{
    // Record copies keep one lifetime throughout the pending challenge.
    internal CancellationTokenSource Lifetime { get; } = new();
}

// Only an encrypted operator cookie can supply a generation. Never reconstruct a missing
// cache entry from a cookie. Rotation, one-shot transitions and revocation are atomic.
internal sealed class OperatorSessions : IDisposable
{
    private readonly MemoryCache sessions = new(new MemoryCacheOptions
    {
        SizeLimit = 4096,
        ExpirationScanFrequency = TimeSpan.FromMinutes(1)
    });
    private readonly Lock sync = new();
    private bool stopped;

    public void Register(string generation, DateTimeOffset expiresAt, SessionState? state = null)
    {
        lock (sync)
        {
            if (stopped) throw new InvalidOperationException("Session registration is closed.");
            sessions.Set(generation, (state ?? new SessionState(), expiresAt),
                new MemoryCacheEntryOptions { Size = 1, AbsoluteExpiration = expiresAt });
            if (!sessions.TryGetValue(generation, out _))
                throw new InvalidOperationException("Session capacity exceeded.");
        }
    }

    public SessionState? Get(string generation)
    {
        lock (sync)
            return !stopped && sessions.TryGetValue<(SessionState State, DateTimeOffset Expires)>(generation, out var entry)
                ? entry.State : null;
    }

    public bool Revoke(string generation)
    {
        SessionState? state;
        lock (sync)
        {
            state = Get(generation);
            if (state is null) return false;
            sessions.Remove(generation);
        }
        // Never run downstream cancellation callbacks under the registry lock.
        state.Lifetime.Cancel();
        return true;
    }

    public ConnectionTarget? Advance(string generation, bool redeem)
    {
        lock (sync)
        {
            if (stopped || !sessions.TryGetValue<(SessionState State, DateTimeOffset Expires)>(generation, out var entry) ||
                entry.State.Pending is not { } pending || pending.Deadline <= DateTimeOffset.UtcNow ||
                entry.State.Started != redeem || entry.State.Redeemed) return null;
            Register(generation, entry.Expires, entry.State with { Started = true, Redeemed = redeem });
            return pending.Target;
        }
    }

    public void Stop()
    {
        CancellationTokenSource[] lifetimes;
        lock (sync)
        {
            if (stopped) return;
            lifetimes = sessions.Keys.OfType<string>().Select(Get).OfType<SessionState>()
                .Select(state => state.Lifetime).ToArray();
            stopped = true;
            sessions.Clear();
        }

        // Reject every generation before signalling in-flight work. A broken callback
        // must never prevent cancellation of the remaining sessions.
        foreach (var lifetime in lifetimes)
        {
            try { lifetime.Cancel(); }
            catch (AggregateException) { }
        }
    }

    public void Dispose()
    {
        Stop();
        sessions.Dispose();
    }
}
