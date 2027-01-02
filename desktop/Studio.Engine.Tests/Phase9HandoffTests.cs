using Studio.Web;
using Xunit;

namespace Studio.Engine.Tests;

public sealed partial class SessionTests
{
    [Fact]
    public async Task Shared_identifiers_recheck_recipient_and_never_transfer_read_handles()
    {
        var link = new { profileKey = Key(Target), organizationId = Org, traceLogId = Id, correlationId = Correlation };
        await Send("start", SignIn, 204);
        await Send("session");
        await Pick(Target);
        var shared = await Send("resolve", link);
        var sender = shared.GetProperty("readRef").GetString();
        var first = await Send("investigations", new { searchRef = sender, hitId = Id });
        await Send("disconnect", expected: 204);

        login.Subject = Guid.NewGuid();
        wire.UserId = Guid.NewGuid();
        role = _ => TraceAccess.Summary;
        await Send("start", SignIn, 204);
        await Send("session");
        await Pick(Target);
        await Send("investigations", new { searchRef = sender, hitId = Id }, 409);
        var boundary = wire.Reads.Count;
        var received = await Send("resolve", link);
        var searchRef = received.GetProperty("readRef").GetString();
        Assert.NotEqual(sender, searchRef);
        Assert.NotEqual(shared.GetProperty("generation").GetString(), received.GetProperty("generation").GetString());
        var detail = await Send("investigations", new { searchRef, hitId = Id });
        var summary = Assert.Single(detail.GetProperty("rows").EnumerateArray());
        Assert.Equal(Id, summary.GetProperty("traceLogId").GetGuid());
        Assert.Equal(Correlation, summary.GetProperty("correlationId").GetGuid());
        Assert.Contains(wire.Reads.Skip(boundary), url => url.Contains(Id.ToString()));
        Assert.DoesNotContain(wire.Reads.Skip(boundary), url => url.Contains("messageblock"));
        boundary = wire.Reads.Count;
        foreach (var investigation in new[] { first, detail })
            await Send("details", new { investigationRef = investigation.GetProperty("readRef"),
                traceLogId = Id, field = "messageBlock" }, 403);
        Assert.Equal(boundary, wire.Reads.Count);
        await Send("disconnect", expected: 204);

        login.Subject = Guid.NewGuid();
        wire.UserId = Guid.NewGuid();
        role = _ => TraceAccess.Denied;
        await Send("start", SignIn, 204);
        await Send("session");
        await Send("connections", new { link.profileKey }, 403);
        await Send("session");
        boundary = wire.Reads.Count;
        var denied = await Send("resolve", link, 403);
        Assert.False(denied.TryGetProperty("rows", out _));
        Assert.Equal(boundary, wire.Reads.Count);
    }
}
