namespace Studio.Web.Tests;

// Installed only by the synthetic host. The regular adapter must first verify the
// upstream identity, selected row, field and availability. Never forward raw text.
internal sealed class PreviewDetailTransport(IDetailTransport source, Func<Uri, Guid, bool> hasException)
    : IDetailTransport
{
    private sealed class Sample(string text) : IDetailField
    {
        public string State => "synthetic";
        public string Text => text;
        public bool Truncated => false;
    }

    public async Task<DetailProjection> FetchAsync(Uri origin, TraceRow row, string field, string accessToken,
        CancellationToken token)
    {
        var result = await source.FetchAsync(origin, row, field, accessToken, token);
        token.ThrowIfCancellationRequested();
        if (result.Value.State != "masked" || row.TypeName is null) return result;

        var sample = SampleDetails.Read(row.TypeName, hasException(origin, row.TraceLogId), field);
        return sample is { Length: > 0 and <= 100_000 } ? result with { Value = new Sample(sample) } : result;
    }
}
