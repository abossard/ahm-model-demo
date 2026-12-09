using System.Text;
using System.Text.RegularExpressions;

namespace DecGenUiLab.Core.A2ui;

public static partial class ArmResourceIds
{
    [GeneratedRegex(@"^/subscriptions/[^/\s]+(?:/[^/\s]+)+$")]
    private static partial Regex ArmShape();

    public static bool IsValid(string? id) => id is not null && ArmShape().IsMatch(id.Trim());

    /// <summary>ARM IDs compare without case. The canonical form is trimmed and lowercase.</summary>
    public static string Canonical(string id) =>
        IsValid(id) ? id.Trim().ToLowerInvariant() : throw new ArgumentException($"'{id}' is not an Azure Resource Manager resource ID.", nameof(id));

    public static bool Same(string left, string right) => string.Equals(left, right, StringComparison.OrdinalIgnoreCase);
}

/// <summary>
/// The scope of a model: workload, architecture, resource types and resource IDs. Answers recorded under another scope are stale.
/// The canonical text and the 64-bit FNV-1a hash match planning_graph.py scope_hash.
/// </summary>
public static class ScopeHashCalculator
{
    private const ulong OffsetBasis = 0xcbf29ce484222325UL;
    private const ulong Prime = 0x100000001b3UL;

    public static string Compute(
        string workloadClass,
        string architectureFlavor,
        IEnumerable<string> resourceTypes,
        IEnumerable<string> resourceIds)
    {
        var workload = Normalize(workloadClass);
        var architecture = Normalize(architectureFlavor);
        if (architecture is "unknown" or "other")
            architecture = "";

        var types = resourceTypes.Select(Normalize).Where(type => type.Length > 0)
            .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal);
        var ids = resourceIds.Select(ArmResourceIds.Canonical)
            .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal);

        var canonical = $"v1|w={workload}|a={architecture}|t={string.Join(',', types)}|r={string.Join(',', ids)}";
        return Fnv1a(canonical);
    }

    /// <summary>The scope of the selected resources of a builder state.</summary>
    public static string Compute(HealthBuilderState state)
    {
        var selected = state.SelectedResourceIds.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var resources = state.AvailableResources.Where(resource => selected.Contains(resource.Id)).ToArray();
        return Compute(state.WorkloadClass, state.ArchitectureFlavor, resources.Select(r => r.Type), resources.Select(r => r.Id));
    }

    /// <summary>A short, stable hash for IDs that need a bounded name.</summary>
    internal static string Fnv1a(string text)
    {
        var hash = OffsetBasis;
        foreach (var value in Encoding.UTF8.GetBytes(text))
            hash = unchecked((hash ^ value) * Prime);
        return hash.ToString("x16");
    }

    private static string Normalize(string value) => value.Trim().ToLowerInvariant();
}
