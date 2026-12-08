using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Xunit;

namespace DecGenUiLab.Backend.Tests;

public sealed class ReviewedPlanContractTests
{
    private static readonly TimeSpan TestTimeout = TimeSpan.FromSeconds(10);

    [Fact]
    public async Task PreviewAndConfirmationUseTheReviewedPlanOracleAndStableElementIds()
    {
        using var host = new ContractTestHost();
        using var client = host.CreateContractClient();
        using var timeout = new CancellationTokenSource(TestTimeout);
        var fixture = await GetFixture(client, timeout.Token);

        ContractJson.HasProperties(fixture, "title", "resources", "answer", "before", "after", "diff");
        Assert.Equal("Workload operation", fixture.GetProperty("title").GetString());
        Assert.Equal("Customers can complete orders.", fixture.GetProperty("answer").GetString());
        Assert.Equal(new[] { "web", "cache", "api" }, fixture.GetProperty("resources")
            .EnumerateArray().Select(resource => resource.GetProperty("label").GetString()!).ToArray());
        var resourceIds = fixture.GetProperty("resources").EnumerateArray()
            .Select(resource => resource.GetProperty("id").GetString()!).ToArray();
        Assert.Equal(resourceIds.Length, resourceIds.Distinct(StringComparer.Ordinal).Count());
        Assert.All(fixture.GetProperty("resources").EnumerateArray(), resource =>
        {
            Assert.False(string.IsNullOrWhiteSpace(resource.GetProperty("id").GetString()));
            Assert.StartsWith("/subscriptions/", resource.GetProperty("id").GetString());
            Assert.EndsWith("/sites/" + resource.GetProperty("label").GetString(),
                resource.GetProperty("id").GetString());
        });
        AssertFixtureModelShape(fixture);

        using var previewResponse = await client.PostAsJsonAsync("/api/ui-action", new
        {
            actionId = "preview-revision",
            payload = new
            {
                resourceIds,
                answer = fixture.GetProperty("answer").GetString()
            }
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, previewResponse.StatusCode);
        var preview = await ContractJson.ReadAsync(previewResponse, timeout.Token);
        ContractJson.HasProperties(preview, "actionId", "revision", "patches", "diff");
        Assert.Equal("preview-revision", preview.GetProperty("actionId").GetString());
        var revision = preview.GetProperty("revision").GetString();
        Assert.StartsWith("reviewed-plan-", revision);
        ContractJson.Equal(fixture.GetProperty("diff"), preview.GetProperty("diff"));
        AssertPreviewPatches(preview.GetProperty("patches"), fixture.GetProperty("after"));

        using var confirmationResponse = await client.PostAsJsonAsync("/api/ui-action", new
        {
            actionId = "confirm-revision",
            payload = new { revision }
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, confirmationResponse.StatusCode);
        var confirmation = await ContractJson.ReadAsync(confirmationResponse, timeout.Token);
        ContractJson.HasProperties(confirmation, "actionId", "revision", "status");
        Assert.Equal("confirm-revision", confirmation.GetProperty("actionId").GetString());
        Assert.Equal(revision, confirmation.GetProperty("revision").GetString());
        Assert.Equal("confirmed", confirmation.GetProperty("status").GetString());

        using var staleResponse = await client.PostAsJsonAsync("/api/ui-action", new
        {
            actionId = "confirm-revision",
            payload = new { revision = revision + "-stale" }
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.Conflict, staleResponse.StatusCode);
        var stale = await ContractJson.ReadAsync(staleResponse, timeout.Token);
        Assert.Equal(409, stale.GetProperty("status").GetInt32());
    }

    [Theory]
    [InlineData("unknown")]
    [InlineData("missing-payload")]
    [InlineData("wrong-scope")]
    public async Task InvalidActionsAreRejectedWithValidationProblems(string scenario)
    {
        using var host = new ContractTestHost();
        using var client = host.CreateContractClient();
        using var timeout = new CancellationTokenSource(TestTimeout);
        var (body, field) = scenario switch
        {
            "unknown" => ("""{"actionId":"not-an-action","payload":{}}""", "actionId"),
            "missing-payload" => ("""{"actionId":"preview-revision"}""", "payload"),
            "wrong-scope" => ("""
                {
                  "actionId": "preview-revision",
                  "payload": {
                    "resourceIds": ["/not/in/the-fixture"],
                    "answer": "Customers can complete orders."
                  }
                }
                """, "payload.resourceIds"),
            _ => throw new ArgumentOutOfRangeException(nameof(scenario))
        };

        using var content = new StringContent(body, Encoding.UTF8, "application/json");
        using var response = await client.PostAsync("/api/ui-action", content, timeout.Token);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var problem = await ContractJson.ReadAsync(response, timeout.Token);
        Assert.True(problem.GetProperty("errors").TryGetProperty(field, out _),
            $"Expected validation field {field} in {problem.GetRawText()}.");
    }

    [Fact]
    public async Task NativeA2uiReplayIsSeparateFromJsonPatchAndUsesOneSurface()
    {
        using var host = new ContractTestHost();
        using var client = host.CreateContractClient();
        using var timeout = new CancellationTokenSource(TestTimeout);
        var fixture = await GetFixture(client, timeout.Token);

        using var response = await client.GetAsync(
            "/api/fixtures/reviewed-plan/a2ui", HttpCompletionOption.ResponseHeadersRead,
            timeout.Token);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/x-ndjson", response.Content.Headers.ContentType?.MediaType);
        var messages = await ContractJson.ReadNdjsonAsync(response, timeout.Token);
        Assert.Equal(4, messages.Length);

        AssertA2uiOperation(messages[0], "createSurface");
        ContractJson.HasProperties(messages[0].GetProperty("createSurface"),
            "surfaceId", "catalogId");
        Assert.Equal("reviewed-plan",
            messages[0].GetProperty("createSurface").GetProperty("surfaceId").GetString());
        Assert.Equal("https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
            messages[0].GetProperty("createSurface").GetProperty("catalogId").GetString());

        var beforeSummary = AssertDataModelUpdate(messages[1],
            fixture.GetProperty("before"));

        AssertA2uiOperation(messages[2], "updateComponents");
        var componentsUpdate = messages[2].GetProperty("updateComponents");
        ContractJson.HasProperties(componentsUpdate, "surfaceId", "components");
        Assert.Equal("reviewed-plan", componentsUpdate.GetProperty("surfaceId").GetString());
        var components = componentsUpdate.GetProperty("components").EnumerateArray().ToArray();
        Assert.Equal(2, components.Length);
        ContractJson.HasProperties(components[0], "id", "component", "children");
        Assert.Equal("root", components[0].GetProperty("id").GetString());
        Assert.Equal("Column", components[0].GetProperty("component").GetString());
        Assert.Equal("summary", components[0].GetProperty("children")[0].GetString());
        ContractJson.HasProperties(components[1], "id", "component", "text");
        Assert.Equal("summary", components[1].GetProperty("id").GetString());
        Assert.Equal("Text", components[1].GetProperty("component").GetString());
        Assert.Equal("/preview/summary",
            components[1].GetProperty("text").GetProperty("@path").GetString());

        var afterSummary = AssertDataModelUpdate(messages[3],
            fixture.GetProperty("after"));
        Assert.NotEqual(beforeSummary, afterSummary);
        ContractJson.Equal(fixture.GetProperty("diff"),
            messages[3].GetProperty("updateDataModel").GetProperty("value").GetProperty("diff"));
        Assert.All(messages, message =>
        {
            Assert.False(message.TryGetProperty("op", out _));
            Assert.False(message.TryGetProperty("path", out _));
            Assert.Equal("1.0", message.GetProperty("version").GetString());
        });
    }

    private static async Task<JsonElement> GetFixture(
        HttpClient client, CancellationToken cancellationToken)
    {
        using var response = await client.GetAsync(
            "/api/fixtures/reviewed-plan", cancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await ContractJson.ReadAsync(response, cancellationToken);
    }

    private static void AssertFixtureModelShape(JsonElement fixture)
    {
        var before = ContractJson.Parse("""
            {
              "entities": [{"name":"orders-health","properties":{}}],
              "signalDefinitions": [],
              "relationships": []
            }
            """);
        ContractJson.Equal(before, fixture.GetProperty("before"));

        var after = fixture.GetProperty("after");
        Assert.Equal(new[]
        {
            "orders-health",
            "orders-health-component-1-1",
            "orders-health-component-2-1",
            "orders-health-flow-1",
            "orders-health-flow-2",
            "orders-health-resource-1",
            "orders-health-resource-2",
            "orders-health-resource-3"
        }, after.GetProperty("entities").EnumerateArray()
            .Select(entity => entity.GetProperty("name").GetString()));
        Assert.Equal(7, after.GetProperty("relationships").GetArrayLength());
        Assert.Empty(after.GetProperty("signalDefinitions").EnumerateArray());

        var diff = fixture.GetProperty("diff");
        Assert.Equal("diff", diff.GetProperty("kind").GetString());
        Assert.Equal("Customers can complete orders.", diff.GetProperty("summary").GetString());
        Assert.Equal(15, diff.GetProperty("changes").GetArrayLength());
        Assert.Equal(4, diff.GetProperty("verification").GetArrayLength());
        Assert.Equal(2, diff.GetProperty("findings").GetArrayLength());
    }

    private static void AssertPreviewPatches(JsonElement patches, JsonElement after)
    {
        Assert.Equal(JsonValueKind.Array, patches.ValueKind);
        Assert.Equal(2, patches.GetArrayLength());
        var preview = patches[0];
        ContractJson.HasProperties(preview, "op", "path", "value");
        Assert.Equal("replace", preview.GetProperty("op").GetString());
        Assert.Equal("/elements/model-preview", preview.GetProperty("path").GetString());
        var previewElement = preview.GetProperty("value");
        ContractJson.HasProperties(previewElement, "type", "props");
        Assert.Equal("DataTable", previewElement.GetProperty("type").GetString());
        var previewProps = previewElement.GetProperty("props");
        ContractJson.HasProperties(previewProps, "headers", "rows");
        Assert.Equal(new[] { "Kind", "Name / parent", "Child" },
            previewProps.GetProperty("headers").EnumerateArray().Select(value => value.GetString()).ToArray());
        AssertModelRows(after, previewProps.GetProperty("rows"));

        var action = patches[1];
        ContractJson.HasProperties(action, "op", "path", "value");
        Assert.Equal("replace", action.GetProperty("op").GetString());
        Assert.Equal("/elements/revision-action", action.GetProperty("path").GetString());
        var button = action.GetProperty("value");
        ContractJson.HasProperties(button, "type", "props");
        Assert.Equal("ActionButton", button.GetProperty("type").GetString());
        ContractJson.Equal(ContractJson.Parse("""
            {"label":"Confirm revision","actionId":"confirm-revision","variant":"primary"}
            """), button.GetProperty("props"));
    }

    private static void AssertA2uiOperation(JsonElement message, string operation)
    {
        ContractJson.HasProperties(message, "version", operation);
        Assert.Equal("1.0", message.GetProperty("version").GetString());
        var payload = message.GetProperty(operation);
        Assert.Equal("reviewed-plan", payload.GetProperty("surfaceId").GetString());
    }

    private static string AssertDataModelUpdate(JsonElement message, JsonElement model)
    {
        AssertA2uiOperation(message, "updateDataModel");
        var update = message.GetProperty("updateDataModel");
        ContractJson.HasProperties(update, "surfaceId", "path", "value");
        Assert.Equal("/preview", update.GetProperty("path").GetString());
        var value = update.GetProperty("value");
        var summary = value.GetProperty("summary").GetString();
        Assert.False(string.IsNullOrWhiteSpace(summary));
        ContractJson.Equal(model, value.GetProperty("model"));
        return summary!;
    }

    private static void AssertModelRows(JsonElement model, JsonElement actual)
    {
        var expected = model.GetProperty("entities").EnumerateArray()
            .Select(entity => new[] { "Entity", entity.GetProperty("name").GetString()!, "" })
            .Concat(model.GetProperty("relationships").EnumerateArray().Select(relationship =>
            {
                var properties = relationship.GetProperty("properties");
                return new[]
                {
                    "Relationship",
                    properties.GetProperty("parentEntityName").GetString()!,
                    properties.GetProperty("childEntityName").GetString()!
                };
            }))
            .Concat(model.GetProperty("signalDefinitions").EnumerateArray()
                .Select(signal => new[] { "Signal", signal.GetProperty("name").GetString()!, "" }))
            .ToArray();
        var rows = actual.EnumerateArray()
            .Select(row => row.EnumerateArray().Select(value => value.GetString()!).ToArray())
            .ToArray();

        Assert.Equal(expected.Length, rows.Length);
        for (var index = 0; index < expected.Length; index++)
            Assert.Equal(expected[index], rows[index]);
    }
}
