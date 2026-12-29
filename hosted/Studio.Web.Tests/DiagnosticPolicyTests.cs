using System.Text.Json;
using Xunit;

namespace Studio.Web.Tests;

public class DiagnosticPolicyTests
{
    [Theory]
    [InlineData("", "")]
    [InlineData("secret-value", "[masked]")]
    [InlineData("Info: reader@example.test\r\nWarning: Bearer token", "Info: [masked]\nWarning: [masked]")]
    [InlineData("Error: <a href='https://example.test'>x</a>\n\ntrace", "Error: [masked]\n\n[masked]")]
    [InlineData("33333333-3333-4333-8333-333333333333\r\n", "[masked]\n")]
    [InlineData("Stack frame\rPassword=synthetic\u2028next", "[masked]\n[masked]")]
    public void Closed_severity_templates_never_copy_the_input(string source, string masked)
    {
        var result = MaskedField.FromSource(source);
        Assert.Equal("masked", result.State);
        Assert.Equal(masked, result.Text);
        Assert.False(result.Truncated);
        Assert.DoesNotContain("synthetic", JsonSerializer.Serialize(result, JsonSerializerOptions.Web));
    }

    [Fact]
    public void Missing_unavailable_and_empty_are_distinct()
    {
        Assert.Equal("absent", MaskedField.FromSource(null).State);
        Assert.Null(MaskedField.FromSource(null).Text);
        Assert.Equal("unavailable", MaskedField.Unavailable().State);
        Assert.Null(MaskedField.Unavailable().Text);
        Assert.Equal("", MaskedField.FromSource("").Text);
    }

    [Fact]
    public void Source_and_expanded_output_are_bounded()
    {
        foreach (var input in new[] { new string('a', 100_001), string.Concat(Enumerable.Repeat("x\n", 40_000)) })
        {
            var result = MaskedField.FromSource(input);
            Assert.True(result.Truncated);
            Assert.InRange(result.Text!.Length, 1, 100_000);
            Assert.DoesNotContain("x", result.Text);
        }
    }
}
