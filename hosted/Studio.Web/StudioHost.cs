using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Identity.Web;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

namespace Studio.Web;

public static partial class StudioHost
{
    private const string Cookie = CookieAuthenticationDefaults.AuthenticationScheme;
    private const string Entra = OpenIdConnectDefaults.AuthenticationScheme;
    private const string LoginCookie = "__Host-dvstudio-login";
    private const string LoginAttempt = "studio.login";
    private static readonly TimeSpan LoginLifetime = TimeSpan.FromMinutes(5);

    public static WebApplication Configure(WebApplicationBuilder builder)
    {
        var deployment = new Deployment(builder.Configuration);
        builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);
        // Framework diagnostics may include full request URLs and upstream login failures.
        builder.Logging.ClearProviders();
        builder.Logging.AddSimpleConsole(o => o.SingleLine = true);
        // Category-specific environment configuration otherwise wins over a general filter.
        builder.Services.PostConfigure<LoggerFilterOptions>(options =>
        {
            options.Rules.Clear();
            options.Rules.Add(new LoggerFilterRule(null, null, null, (_, category, level) =>
                category == "Studio.Operations" && level >= LogLevel.Information));
        });
        builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
        builder.Services.AddSingleton<OperatorSessions>();
        builder.Services.AddSingleton<SavedViews>();
        builder.Services.AddSingleton<OperatorLogins>();
        builder.Services.TryAddSingleton<IDelegatedExchange>(_ => new DelegatedExchange(deployment));
        builder.Services.TryAddSingleton(_ => new HttpClient(new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            PooledConnectionLifetime = TimeSpan.FromMinutes(5)
        })
        { Timeout = Timeout.InfiniteTimeSpan });
        builder.Services.TryAddSingleton<DataverseVerifier>();
        builder.Services.TryAddSingleton<ITraceTransport, TraceTransport>();
        builder.Services.TryAddSingleton<IDetailTransport, DetailTransport>();
        builder.Services.AddAuthentication(Cookie)
            .AddMicrosoftIdentityWebApp(options =>
            {
                options.Instance = "https://login.microsoftonline.com/";
                options.TenantId = deployment.TenantId.ToString();
                options.ClientId = deployment.ClientId.ToString();
                options.ClientCredentials = [CertificateDescription.FromCertificate(deployment.LoginCertificate)];
                options.CallbackPath = "/signin-oidc";
                options.MapInboundClaims = false;
                options.ResponseType = OpenIdConnectResponseType.Code;
                options.UsePkce = true;
                options.SaveTokens = false;
            }, ConfigureCookie)
            .EnableTokenAcquisitionToCallDownstreamApi()
            .AddInMemoryTokenCaches();
        builder.Services.PostConfigure<OpenIdConnectOptions>(Entra, oidc =>
        {
            oidc.MapInboundClaims = false;
            oidc.GetClaimsFromUserInfoEndpoint = false;
            // Top-level GET lets the SameSite=Lax operator cookie bind the delegated callback.
            oidc.ResponseMode = OpenIdConnectResponseMode.Query;
            var operatorRedemption = oidc.Events.OnAuthorizationCodeReceived;
            oidc.Events.OnAuthorizationCodeReceived = async login =>
            {
                if (login.Properties?.Items.TryGetValue(Attempt, out var generation) == true &&
                    !string.IsNullOrEmpty(generation))
                    await Redeem(login, deployment, generation);
                else if (!CurrentLogin(login.HttpContext, login.Properties, consume: false))
                    login.Fail("The login attempt has expired or been superseded.");
                else
                    await operatorRedemption(login);
            };
            oidc.RemoteAuthenticationTimeout = LoginLifetime;
            oidc.TokenValidationParameters.ValidateIssuer = true;
            oidc.TokenValidationParameters.ValidateAudience = true;
            // Custom code redemption can bypass the default token-response nonce check.
            // Bind the signed claim to both the nonce cookie and this exact protected challenge.
            const string nonceKey = "studio.challenge";
            var redirect = oidc.Events.OnRedirectToIdentityProvider;
            oidc.Events.OnRedirectToIdentityProvider = async context =>
            {
                await redirect(context);
                context.Properties.Items[nonceKey] = context.ProtocolMessage.Nonce;
            };
            var validated = oidc.Events.OnTokenValidated;
            oidc.Events.OnTokenValidated = async context =>
            {
                if (string.IsNullOrEmpty(context.Nonce) ||
                    context.SecurityToken.Payload.Nonce != context.Nonce ||
                    context.Properties?.Items.TryGetValue(nonceKey, out var challenge) != true ||
                    context.Nonce != challenge ||
                    context.Principal?.Identities.ToArray() is not [{ IsAuthenticated: true } identity] ||
                    !SingleId(identity, "tid", out var tenant) || tenant != deployment.TenantId ||
                    !SingleId(identity, "oid", out _))
                {
                    context.Fail("The operator challenge or identity could not be verified.");
                    return;
                }
                context.Properties.Items.Remove(nonceKey);
                await validated(context);
                if (context.Result is not null) return;
                if (context.Properties.Items.ContainsKey(Attempt))
                    await VerifyConnection(context, deployment);
                else if (!CurrentLogin(context.HttpContext, context.Properties, consume: true))
                    context.Fail("The login attempt has expired or been superseded.");
            };
            var accessDenied = oidc.Events.OnAccessDenied;
            oidc.Events.OnAccessDenied = async context =>
            {
                if (AcceptsHtml(context.Request))
                {
                    context.HandleResponse();
                    context.Response.Redirect("/#connection-cancelled");
                    return;
                }
                await accessDenied(context);
            };
            oidc.Events.OnRemoteFailure = async failure =>
            {
                failure.HandleResponse();
                var ctx = failure.HttpContext;
                var error = ctx.Items[CallbackFailure] as ConnectionError
                    ?? new ConnectionError(401, "authentication_required");
                await ConnectionFailure(ctx, error.Status, error.Code).ExecuteAsync(ctx);
            };
        });

        var app = builder.Build();
        app.Lifetime.ApplicationStopped.Register(deployment.Dispose);
        app.Lifetime.ApplicationStopping.Register(app.Services.GetRequiredService<OperatorSessions>().Stop);
        var log = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Studio.Operations");
        app.Use(async (ctx, next) =>
        {
            var request = ctx.Request;
            var headers = ctx.Response.Headers;
            headers.CacheControl = "no-store";
            headers.ContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
            headers.XFrameOptions = "DENY";
            headers.XContentTypeOptions = "nosniff";
            headers["Referrer-Policy"] = "no-referrer";
            headers.StrictTransportSecurity = "max-age=31536000";

            // Consume only the pinned proxy's single protocol assertion, never its host override.
            var remote = ctx.Connection.RemoteIpAddress;
            if (remote?.IsIPv4MappedToIPv6 == true) remote = remote.MapToIPv4();
            if (deployment.TrustedProxy.Equals(remote) &&
                request.Headers["X-Forwarded-Proto"].ToString() == "https")
                request.Scheme = "https";
            if (!request.IsHttps || !string.Equals("https://" + request.Host.Value, deployment.Origin,
                StringComparison.OrdinalIgnoreCase) ||
                (request.Path.StartsWithSegments("/api") && request.Headers.ContainsKey("Origin") &&
                 request.Headers.Origin.ToString() != deployment.Origin))
            {
                await Fault(403, "invalid_origin").ExecuteAsync(ctx);
                return;
            }

            try
            {
                if (!deployment.Ready)
                {
                    await Fault(503, "service_unavailable").ExecuteAsync(ctx);
                    return;
                }
                await next(ctx);
            }
            catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested) { }
            catch (Exception)
            {
                var diagnostic = NewHandle();
                log.LogError("Request could not complete. Reference {Reference}", diagnostic);
                if (ctx.Response.HasStarted)
                    ctx.Abort();
                else
                    await Fault(503, "service_unavailable", diagnostic).ExecuteAsync(ctx);
            }
        });
        app.UseAuthentication();
        app.MapGet("/healthz", () => Results.Ok());
        MapBrowser(app, deployment);
        app.MapPost("/api/v1/views", Task<IResult> (HttpContext ctx) => ManageViews(ctx, deployment));
        foreach (var route in TraceRoutes)
            app.MapPost(route, Task<IResult> (HttpContext ctx) => ObserveTrace(ctx, deployment, route, log));
        app.MapGet("/auth/login", async Task<IResult> (HttpContext ctx) =>
        {
            var current = await OperatorFor(ctx, deployment);
            if (current is not null) return Results.Redirect("/");
            var marker = NewHandle();
            if (!ctx.RequestServices.GetRequiredService<OperatorLogins>()
                    .Begin(ctx.Request.Cookies[LoginCookie], marker))
                return Fault(503, "service_unavailable");
            ctx.Response.Cookies.Append(LoginCookie, marker, LoginCookieOptions());
            var properties = new AuthenticationProperties { RedirectUri = "/" };
            properties.Items[LoginAttempt] = marker;
            return Results.Challenge(properties, [Entra]);
        });
        app.MapPost("/api/v1/connections", Task<IResult> (HttpContext ctx) => ChangeConnection(ctx, deployment, false));
        app.MapPost("/api/v1/disconnect", Task<IResult> (HttpContext ctx) => ChangeConnection(ctx, deployment, true));
        app.MapGet("/auth/continue", Task<IResult> (HttpContext ctx) => Continue(ctx, deployment));
        app.MapGet("/api/v1/session", Task<IResult> (HttpContext ctx) => ReadSession(ctx, deployment));
        return app;
    }

    private static CookieOptions LoginCookieOptions() => new()
    {
        Secure = true,
        HttpOnly = true,
        SameSite = SameSiteMode.Lax,
        Path = "/",
        MaxAge = LoginLifetime
    };

    private static bool CurrentLogin(HttpContext ctx, AuthenticationProperties? properties, bool consume)
    {
        if (properties?.Items.TryGetValue(LoginAttempt, out var marker) != true ||
            string.IsNullOrEmpty(marker) || ctx.Request.Cookies[LoginCookie] != marker ||
            !ctx.RequestServices.GetRequiredService<OperatorLogins>().Check(marker, consume))
            return false;
        if (consume)
        {
            properties.Items.Remove(LoginAttempt);
            ctx.Response.Cookies.Delete(LoginCookie, LoginCookieOptions());
        }
        return true;
    }

    // The old callback can already be redeeming a code when a second tab starts login.
    // Invalidate its marker server-side too, independently of authenticated session capacity.
    private sealed class OperatorLogins : IDisposable
    {
        private readonly MemoryCache attempts = new(new MemoryCacheOptions { SizeLimit = 4096 });
        private readonly Lock sync = new();

        public bool Begin(string? previous, string marker)
        {
            lock (sync)
            {
                if (previous is not null) attempts.Remove(previous);
                attempts.Set(marker, true, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = LoginLifetime });
                return attempts.TryGetValue(marker, out _);
            }
        }

        public bool Check(string marker, bool consume)
        {
            lock (sync)
            {
                if (!attempts.TryGetValue(marker, out _)) return false;
                if (consume) attempts.Remove(marker);
                return true;
            }
        }

        public void Dispose() => attempts.Dispose();
    }

    private static void ConfigureCookie(CookieAuthenticationOptions options)
    {
        options.Cookie.Name = "__Host-dvstudio";
        options.Cookie.Path = "/";
        options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Lax;
        options.SlidingExpiration = false;
        options.ExpireTimeSpan = TimeSpan.FromHours(1);
        options.Events.OnSigningIn = context =>
        {
            context.Properties.IsPersistent = false;
            var generation = NewHandle();
            var state = context.HttpContext.Items[NextSession] as SessionState;
            Registry(context.HttpContext).Register(generation,
                context.Properties.ExpiresUtc ?? DateTimeOffset.UtcNow.AddHours(1), state);
            context.Properties.Items["generation"] = generation;
            context.Properties.Items["csrf"] = NewHandle();
            return Task.CompletedTask;
        };
    }

    private static bool SingleId(ClaimsIdentity identity, string type, out Guid id)
    {
        id = Guid.Empty;
        var values = identity.FindAll(type).Take(2).ToArray();
        return values.Length == 1 && Guid.TryParseExact(values[0].Value, "D", out id) && id != Guid.Empty;
    }

    private static string NewHandle() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    private static IResult Fault(int status, string code, string? reference = null) =>
        Results.Json(new FaultReply(code, reference ?? NewHandle()), statusCode: status);
}
