using System.Text.RegularExpressions;

namespace Studio.Web;

public static partial class StudioHost
{
    private const string ShellPolicy = "default-src 'none'; script-src 'self'; connect-src 'self'; " +
        "worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; " +
        "frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

    private static void MapBrowser(WebApplication app, Deployment deployment)
    {
        string[] methods = [HttpMethods.Get, HttpMethods.Head];
        app.MapMethods("/", methods, (HttpContext ctx) => Serve(ctx, null));
        app.MapMethods("/assets/{name}", methods, (HttpContext ctx, string name) => Serve(ctx, name));

        // Only the entry document and flat Vite assets are public. No directory fallback,
        // source maps, configuration files or unrecognized file types.
        IResult Serve(HttpContext ctx, string? asset)
        {
            var root = app.Environment.WebRootPath;
            if (string.IsNullOrEmpty(root)) return Results.NotFound();
            if (ctx.Request.Headers.TryGetValue("Origin", out var origin) && origin.ToString() != deployment.Origin)
                return Fault(403, "invalid_origin");

            var path = Path.Combine(root, "index.html");
            var type = "text/html; charset=utf-8";
            if (asset is not null)
            {
                if (!BundleName().IsMatch(asset)) return Results.NotFound();
                var directory = new DirectoryInfo(Path.Combine(root, "assets"));
                if (!directory.Exists || directory.LinkTarget is not null) return Results.NotFound();
                path = Path.Combine(directory.FullName, asset);
                type = Path.GetExtension(asset) switch
                {
                    ".js" => "text/javascript; charset=utf-8",
                    ".css" => "text/css; charset=utf-8",
                    ".woff" => "font/woff",
                    ".woff2" => "font/woff2",
                    ".png" => "image/png",
                    ".webp" => "image/webp",
                    ".jpg" or ".jpeg" => "image/jpeg",
                    _ => ""
                };
                if (type.Length == 0) return Results.NotFound();
            }

            if (new FileInfo(path) is not { Exists: true, LinkTarget: null })
                return Results.NotFound();
            ctx.Response.Headers.ContentSecurityPolicy = ShellPolicy;
            ctx.Response.Headers["Cross-Origin-Resource-Policy"] = "same-origin";
            return Results.File(path, type);
        }
    }

    [GeneratedRegex(@"\A[A-Za-z0-9_-][A-Za-z0-9_.-]{0,126}\.[a-z0-9]+\z")]
    private static partial Regex BundleName();

    private static bool AcceptsHtml(HttpRequest request) =>
        request.GetTypedHeaders().Accept?.Any(type => type.Quality is not 0 &&
            string.Equals(type.MediaType.Value, "text/html", StringComparison.OrdinalIgnoreCase)) == true;

    private sealed record ConnectionError(int Status, string Code);

    private static IResult ConnectionFailure(HttpContext ctx, int status, string code)
    {
        if (!AcceptsHtml(ctx.Request)) return Fault(status, code);
        // Do not propagate provider error descriptions, callback URLs or request data.
        var reason = code switch
        {
            "scope_denied" or "capability_denied" or "profile_denied" or "trace_access_revoked" or
            "service_unavailable" or "stale_generation" => code,
            _ => "authentication_required"
        };
        return Results.Redirect("/#connection-" + reason);
    }
}
