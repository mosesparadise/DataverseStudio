using Microsoft.Win32;
using Studio.Identity;
using System.Globalization;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;

namespace Studio.Web;

internal enum TraceAccess { Denied, Summary, Masked }

internal readonly record struct TracePermit(TraceAccess Access, DateTimeOffset End);

internal readonly record struct TracePrincipal(Guid Client, Guid Tenant, Guid Subject, Guid Organization, Guid User, Uri Origin)
{
    public override string ToString() => nameof(TracePrincipal);
}

internal static class TraceEntitlements
{
    private const string Policy = @"SOFTWARE\Policies\DataverseStudio\TraceAccess\v1";
    private const string Timestamp = "yyyy-MM-dd'T'HH:mm:ss'Z'";

    internal static TracePermit Resolve(TracePrincipal principal) =>
        OperatingSystem.IsWindows() && Environment.Is64BitProcess
            ? ResolvePermit(principal, ReadMachinePolicy, null)
            : default;

    [SupportedOSPlatform("windows")]
    private static object? ReadMachinePolicy(string name)
    {
        using var key = Registry.LocalMachine.OpenSubKey(Policy, writable: false);
        if (key == null) return null;
        var acl = key.GetAccessControl(AccessControlSections.Owner | AccessControlSections.Access);
        if (!AdministratorManaged(new RawSecurityDescriptor(acl.GetSecurityDescriptorBinaryForm(), 0)) ||
            key.GetValueKind(name) != RegistryValueKind.String) return null;
        return key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
    }

    [SupportedOSPlatform("windows")]
    internal static bool AdministratorManaged(RawSecurityDescriptor security)
    {
        static bool Trusted(SecurityIdentifier? sid) => sid is not null &&
            (sid.IsWellKnown(WellKnownSidType.LocalSystemSid) || sid.IsWellKnown(WellKnownSidType.BuiltinAdministratorsSid));

        // A missing or null DACL allows everyone. Reject unfamiliar grants as well.
        if (!Trusted(security.Owner) || !security.ControlFlags.HasFlag(ControlFlags.DiscretionaryAclPresent) ||
            security.DiscretionaryAcl is not { Count: > 0 } acl) return false;
        var administratorWrite = false;
        foreach (GenericAce rule in acl)
        {
            if (rule.AceFlags.HasFlag(AceFlags.InheritOnly) || rule.AceType == AceType.AccessDenied) continue;
            if (rule is not CommonAce { AceType: AceType.AccessAllowed } grant) return false;
            if ((grant.AccessMask & ~(int)RegistryRights.ReadKey) == 0) continue;
            if (!Trusted(grant.SecurityIdentifier)) return false;
            if ((grant.AccessMask & (int)RegistryRights.SetValue) != 0) administratorWrite = true;
        }
        return administratorWrite;
    }

    // Test seam only. Neither the backend nor the clock can be selected by a desktop request.
    internal static TraceAccess Resolve(TracePrincipal principal, Func<string, object?> read, DateTimeOffset now) =>
        ResolvePermit(principal, read, now).Access;

    internal static TracePermit ResolvePermit(TracePrincipal principal, Func<string, object?> read, DateTimeOffset? now)
    {
        var (client, tenant, subject, organization, user, origin) = principal;
        if (client == Guid.Empty || tenant == Guid.Empty || subject == Guid.Empty ||
            organization == Guid.Empty || user == Guid.Empty || origin is null)
            return default;
        try
        {
            var root = Sandbox.ParseOrigin(origin.OriginalString).AbsoluteUri;
            var binding = $"{client:D}|{tenant:D}|{subject:D}|{organization:D}|{user:D}|{root}";
            var name = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(binding)));
            if (read(name) is not string { Length: <= 128 } value) return default;
            var fields = value.Split('|');
            if (fields.Length != 4 || fields[3] != name ||
                !Utc(fields[1], out var start) || !Utc(fields[2], out var end) ||
                end <= start || end - start > TimeSpan.FromHours(1))
                return default;
            var time = now ?? DateTimeOffset.UtcNow;
            if (time < start || time >= end) return default;
            return fields[0] switch
            {
                "summary" => new(TraceAccess.Summary, end),
                "masked" => new(TraceAccess.Masked, end),
                _ => default
            };
        }
        catch (Exception)
        {
            // Missing values, inaccessible ACLs and registry errors all deny without leaking diagnostics.
            return default;
        }
    }

    private static bool Utc(string text, out DateTimeOffset time) =>
        DateTimeOffset.TryParseExact(text, Timestamp, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out time) &&
        text.Length == 20;
}
