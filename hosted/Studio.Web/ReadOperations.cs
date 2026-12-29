using System.Diagnostics;
using System.Text.Json.Serialization;

namespace Studio.Web;

public static partial class StudioHost
{
    private sealed record FaultReply(string Code, string DiagnosticRef,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? RetryAfterSeconds = null);

    // Measure processing through result creation. No route values, headers, exception
    // strings, scope, query, source fields or response bodies cross this boundary.
    private static async Task<IResult> ObserveTrace(HttpContext ctx, Deployment deployment, string route, ILogger log)
    {
        if (!deployment.EnableTraceReads) ctx.Response.Headers["X-Studio-Trace-Reads"] = "disabled";
        var action = route switch
        {
            "/api/v1/searches" or "/api/v1/resolve" => "search",
            "/api/v1/investigations" => "expand",
            "/api/v1/pages" => "page",
            "/api/v1/details" => "detail",
            _ => throw new InvalidOperationException()
        };
        var start = Stopwatch.GetTimestamp();
        var outcome = "error";
        var diagnostic = NewHandle();
        int rows = 0, pages = 0;
        try
        {
            var result = await AuthorizeTraceRequest(ctx, deployment, route);
            var value = (result as IValueHttpResult)?.Value;
            if (value is FaultReply fault) diagnostic = fault.DiagnosticRef;
            if (value is TracePage page)
            {
                pages = 1;
                rows = page.Rows.Length;
            }
            outcome = (result as IStatusCodeHttpResult)?.StatusCode switch
            {
                401 or 403 => "denied",
                429 => "throttled",
                >= 500 => "error",
                >= 400 => "rejected",
                _ when value is TracePage p && (p.RetrievalState == "partial" ||
                    p.ExceptionState is "partial" or "unavailable") => "partial",
                _ => "ok"
            };
            return result;
        }
        catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested)
        {
            outcome = "cancelled";
            throw;
        }
        catch (Exception)
        {
            return Fault(503, "service_unavailable", diagnostic);
        }
        finally
        {
            if (ctx.RequestAborted.IsCancellationRequested) outcome = "cancelled";
            var latency = Stopwatch.GetElapsedTime(start).TotalMilliseconds switch
            {
                < 200 => "lt200",
                < 1000 => "lt1000",
                < 3000 => "lt3000",
                < 5000 => "lt5000",
                _ => "slow"
            };
            log.LogInformation("STUDIO_READ v1 {Action} {Outcome} {Latency} {Pages} {Rows} {Reference}",
                action, outcome, latency, pages, rows, diagnostic);
        }
    }
}
