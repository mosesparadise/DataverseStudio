using Microsoft.AspNetCore.DataProtection;
using System.Text;
using System.Xml.Linq;
using Xunit;

namespace Studio.Identity.Tests;

public sealed class ProtectedCacheTests : IDisposable
{
    private readonly string folder = Directory.CreateTempSubdirectory("studio-cache-").FullName;
    private readonly EphemeralDataProtectionProvider user = new();
    private readonly CachePartition profile = new(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
    private const string Marker = "fictional-msal-cache-bytes";

    public void Dispose() => Directory.Delete(folder, recursive: true);

    private sealed class WindowsFactAttribute : FactAttribute
    {
        public WindowsFactAttribute()
        {
            if (!OperatingSystem.IsWindows()) Skip = "Requires current-user Windows DPAPI.";
        }
    }

    [WindowsFact]
    public void WindowsDpapiProtectsTheKeyRingAndReopensForCurrentUser()
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException();
        var writer = new ProtectedCache(profile, folder, ProtectedCache.WindowsProtection(folder));
        Write(writer, Encoding.UTF8.GetBytes(Marker));
        var entry = Assert.Single(Directory.GetFiles(folder, "*.cache"));
        Assert.DoesNotContain(Marker, Encoding.UTF8.GetString(File.ReadAllBytes(entry)));
        var keys = Directory.GetFiles(Path.Combine(folder, "keys"), "*.xml");
        Assert.NotEmpty(keys);
        foreach (var path in keys)
        {
            var xml = XDocument.Load(path);
            Assert.DoesNotContain("masterKey", xml.Descendants().Select(e => e.Name.LocalName));
            var decryptors = xml.Descendants().Where(e => e.Name.LocalName == "encryptedSecret")
                .Select(e => e.Attribute("decryptorType")?.Value);
            Assert.Contains("DpapiXmlDecryptor", Assert.Single(decryptors));
        }
        var reader = new ProtectedCache(profile, folder, ProtectedCache.WindowsProtection(folder));
        string? result = null;
        Read(reader, data => result = Encoding.UTF8.GetString(data));
        Assert.Equal(Marker, result);
        reader.Forget();
        Assert.False(File.Exists(entry));
    }

    [Fact]
    public void UnqualifiedBuildCannotOptInEvenWithConsent()
    {
        Assert.Null(ProtectedCache.Open(profile, consent: false));
        Assert.Null(ProtectedCache.Open(profile, consent: true));
        Assert.False(new SystemBrowser(profile.DirectoryId, profile.ClientId, profile, consent: true).IsPersistent);
        Assert.False(new SystemBrowser(null, profile.ClientId).IsPersistent);
        Assert.Throws<IdentityFailure>(() =>
            new SystemBrowser(Guid.NewGuid(), profile.ClientId, profile, consent: true));
    }

    [Fact]
    public void RefusesIncompleteOrChangedBindingsBeforeTouchingPayload()
    {
        Assert.Throws<IdentityFailure>(() => new ProtectedCache(profile with { ClientId = Guid.Empty }, folder, user));
        foreach (var invalid in OtherProfiles())
        {
            var cache = new ProtectedCache(profile, folder, user);
            var called = false;
            Assert.Throws<IdentityFailure>(() => cache.Write(invalid.ClientId.ToString(), invalid.DirectoryId.ToString(),
                invalid.Home, () => { called = true; return []; }));
            Assert.False(called);
            // A callback for another user may have touched MSAL's in-memory cache.
            // Do not serialize from the same instance again, even with the original binding.
            Assert.Throws<IdentityFailure>(() => Write(cache, Encoding.UTF8.GetBytes(Marker)));
            Assert.Throws<IdentityFailure>(() => new ProtectedCache(profile, folder, user).Read(
                invalid.ClientId.ToString(), invalid.DirectoryId.ToString(), invalid.Home, _ => called = true));
            Assert.False(called);
        }
        Assert.Empty(Directory.GetFiles(folder));
    }

    private CachePartition[] OtherProfiles() =>
    [
        profile with { ClientId = Guid.NewGuid() }, profile with { DirectoryId = Guid.NewGuid() },
        profile with { HomeObjectId = Guid.NewGuid() }, profile with { HomeTenantId = Guid.NewGuid() }
    ];

    private void Write(ProtectedCache cache, byte[] bytes) =>
        cache.Write(profile.ClientId.ToString(), profile.DirectoryId.ToString(), profile.Home, () => bytes);

    private void Read(ProtectedCache cache, Action<byte[]> consume) =>
        cache.Read(profile.ClientId.ToString(), profile.DirectoryId.ToString(), profile.Home, consume);

    [Theory]
    [InlineData("corrupt")]
    [InlineData("other-user")]
    [InlineData("invalid-msal")]
    public void InvalidEntryRequiresFreshSignInAndIsDiscarded(string reason)
    {
        var cache = new ProtectedCache(profile, folder, user);
        Write(cache, Encoding.UTF8.GetBytes(Marker));
        var path = Assert.Single(Directory.GetFiles(folder));
        if (reason == "corrupt") File.WriteAllBytes(path, [1, 2, 3]);
        if (reason == "other-user") cache = new ProtectedCache(profile, folder, new EphemeralDataProtectionProvider());
        var consumed = false;
        var error = Assert.Throws<IdentityFailure>(() => Read(cache, _ =>
        {
            consumed = true;
            throw new InvalidOperationException(Marker);
        }));
        Assert.Equal(reason == "invalid-msal", consumed);
        Assert.Equal("authentication_required", error.Code);
        Assert.DoesNotContain(Marker, error.ToString());
        Assert.Empty(Directory.GetFiles(folder));
        Assert.Throws<IdentityFailure>(() => Write(cache, Encoding.UTF8.GetBytes(Marker)));
    }

    [Fact]
    public void ProtectionFailureDoesNotLeavePlaintext()
    {
        var cache = new ProtectedCache(profile, folder, new Unavailable());
        var bytes = Encoding.UTF8.GetBytes(Marker);
        var error = Assert.Throws<IdentityFailure>(() => Write(cache, bytes));
        Assert.DoesNotContain(Marker, error.ToString());
        Assert.Empty(Directory.GetFiles(folder));
        Assert.All(bytes, b => Assert.Equal(0, b));
    }

    private sealed class Unavailable : IDataProtectionProvider
    {
        public IDataProtector CreateProtector(string purpose) => throw new InvalidOperationException(Marker);
    }

    [Fact]
    public void ProtectedRoundTripBindsPurposeToProfileAndForgetStopsLateWrites()
    {
        var cache = new ProtectedCache(profile, folder, user);
        var bytes = Encoding.UTF8.GetBytes(Marker);
        Write(cache, bytes);
        Assert.All(bytes, b => Assert.Equal(0, b));
        var path = Assert.Single(Directory.GetFiles(folder));
        Assert.DoesNotContain(Marker, Encoding.UTF8.GetString(File.ReadAllBytes(path)));
        Assert.DoesNotContain(profile.Home, path);
        byte[]? decoded = null;
        Read(new ProtectedCache(profile, folder, user), data =>
        {
            Assert.Equal(Marker, Encoding.UTF8.GetString(data));
            decoded = data;
        });
        Assert.NotNull(decoded);
        Assert.All(decoded, b => Assert.Equal(0, b));
        foreach (var other in OtherProfiles())
        {
            var neighbor = new ProtectedCache(other, folder, user);
            var client = other.ClientId.ToString();
            var directory = other.DirectoryId.ToString();
            neighbor.Write(client, directory, other.Home, () => Encoding.UTF8.GetBytes(Marker));
            var destination = Assert.Single(Directory.GetFiles(folder), file => file != path);
            File.Copy(path, destination, overwrite: true);
            var read = false;
            Assert.Throws<IdentityFailure>(() => neighbor.Read(client, directory, other.Home, _ => read = true));
            Assert.False(read);
            Assert.True(File.Exists(path));
        }
        cache.Forget();
        Assert.Throws<IdentityFailure>(() => Write(cache, Encoding.UTF8.GetBytes(Marker)));
        Assert.Empty(Directory.GetFiles(folder));
    }
}
