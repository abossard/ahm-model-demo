using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab;

/// <summary>
/// The Azure Monitor metrics the builder offers per resource type. A metric is a definition, not a reading:
/// the builder never queries Azure Monitor, so no definition has an observed value. The rules are sensible defaults the model may change.
/// </summary>
internal static class AzureMetricCatalog
{
    private sealed record Seed(string Id, string DisplayName, string Name, string Aggregation, string Unit, string UnhealthyOperator, double Unhealthy, double? Degraded = null);

    private static readonly Dictionary<string, (string Role, Seed[] Metrics)> Types = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Microsoft.App/containerApps"] = ("compute",
        [
            new("replicas", "Replica count", "Replicas", "Average", "Count", "LessThan", 1),
            new("restarts", "Restart count", "RestartCount", "Total", "Count", "GreaterThan", 5, 1)
        ]),
        ["Microsoft.Web/sites"] = ("compute",
        [
            new("http-five-xx", "HTTP server errors", "Http5xx", "Total", "Count", "GreaterThan", 10, 1),
            new("response-time", "Average response time", "AverageResponseTime", "Average", "Seconds", "GreaterThan", 3, 1.5)
        ]),
        ["Microsoft.CognitiveServices/accounts"] = ("ai",
        [
            new("server-errors", "Server errors", "ServerErrors", "Total", "Count", "GreaterThan", 10, 1),
            new("latency", "Latency", "Latency", "Average", "MilliSeconds", "GreaterThan", 5000, 2000)
        ]),
        ["Microsoft.Search/searchServices"] = ("ai",
        [
            new("search-latency", "Search latency", "SearchLatency", "Average", "Seconds", "GreaterThan", 2, 1),
            new("throttled-queries", "Throttled queries", "ThrottledSearchQueriesPercentage", "Average", "Percent", "GreaterThan", 20, 5)
        ]),
        ["Microsoft.Storage/storageAccounts"] = ("data",
        [
            new("availability", "Availability", "Availability", "Average", "Percent", "LessThan", 99, 99.9),
            new("e2e-latency", "Success end-to-end latency", "SuccessE2ELatency", "Average", "MilliSeconds", "GreaterThan", 1000, 500)
        ]),
        ["Microsoft.DocumentDB/databaseAccounts"] = ("data",
        [
            new("ru-consumption", "Normalized RU consumption", "NormalizedRUConsumption", "Maximum", "Percent", "GreaterThan", 95, 80),
            new("server-latency", "Server side latency", "ServerSideLatency", "Average", "MilliSeconds", "GreaterThan", 100, 50)
        ]),
        ["Microsoft.Sql/servers/databases"] = ("data",
        [
            new("cpu", "CPU percentage", "cpu_percent", "Average", "Percent", "GreaterThan", 95, 80),
            new("failed-connections", "Failed connections", "connection_failed", "Total", "Count", "GreaterThan", 10, 1)
        ]),
        ["Microsoft.Cache/Redis"] = ("data",
        [
            new("server-load", "Server load", "serverLoad", "Maximum", "Percent", "GreaterThan", 90, 70),
            new("evicted-keys", "Evicted keys", "evictedkeys", "Total", "Count", "GreaterThan", 1000, 100)
        ]),
        ["Microsoft.EventHub/namespaces"] = ("messaging",
        [
            new("server-errors", "Server errors", "ServerErrors", "Total", "Count", "GreaterThan", 10, 1),
            new("throttled-requests", "Throttled requests", "ThrottledRequests", "Total", "Count", "GreaterThan", 100, 10)
        ]),
        ["Microsoft.ServiceBus/namespaces"] = ("messaging",
        [
            new("server-errors", "Server errors", "ServerErrors", "Total", "Count", "GreaterThan", 10, 1),
            new("dead-lettered", "Dead-lettered messages", "DeadletteredMessages", "Average", "Count", "GreaterThan", 100, 10)
        ]),
        ["Microsoft.Cdn/profiles"] = ("ingress",
        [
            new("origin-health", "Origin health percentage", "OriginHealthPercentage", "Average", "Percent", "LessThan", 95, 99),
            new("five-xx-percentage", "5XX percentage", "Percentage5XX", "Average", "Percent", "GreaterThan", 5, 1)
        ]),
        ["Microsoft.Network/applicationGateways"] = ("ingress",
        [
            new("unhealthy-hosts", "Unhealthy host count", "UnhealthyHostCount", "Average", "Count", "GreaterThan", 1, 0),
            new("failed-requests", "Failed requests", "FailedRequests", "Total", "Count", "GreaterThan", 50, 5)
        ]),
        ["Microsoft.Insights/components"] = ("observability",
        [
            new("availability-percentage", "Availability test success", "availabilityResults/availabilityPercentage", "Average", "Percent", "LessThan", 95, 99),
            new("failed-requests", "Failed requests", "requests/failed", "Count", "Count", "GreaterThan", 20, 5)
        ]),
        ["Microsoft.KeyVault/vaults"] = ("security",
        [
            new("availability", "Availability", "Availability", "Average", "Percent", "LessThan", 99, 99.9),
            new("api-latency", "Service API latency", "ServiceApiLatency", "Average", "MilliSeconds", "GreaterThan", 1000, 500)
        ])
    };

    /// <summary>The role tag of a type, so the model can group resources. Unlisted types are "other".</summary>
    public static string RoleOf(string type) => Types.TryGetValue(type, out var known) ? known.Role : "other";

    public static IReadOnlyList<MetricDefinitionRecord> MetricsOf(string type) =>
        Types.TryGetValue(type, out var known)
            ? [.. known.Metrics.Select(seed => new MetricDefinitionRecord(
                seed.Id, seed.DisplayName, type, seed.Name, seed.Aggregation, "PT5M", "PT5M", seed.Unit,
                EvaluationRules: new EvaluationRules(
                    new EvaluationRule(seed.UnhealthyOperator, seed.Unhealthy),
                    seed.Degraded is { } degraded ? new EvaluationRule(seed.UnhealthyOperator, degraded) : null)))]
            : [];
}
