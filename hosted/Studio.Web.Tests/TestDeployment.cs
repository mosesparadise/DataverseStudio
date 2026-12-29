using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

namespace Studio.Web.Tests;

/// <summary>A private, single-use deployment. Only the discovery data and user identities are simulated.</summary>
internal sealed class TestDeployment : IAsyncDisposable
{
    public const string Origin = "https://studio.example.test";
    public const string Proxy = "172.30.0.2";
    public const string Tenant = "11111111-1111-4111-8111-111111111111";
    public const string ClientId = "22222222-2222-4222-8222-222222222222";
    public const string Alice = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    public const string Bob = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    public const string LoginUrl = "https://identity.example.test/authorize";
    public const string Generation = "generation0011223344556677889900";
    public const string Csrf = "CSRF0011223344556677889900112233";
    public const string Scheme = CookieAuthenticationDefaults.AuthenticationScheme;

    private readonly DirectoryInfo directory = Directory.CreateTempSubdirectory("studio-operator-");
    private WebApplication? application;
    public string WebRoot => Path.Combine(directory.FullName, "wwwroot");
    public string CertificatePath => Path.Combine(directory.FullName, "pilot-certificate.pfx");
    public Dictionary<string, string?> Settings { get; }
    public Action<IServiceCollection>? Overrides { get; init; }

    public TestDeployment()
    {
        Settings = new()
        {
            ["Studio:Origin"] = Origin,
            ["Studio:TrustedProxy"] = Proxy,
            ["Studio:TenantId"] = Tenant,
            ["Studio:ClientId"] = ClientId,
            ["Studio:CredentialRef"] = "pilot-certificate",
            ["Studio:CertificateDirectory"] = directory.FullName,
            ["Studio:CatalogFile"] = Path.Combine(AppContext.BaseDirectory, "catalog.fixture.json"),
            ["Studio:AllowedOrigins:0"] = "https://salesuat.crm4.dynamics.com",
            ["Studio:AllowedOrigins:1"] = "https://serviceqa.crm.dynamics.com"
        };
        WriteCertificate();
    }

    public void WriteCertificate(bool expired = false, bool publicOnly = false)
    {
        using var key = RSA.Create(2048);
        var request = new CertificateRequest("CN=studio-test", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        var now = DateTimeOffset.UtcNow;
        using var certificate = request.CreateSelfSigned(now.AddDays(-2), now.AddDays(expired ? -1 : 2));
        using var stripped = X509CertificateLoader.LoadCertificate(certificate.RawData);
        var bytes = (publicOnly ? stripped : certificate).Export(X509ContentType.Pfx);
        var file = new FileStreamOptions { Mode = FileMode.Create, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows()) file.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        using var stream = new FileStream(CertificatePath, file);
        stream.Write(bytes);
    }

    public async Task<WebApplication> Start()
    {
        Directory.CreateDirectory(WebRoot);
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            EnvironmentName = "Production",
            WebRootPath = WebRoot,
            ContentRootPath = AppContext.BaseDirectory
        });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(Settings);
        builder.WebHost.UseTestServer();
        builder.Services.PostConfigure<OpenIdConnectOptions>(OpenIdConnectDefaults.AuthenticationScheme, options =>
        {
            // Keep the actual challenge handler, cookie scheme and session middleware under test.
            options.ConfigurationManager = new StaticConfigurationManager<OpenIdConnectConfiguration>(
                new OpenIdConnectConfiguration { AuthorizationEndpoint = LoginUrl });
            options.Backchannel = new HttpClient(new NoNetwork());
        });
        Overrides?.Invoke(builder.Services);
        application = StudioHost.Configure(builder);
        await application.StartAsync();
        return application;
    }

    private sealed class NoNetwork : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("Live sign-in is outside the synthetic test boundary.");
    }

    public static CookieAuthenticationOptions CookieSettings(WebApplication host) =>
        host.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>().Get(Scheme);

    // Produce a real protected cookie with the host's own key ring. No production bypass or test scheme.
    public static string Ticket(WebApplication host, string? user = Alice, string tenant = Tenant, bool expired = false,
        bool duplicateId = false)
    {
        var identity = new ClaimsIdentity(
            [new Claim("tid", tenant), new Claim("name", "Example operator")], Scheme, "name", "roles");
        if (user is not null) identity.AddClaim(new Claim("oid", user));
        if (duplicateId) identity.AddClaim(new Claim("oid", Bob));
        var now = DateTimeOffset.UtcNow;
        var properties = new AuthenticationProperties
        {
            IssuedUtc = now.AddMinutes(-5),
            ExpiresUtc = now.AddMinutes(expired ? -1 : 15)
        };
        properties.Items["generation"] = Generation;
        properties.Items["csrf"] = Csrf;
        if (!expired)
            host.Services.GetRequiredService<OperatorSessions>().Register(Generation, properties.ExpiresUtc!.Value);
        var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), properties, Scheme);
        return "__Host-dvstudio=" + CookieSettings(host).TicketDataFormat.Protect(ticket);
    }

    public static HttpClient Client(WebApplication host, string? cookie = null)
    {
        var client = host.GetTestClient();
        client.BaseAddress = new Uri(Origin);
        if (cookie is not null) client.DefaultRequestHeaders.Add("Cookie", cookie);
        return client;
    }

    public async ValueTask DisposeAsync()
    {
        if (application is not null) await application.DisposeAsync();
        directory.Delete(recursive: true);
    }
}
