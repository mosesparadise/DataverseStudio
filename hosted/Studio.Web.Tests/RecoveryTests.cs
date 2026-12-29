using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Studio.Web.Tests.TestDeployment;

namespace Studio.Web.Tests;

public partial class ConnectionTests
{
    [Fact]
    public void T19_H11_stopping_closes_registration_and_cancels_every_generation_even_if_a_callback_fails()
    {
        using var registry = new OperatorSessions();
        var expiry = DateTimeOffset.UtcNow.AddMinutes(5);
        var first = new SessionState();
        var second = new SessionState();
        registry.Register("first", expiry, first);
        registry.Register("second", expiry, second);
        using var broken = first.Lifetime.Token.Register(() => throw new InvalidOperationException(DiagnosticMarker));
        registry.Stop();
        registry.Stop();
        Assert.True(first.Lifetime.IsCancellationRequested);
        Assert.True(second.Lifetime.IsCancellationRequested);
        Assert.Null(registry.Get("first"));
        Assert.Null(registry.Get("second"));
        Assert.Throws<InvalidOperationException>(() => registry.Register("late", expiry));
    }

    private sealed record InterruptedRead(Dictionary<string, string[]> Headers, string Search, string Read, string Cursor)
    {
        public async Task AssertRejected(WebApplication host)
        {
            using var previous = Client(host);
            foreach (var (key, values) in Headers) previous.DefaultRequestHeaders.Add(key, values);
            using var session = await previous.GetAsync(Session);
            await RequireFault(session, 401, "authentication_required");
            await RejectRead(previous, Pages, new { cursor = Cursor }, 401, "authentication_required");
            await RejectRead(previous, Details, Inspect(Read, Stock()[0].TraceLogId), 401, "authentication_required");
        }
    }

    private static async Task<InterruptedRead> StopDuringInspection()
    {
        var entered = new TaskCompletionSource<CancellationToken>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var source = new DetailSource(async (_, token) =>
        {
            entered.SetResult(token);
            await release.Task; // A late upstream response ignores cancellation.
            return new DetailProjection(MaskedField.FromSource(DiagnosticMarker), null, null);
        });
        using var upstream = new SyntheticServices(Alice);
        await using var deployment = DetailHost(upstream, source);
        var host = await deployment.Start();
        var logs = Observe(host);
        using var browser = await Connected(host, upstream, Alice, true);
        var (search, read, cursor) = await Inspectable(browser);
        var previous = new InterruptedRead(browser.DefaultRequestHeaders.ToDictionary(h => h.Key, h => h.Value.ToArray()),
            search, read, cursor);
        var sessions = host.Services.GetRequiredService<OperatorSessions>();
        var generation = browser.DefaultRequestHeaders.GetValues("X-Studio-Generation").Single();
        var state = Assert.IsType<SessionState>(sessions.Get(generation));
        var pending = browser.PostAsJsonAsync(Details, Inspect(read, Stock()[0].TraceLogId));
        try
        {
            var token = await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
            host.Lifetime.StopApplication();
            Assert.True(token.IsCancellationRequested);
            Assert.True(state.Lifetime.IsCancellationRequested);
            Assert.Null(sessions.Get(generation));
        }
        finally { release.TrySetResult(); }
        using var rejected = await pending.WaitAsync(TimeSpan.FromSeconds(10));
        await RequireFault(rejected, 409, "stale_generation");
        await host.StopAsync();
        AssertSafe(logs);
        return previous;
    }

    private static async Task DeniedProfile(WebApplication host, string account, string profileKey)
    {
        using var client = Client(host, Ticket(host, account));
        using var post = Post(Connections, Generation, Csrf);
        post.Content = JsonContent.Create(new { profileKey });
        using var denied = await client.SendAsync(post);
        await RequireFault(denied, 403, "profile_denied");
    }

    [Fact]
    public async Task T19_H11_emergency_stop_then_cold_restart_and_restore_never_resume_a_previous_read()
    {
        var previous = await StopDuringInspection();
        var hitId = Stock()[0].TraceLogId;
        using (var upstream = new SyntheticServices(Alice))
        await using (var disabled = upstream.Deployment())
        {
            // Load the production settings and catalog through a fresh host with the affected profile removed.
            disabled.Settings["Studio:EnableTraceReads"] = "false";
            var catalog = JsonNode.Parse(await File.ReadAllTextAsync(disabled.Settings["Studio:CatalogFile"]!))!;
            catalog["profiles"]!.AsArray().RemoveAt(0);
            var file = Path.ChangeExtension(disabled.CertificatePath, ".json");
            await File.WriteAllTextAsync(file, catalog.ToJsonString());
            disabled.Settings["Studio:CatalogFile"] = file;
            var host = await disabled.Start();
            await previous.AssertRejected(host);
            await DeniedProfile(host, Alice, Sales);
            Assert.Equal(0, upstream.Reads);

            using var unaffected = await Connected(host, upstream, Alice, false, Service);
            using var session = await unaffected.GetAsync(Session);
            Assert.Equal("disabled", Assert.Single(session.Headers.GetValues("X-Studio-Trace-Reads")));
            await RejectRead(unaffected, Searches, new { kind = "traceLogId", id = hitId }, 503, "service_unavailable");
            await host.StopAsync();
        }

        // Restore the previous configuration with a new key ring and empty session and read stores.
        using var restored = new SyntheticServices(Alice);
        var source = new DetailSource((_, _) => throw new InvalidOperationException());
        await using var deployment = DetailHost(restored, source);
        var rollback = await deployment.Start();
        await previous.AssertRejected(rollback);
        await DeniedProfile(rollback, Bob, Service);
        Assert.Equal(0, restored.Reads);
        using var fresh = await Connected(rollback, restored, Alice, true);
        await RejectRead(fresh, Investigations, new { searchRef = previous.Search, hitId }, 409, "stale_read");
        await RejectRead(fresh, Pages, new { cursor = previous.Cursor }, 410, "cursor_expired");
        await RejectRead(fresh, Details, Inspect(previous.Read, hitId), 409, "stale_read");
        Assert.Empty(source.Calls);
        var (search, read, cursor) = await Inspectable(fresh);
        Assert.NotEqual(previous.Search, search);
        Assert.NotEqual(previous.Read, read);
        Assert.NotEqual(previous.Cursor, cursor);
    }
}
