using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Identity.Client;
using Xunit;

namespace Studio.Identity.Tests;

public sealed class IdentityTests
{
    private static readonly Guid Tenant = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid Organization = Guid.Parse("22222222-2222-4222-8222-222222222222");
    private static readonly Guid Alice = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    private static readonly Guid Bob = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    private const string Url = "https://test.crm4.dynamics.com";
    private const string Hidden = "synthetic-never-display";
    private static readonly Sandbox Target = Sandbox.Manual("Test", Url, Organization);

    private sealed class Principal(Guid home, Guid homeTenant) : IAccount
    {
        public string Username => "user@example.test";
        public string Environment => "login.microsoftonline.com";
        public AccountId HomeAccountId { get; } = new($"{home}.{homeTenant}", home.ToString("D"), homeTenant.ToString("D"));
    }

    private static AuthenticationResult Grant(Guid? subject = null, Guid? tenant = null, Guid? home = null,
        string token = Hidden, bool expired = false, Guid? homeTenant = null, string tokenType = "Bearer")
    {
        var expiry = DateTimeOffset.UtcNow.AddMinutes(expired ? -1 : 60);
        return new AuthenticationResult(token, false, (subject ?? Alice).ToString(), expiry, expiry,
            (tenant ?? Tenant).ToString(), new Principal(home ?? subject ?? Alice, homeTenant ?? Tenant), null,
            ["user_impersonation"], Guid.NewGuid(), tokenType: tokenType);
    }

    private sealed class Tokens : ITokenSource
    {
        internal Func<AuthenticationResult> Choose { get; set; } = () => Grant();
        internal Func<AuthenticationResult> Cached { get; set; } = () => Grant();
        internal List<string> Scopes { get; } = [];
        internal List<Guid?> Authorities { get; } = [];
        internal Guid ExpectedHomeTenant { get; init; } = Tenant;

        public Task<AuthenticationResult> Interactive(string scope, Guid? tenantId, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            Scopes.Add("select " + scope);
            Authorities.Add(tenantId);
            return Task.FromResult(Choose());
        }

        public Task<AuthenticationResult> Silent(string scope, IAccount account, Guid tenantId, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            Assert.Equal($"{Alice}.{ExpectedHomeTenant}", account.HomeAccountId.Identifier);
            Scopes.Add("silent " + scope);
            Authorities.Add(tenantId);
            return Task.FromResult(Cached());
        }
    }

    private sealed class Discovery(string body, HttpStatusCode status = HttpStatusCode.OK) : HttpMessageHandler
    {
        internal int Calls { get; private set; }
        internal string Body { get; set; } = body;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Null(request.Content);
            Assert.Equal("https://globaldisco.crm.dynamics.com/api/discovery/v2.0/Instances",
                request.RequestUri!.AbsoluteUri);
            Assert.Equal("Bearer " + Hidden, request.Headers.Authorization?.ToString());
            Calls++;
            return Task.FromResult(new HttpResponseMessage(status)
            {
                Content = new StringContent(Body, Encoding.UTF8, "application/json")
            });
        }
    }

    [Fact]
    public void Constructing_a_public_client_requires_explicit_nonzero_ids_and_does_not_sign_in()
    {
        Assert.Throws<ArgumentException>(() => new DesktopIdentity(Guid.Empty, Guid.NewGuid()));
        Assert.Throws<ArgumentException>(() => new DesktopIdentity(Tenant, Guid.Empty));
        Assert.Null(new DesktopIdentity(Tenant, Guid.NewGuid()).Current);
        Assert.Throws<ArgumentException>(() => DesktopIdentity.ForOrganizations(Guid.Empty));
        var picker = DesktopIdentity.ForOrganizations(Guid.NewGuid());
        Assert.Null(picker.Current);
        Assert.Null(picker.CurrentTenantId);
        Assert.Equal(Target, Sandbox.Manual(" Test ", "HTTPS://TEST.CRM4.DYNAMICS.COM/", Organization));
        Assert.Throws<IdentityFailure>(() => Sandbox.Manual("Test", Url, Guid.Empty));
        Assert.Throws<IdentityFailure>(() => Sandbox.Manual("Test\nname", Url, Organization));
    }

    [Theory]
    [InlineData("http://org.crm.dynamics.com")]
    [InlineData("https://org.crm.dynamics.com:443")]
    [InlineData("https://org.crm.dynamics.com/?query")]
    [InlineData("https://org.crm.dynamics.com/../")]
    [InlineData("https://org.crm.dynamics.com/#")]
    [InlineData("https://org.crm.dynamics.com.evil.invalid")]
    [InlineData("https://user@org.crm.dynamics.com")]
    [InlineData("https://org.api.crm.dynamics.com")]
    [InlineData("https://globaldisco.crm.dynamics.com")]
    [InlineData("https://test.crm111.dynamics.com")]
    [InlineData("https://example.invalid")]
    [InlineData("https://K.crm.dynamics.com")]
    public async Task Reject_noncanonical_resource_even_when_caller_skips_factory(string invalid)
    {
        Assert.Throws<IdentityFailure>(() => Sandbox.Manual("Test", invalid, Organization));
        var flow = new Tokens();
        using var client = new HttpClient(new Discovery(""));
        var identity = new DesktopIdentity(Tenant, flow, client);
        var failure = await Assert.ThrowsAsync<IdentityFailure>(() =>
            identity.ConnectAsync(new Sandbox("Test", new Uri(invalid), Organization), false, default));
        Assert.Equal("profile_denied", failure.Code);
        Assert.Empty(flow.Scopes);
    }

    private static string Row(object? type = null, int state = 0, Guid? tenant = null, string origin = Url,
        Guid? organizationId = null) => JsonSerializer.Serialize(new
        {
            Url = origin,
            FriendlyName = "Test",
            TenantId = tenant ?? Tenant,
            Id = organizationId ?? Organization,
            OrganizationType = type ?? 5,
            State = state,
            EnvironmentId = Guid.NewGuid(),
            ApiUrl = "https://other.invalid"
        });

    [Fact]
    public async Task Picker_uses_the_signed_in_directory_only_and_pins_both_silent_and_interactive_sandbox_grants()
    {
        var directory = Guid.NewGuid();
        var flow = new Tokens
        {
            Choose = () => Grant(tenant: directory),
            Cached = () => throw new MsalUiRequiredException("interaction_required", Hidden)
        };
        var upstream = new Discovery($$"""
            {"value":[{{Row()}},{{Row(tenant: directory)}},{{Row(tenant: directory, type: 0)}},
            {{Row(tenant: directory, state: 1)}},{{Row(tenant: Guid.Empty)}}]}
            """);
        using var client = new HttpClient(upstream);
        var identity = new DesktopIdentity(null, flow, client);
        Assert.Null(identity.CurrentTenantId);
        var target = Assert.Single(await identity.DiscoverAsync(default));
        Assert.Equal(Target, target);
        Assert.Equal(Alice, identity.Current?.ObjectId);
        Assert.Equal(directory, identity.CurrentTenantId);
        Assert.Equal(["select " + GlobalDiscovery.Scope], flow.Scopes);
        Assert.Null(Assert.Single(flow.Authorities));

        var grant = await identity.ConnectAsync(target, false, default);
        Assert.Equal(Alice, grant.Account.ObjectId);
        Assert.Equal(directory, identity.CurrentTenantId);
        Assert.Equal(["select " + GlobalDiscovery.Scope, "silent " + Url + "/user_impersonation",
            "select " + Url + "/user_impersonation"], flow.Scopes);
        Assert.Equal([null, directory, directory], flow.Authorities);
        Assert.Equal(1, upstream.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Refresh_uses_the_existing_account_and_replaces_changed_or_revoked_targets(bool prompt)
    {
        var flow = new Tokens();
        var upstream = new Discovery($$"""{"value":[{{Row()}}]}""");
        using var client = new HttpClient(upstream);
        var identity = new DesktopIdentity(null, flow, client);
        await Assert.ThrowsAsync<IdentityFailure>(() => identity.RefreshAsync(default));
        Assert.Empty(flow.Scopes);
        var original = Assert.Single(await identity.DiscoverAsync(default));
        if (prompt) flow.Cached = () => throw new MsalUiRequiredException("interaction_required", Hidden);
        const string next = "https://moved.crm4.dynamics.com";
        upstream.Body = $$"""{"value":[{{Row(origin: next)}}]}""";
        var moved = Assert.Single(await identity.RefreshAsync(default));
        Assert.Equal(new Uri(next), moved.Origin);
        Assert.Equal("silent " + GlobalDiscovery.Scope, flow.Scopes[1]);
        if (prompt) Assert.Equal("select " + GlobalDiscovery.Scope, flow.Scopes[2]);
        Assert.All(flow.Authorities.Skip(1), id => Assert.Equal(Tenant, id));
        await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(original, false, default));
        await identity.ConnectAsync(moved, false, default);
        upstream.Body = """{"value":[]}""";
        Assert.Empty(await identity.RefreshAsync(default));
        await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(moved, false, default));
        Assert.Equal(3, upstream.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Refresh_rejects_account_drift_before_using_the_discovery_grant(bool prompt)
    {
        foreach (var changed in new[] { Grant(subject: Bob), Grant(home: Bob), Grant(tenant: Guid.NewGuid()),
            Grant(homeTenant: Guid.NewGuid()) })
        {
            var flow = new Tokens();
            var upstream = new Discovery($$"""{"value":[{{Row()}}]}""");
            using var client = new HttpClient(upstream);
            var identity = new DesktopIdentity(null, flow, client);
            var target = Assert.Single(await identity.DiscoverAsync(default));
            flow.Cached = () => prompt ? throw new MsalUiRequiredException("interaction_required", Hidden) : changed;
            flow.Choose = () => changed;
            var error = await Assert.ThrowsAsync<IdentityFailure>(() => identity.RefreshAsync(default));
            Assert.Equal("profile_denied", error.Code);
            Assert.Equal(1, upstream.Calls);
            Assert.Null(identity.Current);
            Assert.Null(identity.CurrentTenantId);
            await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(target, false, default));
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Failed_refresh_never_reuses_an_old_selection_or_falls_back_to_direct_URL(bool cancel)
    {
        var flow = new Tokens();
        var upstream = new Discovery($$"""{"value":[{{Row()}}]}""");
        using var client = new HttpClient(upstream);
        var identity = new DesktopIdentity(Tenant, flow, client);
        var target = Assert.Single(await identity.DiscoverAsync(default));
        if (cancel)
        {
            using var stop = new CancellationTokenSource();
            flow.Cached = () => { stop.Cancel(); return Grant(); };
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => identity.RefreshAsync(stop.Token));
        }
        else
        {
            upstream.Body = """{"error":"discovery_failed"}""";
            await Assert.ThrowsAsync<IdentityFailure>(() => identity.RefreshAsync(default));
        }
        Assert.Null(identity.Current);
        Assert.Null(identity.CurrentTenantId);
        await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(target, false, default));
        Assert.Equal(2, flow.Scopes.Count);
    }

    [Fact]
    public async Task Picker_rejects_empty_and_personal_directories_and_personal_accounts_before_discovery()
    {
        var personal = Guid.Parse("9188040d-6c67-4c5b-b112-36a304b66dad");
        var upstream = new Discovery("{}");
        using var client = new HttpClient(upstream);
        foreach (var result in new[] { Grant(tenant: Guid.Empty), Grant(tenant: personal),
            Grant(homeTenant: Guid.Empty), Grant(homeTenant: personal) })
        {
            var flow = new Tokens { Choose = () => result };
            var identity = new DesktopIdentity(null, flow, client);
            var error = await Assert.ThrowsAsync<IdentityFailure>(() => identity.DiscoverAsync(default));
            Assert.Equal("authentication_required", error.Code);
            Assert.Null(identity.CurrentTenantId);
            Assert.Null(identity.Current);
        }
        Assert.Equal(0, upstream.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Picker_cannot_change_directory_subject_or_home_account_during_connection(bool prompt)
    {
        var flow = new Tokens();
        using var client = new HttpClient(new Discovery($$"""{"value":[{{Row()}}]}"""));
        var identity = new DesktopIdentity(null, flow, client);
        var target = Assert.Single(await identity.DiscoverAsync(default));
        foreach (var changed in new[] { Grant(tenant: Guid.NewGuid()), Grant(subject: Bob), Grant(home: Bob) })
        {
            flow.Cached = () => prompt ? throw new MsalUiRequiredException("interaction_required", Hidden) : changed;
            flow.Choose = () => changed;
            var error = await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(target, false, default));
            Assert.Equal("profile_denied", error.Code);
            Assert.Equal(Tenant, identity.CurrentTenantId);
            Assert.Equal(Alice, identity.Current?.ObjectId);
        }
        Assert.All(flow.Authorities.Skip(1), id => Assert.Equal(Tenant, id));
    }

    [Fact]
    public async Task Picker_rejects_direct_connection_or_an_unlisted_target_and_requires_discovery_after_account_change()
    {
        var flow = new Tokens();
        using var client = new HttpClient(new Discovery($$"""{"value":[{{Row()}}]}"""));
        var identity = new DesktopIdentity(null, flow, client);
        await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(Target, false, default));
        Assert.Empty(flow.Scopes);
        var target = Assert.Single(await identity.DiscoverAsync(default));
        foreach (var other in new[]
        {
            target with { OrganizationId = Guid.NewGuid() },
            target with { Origin = new Uri("https://other.crm4.dynamics.com") }
        })
            await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(other, false, default));
        await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(target, true, default));
        Assert.Null(identity.CurrentTenantId);
        Assert.Null(identity.Current);
        Assert.Single(flow.Scopes);
    }

    [Fact]
    public async Task Picker_cannot_install_or_keep_a_directory_after_denied_or_cancelled_discovery()
    {
        var flow = new Tokens();
        using var denied = new HttpClient(new Discovery(Hidden, HttpStatusCode.Forbidden));
        var unsuccessful = new DesktopIdentity(null, flow, denied);
        await Assert.ThrowsAsync<IdentityFailure>(() => unsuccessful.DiscoverAsync(default));
        Assert.Null(unsuccessful.CurrentTenantId);
        Assert.Null(unsuccessful.Current);
        using var client = new HttpClient(new Discovery($$"""{"value":[{{Row()}}]}"""));
        var identity = new DesktopIdentity(null, flow, client);
        var target = Assert.Single(await identity.DiscoverAsync(default));
        using var stop = new CancellationTokenSource();
        flow.Choose = () => { stop.Cancel(); return Grant(); };
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => identity.DiscoverAsync(stop.Token));
        Assert.Null(identity.CurrentTenantId);
        Assert.Null(identity.Current);
        await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(target, false, default));
    }

    [Fact]
    public async Task Discovery_accepts_only_the_exact_sandbox_enum_in_sdk_string_fields()
    {
        foreach (var kind in new[] { "5", "CustomerTest" })
        {
            var body = JsonSerializer.Serialize(new
            {
                value = new[] { kind, "Customer", "0", "Production", "Developer", "Trial", "5,0", "05" }
                    .Select(t => JsonSerializer.Deserialize<JsonElement>(Row(t)))
                    .Append(JsonSerializer.Deserialize<JsonElement>(Row(kind, state: 1)))
            });
            using var client = new HttpClient(new Discovery(body));
            var identity = new DesktopIdentity(Tenant, new Tokens(), client);
            Assert.Equal(Target, Assert.Single(await identity.DiscoverAsync(default)));
        }
    }

    [Fact]
    public async Task Discovery_filters_organizations_and_pins_the_account_on_connection()
    {
        var flow = new Tokens();
        var upstream = new Discovery($$"""
            {"value":[{{Row()}},{{Row(type: 0)}},{{Row(state: 1)}},{{Row(tenant: Guid.NewGuid())}},
            {{Row(origin: "https://unrelated.invalid")}},{{Row(organizationId: Guid.Empty)}},null,{}]}
            """);
        using var client = new HttpClient(upstream);
        var identity = new DesktopIdentity(Tenant, flow, client);
        var target = Assert.Single(await identity.DiscoverAsync(default));
        Assert.Equal(Target, target);
        Assert.Equal(Alice, identity.Current?.ObjectId);
        var grant = await identity.ConnectAsync(target, false, default);
        Assert.Equal(1, upstream.Calls);
        Assert.Null(client.DefaultRequestHeaders.Authorization);
        Assert.Equal(["select https://globaldisco.crm.dynamics.com//user_impersonation",
            "silent " + Url + "/user_impersonation"], flow.Scopes);
        Assert.Equal(Hidden, grant.AccessToken);
        Assert.DoesNotContain(Hidden, JsonSerializer.Serialize(grant));
        Assert.DoesNotContain(Hidden, grant.ToString());
    }

    [Fact]
    public async Task Ambiguous_or_unsafe_discovery_result_cannot_install_an_account_or_follow_another_destination()
    {
        foreach (var json in new[]
        {
            $$"""{"value":[{{Row()}},{{Row(origin: "https://other.crm.dynamics.com")}}]}""",
            $$"""{"value":[{{Row()}},{{Row(organizationId: Guid.NewGuid())}}]}""",
            """{"value":[],"value":[]}""",
            """{"value":[],"@odata.nextLink":"https://other.invalid"}""",
            """{"error":"synthetic-never-display"}""",
            new string('x', 2 * 1024 * 1024 + 1)
        })
        {
            var upstream = new Discovery(json);
            using var client = new HttpClient(upstream);
            var identity = new DesktopIdentity(Tenant, new Tokens(), client);
            var error = await Assert.ThrowsAsync<IdentityFailure>(() => identity.DiscoverAsync(default));
            Assert.Equal("discovery_failed", error.Code);
            Assert.DoesNotContain(Hidden, error.ToString());
            Assert.Null(identity.Current);
            Assert.Equal(1, upstream.Calls);
        }
    }

    [Fact]
    public async Task Conflicting_or_partial_discovery_cannot_return_an_apparently_valid_subset()
    {
        var valid = Row();
        foreach (var body in new[]
        {
            $$"""{"value":[{{valid}}],"Value":[]}""",
            $$"""{"value":[{{valid}}],"error":{"message":"{{Hidden}}"} }""",
            $$"""{"value":[{{valid}}],"@odata.nextlink":"{{Hidden}}"}""",
            $$"""{"value":[{{valid}}],"@odata.count":2}""",
            $$"""{"value":[{{valid}}],"@OData.Count":2}""",
            $$"""{"value":[{{valid}},{"OrganizationType":5,"State":0,"TenantId":"{{Tenant}}" }]}""",
            $$"""{"value":[{"url":"{{Hidden}}",{{valid[1..]}}]}""",
            $$"""{"value":[{"State":1,{{valid[1..]}}]}"""
        })
        {
            var upstream = new Discovery(body);
            using var client = new HttpClient(upstream);
            var identity = new DesktopIdentity(null, new Tokens(), client);
            var error = await Assert.ThrowsAsync<IdentityFailure>(() => identity.DiscoverAsync(default));
            Assert.Equal("discovery_failed", error.Code);
            Assert.DoesNotContain(Hidden, error.ToString());
            Assert.Null(identity.Current);
            Assert.Null(identity.CurrentTenantId);
            Assert.Equal(1, upstream.Calls);
        }
    }

    [Fact]
    public async Task Count_applies_before_filtering_and_only_eligible_rows_count_toward_the_picker_limit()
    {
        var eligible = Enumerable.Range(0, 250).Select(i => Row(origin: $"https://test{i}.crm4.dynamics.com",
            organizationId: Guid.NewGuid())).ToArray();
        foreach (var (extra, accepted) in new[] { (Row(type: 0), true), (Row(), false) })
        {
            var all = string.Join(",", eligible.Append(extra));
            using var client = new HttpClient(new Discovery($$"""{"@odata.count":251,"value":[{{all}}]}"""));
            var identity = new DesktopIdentity(null, new Tokens(), client);
            if (accepted)
                Assert.Equal(250, (await identity.DiscoverAsync(default)).Count);
            else
            {
                var failure = await Assert.ThrowsAsync<IdentityFailure>(() => identity.DiscoverAsync(default));
                Assert.Equal("discovery_failed", failure.Code);
                Assert.Null(identity.Current);
            }
        }
    }

    [Fact]
    public async Task Explicit_directory_accepts_a_work_guest_but_does_not_expand_the_discovered_set()
    {
        var flow = new Tokens
        {
            ExpectedHomeTenant = Bob,
            Choose = () => Grant(homeTenant: Bob),
            Cached = () => Grant(homeTenant: Bob)
        };
        using var client = new HttpClient(new Discovery($$"""{"value":[{{Row()}}]}"""));
        var identity = new DesktopIdentity(Tenant, flow, client);
        Assert.Equal(Target, Assert.Single(await identity.DiscoverAsync(default)));
        Assert.Equal(Tenant, identity.CurrentTenantId);
        var missing = Sandbox.Manual("Other", "https://other.crm4.dynamics.com", Guid.NewGuid());
        var failure = await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(missing, false, default));
        Assert.Equal("profile_denied", failure.Code);
        Assert.Single(flow.Scopes);
        Assert.Equal(Alice, (await identity.ConnectAsync(Target, false, default)).Account.ObjectId);
        flow.Cached = () => Grant(homeTenant: Tenant);
        var changed = await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(Target, false, default));
        Assert.Equal("profile_denied", changed.Code);
        Assert.Equal(Alice, identity.Current?.ObjectId);
    }

    [Fact]
    public async Task Explicit_directory_rejects_personal_or_missing_home_identity_and_non_bearer_grants()
    {
        var personal = Guid.Parse("9188040d-6c67-4c5b-b112-36a304b66dad");
        var upstream = new Discovery("{}");
        using var client = new HttpClient(upstream);
        foreach (var invalid in new[] { Grant(homeTenant: personal), Grant(homeTenant: Guid.Empty),
            Grant(home: Guid.Empty), Grant(tokenType: "PoP") })
        {
            var identity = new DesktopIdentity(Tenant, new Tokens { Choose = () => invalid }, client);
            var failure = await Assert.ThrowsAsync<IdentityFailure>(() => identity.DiscoverAsync(default));
            Assert.Equal("authentication_required", failure.Code);
            Assert.Null(identity.Current);
            Assert.Null(identity.CurrentTenantId);
        }
        Assert.Equal(0, upstream.Calls);
    }

    [Theory]
    [InlineData("access_denied", "authentication_required")]
    [InlineData("consent_required", "authentication_required")]
    [InlineData("authentication_canceled", "cancelled")]
    public async Task Required_interaction_cannot_silently_continue_after_denial_or_cancellation(string reason, string code)
    {
        var flow = new Tokens { Cached = () => throw new MsalUiRequiredException("interaction_required", Hidden) };
        var upstream = new Discovery($$"""{"value":[{{Row()}}]}""");
        using var client = new HttpClient(upstream);
        var identity = new DesktopIdentity(null, flow, client);
        var target = Assert.Single(await identity.DiscoverAsync(default));
        flow.Choose = () => throw new MsalClientException(reason, Hidden);
        var failure = await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(target, false, default));
        Assert.Equal(code, failure.Code);
        Assert.DoesNotContain(Hidden, failure.ToString());
        Assert.Equal([null, Tenant, Tenant], flow.Authorities);
        Assert.Equal(Alice, identity.Current?.ObjectId);
        Assert.Equal(1, upstream.Calls);
    }

    [Fact]
    public async Task Discovery_denial_does_not_prevent_fresh_manual_sign_in()
    {
        var flow = new Tokens();
        var upstream = new Discovery(Hidden, HttpStatusCode.Forbidden);
        using var client = new HttpClient(upstream);
        var identity = new DesktopIdentity(Tenant, flow, client);
        var failure = await Assert.ThrowsAsync<IdentityFailure>(() => identity.DiscoverAsync(default));
        Assert.Equal("discovery_failed", failure.Code);
        Assert.Null(identity.Current);
        var grant = await identity.ConnectAsync(Target, false, default);
        Assert.Equal(Alice, grant.Account.ObjectId);
        Assert.Equal(1, upstream.Calls);
        Assert.Equal("select " + Url + "/user_impersonation", flow.Scopes.Last());
    }

    [Fact]
    public async Task Switching_accounts_requires_an_explicit_choice_even_after_a_silent_prompt()
    {
        var flow = new Tokens();
        using var client = new HttpClient(new Discovery(""));
        var identity = new DesktopIdentity(Tenant, flow, client);
        await identity.ConnectAsync(Target, false, default);
        flow.Cached = () => Grant(home: Bob);
        var mismatch = await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(Target, false, default));
        Assert.Equal("profile_denied", mismatch.Code);
        flow.Cached = () => throw new MsalUiRequiredException("interaction_required", Hidden);
        flow.Choose = () => Grant(Bob);
        var error = await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(Target, false, default));
        Assert.Equal("profile_denied", error.Code);
        Assert.Equal(Alice, identity.Current?.ObjectId);
        var grant = await identity.ConnectAsync(Target, true, default);
        Assert.Equal(Bob, grant.Account.ObjectId);
        Assert.Equal(Bob, identity.Current?.ObjectId);
        Assert.Equal("select " + Url + "/user_impersonation", flow.Scopes.Last());
    }

    [Fact]
    public async Task Ignore_results_of_cancelled_authentication_even_if_the_provider_succeeds()
    {
        using var stop = new CancellationTokenSource();
        var flow = new Tokens { Choose = () => { stop.Cancel(); return Grant(); } };
        using var client = new HttpClient(new Discovery(""));
        var identity = new DesktopIdentity(Tenant, flow, client);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => identity.ConnectAsync(Target, false, stop.Token));
        Assert.Null(identity.Current);
    }

    [Fact]
    public async Task Reject_invalid_identity_or_token_and_sanitize_errors()
    {
        var flow = new Tokens();
        using var client = new HttpClient(new Discovery(""));
        var identity = new DesktopIdentity(Tenant, flow, client);
        foreach (var issue in new Func<AuthenticationResult>[]
        {
            () => Grant(tenant: Guid.NewGuid()), () => Grant(subject: Guid.Empty),
            () => Grant(token: ""), () => Grant(expired: true), () => Grant(token: "new\nline"),
            () => throw new MsalClientException("failure", Hidden)
        })
        {
            flow.Choose = issue;
            var error = await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(Target, true, default));
            Assert.Equal("authentication_required", error.Code);
            Assert.DoesNotContain(Hidden, error.ToString());
            Assert.Null(identity.Current);
        }
        flow.Choose = () => throw new MsalClientException(MsalError.AuthenticationCanceledError, Hidden);
        var cancelled = await Assert.ThrowsAsync<IdentityFailure>(() => identity.ConnectAsync(Target, true, default));
        Assert.Equal("cancelled", cancelled.Code);
        Assert.DoesNotContain(Hidden, cancelled.ToString());
    }
}
