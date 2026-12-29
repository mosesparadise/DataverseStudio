using System.Net;
using System.Text.Json;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public class ShellTests
{
    [Fact]
    public async Task Anonymous_shell_and_bundle_are_same_origin_and_never_cache_identity()
    {
        await using var deployment = new TestDeployment();
        var dir = Directory.CreateDirectory(Path.Combine(deployment.WebRoot, "assets"));
        await File.WriteAllTextAsync(Path.Combine(deployment.WebRoot, "index.html"),
            """<script src="/assets/index-AB_cd.js" type="module"></script>""");
        await File.WriteAllTextAsync(Path.Combine(dir.FullName, "index-AB_cd.js"), "export default 1;");
        await File.WriteAllTextAsync(Path.Combine(dir.FullName, "index-X.css"), "body{}");
        await File.WriteAllTextAsync(Path.Combine(dir.FullName, "latin-W.woff2"), "test-font");
        var app = await deployment.Start();
        using var browser = Client(app);
        using var shell = await browser.GetAsync("/");
        Assert.Equal(HttpStatusCode.OK, shell.StatusCode);
        Assert.True(shell.Headers.CacheControl?.NoStore);
        Assert.Equal("text/html", shell.Content.Headers.ContentType?.MediaType);
        Assert.Contains("/assets/index-AB_cd.js", await shell.Content.ReadAsStringAsync());
        var csp = Assert.Single(shell.Headers.GetValues("Content-Security-Policy"));
        foreach (var directive in new[] { "default-src 'none'", "script-src 'self'", "worker-src 'self'",
                     "connect-src 'self'", "style-src 'self' 'unsafe-inline'", "frame-ancestors 'none'",
                     "base-uri 'none'", "font-src 'self'" })
            Assert.Contains(directive, csp.Split(';', StringSplitOptions.TrimEntries));
        foreach (var (file, mime) in new[] { ("index-AB_cd.js", "text/javascript"),
                     ("index-X.css", "text/css"), ("latin-W.woff2", "font/woff2") })
        {
            using var asset = await browser.GetAsync("/assets/" + file);
            Assert.Equal(HttpStatusCode.OK, asset.StatusCode);
            Assert.Equal(mime, asset.Content.Headers.ContentType?.MediaType);
            Assert.True(asset.Headers.CacheControl?.NoStore);
            Assert.Equal("same-origin", Assert.Single(asset.Headers.GetValues("Cross-Origin-Resource-Policy")));
            Assert.False(asset.Headers.Contains("Set-Cookie"));
        }
        using var api = await browser.GetAsync("/api/v1/session");
        Assert.Equal(HttpStatusCode.Unauthorized, api.StatusCode);
        browser.DefaultRequestHeaders.Add("Origin", "https://other.example.test");
        using var foreign = await browser.GetAsync("/assets/index-AB_cd.js");
        Assert.Equal(HttpStatusCode.Forbidden, foreign.StatusCode);
    }

    [Fact]
    public async Task Nothing_outside_the_client_bundle_is_served()
    {
        await using var deployment = new TestDeployment();
        Directory.CreateDirectory(Path.Combine(deployment.WebRoot, "assets"));
        var hidden = new[] { "appsettings.json", "private.js", "assets/settings.json", "assets/private.pfx",
            "assets/main.js.map", "assets/.env", "assets/index.html", "assets/source.ts" };
        foreach (var path in hidden)
            await File.WriteAllTextAsync(Path.Combine(deployment.WebRoot, path), "private-placeholder");
        if (!OperatingSystem.IsWindows())
            File.CreateSymbolicLink(Path.Combine(deployment.WebRoot, "assets", "link.js"), deployment.CertificatePath);
        var app = await deployment.Start();
        using var browser = Client(app);
        foreach (var path in hidden.Concat(["assets/link.js", "assets/%2E%2E%2Fprivate.js",
                     "assets/unknown.js", "api/v1/missing", "index.html"]))
        {
            using var denied = await browser.GetAsync("/" + path);
            Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
            Assert.Empty(await denied.Content.ReadAsStringAsync());
        }
    }

    [Theory]
    [InlineData("searches", null, "missing_generation")]
    [InlineData("investigations", "old", "stale_generation")]
    [InlineData("pages", null, "missing_generation")]
    [InlineData("details", "old", "stale_generation")]
    public async Task Trace_reads_require_generation_before_accessing_scope(string route, string? generation, string code)
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        using var browser = Client(host, Ticket(host));
        browser.DefaultRequestHeaders.Add("Origin", Origin);
        browser.DefaultRequestHeaders.Add("X-CSRF-Token", Csrf);
        if (generation is not null)
            browser.DefaultRequestHeaders.Add("X-Studio-Generation", generation);
        using var response = await browser.PostAsync("/api/v1/" + route, null);
        Assert.Equal(generation is null ? HttpStatusCode.BadRequest : HttpStatusCode.Conflict, response.StatusCode);
        Assert.False(response.Headers.Contains("X-CSRF-Token"));
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(code, body.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Stale_refresh_never_discloses_another_account_or_its_token()
    {
        await using var deployment = new TestDeployment();
        var host = await deployment.Start();
        using var browser = Client(host, Ticket(host));
        browser.DefaultRequestHeaders.Add("X-Studio-Generation", "stale");
        using var rejected = await browser.GetAsync("/api/v1/session");
        Assert.Equal(HttpStatusCode.Unauthorized, rejected.StatusCode);
        Assert.False(rejected.Headers.Contains("X-CSRF-Token"));
        Assert.DoesNotContain("operatorLabel", await rejected.Content.ReadAsStringAsync());
        browser.DefaultRequestHeaders.Remove("X-Studio-Generation");
        browser.DefaultRequestHeaders.Add("X-Studio-Generation", Generation);
        using var accepted = await browser.GetAsync("/api/v1/session");
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
    }
}
