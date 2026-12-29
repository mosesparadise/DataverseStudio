using Studio.Catalog;
using Xunit;

namespace Studio.Web.Tests;

public class DeploymentTests
{
    [Theory]
    [InlineData("Origin", "http://studio.example.test")]
    [InlineData("Origin", "https://studio.example.test/elsewhere")]
    [InlineData("Origin", "https://user@studio.example.test")]
    [InlineData("TrustedProxy", "0.0.0.0")]
    [InlineData("TenantId", "44444444-4444-4444-8444-444444444444")]
    [InlineData("ClientId", "11111111-1111-4111-8111-111111111111")]
    [InlineData("CredentialRef", "../outside")]
    [InlineData("CredentialRef", "")]
    [InlineData("AllowedOrigins:0", "https://other.crm.dynamics.com")]
    [InlineData("CertificateDirectory", "relative")]
    [InlineData("CatalogFile", "relative.json")]
    public async Task Reject_invalid_or_mismatched_deployment_before_serving(string setting, string value)
    {
        await using var deployment = new TestDeployment();
        deployment.Settings["Studio:" + setting] = value;
        await Assert.ThrowsAsync<CatalogConfigurationException>(deployment.Start);
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("malformed")]
    [InlineData("expired")]
    [InlineData("public-only")]
    public async Task Reject_unusable_certificate_without_exposing_paths_or_content(string fault)
    {
        await using var deployment = new TestDeployment();
        switch (fault)
        {
            case "missing": File.Delete(deployment.CertificatePath); break;
            case "malformed": await File.WriteAllTextAsync(deployment.CertificatePath, "private-placeholder"); break;
            case "expired": deployment.WriteCertificate(expired: true); break;
            case "public-only": deployment.WriteCertificate(publicOnly: true); break;
        }

        var error = await Assert.ThrowsAsync<CatalogConfigurationException>(deployment.Start);
        Assert.DoesNotContain(deployment.CertificatePath, error.ToString());
        Assert.DoesNotContain("private-placeholder", error.ToString());
    }

    [Fact]
    public async Task Reject_world_readable_certificate_on_unix()
    {
        if (OperatingSystem.IsWindows()) return;

        await using var deployment = new TestDeployment();
        File.SetUnixFileMode(deployment.CertificatePath, UnixFileMode.UserRead | UnixFileMode.OtherRead);
        await Assert.ThrowsAsync<CatalogConfigurationException>(deployment.Start);
    }
}
