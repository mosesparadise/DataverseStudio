using System.Text.Json;
using static Studio.Web.DesktopSession;

namespace Studio.Web;

// Used only under the session lifecycle lock. Never retain a display label,
// grant or credential. A hint can only annotate a current discovery result.
internal sealed class DestinationHints
{
    private readonly record struct Owner(Guid Client, Guid Tenant, Guid Subject);
    private readonly record struct Destination(Guid Organization, Uri Origin);
    internal sealed record Command(string Action, JsonElement ProfileKey = default);

    private sealed class Partition
    {
        internal readonly List<Destination> Recents = [];
        internal readonly HashSet<Destination> Favourites = [];

        internal void Drop(Destination destination)
        {
            Recents.Remove(destination);
            Favourites.Remove(destination);
        }
    }

    private readonly Dictionary<Owner, Partition> owners = [];
    private static Owner Account(DirectoryState directory) =>
        new(directory.Client, directory.Tenant, directory.Subject);

    private static Destination Target(DirectoryState directory, string key)
    {
        var sandbox = directory.Environments[key];
        return new(sandbox.OrganizationId, sandbox.Origin);
    }

    public void Forget(DirectoryState directory) => owners.Remove(Account(directory));
    public void Clear() => owners.Clear();

    public void Remove(DirectoryState directory, string key)
    {
        if (owners.TryGetValue(Account(directory), out var partition)) partition.Drop(Target(directory, key));
    }

    public void Opened(Scope scope)
    {
        var directory = scope.Directory;
        var account = Account(directory);
        if (!owners.TryGetValue(account, out var partition))
        {
            // Bound memory even when a process signs in to many different tenants.
            if (owners.Count >= 32) owners.Remove(owners.Keys.First());
            owners.Add(account, partition = new Partition());
        }
        if (directory.Discover)
        {
            var available = directory.Environments.Keys.Select(key => Target(directory, key)).ToHashSet();
            partition.Recents.RemoveAll(target => !available.Contains(target));
            partition.Favourites.RemoveWhere(target => !available.Contains(target));
        }
        if (scope.Connection == null) return;
        var selected = Target(directory, scope.Connection.Target.Profile.ProfileKey);
        partition.Recents.Remove(selected);
        partition.Recents.Insert(0, selected);
        if (partition.Recents.Count > 5) partition.Recents.RemoveAt(5);
    }

    public IResult Apply(Scope scope, Command command)
    {
        var directory = scope.Directory;
        var partition = owners[Account(directory)];
        if (command.Action != "list")
        {
            if (command.Action is not ("favourite" or "unfavourite" or "removeRecent") ||
                command.ProfileKey.ValueKind != JsonValueKind.String) throw new QueryException();
            var key = command.ProfileKey.GetString()!;
            if (!directory.Environments.ContainsKey(key)) return Error(403, "profile_denied");
            var destination = Target(directory, key);
            if (command.Action == "removeRecent") partition.Recents.Remove(destination);
            else if (command.Action == "unfavourite") partition.Favourites.Remove(destination);
            else
            {
                if (partition.Favourites.Count >= 250 && !partition.Favourites.Contains(destination))
                    return Error(400, "invalid_request");
                partition.Favourites.Add(destination);
            }
        }
        else if (command.ProfileKey.ValueKind != JsonValueKind.Undefined) throw new QueryException();

        var visible = directory.Environments.Keys.ToDictionary(key => Target(directory, key));
        return Results.Json(new
        {
            scope.Generation,
            favourites = partition.Favourites.Where(visible.ContainsKey).Select(t => visible[t]).ToArray(),
            recents = partition.Recents.Where(visible.ContainsKey).Select(t => visible[t]).ToArray()
        });
    }
}
