using System.Security.Cryptography;
using System.Text;
using DecGenUiLab.Core;
using Microsoft.AspNetCore.DataProtection;

namespace DecGenUiLab;

internal sealed class OwnerIdentityService
{
    public const string CookieName = "decgenui_owner";
    private readonly byte[]? hmacKey;
    private readonly IDataProtector? protector;
    private readonly bool forceSecureCookies;

    public OwnerIdentityService(IDataProtectionProvider dataProtection, IConfiguration configuration)
    {
        var configuredKey = configuration["DECGENUI_OWNER_KEY"];
        if (!string.IsNullOrWhiteSpace(configuredKey))
        {
            hmacKey = SHA256.HashData(Encoding.UTF8.GetBytes(configuredKey.Trim()));
        }
        else
        {
            protector = dataProtection.CreateProtector("DecGenUiLab.OwnerCookie.v1");
        }

        forceSecureCookies = string.Equals(
            configuration["DECGENUI_REQUIRE_HTTPS_COOKIES"],
            "true",
            StringComparison.OrdinalIgnoreCase);
    }

    public string GetOrIssueOwnerId(HttpContext context)
    {
        if (TryReadOwnerId(context, out var existing))
            return existing;

        var minted = "own_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        var signed = Protect(minted);
        context.Response.Cookies.Append(CookieName, signed, new CookieOptions
        {
            HttpOnly = true,
            IsEssential = true,
            SameSite = SameSiteMode.Lax,
            Secure = forceSecureCookies || context.Request.IsHttps,
            Path = "/",
            MaxAge = TimeSpan.FromDays(30)
        });
        return minted;
    }

    public bool TryReadOwnerId(HttpContext context, out string ownerId)
    {
        ownerId = string.Empty;
        if (!context.Request.Cookies.TryGetValue(CookieName, out var raw) || string.IsNullOrWhiteSpace(raw))
            return false;

        if (!TryUnprotect(raw, out var value) || !SessionIdentifiers.IsValidOwnerId(value))
            return false;

        ownerId = value;
        return true;
    }

    private string Protect(string ownerId)
    {
        if (hmacKey is not null)
        {
            var mac = HMACSHA256.HashData(hmacKey, Encoding.UTF8.GetBytes(ownerId));
            return $"{ownerId}.{Convert.ToHexString(mac).ToLowerInvariant()}";
        }

        return protector!.Protect(ownerId);
    }

    private bool TryUnprotect(string raw, out string ownerId)
    {
        ownerId = string.Empty;
        if (hmacKey is not null)
        {
            var dot = raw.IndexOf('.');
            if (dot <= 0 || dot >= raw.Length - 1)
                return false;
            var candidate = raw[..dot];
            var givenHex = raw[(dot + 1)..];
            byte[] givenBytes;
            try
            {
                givenBytes = Convert.FromHexString(givenHex);
            }
            catch (FormatException)
            {
                return false;
            }

            var expectedBytes = HMACSHA256.HashData(hmacKey, Encoding.UTF8.GetBytes(candidate));
            if (!CryptographicOperations.FixedTimeEquals(givenBytes, expectedBytes))
                return false;

            ownerId = candidate;
            return true;
        }

        try
        {
            ownerId = protector!.Unprotect(raw);
            return true;
        }
        catch (CryptographicException)
        {
            return false;
        }
    }
}
