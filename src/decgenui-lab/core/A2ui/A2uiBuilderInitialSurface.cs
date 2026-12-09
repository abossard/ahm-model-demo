using System.Text.Json;

namespace DecGenUiLab.Core.A2ui;

/// <summary>
/// The surface of revision 0. It is valid before any model call: milestones, readiness, the resources in scope and one first action.
/// The resource rows read the server-owned /resources root, so this text holds no session data.
/// </summary>
public static class InitialSurface
{
    private const string CreateSurface = """
        {"version":"1.0","createSurface":{"surfaceId":"@@SURFACE@@","catalogId":"@@CATALOG@@","dataModel":{"draft":{},"ui":{}}}}
        """;

    private const string UpdateComponents = """
        {"version":"1.0","updateComponents":{"surfaceId":"@@SURFACE@@","components":[
          {"id":"root","component":"Column","children":["strip","readiness","hero","resources-card"]},
          {"id":"strip","component":"HealthMilestoneStrip","milestones":{"@path":"/milestones"},"selectAction":{"event":{"name":"select_stage","context":{}}}},
          {"id":"readiness","component":"HealthReadinessBar","readiness":{"@path":"/readiness"}},
          {"id":"hero","component":"Card","child":"hero-body"},
          {"id":"hero-body","component":"Column","children":["hero-title","hero-text","hero-go"]},
          {"id":"hero-title","component":"Text","text":"Build a health model for this workload","variant":"body"},
          {"id":"hero-text","component":"Text","text":"I read the Azure resources in scope. Select Analyze workload and I propose user flows, components and signals.","variant":"caption"},
          {"id":"hero-go","component":"Button","child":"hero-go-label","variant":"primary","action":{"event":{"name":"analyze_workload","userMessage":"Analyze this workload and propose a health model.","context":{}}}},
          {"id":"hero-go-label","component":"Text","text":"Analyze workload"},
          {"id":"resources-card","component":"Card","child":"resources-body"},
          {"id":"resources-body","component":"Column","children":["resources-title","resources-list"]},
          {"id":"resources-title","component":"Text","text":"Azure resources in scope","variant":"body"},
          {"id":"resources-list","component":"List","direction":"vertical","children":{"componentId":"resource-row","path":"/resources"}},
          {"id":"resource-row","component":"Row","children":["resource-name","resource-type"]},
          {"id":"resource-name","component":"Text","text":{"@path":"name"}},
          {"id":"resource-type","component":"Text","text":{"@path":"type"},"variant":"caption"}
        ]}}
        """;

    public static IReadOnlyList<JsonElement> Messages { get; } = [Parse(CreateSurface), Parse(UpdateComponents)];

    public static string Welcome(HealthBuilderState state) =>
        $"I loaded {state.AvailableResources.Count} Azure resources from {state.ResourceGroup}. Select Analyze workload, or ask me a question, and I propose a health model.";

    private static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json
            .Replace("@@SURFACE@@", A2uiBuilderSessions.SurfaceId, StringComparison.Ordinal)
            .Replace("@@CATALOG@@", A2uiSchemaRegistry.CatalogId, StringComparison.Ordinal));
        return document.RootElement.Clone();
    }
}
