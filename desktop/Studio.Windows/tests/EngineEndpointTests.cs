using System.Text.Json;
using Xunit;

namespace Studio.Windows.Tests;

public sealed class EngineEndpointTests
{
    private const string Origin = "http://127.0.0.1:3518";
    private static readonly string Secret = new string('a', 41) + "_-";

    private static EngineEndpoint Endpoint(string origin, string secret) =>
        new(JsonSerializer.Serialize(new { origin, secret }));

    [Fact]
    public void Accepts_navigation_assets_api_and_workers_at_the_negotiated_origin()
    {
        var endpoint = Endpoint(Origin, Secret);
        Assert.Equal(Origin, endpoint.Origin);
        Assert.Equal(Secret, endpoint.Secret);
        foreach (var path in new[] { "/", "/auth/continue", "/assets/app.js", "/api/v1/session", "/assets/worker.js?test" })
            Assert.True(endpoint.Allows(Origin + path));
    }

    [Theory]
    [InlineData("https://127.0.0.1:3518")]
    [InlineData("http://localhost:3518")]
    [InlineData("http://0.0.0.0:3518")]
    [InlineData("http://127.0.0.1")]
    [InlineData("http://127.0.0.1:80")]
    [InlineData("http://127.0.0.1:65536")]
    [InlineData(Origin + "/external")]
    [InlineData(Origin + "?query")]
    [InlineData(Origin + "@example.com")]
    public void Rejects_noncanonical_launch_origin(string origin) =>
        Assert.Throws<InvalidDataException>(() => Endpoint(origin, Secret));

    [Fact]
    public void Rejects_bad_handshake_fields()
    {
        foreach (var secret in new[] { "", Secret[..42], Secret + "a", Secret[..42] + "!", Secret[..42] + "\n" })
            Assert.Throws<InvalidDataException>(() => Endpoint(Origin, secret));
        Assert.Throws<JsonException>(() => new EngineEndpoint("{\"origin\":1,\"origin\":2}"));
    }

    [Theory]
    [InlineData(Origin + "0/api/v1/session")]
    [InlineData(Origin + "@example.com/")]
    [InlineData("https://127.0.0.1:3518/")]
    [InlineData("http://127.0.0.1:3519/")]
    [InlineData("http://localhost:3518/")]
    [InlineData("blob:" + Origin + "/worker")]
    [InlineData("file:///index.html")]
    [InlineData("data:text/plain,test")]
    public void Never_attaches_header_to_another_origin(string uri) =>
        Assert.False(Endpoint(Origin, Secret).Allows(uri));
}
