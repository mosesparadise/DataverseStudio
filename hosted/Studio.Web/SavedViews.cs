using System.Text.Json;

namespace Studio.Web;

// Process-local by design. The verified owner, never a client-provided ID, selects
// a partition. Session rotation does not transfer ownership. Restart discards it.
internal sealed class SavedViews : IDisposable
{
    internal readonly record struct Owner(Guid Tenant, Guid Organization, string Profile, Guid Operator, Guid User);
    internal sealed record Command(string Action, string? Id = null, string? Name = null, JsonElement Query = default)
    {
        public override string ToString() => nameof(Command);
    }
    private sealed record View(string Id, string Name, JsonElement Query, DateTimeOffset Expires)
    {
        public override string ToString() => nameof(View);
    }

    private readonly Lock sync = new();
    private readonly Dictionary<Owner, List<View>> partitions = [];
    private readonly TimeProvider clock;
    private readonly ITimer cleanup;

    public SavedViews(TimeProvider? time = null)
    {
        clock = time ?? TimeProvider.System;
        var interval = TimeSpan.FromMinutes(1);
        cleanup = clock.CreateTimer(_ => Purge(), null, interval, interval);
    }

    private void Purge()
    {
        lock (sync)
        {
            var now = clock.GetUtcNow();
            foreach (var (owner, views) in partitions)
            {
                views.RemoveAll(v => now >= v.Expires);
                if (views.Count == 0) partitions.Remove(owner);
            }
        }
    }

    public void Dispose()
    {
        cleanup.Dispose();
        lock (sync) partitions.Clear();
    }

    internal IResult Apply(Owner owner, Command command, Func<string> newId, Func<int, string, IResult> fault,
        CancellationToken lifetime)
    {
        lock (sync)
        {
            if (lifetime.IsCancellationRequested) return fault(409, "stale_generation");
            var now = clock.GetUtcNow();
            var views = partitions.GetValueOrDefault(owner) ?? [];
            views.RemoveAll(v => now >= v.Expires);
            int index = views.FindIndex(v => v.Id == command.Id);
            if (command.Id is not null && index < 0) return fault(404, "view_unavailable");
            if (command.Name is not null && views.Any(v => v.Id != command.Id &&
                string.Equals(v.Name, command.Name, StringComparison.OrdinalIgnoreCase)))
                return fault(409, "view_conflict");
            switch (command.Action)
            {
                case "open":
                    return Results.Json(new { query = views[index].Query });
                case "save":
                    if (views.Count >= 20) return fault(409, "view_conflict");
                    views.Add(new View(newId(), command.Name!, command.Query, now.AddHours(24)));
                    partitions[owner] = views;
                    break;
                case "rename":
                    views[index] = views[index] with { Name = command.Name! };
                    break;
                case "delete":
                    views.RemoveAt(index);
                    if (views.Count == 0) partitions.Remove(owner);
                    break;
                case "list":
                    break;
                default:
                    throw new InvalidOperationException();
            }
            return Results.Json(new { views = views.Select(v => new { v.Id, v.Name }).ToArray() });
        }
    }
}

public static partial class StudioHost
{
    private static async Task<IResult> ManageViews(HttpContext ctx, Deployment deployment)
    {
        var user = await OperatorFor(ctx, deployment);
        if (user is null) return Fault(401, "authentication_required");
        if (CheckPost(ctx.Request, deployment, user) is { } invalid) return invalid;
        if (!deployment.EnableTraceReads || !deployment.EnableSavedViews || user.State.Active is not { } active)
            return Fault(403, "capability_denied");
        if (!Permissions(user, deployment).Investigate) return RevokeAccess(ctx, user);

        SavedViews.Command command;
        try { command = await ReadViewCommand(ctx.Request); }
        catch (QueryException error) { return Fault(400, error.Code); }
        catch (Exception error) when (error is JsonException or InvalidOperationException or ArgumentException)
        {
            return Fault(400, "invalid_request");
        }

        // No cached names or criteria are disclosed without a fresh privilege check.
        if (!active.CanProbe(DateTimeOffset.UtcNow)) return Fault(503, "service_unavailable");
        if (await RecheckAccess(ctx, deployment, user, active) is { } denied) return denied;
        ctx.RequestAborted.ThrowIfCancellationRequested();
        var owner = new SavedViews.Owner(active.Target.TenantId, active.Organization.OrganizationId,
            active.Target.Profile.ProfileKey, user.Id, active.Organization.UserId);
        return ctx.RequestServices.GetRequiredService<SavedViews>().Apply(owner, command,
            NewHandle, (status, code) => Fault(status, code), user.State.Lifetime.Token);
    }

    private static async Task<SavedViews.Command> ReadViewCommand(HttpRequest request)
    {
        const int limit = 8192;
        if (!request.HasJsonContentType() || request.ContentLength > limit) throw new QueryException();
        var bytes = new byte[limit + 1];
        int length = await request.Body.ReadAtLeastAsync(bytes, bytes.Length, false, request.HttpContext.RequestAborted);
        if (length > limit) throw new QueryException();
        using var document = JsonDocument.Parse(bytes.AsMemory(0, length),
            new JsonDocumentOptions { MaxDepth = 3, AllowDuplicateProperties = false });
        var body = document.RootElement;
        string Read(string key) => body.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()! : throw new QueryException();
        string Name()
        {
            var text = Read("name");
            var trimmed = text.Trim();
            if (trimmed.Length == 0 || text.EnumerateRunes().Count() > 60 || text.Any(char.IsControl)) throw new QueryException();
            return trimmed;
        }
        string Id()
        {
            var id = Read("id");
            return OpaqueHandle().IsMatch(id) ? id : throw new QueryException();
        }

        var action = Read("action");
        return (action, body.EnumerateObject().Count()) switch
        {
            ("list", 1) => new(action),
            ("open" or "delete", 2) => new(action, Id()),
            ("rename", 3) => new(action, Id(), Name()),
            ("save", 3) when body.TryGetProperty("query", out var query) =>
                new(action, Name: Name(), Query: ValidateTemplate(query)),
            _ => throw new QueryException()
        };
    }

    private static JsonElement ValidateTemplate(JsonElement query)
    {
        // The ordinary typed search parser is the single predicate allowlist.
        // Validate a relative template as a bounded query, but retain only its
        // relative minutes. Reopening will materialize a fresh UTC interval.
        if (query.TryGetProperty("minutes", out var minutes))
        {
            if (!query.TryGetProperty("kind", out var kind) || kind.GetString() != "createdOn" ||
                !minutes.TryGetInt32(out var count) || count is not (15 or 60 or 360 or 1440) ||
                query.EnumerateObject().Any(p => p.Name is not ("kind" or "minutes" or "predicates")))
                throw new QueryException();
            if (query.TryGetProperty("predicates", out var predicates))
            {
                var sample = new
                {
                    kind = "createdOn",
                    from = DateTime.UnixEpoch,
                    to = DateTime.UnixEpoch.AddMinutes(count),
                    predicates
                };
                TraceQuery.Parse("/api/v1/searches", JsonSerializer.SerializeToUtf8Bytes(sample));
            }
        }
        else TraceQuery.Parse("/api/v1/searches", JsonSerializer.SerializeToUtf8Bytes(query));
        return query.Clone();
    }
}
