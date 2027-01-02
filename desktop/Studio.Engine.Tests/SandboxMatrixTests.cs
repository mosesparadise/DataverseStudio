using System.Globalization;
using System.Text.Json;
using Studio.Web;
using Xunit;

namespace Studio.Engine.Tests;

public sealed class SandboxMatrixTests
{
    internal static JsonElement Matrix => JsonSerializer.Deserialize<JsonElement>(
        File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "sandboxes.json")),
        new JsonSerializerOptions { AllowDuplicateProperties = false });

    [Fact]
    public void Only_synthetic_roles_and_aliases_can_enter_the_public_matrix()
    {
        var matrix = Matrix;
        Assert.Equal("synthetic", matrix.GetProperty("scope").GetString());
        Assert.Equal(["correlation", "environments", "hit", "missing", "roles", "scope"],
            matrix.EnumerateObject().Select(p => p.Name).Order());
        Assert.Equal(["sales-uat", "service-qa"],
            matrix.GetProperty("environments").EnumerateObject().Select(p => p.Name).Order());
        var roles = matrix.GetProperty("roles").EnumerateObject().OrderBy(p => p.Name);
        Assert.Equal([("denied", false, false), ("reader", true, true), ("summary", true, false)],
            roles.Select(p => (p.Name, p.Value.GetProperty("summary").GetBoolean(), p.Value.GetProperty("masked").GetBoolean())));
        Assert.Throws<QueryException>(() => new Sample("production"));
    }

    [Theory]
    [InlineData("sales-uat")]
    [InlineData("service-qa")]
    public async Task Reused_identifiers_resolve_to_independent_operations_and_known_failures(string alias)
    {
        var matrix = Matrix;
        var scenario = matrix.GetProperty("environments").GetProperty(alias);
        var sample = new Sample(alias);
        TracePlan Exact(string key) => TracePlan.Search(new TraceQuery.ById("traceLogId", matrix.GetProperty(key).GetGuid()));
        var empty = await sample.Fetch(Exact("missing"), null, false, default);
        Assert.Empty(empty.Rows);
        Assert.Null(empty.Next);
        var hit = Assert.Single((await sample.Fetch(Exact("hit"), null, false, default)).Rows);
        Assert.Equal(matrix.GetProperty("correlation").GetGuid(), hit.CorrelationId);
        var plan = TracePlan.Expand(hit);
        var batch = await sample.Fetch(plan, null, false, default);
        var exceptions = await sample.Fetch(plan, null, true, default);
        Assert.Null(batch.Next);
        Assert.Null(exceptions.Next);
        var expected = scenario.GetProperty("steps");
        var rows = batch.Rows.OrderBy(r => r.ExecutionStart, StringComparer.Ordinal).ToArray();
        Assert.Equal(expected.GetArrayLength(), rows.Length);
        Assert.Equal(hit.TraceLogId, rows[^1].TraceLogId);
        var requests = new List<Guid>();
        for (int i = 0; i < rows.Length; i++)
        {
            var step = expected[i];
            var row = rows[i];
            Assert.Equal(hit.CorrelationId, row.CorrelationId);
            var request = Assert.IsType<Guid>(row.RequestId);
            if (!requests.Contains(request)) requests.Add(request);
            Assert.Equal(step[0].GetString(), row.TypeName);
            Assert.Equal(step[1].GetString(), row.Message);
            Assert.Equal(step[2].GetInt32(), row.Depth);
            Assert.Equal(step[3].GetInt32(), requests.IndexOf(request) + 1);
            Assert.Equal(step[4].GetBoolean(), exceptions.ExceptionIds.Contains(row.TraceLogId));
        }
        Assert.Equal(expected.EnumerateArray().Count(step => step[4].GetBoolean()), exceptions.ExceptionIds.Length);
        static DateTimeOffset Start(TraceRow row) => DateTimeOffset.Parse(row.ExecutionStart!, CultureInfo.InvariantCulture);
        var finish = rows.Max(row => Start(row).AddMilliseconds(row.ExecutionDurationMs!.Value));
        Assert.Equal(scenario.GetProperty("spanMs").GetInt32(), (finish - Start(rows[0])).TotalMilliseconds);
    }
}
