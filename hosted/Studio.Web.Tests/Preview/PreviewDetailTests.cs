using Xunit;

namespace Studio.Web.Tests;

public class PreviewDetailTests
{
    private static readonly Uri Origin = new("https://salesuat.crm4.dynamics.com");
    private static readonly TraceRow Row = new(Guid.NewGuid(), Guid.NewGuid(), null, "2026-12-29T09:00:00Z",
        3, "synchronous", "plugin", "Warehouse.ValidateAllocation", null, "Create", "new_allocation", null, 30, true);

    private sealed class Source(MaskedField value) : IDetailTransport
    {
        public Task<DetailProjection> FetchAsync(Uri origin, TraceRow row, string field, string accessToken,
            CancellationToken token) => Task.FromResult(new DetailProjection(value, null, 3));
    }

    [Theory]
    [InlineData("messageBlock", "Requested units = 8", "InvalidPluginExecutionException")]
    [InlineData("exceptionDetails", "0x80040265", "[INFO]")]
    public async Task OnlyTheSelectedFictionalFieldIsReturned(string field, string expected, string excluded)
    {
        var source = new Source(MaskedField.FromSource("Error: private source text"));
        var preview = new PreviewDetailTransport(source, (origin, id) => origin == Origin && id == Row.TraceLogId);
        var result = await preview.FetchAsync(Origin, Row, field, "fixture", CancellationToken.None);
        Assert.Equal("synthetic", result.Value.State);
        Assert.Equal(3, result.ConstructorDurationMs);
        Assert.Contains(expected, result.Value.Text);
        Assert.DoesNotContain(excluded, result.Value.Text);
        Assert.DoesNotContain("private", result.Value.Text);
        Assert.DoesNotContain("[masked]", result.Value.Text);
        Assert.DoesNotContain(expected, result.ToString());
    }

    [Fact]
    public async Task UnsupportedUnavailableAndUnrecordedFieldsStayProtected()
    {
        foreach (var original in new[] { MaskedField.FromSource(null), MaskedField.Unavailable() })
        {
            var preview = new PreviewDetailTransport(new Source(original), (_, _) => throw new InvalidOperationException());
            var result = await preview.FetchAsync(Origin, Row, "exceptionDetails", "fixture", CancellationToken.None);
            Assert.Same(original, result.Value);
        }

        var masked = MaskedField.FromSource("private");
        var host = new PreviewDetailTransport(new Source(masked), (_, _) => false);
        var absent = await host.FetchAsync(Origin, Row, "exceptionDetails", "fixture", CancellationToken.None);
        var unknown = await host.FetchAsync(Origin, Row with { TypeName = "Other.Plugin" }, "messageBlock", "fixture", CancellationToken.None);
        Assert.Same(masked, absent.Value);
        Assert.Same(masked, unknown.Value);
    }

    [Fact]
    public async Task CancellationPreventsSampleLookup()
    {
        var source = new Source(MaskedField.FromSource("fixture"));
        var preview = new PreviewDetailTransport(source, (_, _) => throw new InvalidOperationException());
        await Assert.ThrowsAsync<OperationCanceledException>(() =>
            preview.FetchAsync(Origin, Row, "messageBlock", "fixture", new CancellationToken(true)));
    }
}
