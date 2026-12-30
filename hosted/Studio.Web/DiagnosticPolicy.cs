using System.Text;

namespace Studio.Web;

// Conservative G1 review policy. Closed templates preserve severity and line
// structure without copying arbitrary source content. No detail delivery in G1.
internal sealed class MaskedField : IDetailField
{
    public string State { get; }
    public string? Text { get; }
    public bool Truncated { get; }

    private MaskedField(string state, string? text, bool truncated = false) =>
        (State, Text, Truncated) = (state, text, truncated);

    internal static MaskedField Unavailable() => new("unavailable", null);

    internal static MaskedField FromSource(string? input)
    {
        if (input is null) return new("absent", null);
        const int limit = 100_000;
        var output = new StringBuilder();
        var stop = Math.Min(input.Length, limit);
        for (var start = 0; start < stop;)
        {
            var line = input.AsSpan(start, stop - start);
            var end = line.IndexOfAny('\r', '\n');
            if (end >= 0) line = line[..end];
            if (!line.IsEmpty)
            {
                var marker = line.StartsWith("Error:", StringComparison.Ordinal) ? "Error: [masked]" :
                    line.StartsWith("Warning:", StringComparison.Ordinal) ? "Warning: [masked]" :
                    line.StartsWith("Info:", StringComparison.Ordinal) ? "Info: [masked]" : "[masked]";
                if (marker.Length > limit - output.Length) return new("masked", output.ToString(), true);
                output.Append(marker);
            }
            start += line.Length;
            if (start < stop)
            {
                if (output.Length == limit) return new("masked", output.ToString(), true);
                output.Append('\n');
                if (input[start++] == '\r' && start < stop && input[start] == '\n') start++;
            }
        }
        return new("masked", output.ToString(), input.Length > limit);
    }
}
