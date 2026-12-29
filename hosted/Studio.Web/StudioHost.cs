using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Identity.Web;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

namespace Studio.Web;

public static class StudioHost
{
    private const string Cookie = CookieAuthenticationDefaults.AuthenticationScheme;
    private const string Entra = OpenIdConnectDefaults.AuthenticationScheme;

    public static WebApplication Configure(WebApplicationBuilder builder)
    {
        var deployment = new Deployment(builder.Configuration);
        builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);
        // Framework diagnostics may include full request URLs and upstream login failures.
        builder.Logging.ClearProviders();
        builder.Logging.AddSimpleConsole(o => o.SingleLine = true);
        builder.Logging.AddFilter((category, level) =>
            category == "Studio.Operations" && level >= LogLevel.Information);
        builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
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
            oidc.RemoteAuthenticationTimeout = TimeSpan.FromMinutes(5);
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
            };
            oidc.Events.OnRemoteFailure = async failure =>
            {
                failure.HandleResponse();
                await Fault(401, "authentication_required").ExecuteAsync(failure.HttpContext);
            };
        });

        var app = builder.Build();
        app.Lifetime.ApplicationStopped.Register(deployment.Dispose);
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
        app.MapGet("/", () => Results.Content(
            """<!doctype html><html lang="en"><title>Dataverse Studio</title><h1>Dataverse Studio</h1><p>Sign in to view your available environments.</p><a href="/auth/login">Sign in with Microsoft</a></html>""",
            "text/html; charset=utf-8"));
        app.MapGet("/auth/login", () => Results.Challenge(
            new AuthenticationProperties { RedirectUri = "/api/v1/session" }, [Entra]));
        app.MapGet("/api/v1/session", Task<IResult> (HttpContext ctx) => ReadSession(ctx, deployment));
        return app;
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
            context.Properties.Items["generation"] = NewHandle();
            context.Properties.Items["csrf"] = NewHandle();
            return Task.CompletedTask;
        };
    }

    private static async Task<IResult> ReadSession(HttpContext ctx, Deployment deployment)
    {
        var ticket = await ctx.AuthenticateAsync(Cookie);
        if (!ticket.Succeeded || ticket.Principal?.Identities.ToArray() is not [{ IsAuthenticated: true } identity] ||
            !SingleId(identity, "tid", out var tenant) || tenant != deployment.TenantId ||
            !SingleId(identity, "oid", out _) ||
            ticket.Properties?.ExpiresUtc is not { } expires || expires <= DateTimeOffset.UtcNow ||
            !ticket.Properties.Items.TryGetValue("generation", out var generation) || string.IsNullOrEmpty(generation) ||
            !ticket.Properties.Items.TryGetValue("csrf", out var csrf) || string.IsNullOrEmpty(csrf))
            return Fault(401, "authentication_required");

        var display = identity.FindFirst("name")?.Value;
        ctx.Response.Headers["X-CSRF-Token"] = csrf;
        return Results.Json(new
        {
            operatorLabel = string.IsNullOrWhiteSpace(display) || display.Length > 320 ? "Studio operator" : display,
            profiles = deployment.Catalog.VisibleTo(ticket.Principal),
            activeScope = (object?)null,
            capabilities = new
            {
                investigate = false,
                inspectMaskedText = false,
                revealOriginal = false,
                readRegistration = false,
                exportDiagnostics = false
            },
            generation,
            expiresAt = expires.UtcDateTime
        });
    }

    private static bool SingleId(ClaimsIdentity identity, string type, out Guid id)
    {
        id = Guid.Empty;
        var values = identity.FindAll(type).Take(2).ToArray();
        return values.Length == 1 && Guid.TryParseExact(values[0].Value, "D", out id) && id != Guid.Empty;
    }

    private static string NewHandle() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    private static IResult Fault(int status, string code, string? reference = null) =>
        Results.Json(new { code, diagnosticRef = reference ?? NewHandle() }, statusCode: status);
}
