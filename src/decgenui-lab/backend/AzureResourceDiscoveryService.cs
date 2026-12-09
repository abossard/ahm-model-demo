using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Azure.Core;
using Azure.Identity;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab;

public sealed record AzureDefaultScope(string SubscriptionId, string ResourceGroup);

public sealed class AzureDiscoveryException(HttpStatusCode status, string message) : Exception(message)
{
    public HttpStatusCode Status { get; } = status;
}

/// <summary>Read-only discovery of the Azure resources a health model can cover. It never sees an existing health model.</summary>
public interface IAzureResourceDiscoveryService
{
    /// <summary>The scope that AZURE_SUBSCRIPTION_ID and AZURE_RESOURCE_GROUP name, if both are set.</summary>
    AzureDefaultScope? DefaultScope { get; }

    Task<IReadOnlyList<AzureResourceRecord>> DiscoverAsync(string subscriptionId, string resourceGroup, CancellationToken cancellationToken);
}

/// <summary>
/// Lists a resource group through the Azure Resource Manager REST API with the identity of the BFF. Only GET requests are sent.
/// Discovery is off until a default scope is configured, or A2uiBuilder:AllowAnyScope is true, so a visitor cannot read other groups.
/// </summary>
public sealed partial class AzureResourceDiscoveryService : IAzureResourceDiscoveryService
{
    public const int MaxResources = 250;

    private const string ArmHost = "management.azure.com";
    private const string ApiVersion = "2024-03-01";
    private const int MaxPages = 20;
    private static readonly string[] ArmScopes = ["https://management.azure.com/.default"];

    private readonly HttpClient httpClient;
    private readonly TokenCredential credential;
    private readonly bool allowAnyScope;

    public AzureResourceDiscoveryService(HttpClient httpClient, TokenCredential credential, IConfiguration configuration)
    {
        this.httpClient = httpClient;
        this.credential = credential;
        allowAnyScope = string.Equals(configuration["A2uiBuilder:AllowAnyScope"], "true", StringComparison.OrdinalIgnoreCase);
        var subscription = configuration["AZURE_SUBSCRIPTION_ID"];
        var group = configuration["AZURE_RESOURCE_GROUP"];
        DefaultScope = !string.IsNullOrWhiteSpace(subscription) && !string.IsNullOrWhiteSpace(group)
            ? new AzureDefaultScope(subscription.Trim(), group.Trim())
            : null;
    }

    public AzureDefaultScope? DefaultScope { get; }

    [GeneratedRegex(@"/resourceGroups/(?<group>[^/]+)/", RegexOptions.IgnoreCase)]
    private static partial Regex GroupInId();

    public static bool IsSubscriptionId(string? value) => Guid.TryParseExact(value, "D", out _);

    /// <summary>A resource group name goes into the ARM path as it is, so no name may end in a dot. That also rules out the "." and ".." segments.</summary>
    public static bool IsResourceGroup(string? value) =>
        value is { Length: >= 1 and <= 90 }
        && !value.EndsWith('.')
        && value.All(character => char.IsLetterOrDigit(character) || character is '-' or '_' or '.' or '(' or ')');

    public async Task<IReadOnlyList<AzureResourceRecord>> DiscoverAsync(string subscriptionId, string resourceGroup, CancellationToken cancellationToken)
    {
        if (!IsSubscriptionId(subscriptionId) || !IsResourceGroup(resourceGroup))
            throw new AzureDiscoveryException(HttpStatusCode.BadRequest, "The subscription ID or the resource group name is not valid.");
        if (!Allowed(subscriptionId, resourceGroup))
            throw new AzureDiscoveryException(HttpStatusCode.Forbidden, DefaultScope is null
                ? "Azure discovery is not configured. Set AZURE_SUBSCRIPTION_ID and AZURE_RESOURCE_GROUP."
                : "Azure discovery is limited to the configured subscription and resource group.");

        // Every failure of the identity, the network or the reply is a bad gateway. The text never repeats the exception.
        try
        {
            return await ListAsync(subscriptionId, resourceGroup, cancellationToken);
        }
        catch (AuthenticationFailedException)
        {
            throw new AzureDiscoveryException(HttpStatusCode.BadGateway, "The sign-in to Azure Resource Manager failed.");
        }
        catch (HttpRequestException)
        {
            throw new AzureDiscoveryException(HttpStatusCode.BadGateway, "Azure Resource Manager is unreachable.");
        }
        catch (JsonException)
        {
            throw new AzureDiscoveryException(HttpStatusCode.BadGateway, "Azure Resource Manager returned a reply that is not valid JSON.");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new AzureDiscoveryException(HttpStatusCode.BadGateway, "Azure Resource Manager did not answer in time.");
        }
    }

    private async Task<IReadOnlyList<AzureResourceRecord>> ListAsync(string subscriptionId, string resourceGroup, CancellationToken cancellationToken)
    {
        var token = await credential.GetTokenAsync(new TokenRequestContext(ArmScopes), cancellationToken);
        var resources = new List<AzureResourceRecord>();
        var next = new Uri($"https://{ArmHost}/subscriptions/{Uri.EscapeDataString(subscriptionId)}/resourceGroups/{Uri.EscapeDataString(resourceGroup)}/resources?api-version={ApiVersion}");

        for (var page = 0; next is not null && page < MaxPages && resources.Count < MaxResources; page++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, next);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
            using var response = await httpClient.SendAsync(request, cancellationToken);
            if (!response.IsSuccessStatusCode)
                throw new AzureDiscoveryException(response.StatusCode == HttpStatusCode.NotFound ? HttpStatusCode.NotFound : HttpStatusCode.BadGateway,
                    response.StatusCode == HttpStatusCode.NotFound
                        ? $"Resource group '{resourceGroup}' was not found."
                        : $"Azure Resource Manager returned HTTP {(int)response.StatusCode}.");

            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            if (document.RootElement.ValueKind != JsonValueKind.Object)
                throw new JsonException("The reply is not an object.");
            if (document.RootElement.TryGetProperty("value", out var value) && value.ValueKind == JsonValueKind.Array)
                resources.AddRange(value.EnumerateArray().Select(item => Map(item, resourceGroup)).OfType<AzureResourceRecord>()
                    .Where(resource => !A2uiBuilderAgent.IsHealthModel(resource.Type)));

            // The token goes only to the ARM host: https, the default port and no credentials in the link.
            next = document.RootElement.TryGetProperty("nextLink", out var link) && link.ValueKind == JsonValueKind.String
                && Uri.TryCreate(link.GetString(), UriKind.Absolute, out var parsed) && parsed.Scheme == Uri.UriSchemeHttps
                && string.Equals(parsed.Host, ArmHost, StringComparison.OrdinalIgnoreCase)
                && parsed.IsDefaultPort && string.IsNullOrEmpty(parsed.UserInfo)
                    ? parsed
                    : null;
        }

        return [.. resources.Take(MaxResources)];
    }

    private bool Allowed(string subscriptionId, string resourceGroup) =>
        allowAnyScope
        || (DefaultScope is { } scope
            && string.Equals(scope.SubscriptionId, subscriptionId, StringComparison.OrdinalIgnoreCase)
            && string.Equals(scope.ResourceGroup, resourceGroup, StringComparison.OrdinalIgnoreCase));

    private static AzureResourceRecord? Map(JsonElement item, string fallbackGroup)
    {
        if (item.ValueKind != JsonValueKind.Object)
            return null;

        string? Text(string name) => item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        var id = Text("id");
        var type = Text("type");
        if (!ArmResourceIds.IsValid(id) || string.IsNullOrWhiteSpace(type))
            return null;

        var tags = item.TryGetProperty("tags", out var tagElement) && tagElement.ValueKind == JsonValueKind.Object
            ? tagElement.EnumerateObject().Where(tag => tag.Value.ValueKind == JsonValueKind.String).ToDictionary(tag => tag.Name, tag => tag.Value.GetString()!)
            : [];
        tags.TryAdd("role", AzureMetricCatalog.RoleOf(type));

        return new AzureResourceRecord(
            id!,
            Text("name") ?? id!.Split('/')[^1],
            type,
            GroupInId().Match(id!) is { Success: true } match ? match.Groups["group"].Value : fallbackGroup,
            Text("location") ?? "global",
            "Unknown",
            AzureMetricCatalog.MetricsOf(type),
            Tags: tags);
    }
}
