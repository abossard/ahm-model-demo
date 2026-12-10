using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Azure.Core;
using Azure.Identity;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab;

public sealed record AzureDefaultScope(string SubscriptionId, string ResourceGroup);

public sealed record AzureResourceGroupRecord(
    string SubscriptionId,
    string ResourceGroup,
    string Location,
    string? SubscriptionName = null);

public sealed class AzureDiscoveryException(HttpStatusCode status, string message) : Exception(message)
{
    public HttpStatusCode Status { get; } = status;
}

/// <summary>Read-only discovery of the Azure resources a health model can cover. It never sees an existing health model.</summary>
public interface IAzureResourceDiscoveryService
{
    /// <summary>The scope that AZURE_SUBSCRIPTION_ID and AZURE_RESOURCE_GROUP name, if both are set.</summary>
    AzureDefaultScope? DefaultScope { get; }

    /// <summary>True when discovery is allowed beyond DefaultScope using the BFF credential.</summary>
    bool AllowAnyScope => false;

    Task<IReadOnlyList<AzureResourceGroupRecord>> ListResourceGroupsAsync(CancellationToken cancellationToken, TokenCredential? userCredential = null);

    Task<IReadOnlyList<AzureResourceRecord>> DiscoverAsync(string subscriptionId, string resourceGroup, CancellationToken cancellationToken, TokenCredential? userCredential = null);
}

/// <summary>
/// Lists subscriptions, resource groups and resources through the Azure Resource Manager REST API with the identity of the BFF. Only GET requests are sent.
/// Discovery is off until a default scope is configured, or A2uiBuilder:AllowAnyScope is true, so a visitor cannot read other groups.
/// </summary>
public sealed partial class AzureResourceDiscoveryService : IAzureResourceDiscoveryService
{
    public const int MaxResources = 250;
    public const int MaxSubscriptions = 50;
    public const int MaxResourceGroups = 500;

    private const string ArmHost = "management.azure.com";
    private const string ApiVersion = "2024-03-01";
    private const string SubscriptionsApiVersion = "2022-12-01";
    private const int MaxPages = 20;
    private const int MaxConcurrentSubscriptionReads = 6;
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
    public bool AllowAnyScope => allowAnyScope;

    [GeneratedRegex(@"/resourceGroups/(?<group>[^/]+)/", RegexOptions.IgnoreCase)]
    private static partial Regex GroupInId();

    public static bool IsSubscriptionId(string? value) => Guid.TryParseExact(value, "D", out _);

    /// <summary>A resource group name goes into the ARM path as it is, so no name may end in a dot. That also rules out the "." and ".." segments.</summary>
    public static bool IsResourceGroup(string? value) =>
        value is { Length: >= 1 and <= 90 }
        && !value.EndsWith('.')
        && value.All(character => char.IsLetterOrDigit(character) || character is '-' or '_' or '.' or '(' or ')');

    public async Task<IReadOnlyList<AzureResourceGroupRecord>> ListResourceGroupsAsync(CancellationToken cancellationToken, TokenCredential? userCredential = null)
    {
        if (userCredential is null && !allowAnyScope)
        {
            if (DefaultScope is null)
                throw new AzureDiscoveryException(HttpStatusCode.Forbidden, "Azure discovery is not configured. Set AZURE_SUBSCRIPTION_ID and AZURE_RESOURCE_GROUP.");
            return [new AzureResourceGroupRecord(DefaultScope.SubscriptionId, DefaultScope.ResourceGroup, "")];
        }

        return await RunArmAsync(ct => ListAllResourceGroupsAsync(userCredential ?? credential, userCredential is null, ct), cancellationToken);
    }

    public async Task<IReadOnlyList<AzureResourceRecord>> DiscoverAsync(string subscriptionId, string resourceGroup, CancellationToken cancellationToken, TokenCredential? userCredential = null)
    {
        if (!IsSubscriptionId(subscriptionId) || !IsResourceGroup(resourceGroup))
            throw new AzureDiscoveryException(HttpStatusCode.BadRequest, "The subscription ID or the resource group name is not valid.");
        if (userCredential is null && !Allowed(subscriptionId, resourceGroup))
            throw new AzureDiscoveryException(HttpStatusCode.Forbidden, DefaultScope is null
                ? "Azure discovery is not configured. Set AZURE_SUBSCRIPTION_ID and AZURE_RESOURCE_GROUP."
                : "Azure discovery is limited to the configured subscription and resource group.");

        return await RunArmAsync(ct => ListAsync(userCredential ?? credential, subscriptionId, resourceGroup, ct), cancellationToken);
    }

    // Every failure of the identity, the network or the reply is a bad gateway. The text never repeats the exception.
    private static async Task<T> RunArmAsync<T>(Func<CancellationToken, Task<T>> action, CancellationToken cancellationToken)
    {
        try
        {
            return await action(cancellationToken);
        }
        catch (EntraAuthException)
        {
            throw;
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

    private async Task<IReadOnlyList<AzureResourceGroupRecord>> ListAllResourceGroupsAsync(TokenCredential activeCredential, bool allowDefaultFallback, CancellationToken cancellationToken)
    {
        var token = (await activeCredential.GetTokenAsync(new TokenRequestContext(ArmScopes), cancellationToken)).Token;
        var subscriptions = await ListSubscriptionsAsync(token, cancellationToken);
        if (subscriptions.Count == 0 && allowDefaultFallback && DefaultScope is { } fallback)
            subscriptions.Add((fallback.SubscriptionId, null));

        using var gate = new SemaphoreSlim(MaxConcurrentSubscriptionReads);
        var tasks = subscriptions.Select(async subscription =>
        {
            await gate.WaitAsync(cancellationToken);
            try
            {
                return await ListGroupsInSubscriptionAsync(token, subscription.Id, subscription.DisplayName, cancellationToken);
            }
            finally
            {
                gate.Release();
            }
        }).ToArray();

        var batches = await Task.WhenAll(tasks);
        var deduped = new Dictionary<string, AzureResourceGroupRecord>(StringComparer.OrdinalIgnoreCase);
        foreach (var batch in batches)
        {
            foreach (var group in batch)
                deduped.TryAdd($"{group.SubscriptionId}/{group.ResourceGroup}", group);
        }

        if (deduped.Count == 0 && allowDefaultFallback && DefaultScope is { } defaultScope)
            deduped[$"{defaultScope.SubscriptionId}/{defaultScope.ResourceGroup}"] =
                new AzureResourceGroupRecord(defaultScope.SubscriptionId, defaultScope.ResourceGroup, "");

        return [.. deduped.Values
            .OrderBy(item => item.ResourceGroup, StringComparer.OrdinalIgnoreCase)
            .ThenBy(item => item.SubscriptionId, StringComparer.OrdinalIgnoreCase)
            .Take(MaxResourceGroups)];
    }

    private async Task<List<(string Id, string? DisplayName)>> ListSubscriptionsAsync(string bearerToken, CancellationToken cancellationToken)
    {
        var subscriptions = new List<(string Id, string? DisplayName)>();
        var next = new Uri($"https://{ArmHost}/subscriptions?api-version={SubscriptionsApiVersion}");

        for (var page = 0; next is not null && page < MaxPages && subscriptions.Count < MaxSubscriptions; page++)
        {
            using var document = await GetArmJsonAsync(next, bearerToken, notFoundMessage: null, allowForbiddenOrNotFound: false, cancellationToken);
            if (document is null)
                break;

            if (document.RootElement.TryGetProperty("value", out var value) && value.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in value.EnumerateArray())
                {
                    if (item.ValueKind != JsonValueKind.Object)
                        continue;
                    var state = TextOf(item, "state");
                    if (state is not null && !string.Equals(state, "Enabled", StringComparison.OrdinalIgnoreCase))
                        continue;
                    var id = TextOf(item, "subscriptionId");
                    if (!IsSubscriptionId(id))
                        continue;
                    var displayName = TextOf(item, "displayName");
                    subscriptions.Add((id!, string.IsNullOrWhiteSpace(displayName) ? null : displayName.Trim()));
                    if (subscriptions.Count >= MaxSubscriptions)
                        break;
                }
            }

            next = SafeNextLink(document.RootElement);
        }

        return subscriptions;
    }

    private async Task<List<AzureResourceGroupRecord>> ListGroupsInSubscriptionAsync(
        string bearerToken, string subscriptionId, string? subscriptionName, CancellationToken cancellationToken)
    {
        var groups = new List<AzureResourceGroupRecord>();
        var next = new Uri($"https://{ArmHost}/subscriptions/{Uri.EscapeDataString(subscriptionId)}/resourcegroups?api-version={ApiVersion}");

        for (var page = 0; next is not null && page < MaxPages && groups.Count < MaxResourceGroups; page++)
        {
            using var document = await GetArmJsonAsync(next, bearerToken, notFoundMessage: null, allowForbiddenOrNotFound: true, cancellationToken);
            if (document is null)
                break;

            if (document.RootElement.TryGetProperty("value", out var value) && value.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in value.EnumerateArray())
                {
                    if (item.ValueKind != JsonValueKind.Object)
                        continue;
                    var name = TextOf(item, "name");
                    if (!IsResourceGroup(name))
                        continue;
                    groups.Add(new AzureResourceGroupRecord(
                        subscriptionId,
                        name!,
                        TextOf(item, "location") ?? "",
                        subscriptionName));
                    if (groups.Count >= MaxResourceGroups)
                        break;
                }
            }

            next = SafeNextLink(document.RootElement);
        }

        return groups;
    }

    private async Task<IReadOnlyList<AzureResourceRecord>> ListAsync(TokenCredential activeCredential, string subscriptionId, string resourceGroup, CancellationToken cancellationToken)
    {
        var token = (await activeCredential.GetTokenAsync(new TokenRequestContext(ArmScopes), cancellationToken)).Token;
        var resources = new List<AzureResourceRecord>();
        var next = new Uri($"https://{ArmHost}/subscriptions/{Uri.EscapeDataString(subscriptionId)}/resourceGroups/{Uri.EscapeDataString(resourceGroup)}/resources?api-version={ApiVersion}");

        for (var page = 0; next is not null && page < MaxPages && resources.Count < MaxResources; page++)
        {
            using var document = await GetArmJsonAsync(next, token, $"Resource group '{resourceGroup}' was not found.", allowForbiddenOrNotFound: false, cancellationToken);
            if (document is null)
                break;

            if (document.RootElement.TryGetProperty("value", out var value) && value.ValueKind == JsonValueKind.Array)
                resources.AddRange(value.EnumerateArray().Select(item => Map(item, resourceGroup)).OfType<AzureResourceRecord>()
                    .Where(resource => !A2uiBuilderAgent.IsHealthModel(resource)));

            next = SafeNextLink(document.RootElement);
        }

        return [.. resources.Take(MaxResources)];
    }

    private async Task<JsonDocument?> GetArmJsonAsync(
        Uri uri,
        string bearerToken,
        string? notFoundMessage,
        bool allowForbiddenOrNotFound,
        CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearerToken);
        using var response = await httpClient.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            if (allowForbiddenOrNotFound && response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.NotFound)
                return null;
            throw new AzureDiscoveryException(response.StatusCode == HttpStatusCode.NotFound ? HttpStatusCode.NotFound : HttpStatusCode.BadGateway,
                response.StatusCode == HttpStatusCode.NotFound && notFoundMessage is not null
                    ? notFoundMessage
                    : $"Azure Resource Manager returned HTTP {(int)response.StatusCode}.");
        }

        var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        if (document.RootElement.ValueKind != JsonValueKind.Object)
        {
            document.Dispose();
            throw new JsonException("The reply is not an object.");
        }

        return document;
    }

    // The token goes only to the ARM host: https, the default port and no credentials in the link.
    private static Uri? SafeNextLink(JsonElement root) =>
        root.TryGetProperty("nextLink", out var link) && link.ValueKind == JsonValueKind.String
        && Uri.TryCreate(link.GetString(), UriKind.Absolute, out var parsed) && parsed.Scheme == Uri.UriSchemeHttps
        && string.Equals(parsed.Host, ArmHost, StringComparison.OrdinalIgnoreCase)
        && parsed.IsDefaultPort && string.IsNullOrEmpty(parsed.UserInfo)
            ? parsed
            : null;

    private static string? TextOf(JsonElement item, string name) =>
        item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private bool Allowed(string subscriptionId, string resourceGroup) =>
        allowAnyScope
        || (DefaultScope is { } scope
            && string.Equals(scope.SubscriptionId, subscriptionId, StringComparison.OrdinalIgnoreCase)
            && string.Equals(scope.ResourceGroup, resourceGroup, StringComparison.OrdinalIgnoreCase));

    private static AzureResourceRecord? Map(JsonElement item, string fallbackGroup)
    {
        if (item.ValueKind != JsonValueKind.Object)
            return null;

        var id = TextOf(item, "id");
        var type = TextOf(item, "type");
        if (!ArmResourceIds.IsValid(id) || string.IsNullOrWhiteSpace(type))
            return null;

        var tags = item.TryGetProperty("tags", out var tagElement) && tagElement.ValueKind == JsonValueKind.Object
            ? tagElement.EnumerateObject().Where(tag => tag.Value.ValueKind == JsonValueKind.String).ToDictionary(tag => tag.Name, tag => tag.Value.GetString()!)
            : [];
        tags.TryAdd("role", AzureMetricCatalog.RoleOf(type));

        return new AzureResourceRecord(
            id!,
            TextOf(item, "name") ?? id!.Split('/')[^1],
            type,
            GroupInId().Match(id!) is { Success: true } match ? match.Groups["group"].Value : fallbackGroup,
            TextOf(item, "location") ?? "global",
            "Unknown",
            AzureMetricCatalog.MetricsOf(type),
            Tags: tags);
    }
}
