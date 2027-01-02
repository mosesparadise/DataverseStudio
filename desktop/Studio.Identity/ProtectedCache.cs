using Microsoft.AspNetCore.DataProtection;
using Microsoft.Identity.Client;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;

namespace Studio.Identity;

// The resource directory can differ from the home directory for a guest.
internal sealed record CachePartition(Guid ClientId, Guid DirectoryId, Guid HomeObjectId, Guid HomeTenantId)
{
    internal string Home => $"{HomeObjectId:D}.{HomeTenantId:D}";
    internal string Key => Convert.ToHexString(SHA256.HashData(
        Encoding.UTF8.GetBytes($"Studio/MSAL/v1/{ClientId:D}/{DirectoryId:D}/{Home}")));

    public override string ToString() => nameof(CachePartition);
}

/// <summary>One adapter and one fresh MSAL client per verified profile. No renderer access.</summary>
internal sealed class ProtectedCache
{
    // Change only after Windows storage qualification and approval. No configuration override.
    private static bool WindowsQualified => false;
    private const int MaxBytes = 4 * 1024 * 1024;
    private readonly CachePartition profile;
    private readonly string path;
    private readonly IDataProtectionProvider provider;
    private readonly Lock gate = new();
    private bool disabled;

    internal static ProtectedCache? Open(CachePartition profile, bool consent)
    {
        if (!consent || !WindowsQualified || !OperatingSystem.IsWindows()) return null;
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!Path.IsPathFullyQualified(local)) throw new IdentityFailure("authentication_required");
        var root = Path.Combine(local, "DataverseStudio", "Identity", "v1");
        try { return new(profile, root, WindowsProtection(root)); }
        catch (Exception) { throw new IdentityFailure("authentication_required"); }
    }

    [SupportedOSPlatform("windows")]
    internal static IDataProtectionProvider WindowsProtection(string root) =>
        DataProtectionProvider.Create(new DirectoryInfo(Path.Combine(root, "keys")),
            options => options.ProtectKeysWithDpapi(protectToLocalMachine: false));

    // Internal provider seam for isolated tests without Windows credentials.
    internal ProtectedCache(CachePartition profile, string root, IDataProtectionProvider provider)
    {
        if (profile.ClientId == Guid.Empty || profile.DirectoryId == Guid.Empty ||
            profile.HomeObjectId == Guid.Empty || profile.HomeTenantId == Guid.Empty)
            throw new IdentityFailure("profile_denied");
        this.profile = profile;
        this.provider = provider;
        path = Path.Combine(root, profile.Key + ".cache");
    }

    internal void Attach(ITokenCache cache)
    {
        cache.SetBeforeAccess(args =>
        {
            // No account during initial interactive selection. Never restore a previous user implicitly.
            if (args.Account is null) return;
            Read(args.ClientId, args.RequestTenantId, args.Account.HomeAccountId?.Identifier,
                data => args.TokenCache.DeserializeMsalV3(data, shouldClearExistingCache: true));
        });
        cache.SetAfterAccess(args =>
        {
            if (!args.HasStateChanged) return;
            if (!args.HasTokens) { Forget(); return; }
            Write(args.ClientId, args.RequestTenantId, args.Account?.HomeAccountId?.Identifier,
                args.TokenCache.SerializeMsalV3);
        });
    }

    internal void Read(string? client, string? directory, string? home, Action<byte[]> consume) =>
        Access(client, directory, home, () =>
        {
            using var file = File.OpenRead(path);
            if (file.Length is <= 0 or > MaxBytes) throw new InvalidDataException();
            var ciphertext = new byte[file.Length];
            file.ReadExactly(ciphertext);
            var data = provider.CreateProtector(profile.Key).Unprotect(ciphertext);
            try { consume(data); }
            finally { CryptographicOperations.ZeroMemory(data); }
        });

    internal void Write(string? client, string? directory, string? home, Func<byte[]> serialize) =>
        Access(client, directory, home, () =>
        {
            var data = serialize();
            byte[] ciphertext;
            try
            {
                if (data.Length is <= 0 or > MaxBytes) throw new InvalidDataException();
                ciphertext = provider.CreateProtector(profile.Key).Protect(data);
            }
            finally { CryptographicOperations.ZeroMemory(data); }
            if (ciphertext.Length > MaxBytes) throw new InvalidDataException();
            var temporary = path + "." + Guid.NewGuid().ToString("N");
            try
            {
                using (var file = File.Open(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    file.Write(ciphertext);
                File.Move(temporary, path, overwrite: true);
            }
            finally { File.Delete(temporary); }
        });

    private void Access(string? client, string? directory, string? home, Action work)
    {
        lock (gate)
        {
            if (disabled || !Guid.TryParseExact(client, "D", out var app) || app != profile.ClientId ||
                !Guid.TryParseExact(directory, "D", out var tenant) || tenant != profile.DirectoryId ||
                !string.Equals(home, profile.Home, StringComparison.OrdinalIgnoreCase))
            {
                // Never persist the state of a client after a mixed-account callback.
                disabled = true;
                throw new IdentityFailure("authentication_required");
            }
            try { work(); }
            catch (Exception)
            {
                Forget();
                throw new IdentityFailure("authentication_required");
            }
        }
    }

    internal void Forget()
    {
        lock (gate)
        {
            disabled = true;
            try { File.Delete(path); }
            catch (DirectoryNotFoundException) { }
            catch (Exception) { throw new IdentityFailure("authentication_required"); }
        }
    }
}
