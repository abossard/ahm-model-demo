using System.Globalization;
using System.Net.Http.Headers;
using System.Text.Json;
using Azure.Core;
using Azure.Identity;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab;

public interface IAzureDeepAnalysisService
{
    Task<IReadOnlyList<AzureResourceRecord>> AnalyzeAsync(
        IReadOnlyList<AzureResourceRecord> resources,
        CancellationToken cancellationToken,
        TokenCredential? userCredential = null);
}

public sealed class AzureDeepAnalysisService(HttpClient httpClient, TokenCredential credential) : IAzureDeepAnalysisService
{
    private const string ArmHost = "management.azure.com";
    private const string AvailabilityApiVersion = "2022-10-01";
    private const string MetricsApiVersion = "2023-10-01";
    private const int MaxConcurrentResources = 6;
    private static readonly string[] ArmScopes = ["https://management.azure.com/.default"];
    private static readonly HashSet<string> AvailabilityStates = new(StringComparer.OrdinalIgnoreCase)
    {
        "Available",
        "Degraded",
        "Unavailable",
        "Unknown"
    };

    public async Task<IReadOnlyList<AzureResourceRecord>> AnalyzeAsync(
        IReadOnlyList<AzureResourceRecord> resources,
        CancellationToken cancellationToken,
        TokenCredential? userCredential = null)
    {
        var filtered = resources.Where(resource => !A2uiBuilderAgent.IsHealthModel(resource)).ToArray();
        if (filtered.Length == 0)
            return [];

        string bearerToken;
        try
        {
            bearerToken = (await (userCredential ?? credential)
                .GetTokenAsync(new TokenRequestContext(ArmScopes), cancellationToken)).Token;
        }
        catch (AuthenticationFailedException)
        {
            return filtered;
        }

        var pending = filtered.Select(ResetReadings).ToArray();
        using var gate = new SemaphoreSlim(MaxConcurrentResources);
        var tasks = pending.Select(resource => AnalyzeResourceAsync(resource, bearerToken, gate, cancellationToken));
        return await Task.WhenAll(tasks);
    }

    private async Task<AzureResourceRecord> AnalyzeResourceAsync(
        AzureResourceRecord resource,
        string bearerToken,
        SemaphoreSlim gate,
        CancellationToken cancellationToken)
    {
        await gate.WaitAsync(cancellationToken);
        try
        {
            var analyzed = await ReadAvailabilityAsync(resource, bearerToken, cancellationToken);
            return analyzed.Metrics.Count > 0
                ? await ReadMetricsAsync(analyzed, bearerToken, cancellationToken)
                : analyzed;
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<AzureResourceRecord> ReadAvailabilityAsync(
        AzureResourceRecord resource,
        string bearerToken,
        CancellationToken cancellationToken)
    {
        try
        {
            if (!TryArmUri(
                    resource.Id,
                    "/providers/Microsoft.ResourceHealth/availabilityStatuses/current",
                    $"api-version={AvailabilityApiVersion}",
                    out var uri))
                return resource;

            using var response = await GetAsync(uri, bearerToken, cancellationToken);
            if (!response.IsSuccessStatusCode)
                return resource;

            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            if (document.RootElement.ValueKind != JsonValueKind.Object
                || !document.RootElement.TryGetProperty("properties", out var properties)
                || properties.ValueKind != JsonValueKind.Object)
                return resource;

            var state = TextOf(properties, "availabilityState");
            var availabilityState = state is not null && AvailabilityStates.Contains(state)
                ? CanonicalAvailabilityState(state)
                : "Unknown";
            var observedAt = TimestampOf(properties, "occuredTime")
                ?? TimestampOf(properties, "occurredTime")
                ?? TimestampOf(properties, "reportedTime");

            return resource with
            {
                AvailabilityState = availabilityState,
                AvailabilityObservedAtUtc = observedAt
            };
        }
        catch (HttpRequestException)
        {
            return resource;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return resource;
        }
        catch (JsonException)
        {
            return resource;
        }
    }

    private async Task<AzureResourceRecord> ReadMetricsAsync(
        AzureResourceRecord resource,
        string bearerToken,
        CancellationToken cancellationToken)
    {
        var metrics = resource.Metrics.ToArray();
        foreach (var group in metrics
                     .Select((metric, index) => (metric, index))
                     .GroupBy(item => item.metric.MetricNamespace, StringComparer.OrdinalIgnoreCase))
        {
            var indexes = group.Select(item => item.index).ToArray();
            var readings = await ReadMetricGroupAsync(resource.Id, group.Select(item => item.metric).ToArray(), bearerToken, cancellationToken);
            foreach (var index in indexes)
            {
                var metric = metrics[index];
                if (!readings.TryGetValue(metric.Id, out var reading))
                    continue;
                metrics[index] = metric with
                {
                    ObservedValue = reading.Value,
                    ObservedAtUtc = reading.ObservedAtUtc
                };
            }
        }

        return resource with { Metrics = metrics };
    }

    private async Task<IReadOnlyDictionary<string, MetricReading>> ReadMetricGroupAsync(
        string resourceId,
        IReadOnlyList<MetricDefinitionRecord> metrics,
        string bearerToken,
        CancellationToken cancellationToken)
    {
        if (metrics.Count == 0)
            return new Dictionary<string, MetricReading>(StringComparer.Ordinal);

        try
        {
            var metricNames = metrics.Select(metric => metric.MetricName)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
            var aggregations = metrics.Select(metric => AggregationName(metric.AggregationType))
                .Where(aggregation => aggregation is not null)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
            var query = new List<string>
            {
                $"api-version={MetricsApiVersion}",
                $"metricnames={string.Join(',', metricNames.Select(Uri.EscapeDataString))}",
                "timespan=PT1H",
                "interval=PT5M"
            };
            var metricNamespace = metrics[0].MetricNamespace;
            if (!string.IsNullOrWhiteSpace(metricNamespace))
                query.Add($"metricnamespace={Uri.EscapeDataString(metricNamespace)}");
            if (aggregations.Length > 0)
                query.Add($"aggregation={string.Join(',', aggregations.Select(item => Uri.EscapeDataString(item!)))}");

            if (!TryArmUri(resourceId, "/providers/Microsoft.Insights/metrics", string.Join('&', query), out var uri))
                return new Dictionary<string, MetricReading>(StringComparer.Ordinal);

            using var response = await GetAsync(uri, bearerToken, cancellationToken);
            if (!response.IsSuccessStatusCode)
                return new Dictionary<string, MetricReading>(StringComparer.Ordinal);

            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            return ParseMetricReadings(document.RootElement, metrics);
        }
        catch (HttpRequestException)
        {
            return new Dictionary<string, MetricReading>(StringComparer.Ordinal);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return new Dictionary<string, MetricReading>(StringComparer.Ordinal);
        }
        catch (JsonException)
        {
            return new Dictionary<string, MetricReading>(StringComparer.Ordinal);
        }
    }

    private static IReadOnlyDictionary<string, MetricReading> ParseMetricReadings(
        JsonElement root,
        IReadOnlyList<MetricDefinitionRecord> metrics)
    {
        var readings = new Dictionary<string, MetricReading>(StringComparer.Ordinal);
        if (root.ValueKind != JsonValueKind.Object
            || !root.TryGetProperty("value", out var values)
            || values.ValueKind != JsonValueKind.Array)
            return readings;

        var sequence = 0L;
        foreach (var value in values.EnumerateArray())
        {
            var metricName = value.ValueKind == JsonValueKind.Object
                && value.TryGetProperty("name", out var name)
                && name.ValueKind == JsonValueKind.Object
                    ? TextOf(name, "value")
                    : null;
            if (metricName is null
                || !value.TryGetProperty("timeseries", out var timeSeries)
                || timeSeries.ValueKind != JsonValueKind.Array)
                continue;

            foreach (var series in timeSeries.EnumerateArray())
            {
                if (series.ValueKind != JsonValueKind.Object
                    || !series.TryGetProperty("data", out var data)
                    || data.ValueKind != JsonValueKind.Array)
                    continue;

                foreach (var point in data.EnumerateArray())
                {
                    sequence++;
                    if (point.ValueKind != JsonValueKind.Object)
                        continue;
                    var observedAt = TimestampOf(point, "timeStamp") ?? TimestampOf(point, "timestamp");
                    foreach (var metric in metrics.Where(metric =>
                                 string.Equals(metric.MetricName, metricName, StringComparison.OrdinalIgnoreCase)))
                    {
                        var property = AggregationName(metric.AggregationType);
                        if (property is null
                            || !point.TryGetProperty(property, out var number)
                            || number.ValueKind != JsonValueKind.Number
                            || !number.TryGetDouble(out var observedValue))
                            continue;

                        var candidate = new MetricReading(observedValue, observedAt, sequence);
                        if (!readings.TryGetValue(metric.Id, out var current) || IsNewer(candidate, current))
                            readings[metric.Id] = candidate;
                    }
                }
            }
        }

        return readings;
    }

    private async Task<HttpResponseMessage> GetAsync(
        Uri uri,
        string bearerToken,
        CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearerToken);
        return await httpClient.SendAsync(request, cancellationToken);
    }

    private static bool TryArmUri(string resourceId, string suffix, string query, out Uri uri)
    {
        uri = null!;
        if (!ArmResourceIds.IsValid(resourceId)
            || resourceId.Contains('\\')
            || resourceId.Split('/').Any(segment => segment is "." or "..")
            || resourceId.ContainsAny(['?', '#']))
            return false;

        var builder = new UriBuilder(Uri.UriSchemeHttps, ArmHost)
        {
            Path = resourceId.TrimEnd('/') + suffix,
            Query = query
        };
        uri = builder.Uri;
        return uri.Scheme == Uri.UriSchemeHttps
            && string.Equals(uri.Host, ArmHost, StringComparison.OrdinalIgnoreCase)
            && uri.IsDefaultPort
            && string.IsNullOrEmpty(uri.UserInfo);
    }

    private static AzureResourceRecord ResetReadings(AzureResourceRecord resource) =>
        resource with
        {
            AvailabilityState = "Unknown",
            AvailabilityObservedAtUtc = null,
            Metrics =
            [
                .. resource.Metrics.Select(metric => metric with
                {
                    ObservedValue = null,
                    ObservedAtUtc = null
                })
            ]
        };

    private static string? TextOf(JsonElement item, string name) =>
        item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static DateTimeOffset? TimestampOf(JsonElement item, string name) =>
        TextOf(item, name) is { } value
        && DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsed)
            ? parsed
            : null;

    private static string CanonicalAvailabilityState(string state) =>
        state.Equals("Available", StringComparison.OrdinalIgnoreCase) ? "Available"
        : state.Equals("Degraded", StringComparison.OrdinalIgnoreCase) ? "Degraded"
        : state.Equals("Unavailable", StringComparison.OrdinalIgnoreCase) ? "Unavailable"
        : "Unknown";

    private static string? AggregationName(string aggregation) => aggregation.ToLowerInvariant() switch
    {
        "average" => "average",
        "total" => "total",
        "count" => "count",
        "maximum" => "maximum",
        "minimum" => "minimum",
        _ => null
    };

    private static bool IsNewer(MetricReading candidate, MetricReading current)
    {
        if (candidate.ObservedAtUtc is { } candidateTime)
            return current.ObservedAtUtc is not { } currentTime || candidateTime > currentTime;
        return current.ObservedAtUtc is null && candidate.Sequence > current.Sequence;
    }

    private sealed record MetricReading(double Value, DateTimeOffset? ObservedAtUtc, long Sequence = 0);
}
