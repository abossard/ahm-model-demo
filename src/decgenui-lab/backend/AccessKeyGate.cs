using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Primitives;

namespace DecGenUiLab;

/// <summary>
/// Gates the whole app (UI and API) behind one shared secret. Without DECGENUI_ACCESS_KEY no middleware is registered.
/// A link with ?key=... signs the visitor in with a cookie and redirects, so the secret does not stay in the URL bar.
/// </summary>
internal sealed class AccessKeyGate
{
    public const string CookieName = "decgenui_access";
    public const string HeaderName = "X-Access-Key";
    public const string QueryName = "key";

    private const string NotAuthorizedPage = """
        <!doctype html>
        <html lang="en">
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Access key required</title>
        <style>
        html { color-scheme: dark; }
        body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0f1115; color: #e6e8ec; font: 16px/1.5 system-ui, sans-serif; }
        main { max-width: 28rem; padding: 2rem; }
        h1 { margin: 0 0 .5rem; font-size: 1.25rem; }
        p { margin: 0; color: #a3a9b5; }
        code { color: #e6e8ec; }
        </style>
        </head>
        <body>
        <main>
        <h1>Access key required</h1>
        <p>Open the access key link you received. It ends with <code>?key=...</code>.</p>
        </main>
        </body>
        </html>
        """;

    private readonly byte[] accessKeyDigest;
    private readonly byte[] cookieDigest;
    private readonly string cookieValue;
    private readonly bool forceSecureCookies;

    private AccessKeyGate(string accessKey, string? ownerKey, bool forceSecureCookies)
    {
        accessKeyDigest = Digest(accessKey);
        var signingKey = Digest(ownerKey ?? accessKey);
        var payload = Encoding.UTF8.GetBytes("decgenui-access.v1:" + Convert.ToHexString(accessKeyDigest));
        cookieValue = Convert.ToHexString(HMACSHA256.HashData(signingKey, payload)).ToLowerInvariant();
        cookieDigest = Digest(cookieValue);
        this.forceSecureCookies = forceSecureCookies;
    }

    public static AccessKeyGate? Create(IConfiguration configuration)
    {
        var accessKey = configuration["DECGENUI_ACCESS_KEY"]?.Trim();
        if (string.IsNullOrEmpty(accessKey))
            return null;

        var ownerKey = configuration["DECGENUI_OWNER_KEY"]?.Trim();
        return new AccessKeyGate(
            accessKey,
            string.IsNullOrEmpty(ownerKey) ? null : ownerKey,
            string.Equals(configuration["DECGENUI_REQUIRE_HTTPS_COOKIES"], "true", StringComparison.OrdinalIgnoreCase));
    }

    public Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        var request = context.Request;
        if (IsHealthProbe(request))
            return next(context);

        // A link with the key always goes through the cookie and redirect path, even when a cookie exists.
        if (AnyMatches(request.Query[QueryName], accessKeyDigest))
            return AdmitWithKeyLink(context, next);

        if (request.Cookies.TryGetValue(CookieName, out var cookie) && Matches(cookie, cookieDigest))
            return next(context);

        if (AnyMatches(request.Headers[HeaderName], accessKeyDigest))
            return next(context);

        return Reject(context);
    }

    private Task AdmitWithKeyLink(HttpContext context, RequestDelegate next)
    {
        var request = context.Request;
        context.Response.Cookies.Append(CookieName, cookieValue, new CookieOptions
        {
            HttpOnly = true,
            IsEssential = true,
            SameSite = SameSiteMode.Lax,
            Secure = forceSecureCookies || request.IsHttps,
            Path = "/",
            MaxAge = TimeSpan.FromDays(30)
        });

        if (!HttpMethods.IsGet(request.Method) || IsApi(request))
            return next(context);

        context.Response.Headers.CacheControl = "no-store";
        context.Response.Redirect(LocationWithoutKey(request), permanent: false);
        return Task.CompletedTask;
    }

    private static string LocationWithoutKey(HttpRequest request)
    {
        var path = request.PathBase.Add(request.Path).ToUriComponent();
        // A path that starts with two slashes would read as another host.
        if (path.StartsWith("//", StringComparison.Ordinal))
            path = "/" + path.TrimStart('/');

        var rest = request.Query.Where(pair => !pair.Key.Equals(QueryName, StringComparison.OrdinalIgnoreCase));
        return path + QueryString.Create(rest);
    }

    private static Task Reject(HttpContext context)
    {
        var response = context.Response;
        response.Headers.CacheControl = "no-store";
        response.StatusCode = StatusCodes.Status401Unauthorized;
        if (!IsApi(context.Request))
        {
            response.ContentType = "text/html; charset=utf-8";
            return response.WriteAsync(NotAuthorizedPage);
        }

        response.ContentType = "application/problem+json; charset=utf-8";
        return response.WriteAsync(BuilderWire.Serialize(BuilderWire.Problem(
            StatusCodes.Status401Unauthorized,
            "Access key required",
            "Provide a valid access key via ?key= or X-Access-Key.")));
    }

    private static bool IsHealthProbe(HttpRequest request) =>
        (HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method))
        && request.Path.Equals("/healthz", StringComparison.OrdinalIgnoreCase);

    private static bool IsApi(HttpRequest request) => request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase);

    private static bool AnyMatches(StringValues candidates, byte[] expectedDigest)
    {
        foreach (var candidate in candidates)
        {
            if (Matches(candidate, expectedDigest))
                return true;
        }

        return false;
    }

    // Both sides are hashed first, so the comparison runs over equal lengths and in constant time.
    private static bool Matches(string? candidate, byte[] expectedDigest) =>
        candidate is not null && CryptographicOperations.FixedTimeEquals(Digest(candidate), expectedDigest);

    private static byte[] Digest(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
}

internal static class AccessKeyGateExtensions
{
    public static WebApplication UseAccessKeyGate(this WebApplication app)
    {
        if (AccessKeyGate.Create(app.Configuration) is { } gate)
            app.Use(gate.InvokeAsync);
        return app;
    }
}
