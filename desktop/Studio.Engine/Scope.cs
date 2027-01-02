using Studio.Catalog;
using Studio.Identity;

namespace Studio.Web;

internal sealed record DirectoryState(Guid Tenant, Guid Client, IDesktopIdentity? Identity, bool Discover,
    Dictionary<string, Sandbox> Environments)
{
    // Keep the discovered subject independent of the identity adapter's mutable selection.
    public Guid Subject { get; } = Identity?.Current?.ObjectId ?? Guid.Empty;
    public bool Offline => Identity is null;
    public Profile Display(string alias) => new(alias, Environments[alias].Name,
        Offline ? "Sample workspace" : Environments[alias].Origin.Host, "Sandbox");

    public static DirectoryState Samples() => new(Guid.Empty, Guid.Empty, null, false, new()
    {
        ["sales-uat"] = new("Sales UAT", new Uri("https://sales.invalid"), Guid.Parse("33333333-3333-4333-8333-333333333333")),
        ["service-qa"] = new("Service QA", new Uri("https://service.invalid"), Guid.Parse("44444444-4444-4444-8444-444444444444"))
    });

    public static DirectoryState Live(Guid tenant, Guid client, IDesktopIdentity identity, bool discover,
        IEnumerable<Sandbox> options)
    {
        if (identity.Current?.ObjectId is not Guid subject || subject == Guid.Empty ||
            tenant == Guid.Empty || identity.CurrentTenantId != tenant || client == Guid.Empty)
            throw new IdentityFailure("authentication_required");
        var environments = new Dictionary<string, Sandbox>();
        var origins = new HashSet<Uri>();
        foreach (var option in options)
        {
            var approved = Sandbox.Manual(option.Name, option.Origin.OriginalString, option.OrganizationId);
            if (environments.Count == 250 || !origins.Add(approved.Origin) ||
                !environments.TryAdd("org-" + approved.OrganizationId.ToString("N"), approved))
                throw new IdentityFailure("discovery_failed");
        }
        if (environments.Count == 0) throw new IdentityFailure("no_sandboxes");
        return new(tenant, client, identity, discover, environments);
    }
}

internal sealed class Scope(DirectoryState directory, ActiveConnection? connection, DateTimeOffset limit)
{
    public DirectoryState Directory => directory;
    public ActiveConnection? Connection => connection;
    public string Generation { get; } = Program.RandomId();
    public string Csrf { get; } = Program.RandomId();
    public CancellationTokenSource Lifetime { get; } = new();
    public DateTimeOffset End { get; } = connection != null && connection.GrantExpiry < limit ? connection.GrantExpiry : limit;
    public string Operator => connection?.Label ?? directory.Identity?.Current?.Label ?? "Sample user";

    public IResult Snapshot(HttpResponse response)
    {
        response.Headers["X-CSRF-Token"] = Csrf;
        response.Headers["X-Studio-Features"] = "views,links,bookmarks,analytics" + (Directory.Offline ? ",samples" : "");
        return Results.Json(new
        {
            operatorLabel = Operator, profiles = Directory.Environments.Keys.Select(Directory.Display),
            Generation, expiresAt = End.UtcDateTime,
            activeScope = connection is null ? null : new
            {
                profileKey = connection.Target.Profile.ProfileKey,
                connection.Verified.OrganizationId, accountLabel = Operator, connection.Verified.LoggingSetting,
                settingObservedAt = connection.Verified.SettingObservedAt?.UtcDateTime, captureCoverage = "unknown"
            },
            capabilities = new
            {
                investigate = connection != null, inspectMaskedText = connection?.Masked == true,
                revealOriginal = false, readRegistration = false, exportDiagnostics = false
            }
        });
    }
}
