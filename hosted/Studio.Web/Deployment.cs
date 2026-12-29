using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;
using Studio.Catalog;

namespace Studio.Web;

internal sealed partial class Deployment : IDisposable
{
    private readonly Dictionary<string, X509Certificate2> certificates = new(StringComparer.Ordinal);
    private readonly string certificateDirectory;
    private readonly string loginCertificate;
    public string Origin { get; }
    public IPAddress TrustedProxy { get; }
    public Guid TenantId { get; }
    public Guid ClientId { get; }
    public ProfileCatalog Catalog { get; }
    public X509Certificate2 LoginCertificate => certificates[loginCertificate];
    public bool EnableTraceReads { get; }
    public bool EnableSavedViews { get; }
    public bool EnableTraceLinks { get; }
    public bool EnableBookmarks { get; }
    public bool EnableAnalytics { get; }
    public IEnumerable<string> Features()
    {
        if (EnableSavedViews) yield return "views";
        if (EnableTraceLinks) yield return "links";
        if (EnableBookmarks) yield return "bookmarks";
        if (EnableAnalytics) yield return "analytics";
    }
    public bool Ready => ValidNow(LoginCertificate);
    public X509Certificate2 CertificateFor(ConnectionTarget target) =>
        LoadCertificate(target.TenantId, target.ClientId, target.CredentialRef)
            ? certificates[target.CredentialRef]
            : throw new CatalogConfigurationException("The selected certificate is unavailable.");

    public Deployment(IConfiguration configuration)
    {
        var config = configuration.GetSection("Studio");
        EnableTraceReads = config.GetValue<bool>("EnableTraceReads");
        EnableSavedViews = EnableTraceReads && config.GetValue<bool>("EnableSavedViews");
        EnableTraceLinks = EnableTraceReads && config.GetValue<bool>("EnableTraceLinks");
        EnableBookmarks = EnableTraceReads && config.GetValue<bool>("EnableBookmarks");
        EnableAnalytics = EnableTraceReads && config.GetValue<bool>("EnableAnalytics");
        string Require(string key) => config[key] is { Length: > 0 } value
            ? value : throw new CatalogConfigurationException($"Studio configuration requires {key}.");

        Origin = Require("Origin");
        if (!Uri.TryCreate(Origin, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            uri.HostNameType != UriHostNameType.Dns || !uri.Host.Contains('.') ||
            Origin != "https://" + uri.Host || uri.Host.EndsWith('.'))
            throw new CatalogConfigurationException("Expected the canonical Studio HTTPS origin.");

        if (!IPAddress.TryParse(Require("TrustedProxy"), out var proxy) ||
            proxy.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork ||
            proxy.Equals(IPAddress.Any) || proxy.Equals(IPAddress.Broadcast))
            throw new CatalogConfigurationException("A single Caddy IPv4 address is required.");

        TrustedProxy = proxy;
        TenantId = Id(Require("TenantId"));
        ClientId = Id(Require("ClientId"));
        certificateDirectory = Require("CertificateDirectory");
        var file = Require("CatalogFile");
        loginCertificate = Require("CredentialRef");
        if (!Path.IsPathFullyQualified(certificateDirectory) || !Path.IsPathFullyQualified(file) ||
            !Alias().IsMatch(loginCertificate))
            throw new CatalogConfigurationException("Expected absolute mount paths and a certificate alias.");

        try
        {
            var allowed = config.GetSection("AllowedOrigins").Get<string[]>() ?? [];
            if (!LoadCertificate(TenantId, ClientId, loginCertificate))
                throw new CatalogConfigurationException("The operator credential is unavailable.");

            if (new FileInfo(file).Length > 1024 * 1024)
                throw new CatalogConfigurationException("Deployment catalog exceeds 1 MiB.");
            Catalog = ProfileCatalog.Load(File.ReadAllText(file), allowed, LoadCertificate);
            // No other credential can be introduced by an HTTP request.
            sealedInventory = true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or CryptographicException)
        {
            Dispose();
            throw new CatalogConfigurationException("Unable to read the mounted configuration or certificate.");
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    private readonly bool sealedInventory;
    private bool LoadCertificate(Guid tenant, Guid client, string reference)
    {
        // The initial deployment uses one registration in one directory for both sandboxes.
        if (tenant != TenantId || client != ClientId || !Alias().IsMatch(reference))
            return false;
        if (certificates.TryGetValue(reference, out var existing))
            return ValidNow(existing);
        if (sealedInventory)
            return false;

        var path = Path.Combine(certificateDirectory, reference + ".pfx");
        var file = new FileInfo(path);
        if (!file.Exists || file.LinkTarget != null || file.Length > 1024 * 1024)
            return false;
        if (!OperatingSystem.IsWindows())
        {
            const UnixFileMode unsafePermissions = UnixFileMode.OtherRead | UnixFileMode.OtherWrite |
                UnixFileMode.OtherExecute | UnixFileMode.GroupWrite | UnixFileMode.GroupExecute;
            if ((File.GetUnixFileMode(path) & unsafePermissions) != 0)
                return false;
        }

        var certificate = X509CertificateLoader.LoadPkcs12FromFile(path, null, X509KeyStorageFlags.EphemeralKeySet);
        certificates.Add(reference, certificate);
        using var rsa = certificate.GetRSAPrivateKey();
        return ValidNow(certificate) && rsa is { KeySize: >= 2048 };
    }

    private static bool ValidNow(X509Certificate2 certificate)
    {
        var now = DateTime.UtcNow;
        return certificate.NotBefore.ToUniversalTime() <= now && now < certificate.NotAfter.ToUniversalTime();
    }

    private static Guid Id(string value) => Guid.TryParseExact(value, "D", out var id) && id != Guid.Empty
        ? id : throw new CatalogConfigurationException("Expected a nonzero tenant and client ID.");

    [GeneratedRegex(@"\A[a-z][a-z0-9-]{0,62}\z")]
    private static partial Regex Alias();

    public void Dispose()
    {
        foreach (var certificate in certificates.Values)
            certificate.Dispose();
    }
}
