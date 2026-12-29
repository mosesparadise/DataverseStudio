using System.Net;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    [Theory]
    [InlineData(false, null)]
    [InlineData(true, "analytics")]
    public async Task T24_H15_report_feature_depends_on_read_access(bool reads, string? expected)
    {
        using var identity = new SyntheticServices(Alice);
        await using var deployment = identity.Deployment();
        deployment.Settings["Studio:EnableTraceReads"] = reads.ToString();
        deployment.Settings["Studio:EnableAnalytics"] = "true";
        using var browser = await Connected(await deployment.Start(), identity, Alice, true);
        using var session = await browser.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
        Assert.Equal(expected, session.Headers.TryGetValues("X-Studio-Features", out var values)
            ? Assert.Single(values) : null);
    }

    [Theory]
    [InlineData(false, true, null)]
    [InlineData(true, false, null)]
    [InlineData(true, true, "bookmarks")]
    public async Task T23_H14_bookmarks_require_trace_reads_and_do_not_enable_links_or_views(
        bool reads, bool bookmarks, string? expected)
    {
        using var identity = new SyntheticServices(Alice);
        await using var deployment = identity.Deployment();
        deployment.Settings["Studio:EnableTraceReads"] = reads.ToString();
        deployment.Settings["Studio:EnableBookmarks"] = bookmarks.ToString();
        using var browser = await Connected(await deployment.Start(), identity, Alice, true);
        using var session = await browser.GetAsync(Session);
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
        Assert.Equal(expected, session.Headers.TryGetValues("X-Studio-Features", out var values)
            ? Assert.Single(values) : null);
    }
}
