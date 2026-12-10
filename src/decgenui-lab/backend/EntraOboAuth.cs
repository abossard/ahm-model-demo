using System.Collections.Concurrent;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Azure.Core;
using Azure.Identity;

namespace DecGenUiLab;

public sealed record EntraAuthConfig(
    string AuthMode,
    string? ClientId = null,
    string? ApiScope = null,
    string? HomeDirectory = null);

public sealed record EntraCaller(
    string TenantId,
    string ObjectId,
    string Name,
    string Assertion,
    DateTimeOffset ExpiresAt);

public sealed class EntraAuthException(
    HttpStatusCode status,
    string errorCode,
    string title,
    string detail,
    string? claims = null) : Exception(detail)
{
    public HttpStatusCode Status { get; } = status;
    public string ErrorCode { get; } = errorCode;
    public string Title { get; } = title;
    public string? Claims { get; } = claims;
}

/// <summary>
/// Validates Entra delegated user bearer tokens and exchanges them on behalf of the caller for Azure Resource Manager tokens,
/// mirroring src/web/app/auth.py and src/web/app/obo.py. When Entra is not configured, resolves null so local DefaultAzureCredential is used.
/// </summary>
public interface IEntraOboService
{
    EntraAuthConfig Config { get; }
    bool IsEntraEnabled { get; }
    Task<TokenCredential?> ResolveUserAzureCredentialAsync(HttpContext context, CancellationToken cancellationToken);
}

public sealed record EntraTokenRules(
    string HomeTenantId,
    string ClientId,
    string Scope,
    IReadOnlySet<string> AllowedTenants)
{
    public const string AuthorityHost = "https://login.microsoftonline.com";
    public const string ConsumersTenantId = "9188040d-6c67-4c5b-b112-36a304b66dad";
    public const int MaxTokenChars = 16 * 1024;
    public static readonly TimeSpan ClockLeeway = TimeSpan.FromSeconds(60);

    public string IssuerFor(string tenantId) => $"{AuthorityHost}/{tenantId}/v2.0";

    public bool MatchesAudience(string audience) =>
        string.Equals(audience, ClientId, StringComparison.OrdinalIgnoreCase)
        || string.Equals(audience, $"api://{ClientId}", StringComparison.OrdinalIgnoreCase);

    public string? TenantRefusal(string tenantId)
    {
        if (string.Equals(tenantId, ConsumersTenantId, StringComparison.OrdinalIgnoreCase))
            return "personal_account";
        if (AllowedTenants.Count > 0
            && !AllowedTenants.Contains(tenantId)
            && !string.Equals(tenantId, HomeTenantId, StringComparison.OrdinalIgnoreCase))
        {
            return "tenant_not_allowed";
        }
        return null;
    }
}

/// <summary>Pure JWT bearer parsing and claim verification matching src/web/app/auth.py.</summary>
public static class EntraJwtChecks
{
    public static string ExtractBearer(string? authorizationHeader)
    {
        if (string.IsNullOrWhiteSpace(authorizationHeader))
            throw new EntraAuthException(HttpStatusCode.Unauthorized, "sign_in_required", "Sign in required", "Sign in with Microsoft to access your Azure resource groups.");

        var parts = authorizationHeader.Split(' ');
        if (parts.Length != 2
            || !string.Equals(parts[0], "Bearer", StringComparison.OrdinalIgnoreCase)
            || string.IsNullOrEmpty(parts[1])
            || parts[1].Length > EntraTokenRules.MaxTokenChars)
        {
            throw new EntraAuthException(HttpStatusCode.Unauthorized, "malformed_token", "Invalid authorization header", "Authorization must be a valid Bearer token.");
        }

        return parts[1];
    }

    public static (string HeaderB64, string PayloadB64, byte[] Signature, string KeyId, JsonElement Payload) ParseTokenParts(string jwt)
    {
        var segments = jwt.Split('.');
        if (segments.Length != 3 || segments.Any(string.IsNullOrEmpty))
            throw new EntraAuthException(HttpStatusCode.Unauthorized, "malformed_token", "Invalid token", "The bearer token is not a valid JWT.");

        try
        {
            var headerBytes = Base64UrlDecode(segments[0]);
            var payloadBytes = Base64UrlDecode(segments[1]);
            var signature = Base64UrlDecode(segments[2]);

            using var headerDoc = JsonDocument.Parse(headerBytes);
            var header = headerDoc.RootElement;
            if (header.ValueKind != JsonValueKind.Object)
                throw new EntraAuthException(HttpStatusCode.Unauthorized, "malformed_token", "Invalid token header", "The JWT header is not an object.");

            var alg = header.TryGetProperty("alg", out var algProp) && algProp.ValueKind == JsonValueKind.String ? algProp.GetString() : null;
            var kid = header.TryGetProperty("kid", out var kidProp) && kidProp.ValueKind == JsonValueKind.String ? kidProp.GetString() : null;
            if (!string.Equals(alg, "RS256", StringComparison.Ordinal) || string.IsNullOrWhiteSpace(kid))
                throw new EntraAuthException(HttpStatusCode.Unauthorized, "unsupported_alg", "Invalid token header", "Only RS256 Entra tokens with a key ID are accepted.");

            using var payloadDoc = JsonDocument.Parse(payloadBytes);
            if (payloadDoc.RootElement.ValueKind != JsonValueKind.Object)
                throw new EntraAuthException(HttpStatusCode.Unauthorized, "malformed_token", "Invalid token payload", "The JWT payload is not an object.");

            return (segments[0], segments[1], signature, kid, payloadDoc.RootElement.Clone());
        }
        catch (EntraAuthException)
        {
            throw;
        }
        catch (Exception)
        {
            throw new EntraAuthException(HttpStatusCode.Unauthorized, "malformed_token", "Invalid token", "Could not decode the bearer token.");
        }
    }

    public static EntraCaller CheckClaims(JsonElement claims, string rawAssertion, EntraTokenRules rules, DateTimeOffset now)
    {
        var tenant = StringClaim(claims, "tid");
        if (tenant is null || !Guid.TryParseExact(tenant, "D", out _))
            throw Invalid("tenant", "The token does not contain a valid directory (tid) claim.");
        tenant = tenant.ToLowerInvariant();

        var issuer = StringClaim(claims, "iss");
        if (!string.Equals(issuer, rules.IssuerFor(tenant), StringComparison.Ordinal))
            throw Invalid("issuer", "The token issuer does not match its directory.");

        if (!HasAllowedAudience(claims, rules))
            throw Invalid("audience", "The token audience does not match this application.");

        if (!TryNumericClaim(claims, "exp", out var expUnix))
            throw Invalid("claims", "The token is missing an expiration claim.");
        var expiresAt = DateTimeOffset.FromUnixTimeSeconds((long)expUnix);
        if (now > expiresAt + EntraTokenRules.ClockLeeway)
            throw Invalid("expired", "The sign-in token has expired. Sign in again.");

        if (claims.TryGetProperty("nbf", out var nbfProp) && nbfProp.ValueKind != JsonValueKind.Null)
        {
            if (!TryNumericClaim(claims, "nbf", out var nbfUnix)
                || now + EntraTokenRules.ClockLeeway < DateTimeOffset.FromUnixTimeSeconds((long)nbfUnix))
            {
                throw Invalid("not_yet_valid", "The sign-in token is not valid yet.");
            }
        }

        var oid = StringClaim(claims, "oid");
        if (oid is null || !Guid.TryParseExact(oid, "D", out _))
            throw Invalid("claims", "The token is missing a valid user object identifier.");

        var idtyp = StringClaim(claims, "idtyp");
        var scp = StringClaim(claims, "scp");
        if (string.Equals(idtyp, "app", StringComparison.OrdinalIgnoreCase)
            || (scp is null && claims.TryGetProperty("roles", out _)))
        {
            throw Invalid("app_only", "An application-only token cannot be used here.");
        }

        if (scp is null || !scp.Split(' ', StringSplitOptions.RemoveEmptyEntries).Contains(rules.Scope, StringComparer.Ordinal))
            throw Invalid("scope", "The token does not include the required delegated scope.");

        if (rules.TenantRefusal(tenant) is { } refusal)
        {
            var detail = refusal == "personal_account"
                ? "Personal Microsoft accounts must sign in to an Azure directory."
                : "This directory is not allowed to use this deployment.";
            throw new EntraAuthException(HttpStatusCode.Forbidden, refusal, "Directory refused", detail);
        }

        var name = StringClaim(claims, "name") ?? StringClaim(claims, "preferred_username") ?? "";
        return new EntraCaller(tenant, oid.ToLowerInvariant(), name, rawAssertion, expiresAt);
    }

    public static byte[] Base64UrlDecode(string input)
    {
        var padded = input.Replace('-', '+').Replace('_', '/');
        padded = (padded.Length % 4) switch
        {
            2 => padded + "==",
            3 => padded + "=",
            _ => padded
        };
        return Convert.FromBase64String(padded);
    }

    private static bool HasAllowedAudience(JsonElement claims, EntraTokenRules rules)
    {
        if (!claims.TryGetProperty("aud", out var aud))
            return false;
        if (aud.ValueKind == JsonValueKind.String)
            return rules.MatchesAudience(aud.GetString() ?? "");
        if (aud.ValueKind == JsonValueKind.Array)
            return aud.EnumerateArray().Any(item => item.ValueKind == JsonValueKind.String && rules.MatchesAudience(item.GetString() ?? ""));
        return false;
    }

    private static string? StringClaim(JsonElement claims, string name) =>
        claims.TryGetProperty(name, out var prop) && prop.ValueKind == JsonValueKind.String ? prop.GetString() : null;

    private static bool TryNumericClaim(JsonElement claims, string name, out double value)
    {
        if (claims.TryGetProperty(name, out var prop) && prop.ValueKind == JsonValueKind.Number && prop.TryGetDouble(out value))
            return true;
        value = 0;
        return false;
    }

    private static EntraAuthException Invalid(string code, string detail) =>
        new(HttpStatusCode.Unauthorized, code, "Authentication failed", detail);
}

/// <summary>Caches Entra common v2.0 RS256 signing keys with 1-hour TTL and 30-second refresh cooldown.</summary>
internal sealed class EntraJwksCache(HttpClient httpClient, TimeProvider clock)
{
    private const string JwksUrl = $"{EntraTokenRules.AuthorityHost}/common/discovery/v2.0/keys";
    private static readonly TimeSpan CacheTtl = TimeSpan.FromHours(1);
    private static readonly TimeSpan RefreshCooldown = TimeSpan.FromSeconds(30);

    private readonly SemaphoreSlim refreshLock = new(1, 1);
    private Dictionary<string, RSAParameters> keys = new(StringComparer.Ordinal);
    private DateTimeOffset fetchedAt = DateTimeOffset.MinValue;

    public async Task<RSAParameters?> GetKeyAsync(string kid, CancellationToken cancellationToken)
    {
        var now = clock.GetUtcNow();
        if (now - fetchedAt < CacheTtl && keys.TryGetValue(kid, out var cached))
            return cached;

        await refreshLock.WaitAsync(cancellationToken);
        try
        {
            now = clock.GetUtcNow();
            if (now - fetchedAt < CacheTtl && keys.TryGetValue(kid, out cached))
                return cached;
            if (now - fetchedAt < RefreshCooldown && keys.Count > 0)
                return keys.TryGetValue(kid, out cached) ? cached : null;

            using var response = await httpClient.GetAsync(JwksUrl, cancellationToken);
            if (!response.IsSuccessStatusCode)
                throw new EntraAuthException(HttpStatusCode.ServiceUnavailable, "auth_unavailable", "Entra signing keys unavailable", $"Could not read Entra signing keys (HTTP {(int)response.StatusCode}).");

            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            var parsed = new Dictionary<string, RSAParameters>(StringComparer.Ordinal);
            if (document.RootElement.TryGetProperty("keys", out var keyList) && keyList.ValueKind == JsonValueKind.Array)
            {
                foreach (var entry in keyList.EnumerateArray())
                {
                    if (entry.ValueKind != JsonValueKind.Object)
                        continue;
                    var id = entry.TryGetProperty("kid", out var kidProp) && kidProp.ValueKind == JsonValueKind.String ? kidProp.GetString() : null;
                    var n = entry.TryGetProperty("n", out var nProp) && nProp.ValueKind == JsonValueKind.String ? nProp.GetString() : null;
                    var e = entry.TryGetProperty("e", out var eProp) && eProp.ValueKind == JsonValueKind.String ? eProp.GetString() : null;
                    if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(n) || string.IsNullOrEmpty(e))
                        continue;
                    parsed[id] = new RSAParameters
                    {
                        Modulus = EntraJwtChecks.Base64UrlDecode(n),
                        Exponent = EntraJwtChecks.Base64UrlDecode(e)
                    };
                }
            }

            keys = parsed;
            fetchedAt = clock.GetUtcNow();
            return keys.TryGetValue(kid, out var found) ? found : null;
        }
        catch (EntraAuthException)
        {
            throw;
        }
        catch (Exception)
        {
            throw new EntraAuthException(HttpStatusCode.ServiceUnavailable, "auth_unavailable", "Entra signing keys unavailable", "Could not contact Entra to verify the sign-in token.");
        }
        finally
        {
            refreshLock.Release();
        }
    }
}

public sealed class EntraOboService : IEntraOboService
{
    private const string TokenExchangeScope = "api://AzureADTokenExchange/.default";
    private const string ArmDelegatedScope = "https://management.azure.com/user_impersonation";
    private const string ArmDefaultScope = "https://management.azure.com/.default";
    private const int MaxCachedTokens = 256;
    private static readonly TimeSpan ExpiryMargin = TimeSpan.FromSeconds(300);
    private static readonly int[] ConsentErrorCodes = [65001];
    private static readonly int[] InteractionErrorCodes = [50076, 50079, 50158, 500133];
    private static readonly HashSet<string> InteractionSuberrors = new(StringComparer.OrdinalIgnoreCase)
    {
        "basic_action", "additional_action", "message_only", "user_password_expired"
    };

    private readonly HttpClient httpClient;
    private readonly TokenCredential? assertionCredential;
    private readonly string? clientSecret;
    private readonly EntraTokenRules? rules;
    private readonly EntraJwksCache? jwks;
    private readonly Func<string, CancellationToken, Task<RSAParameters?>>? keyResolver;
    private readonly TimeProvider clock;
    private readonly ConcurrentDictionary<string, AccessToken> tokenCache = new(StringComparer.Ordinal);

    public EntraOboService(
        HttpClient httpClient,
        IConfiguration configuration,
        TokenCredential? assertionCredential = null,
        Func<string, CancellationToken, Task<RSAParameters?>>? keyResolver = null,
        TimeProvider? timeProvider = null)
    {
        this.httpClient = httpClient;
        clock = timeProvider ?? TimeProvider.System;
        this.keyResolver = keyResolver;

        var requestedMode = configuration["AUTH_MODE"]?.Trim().ToLowerInvariant();
        var tenantId = configuration["ENTRA_TENANT_ID"]?.Trim();
        var clientId = configuration["ENTRA_CLIENT_ID"]?.Trim();
        var apiScope = configuration["ENTRA_API_SCOPE"]?.Trim();
        var allowedRaw = configuration["ENTRA_ALLOWED_TENANTS"] ?? "";
        clientSecret = string.IsNullOrWhiteSpace(configuration["ENTRA_CLIENT_SECRET"]) ? null : configuration["ENTRA_CLIENT_SECRET"]!.Trim();

        var hasEntraConfig = !string.IsNullOrEmpty(tenantId) && !string.IsNullOrEmpty(clientId) && !string.IsNullOrEmpty(apiScope);
        var useEntra = requestedMode switch
        {
            "local" => false,
            "entra" => hasEntraConfig ? true : throw new InvalidOperationException("AUTH_MODE=entra requires ENTRA_TENANT_ID, ENTRA_CLIENT_ID and ENTRA_API_SCOPE."),
            _ => hasEntraConfig
        };

        if (!useEntra)
        {
            Config = new EntraAuthConfig("local");
            return;
        }

        var allowed = allowedRaw
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(item => item.ToLowerInvariant())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var scopeName = apiScope!.Split('/')[^1];
        rules = new EntraTokenRules(tenantId!.ToLowerInvariant(), clientId!, scopeName, allowed);
        jwks = keyResolver is null ? new EntraJwksCache(httpClient, clock) : null;
        Config = new EntraAuthConfig("entra", clientId, apiScope, tenantId);

        if (clientSecret is null)
        {
            var managedIdentityClientId = configuration["AZURE_CLIENT_ID"]?.Trim();
            this.assertionCredential = assertionCredential
                ?? (string.IsNullOrEmpty(managedIdentityClientId)
                    ? new DefaultAzureCredential()
                    : new ManagedIdentityCredential(ManagedIdentityId.FromUserAssignedClientId(managedIdentityClientId)));
        }
    }

    public EntraAuthConfig Config { get; }
    public bool IsEntraEnabled => rules is not null;

    public async Task<TokenCredential?> ResolveUserAzureCredentialAsync(HttpContext context, CancellationToken cancellationToken)
    {
        if (!IsEntraEnabled)
            return null;

        var caller = await VerifyUserAsync(context.Request.Headers.Authorization.ToString(), cancellationToken);
        return new OboUserTokenCredential(this, caller);
    }

    public async Task<EntraCaller> VerifyUserAsync(string? authorizationHeader, CancellationToken cancellationToken)
    {
        if (rules is null)
            throw new InvalidOperationException("Entra authentication is not configured.");

        var rawToken = EntraJwtChecks.ExtractBearer(authorizationHeader);
        var (headerB64, payloadB64, signature, kid, payload) = EntraJwtChecks.ParseTokenParts(rawToken);
        var rsaParameters = keyResolver is not null
            ? await keyResolver(kid, cancellationToken)
            : await jwks!.GetKeyAsync(kid, cancellationToken);
        if (rsaParameters is null)
            throw new EntraAuthException(HttpStatusCode.Unauthorized, "unknown_key", "Authentication failed", "The token signing key is not recognized.");

        using var rsa = RSA.Create();
        rsa.ImportParameters(rsaParameters.Value);
        var signingInput = Encoding.ASCII.GetBytes($"{headerB64}.{payloadB64}");
        if (!rsa.VerifyData(signingInput, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
            throw new EntraAuthException(HttpStatusCode.Unauthorized, "invalid_signature", "Authentication failed", "The token signature is not valid.");

        return EntraJwtChecks.CheckClaims(payload, rawToken, rules, clock.GetUtcNow());
    }

    public async Task<AccessToken> ExchangeForArmAsync(EntraCaller caller, string[] requestedScopes, string? claims, CancellationToken cancellationToken)
    {
        if (rules is null)
            throw new InvalidOperationException("Entra authentication is not configured.");

        var scope = string.Join(' ', requestedScopes.Select(s => string.Equals(s, ArmDefaultScope, StringComparison.OrdinalIgnoreCase) ? ArmDelegatedScope : s));
        if (string.IsNullOrWhiteSpace(scope))
            scope = ArmDelegatedScope;

        var now = clock.GetUtcNow();
        var cacheKey = $"{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(caller.Assertion)))}|{caller.TenantId}|{scope}";
        if (claims is null && tokenCache.TryGetValue(cacheKey, out var cached) && cached.ExpiresOn - now > ExpiryMargin)
            return cached;

        var form = new Dictionary<string, string>
        {
            ["grant_type"] = "urn:ietf:params:oauth:grant-type:jwt-bearer",
            ["client_id"] = rules.ClientId,
            ["assertion"] = caller.Assertion,
            ["scope"] = scope,
            ["requested_token_use"] = "on_behalf_of"
        };
        if (!string.IsNullOrWhiteSpace(claims))
            form["claims"] = claims;

        if (clientSecret is not null)
        {
            form["client_secret"] = clientSecret;
        }
        else
        {
            AccessToken miToken;
            try
            {
                miToken = await assertionCredential!.GetTokenAsync(new TokenRequestContext([TokenExchangeScope]), cancellationToken);
            }
            catch (AuthenticationFailedException)
            {
                throw new EntraAuthException(HttpStatusCode.BadGateway, "obo_unavailable", "On-behalf-of exchange unavailable", "Could not acquire a managed identity assertion for Entra OBO.");
            }
            form["client_assertion_type"] = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
            form["client_assertion"] = miToken.Token;
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, $"{EntraTokenRules.AuthorityHost}/{Uri.EscapeDataString(caller.TenantId)}/oauth2/v2.0/token")
        {
            Content = new FormUrlEncodedContent(form)
        };
        HttpResponseMessage response;
        try
        {
            response = await httpClient.SendAsync(request, cancellationToken);
        }
        catch (HttpRequestException)
        {
            throw new EntraAuthException(HttpStatusCode.BadGateway, "obo_unavailable", "On-behalf-of exchange unavailable", "Entra token endpoint is unreachable.");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new EntraAuthException(HttpStatusCode.BadGateway, "obo_timeout", "On-behalf-of exchange timed out", "Entra token endpoint did not answer in time.");
        }

        using (response)
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            JsonDocument doc;
            try
            {
                doc = JsonDocument.Parse(body);
            }
            catch (JsonException)
            {
                throw new EntraAuthException(HttpStatusCode.BadGateway, "obo_invalid_reply", "On-behalf-of exchange failed", "Entra returned a reply that is not valid JSON.");
            }

            using (doc)
            {
                var root = doc.RootElement;
                if (response.IsSuccessStatusCode
                    && root.TryGetProperty("access_token", out var tokenProp)
                    && tokenProp.ValueKind == JsonValueKind.String)
                {
                    var expiresIn = root.TryGetProperty("expires_in", out var expProp) && expProp.TryGetInt64(out var seconds) ? seconds : 3600;
                    var accessToken = new AccessToken(tokenProp.GetString()!, now.AddSeconds(expiresIn));
                    if (claims is null)
                    {
                        if (tokenCache.Count >= MaxCachedTokens)
                            tokenCache.Clear();
                        tokenCache[cacheKey] = accessToken;
                    }
                    return accessToken;
                }

                throw MapOboFailure(root);
            }
        }
    }

    public static EntraAuthException MapOboFailure(JsonElement root)
    {
        var error = root.TryGetProperty("error", out var e) && e.ValueKind == JsonValueKind.String ? e.GetString() ?? "" : "";
        var suberror = root.TryGetProperty("suberror", out var s) && s.ValueKind == JsonValueKind.String ? s.GetString() ?? "" : "";
        var description = root.TryGetProperty("error_description", out var d) && d.ValueKind == JsonValueKind.String ? d.GetString() ?? "" : "";
        var claims = root.TryGetProperty("claims", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null;
        var codes = root.TryGetProperty("error_codes", out var ec) && ec.ValueKind == JsonValueKind.Array
            ? ec.EnumerateArray().Where(item => item.TryGetInt32(out _)).Select(item => item.GetInt32()).ToArray()
            : [];

        if (string.Equals(error, "consent_required", StringComparison.OrdinalIgnoreCase)
            || string.Equals(suberror, "consent_required", StringComparison.OrdinalIgnoreCase)
            || codes.Any(code => ConsentErrorCodes.Contains(code))
            || description.Contains("AADSTS65001", StringComparison.OrdinalIgnoreCase))
        {
            return new EntraAuthException(HttpStatusCode.Forbidden, "consent_required", "Azure consent required", "Consent is required to read Azure Resource Manager on your behalf.");
        }

        if (!string.IsNullOrEmpty(claims)
            || string.Equals(error, "interaction_required", StringComparison.OrdinalIgnoreCase)
            || InteractionSuberrors.Contains(suberror)
            || codes.Any(code => InteractionErrorCodes.Contains(code)))
        {
            return new EntraAuthException(HttpStatusCode.Unauthorized, "interaction_required", "Additional sign-in required", "Sign in again to satisfy your directory's access policy.", claims);
        }

        return new EntraAuthException(HttpStatusCode.Unauthorized, "obo_failed", "On-behalf-of exchange failed", $"The on-behalf-of exchange failed ({(string.IsNullOrEmpty(error) ? "unknown" : error)}).");
    }

    private sealed class OboUserTokenCredential(EntraOboService obo, EntraCaller caller) : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            GetTokenAsync(requestContext, cancellationToken).AsTask().GetAwaiter().GetResult();

        public override async ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            await obo.ExchangeForArmAsync(caller, requestContext.Scopes, requestContext.Claims, cancellationToken);
    }
}
