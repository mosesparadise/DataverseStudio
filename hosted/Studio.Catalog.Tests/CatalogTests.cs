using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Xunit;

namespace Studio.Catalog.Tests;

public class CatalogTests
{
    private const string Tenant = "11111111-1111-4111-8111-111111111111";
    private const string Client = "22222222-2222-4222-8222-222222222222";
    private const string Alice = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    private const string Bob = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    private const string First = "https://salesuat.crm4.dynamics.com";
    private const string Second = "https://serviceqa.crm.dynamics.com";
    private static readonly string[] Allowed = [First, Second];
    private static readonly string Config = File.ReadAllText(
        Path.Combine(AppContext.BaseDirectory, "catalog.fixture.json"));

    private static ClaimsPrincipal User(string oid = Alice, string tid = Tenant, string? scheme = "test")
        => new(new ClaimsIdentity([new Claim("tid", tid), new Claim("oid", oid)], scheme));

    private static bool Ready(Guid tenant, Guid client, string reference) =>
        tenant == Guid.Parse(Tenant) && client == Guid.Parse(Client) && reference == "pilot-certificate";

    private static ProfileCatalog Load() => ProfileCatalog.Load(Config, Allowed, Ready);

    private static void Reject(Action<JsonObject> change)
    {
        var document = JsonNode.Parse(Config)!.AsObject();
        change(document["profiles"]![0]!.AsObject());
        var error = Assert.Throws<CatalogConfigurationException>(
            () => ProfileCatalog.Load(document.ToJsonString(), Allowed, Ready));
        Assert.DoesNotContain("salesuat", error.ToString());
        Assert.DoesNotContain("sensitive-value", error.ToString());
    }

    [Fact]
    public void Operator_only_sees_authorized_profiles_and_selection_rechecks_access()
    {
        var catalog = Load();
        Assert.Equal(["sales-uat", "service-qa"], catalog.VisibleTo(User()).Select(p => p.ProfileKey));
        Assert.Equal("sales-uat", Assert.Single(catalog.VisibleTo(User(Bob))).ProfileKey);
        Assert.Equal(new Uri(Second), catalog.Resolve(User(), "service-qa")?.Origin);
        Assert.Null(catalog.Resolve(User(Bob), "service-qa"));
        Assert.Null(catalog.Resolve(User(), "SALES-UAT"));
        Assert.Null(catalog.Resolve(User(), First));
        Assert.Null(catalog.Resolve(User(), "unknown"));
    }

    [Fact]
    public void Trace_permissions_are_scoped_to_both_operator_and_profile()
    {
        var catalog = Load();
        Assert.Equal(new TracePermissions(true, true), catalog.PermissionsFor(User(), "sales-uat"));
        Assert.Equal(new TracePermissions(true, false), catalog.PermissionsFor(User(Bob), "sales-uat"));
        Assert.Equal(new TracePermissions(true, false), catalog.PermissionsFor(User(), "service-qa"));
        Assert.Equal(new TracePermissions(false, false), catalog.PermissionsFor(User(Bob), "service-qa"));
        foreach (var key in new[] { "", "SALES-UAT", First, "unknown" })
            Assert.Equal(new TracePermissions(false, false), catalog.PermissionsFor(User(), key));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Missing_or_empty_trace_grants_preserve_operator_access_only(bool omit)
    {
        var root = JsonNode.Parse(Config)!;
        var sales = root["profiles"]![0]!.AsObject();
        foreach (var field in new[] { "investigatorIds", "maskedReaderIds" })
        {
            if (omit) sales.Remove(field);
            else sales[field] = new JsonArray();
        }
        var catalog = ProfileCatalog.Load(root.ToJsonString(), Allowed, Ready);
        Assert.NotNull(catalog.Resolve(User(), "sales-uat"));
        Assert.Equal(new TracePermissions(false, false), catalog.PermissionsFor(User(), "sales-uat"));
        Assert.Equal(new TracePermissions(true, false), catalog.PermissionsFor(User(), "service-qa"));
    }

    [Fact]
    public void Browser_projection_matches_the_closed_draft_profile_example()
    {
        var actual = JsonSerializer.SerializeToNode(Load().VisibleTo(User(Bob)), JsonSerializerOptions.Web);
        var exchanges = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "success.json")))!;
        var expected = exchanges.AsArray().Single(r => r!["name"]!.GetValue<string>() == "catalog before connection");
        Assert.True(JsonNode.DeepEquals(expected!["response"]!["profiles"], actual));
    }

    [Fact]
    public void No_access_for_unauthenticated_wrong_tenant_or_ambiguous_identities()
    {
        var duplicate = User();
        ((ClaimsIdentity)duplicate.Identity!).AddClaim(new Claim("oid", Bob));
        var mixed = User();
        mixed.AddIdentity((ClaimsIdentity)User(Bob).Identity!);
        var catalog = Load();
        foreach (var principal in new[] { new ClaimsPrincipal(), User(scheme: null), User(tid: Client),
                     User(oid: Client), User(oid: "invalid"), User(oid: Alice + " "), User(tid: ""), duplicate, mixed })
        {
            Assert.Empty(catalog.VisibleTo(principal));
            Assert.Null(catalog.Resolve(principal, "sales-uat"));
            Assert.Equal(new TracePermissions(false, false), catalog.PermissionsFor(principal, "sales-uat"));
        }
    }

    [Fact]
    public void Missing_or_revoked_certificate_is_never_accepted()
    {
        bool found = true;
        var catalog = ProfileCatalog.Load(Config, Allowed, (t, c, r) => found && Ready(t, c, r));
        Assert.Equal(new TracePermissions(true, true), catalog.PermissionsFor(User(), "sales-uat"));
        found = false;
        Assert.Equal(new TracePermissions(false, false), catalog.PermissionsFor(User(), "sales-uat"));
        Assert.Null(catalog.Resolve(User(), "sales-uat"));
        Assert.Empty(catalog.VisibleTo(User()));
        Assert.Throws<CatalogConfigurationException>(() =>
            ProfileCatalog.Load(Config, Allowed, (_, _, _) => false));
    }

    [Theory]
    [InlineData("http://salesuat.crm4.dynamics.com")]
    [InlineData("https://salesuat.crm4.dynamics.com:443")]
    [InlineData("https://salesuat.crm4.dynamics.com/api")]
    [InlineData("https://salesuat.crm4.dynamics.com?redirect=1")]
    [InlineData("https://salesuat.crm4.dynamics.com#part")]
    [InlineData("https://identity@salesuat.crm4.dynamics.com")]
    [InlineData("https://salesuat.crm4.dynamics.com.invalid")]
    [InlineData("https://salesuat.crm4.dynamics.com/../")]
    [InlineData("https://salesuat.crm4.dynamics.com\n")]
    [InlineData("https://localhost")]
    [InlineData("https://127.0.0.1")]
    public void Invalid_origin_fails_even_when_allowlisted(string endpoint) =>
        Assert.Throws<CatalogConfigurationException>(() =>
            ProfileCatalog.Load(Config.Replace(First, endpoint), [endpoint, Second], Ready));

    [Fact]
    public void Valid_but_unapproved_organization_is_rejected() =>
        Assert.Throws<CatalogConfigurationException>(() => ProfileCatalog.Load(Config, [Second], Ready));

    [Theory]
    [InlineData("profileKey", "service-qa")]
    [InlineData("profileKey", "WrongCase")]
    [InlineData("profileKey", "0abc")]
    [InlineData("profileKey", "bad key")]
    [InlineData("organizationId", "00000000-0000-0000-0000-000000000000")]
    [InlineData("organizationId", "44444444-4444-4444-8444-444444444444")]
    [InlineData("tenantId", "00000000-0000-0000-0000-000000000000")]
    [InlineData("clientId", "11111111-1111-4111-8111-111111111111")]
    [InlineData("credentialRef", "missing")]
    [InlineData("credentialRef", "../../key")]
    [InlineData("environmentType", "Live")]
    [InlineData("tenantLabel", " ")]
    [InlineData("label", "name\nwith controls")]
    [InlineData("clientSecret", "sensitive-value")]
    [InlineData("redirectUri", "https://example.invalid")]
    [InlineData("origin", Second)]
    public void Reject_bad_or_unknown_profile_fields(string property, string value) =>
        Reject(p => p[property] = value);

    [Theory]
    [InlineData("operatorIds")]
    [InlineData("investigatorIds")]
    [InlineData("maskedReaderIds")]
    public void Reject_malformed_or_duplicate_grants(string field)
    {
        Reject(p => p[field]!.AsArray().Add(Alice.ToUpperInvariant()));
        Reject(p => p[field]!.AsArray().Add(Guid.Empty.ToString()));
        Reject(p => p[field] = new JsonArray(Alice.Replace("-", "")));
        Reject(p => p[field] = new JsonArray(Alice + " "));
        Reject(p => p[field] = new JsonArray("sensitive-value"));
        Reject(p => p[field] = new JsonArray(123));
        Reject(p => p[field] = Alice);
        Reject(p => p[field] = null);
        var duplicate = Config.Replace($"\"{field}\":", $"\"{field}\": [], \"{field}\":");
        Assert.Throws<CatalogConfigurationException>(() => ProfileCatalog.Load(duplicate, Allowed, Ready));
    }

    [Fact]
    public void Trace_grants_must_be_nested_under_their_prerequisites()
    {
        Reject(p => p.Remove("operatorIds"));
        Reject(p => p["operatorIds"] = new JsonArray(Alice));
        Reject(p => p["investigatorIds"] = new JsonArray(Bob));
        Reject(p => p.Remove("investigatorIds"));
        Reject(p => p["investigatorIds"] = new JsonArray());
        Reject(p => p["maskedReaderIds"] = new JsonArray(Client));
    }

    [Fact]
    public void Empty_grant_list_never_means_everyone()
    {
        var root = JsonNode.Parse(Config)!;
        var sales = root["profiles"]![0]!.AsObject();
        sales["operatorIds"] = new JsonArray();
        sales.Remove("investigatorIds");
        sales.Remove("maskedReaderIds");
        var catalog = ProfileCatalog.Load(root.ToJsonString(), Allowed, Ready);
        Assert.Empty(catalog.VisibleTo(User(Bob)));
        Assert.Null(catalog.Resolve(User(), "sales-uat"));
        Assert.Equal(new TracePermissions(false, false), catalog.PermissionsFor(User(), "sales-uat"));
    }

    [Fact]
    public void Reject_duplicate_keys_missing_fields_and_empty_deployment()
    {
        string[] invalid = ["{}", "null", "[]", """{"profiles":[]}""", """{"profiles":[null]}""",
            Config.Replace("\"profileKey\":", "\"profileKey\":\"hidden\",\"profileKey\":")];
        foreach (var json in invalid)
            Assert.Throws<CatalogConfigurationException>(() => ProfileCatalog.Load(json, Allowed, Ready));
        Reject(p => p.Remove("credentialRef"));
        Reject(p => p["label"] = new string('x', 101));
        Reject(p => p["profileKey"] = new string('x', 41));
    }

    [Fact]
    public void A_failing_credential_provider_is_isolated_and_cannot_leak_secrets()
    {
        var broken = false;
        var catalog = ProfileCatalog.Load(Config, Allowed, (_, _, _) =>
        {
            if (broken) throw new IOException("sensitive-value");
            return true;
        });
        broken = true;
        Assert.Null(catalog.Resolve(User(), "unknown"));
        Assert.Null(catalog.Resolve(User(Bob), "service-qa"));
        Assert.Equal(new TracePermissions(false, false), catalog.PermissionsFor(User(Bob), "service-qa"));
        var denied = Assert.Throws<CatalogConfigurationException>(() => catalog.PermissionsFor(User(), "sales-uat"));
        Assert.DoesNotContain("sensitive-value", denied.ToString());
        var failure = Assert.Throws<CatalogConfigurationException>(() => catalog.Resolve(User(), "sales-uat"));
        Assert.DoesNotContain("sensitive-value", failure.ToString());
    }

    [Fact]
    public void Selecting_one_profile_checks_only_the_matching_credential()
    {
        var root = JsonNode.Parse(Config)!;
        root["profiles"]![1]!["credentialRef"] = "second-cert";
        bool secondAvailable = true;
        var catalog = ProfileCatalog.Load(root.ToJsonString(), Allowed, (_, _, reference) =>
            reference == "pilot-certificate" || secondAvailable || ThrowFailure());

        static bool ThrowFailure() => throw new IOException("second certificate lookup failed");
        secondAvailable = false;
        Assert.Equal(new Uri(First), catalog.Resolve(User(), "sales-uat")?.Origin);
        Assert.Equal(new TracePermissions(true, true), catalog.PermissionsFor(User(), "sales-uat"));
        Assert.Throws<CatalogConfigurationException>(() => catalog.PermissionsFor(User(), "service-qa"));
        Assert.Throws<CatalogConfigurationException>(() => catalog.Resolve(User(), "service-qa"));
    }

    [Fact]
    public void Server_target_does_not_serialize_its_routing_or_credential_metadata()
    {
        var node = JsonSerializer.SerializeToNode(Load().Resolve(User(), "sales-uat"), JsonSerializerOptions.Web);
        Assert.Equal("profile", Assert.Single(node!.AsObject()).Key);
    }

    [Fact]
    public void Reject_null_identifiers_and_oversized_configuration()
    {
        foreach (var field in new[] { "label", "origin", "credentialRef", "profileKey", "tenantId" })
            Reject(p => p[field] = null);

        var root = JsonNode.Parse(Config)!;
        var profiles = root["profiles"]!.AsArray();
        while (profiles.Count < 251) profiles.Add(profiles[0]!.DeepClone());
        var error = Assert.Throws<CatalogConfigurationException>(() =>
            ProfileCatalog.Load(root.ToJsonString(), Allowed, Ready));
        Assert.Contains("250", error.Message);
    }
}
