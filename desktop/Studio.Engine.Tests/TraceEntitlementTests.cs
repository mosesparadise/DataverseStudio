using Studio.Web;
using Xunit;
using System.Security.AccessControl;
using System.Security.Principal;

namespace Studio.Engine.Tests;

public sealed class TraceEntitlementTests
{
    private static readonly TracePrincipal Principal = new(
        Guid.Parse("11111111-1111-1111-1111-111111111111"),
        Guid.Parse("22222222-2222-2222-2222-222222222222"),
        Guid.Parse("33333333-3333-3333-3333-333333333333"),
        Guid.Parse("44444444-4444-4444-4444-444444444444"),
        Guid.Parse("55555555-5555-5555-5555-555555555555"),
        new Uri("https://sales.crm4.dynamics.com"));
    // Independently calculated from the documented, canonical binding.
    private const string Name = "02AB5BEFC2CA3C4B89DB33B34FA1D1E56707B2D56E93876C664682D9E7988845";
    private const string Window = "2027-01-02T10:00:00Z|2027-01-02T11:00:00Z";
    private const string Grant = $"masked|{Window}|{Name}";
    private static readonly DateTimeOffset Start = new(2027, 1, 2, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Recognizes_only_the_bound_role_during_the_half_open_window_and_rereads_on_revocation()
    {
        string? value = Grant;
        TraceAccess Check(DateTimeOffset time) =>
            TraceEntitlements.Resolve(Principal, key => key == Name ? value : null, time);
        Assert.Equal(TraceAccess.Denied, Check(Start.AddTicks(-1)));
        Assert.Equal(TraceAccess.Masked, Check(Start));
        Assert.Equal(TraceAccess.Masked, Check(Start.AddHours(1).AddTicks(-1)));
        Assert.Equal(TraceAccess.Denied, Check(Start.AddHours(1)));
        value = $"summary|{Window}|{Name}";
        Assert.Equal(TraceAccess.Summary, Check(Start));
        value = null;
        Assert.Equal(TraceAccess.Denied, Check(Start));
    }

    [Fact]
    public void Permit_preserves_the_absolute_UTC_deadline_even_if_an_active_grant_is_shortened()
    {
        var now = Start.AddMinutes(15).ToOffset(TimeSpan.FromHours(5));
        var grant = TraceEntitlements.ResolvePermit(Principal, _ => Grant, now);
        Assert.Equal(new TracePermit(TraceAccess.Masked, Start.AddHours(1)), grant);
        Assert.Equal(TimeSpan.Zero, grant.End.Offset);
        var reduced = Grant.Replace("masked", "summary").Replace("11:00:00", "10:30:00");
        var updated = TraceEntitlements.ResolvePermit(Principal, _ => reduced, now);
        Assert.Equal(new TracePermit(TraceAccess.Summary, Start.AddMinutes(30)), updated);
        Assert.Equal(default, TraceEntitlements.ResolvePermit(Principal, _ => reduced, updated.End));
        Assert.Equal(default, TraceEntitlements.ResolvePermit(Principal, _ => null, now));
    }

    [Fact]
    public void Origin_is_canonical_but_no_part_of_the_verified_binding_is_optional_or_interchangeable()
    {
        var normalized = Principal with { Origin = new("https://SALES.crm4.dynamics.com/") };
        Assert.Equal(TraceAccess.Masked, TraceEntitlements.Resolve(normalized, key => key == Name ? Grant : null, Start));
        TracePrincipal[] changed =
        [
            Principal with { Client = Guid.NewGuid() }, Principal with { Tenant = Guid.NewGuid() },
            Principal with { Subject = Guid.NewGuid() }, Principal with { Organization = Guid.NewGuid() },
            Principal with { User = Guid.NewGuid() }, Principal with { Origin = new("https://service.crm4.dynamics.com/") }
        ];
        foreach (var other in changed)
        {
            string? lookup = null;
            // Even a value mistakenly copied to the other principal's key must fail.
            Assert.Equal(TraceAccess.Denied, TraceEntitlements.Resolve(other, key => { lookup = key; return Grant; }, Start));
            Assert.NotNull(lookup);
            Assert.NotEqual(Name, lookup);
        }
    }

    [Fact]
    public void Invalid_identity_or_untrusted_destination_never_reaches_policy_storage()
    {
        TracePrincipal[] invalid =
        [
            default, Principal with { Client = Guid.Empty }, Principal with { Tenant = Guid.Empty },
            Principal with { Subject = Guid.Empty }, Principal with { Organization = Guid.Empty },
            Principal with { User = Guid.Empty }, Principal with { Origin = null! },
            Principal with { Origin = new("http://sales.crm4.dynamics.com") },
            Principal with { Origin = new("https://sales.crm4.dynamics.com:443/") },
            Principal with { Origin = new("https://sales.crm4.dynamics.com/a/..") },
            Principal with { Origin = new("https://globaldisco.crm.dynamics.com/") }
        ];
        foreach (var item in invalid)
        {
            var read = false;
            Assert.Equal(TraceAccess.Denied, TraceEntitlements.Resolve(item, _ => { read = true; return Grant; }, Start));
            Assert.False(read);
        }
    }

    [Fact]
    public void Rejects_missing_non_string_ambiguous_or_overlong_grants_and_unknown_roles()
    {
        object?[] invalid =
        [
            null, "", new[] { Grant }, 1, "masked", $"Masked|{Window}|{Name}", $"raw|{Window}|{Name}",
            $"reader|{Window}|{Name}", $"2|{Window}|{Name}", $"masked|{Window}", Grant + "|summary",
            Grant + "\0", Grant + "\n", " " + Grant, Grant + Grant, Grant[..^1] + "0",
            Grant.Replace("11:00:00", "11:00:01"), Grant.Replace("11:00:00", "10:00:00"),
            Grant.Replace("11:00:00", "09:00:00"), Grant.Replace("Z", "+00:00"),
            Grant.Replace("Z", ".0Z"), Grant.Replace("Z", "Z\0"), Grant.Replace("10:00:00Z", "10:00:00")
        ];
        foreach (var data in invalid)
            Assert.Equal(TraceAccess.Denied, TraceEntitlements.Resolve(Principal, _ => data, Start));
    }

    private sealed class WindowsFactAttribute : FactAttribute
    {
        public WindowsFactAttribute()
        {
            if (!OperatingSystem.IsWindows()) Skip = "Requires Windows security descriptors.";
        }
    }

    [WindowsFact]
    public void Windows_policy_requires_administrative_ownership_and_no_delegated_writers()
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException();
        var admins = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);
        var system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        var users = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null);
        // In-memory security descriptors only. No registry key is opened or changed.
        Assert.False(TraceEntitlements.AdministratorManaged(
            new RawSecurityDescriptor(ControlFlags.DiscretionaryAclPresent, admins, null, null, null)));
        Assert.False(TraceEntitlements.AdministratorManaged(
            new RawSecurityDescriptor(ControlFlags.None, admins, null, null, null)));
        var acl = new RegistrySecurity();
        acl.SetOwner(admins);
        acl.AddAccessRule(new RegistryAccessRule(admins, RegistryRights.FullControl, AccessControlType.Allow));
        acl.AddAccessRule(new RegistryAccessRule(system, RegistryRights.FullControl, AccessControlType.Allow));
        acl.AddAccessRule(new RegistryAccessRule(users, RegistryRights.ReadKey, AccessControlType.Allow));
        Assert.True(TraceEntitlements.AdministratorManaged(new RawSecurityDescriptor(acl.GetSecurityDescriptorBinaryForm(), 0)));
        acl.SetOwner(users);
        Assert.False(TraceEntitlements.AdministratorManaged(new RawSecurityDescriptor(acl.GetSecurityDescriptorBinaryForm(), 0)));
        acl.SetOwner(system);
        Assert.True(TraceEntitlements.AdministratorManaged(new RawSecurityDescriptor(acl.GetSecurityDescriptorBinaryForm(), 0)));
        acl.AddAccessRule(new RegistryAccessRule(users, RegistryRights.SetValue, AccessControlType.Allow));
        Assert.False(TraceEntitlements.AdministratorManaged(new RawSecurityDescriptor(acl.GetSecurityDescriptorBinaryForm(), 0)));
    }

    [Fact]
    public void Unavailable_or_unreadable_policy_is_denied_without_propagating_backend_diagnostics()
    {
        Assert.Equal(TraceAccess.Denied, TraceEntitlements.Resolve(Principal, _ => throw new IOException("fixture"), Start));
        Assert.Equal(TraceAccess.Denied, TraceEntitlements.Resolve(Principal, _ => throw new UnauthorizedAccessException(), Start));
        if (!OperatingSystem.IsWindows()) Assert.Equal(default, TraceEntitlements.Resolve(Principal));
    }
}
