using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Xunit;

namespace DecGenUiLab.Backend.Tests;

public sealed class GenerateUiContractTests
{
    private static readonly TimeSpan TestTimeout = TimeSpan.FromSeconds(10);

    [Fact]
    public async Task BlankPromptReturnsValidationProblemWithoutStartingAStream()
    {
        using var host = new ContractTestHost();
        using var client = host.CreateContractClient();
        using var timeout = new CancellationTokenSource(TestTimeout);

        using var response = await client.PostAsJsonAsync(
            "/api/generate-ui", new { prompt = " \t" }, timeout.Token);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);

        var problem = await ContractJson.ReadAsync(response, timeout.Token);
        Assert.Equal(400, problem.GetProperty("status").GetInt32());
        Assert.True(problem.GetProperty("errors").TryGetProperty("prompt", out var errors));
        Assert.NotEmpty(errors.EnumerateArray());
    }

    [Fact]
    public async Task SplitProviderRecordIsValidatedAndFlushedBeforeTheRestOfTheStream()
    {
        var preview = ContractJson.Patch("add", "/elements/model-preview",
            new
            {
                type = "DataTable",
                props = new { headers = new[] { "Column" }, rows = new[] { new[] { "ready" } } }
            });
        var layout = ContractJson.Patch("add", "/elements/root",
            new
            {
                type = "LayoutGrid",
                props = new { columns = 1 },
                children = new[] { "model-preview" }
            });
        var mount = ContractJson.Patch("add", "/root", "root");
        var split = preview.IndexOf("\"props\"", StringComparison.Ordinal) + 3;
        var chat = new ScriptedChatClient(
            [preview[..split], preview[split..] + "\n", layout + "\n", mount + "\n"],
            pauseAfterChunk: 1);

        using var host = new ContractTestHost(chat);
        using var client = host.CreateContractClient();
        using var timeout = new CancellationTokenSource(TestTimeout);
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/generate-ui")
        {
            Content = JsonContent.Create(new { prompt = "Show the reviewed model" })
        };
        HttpResponseMessage? response = null;
        try
        {
            response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead,
                timeout.Token);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("application/x-ndjson", response.Content.Headers.ContentType?.MediaType);

            await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
            using var reader = new StreamReader(stream, Encoding.UTF8);
            var firstLine = await reader.ReadLineAsync(timeout.Token).AsTask()
                .WaitAsync(TestTimeout, timeout.Token);
            await chat.Paused.WaitAsync(TestTimeout, timeout.Token);

            Assert.NotNull(firstLine);
            ContractJson.Equal(ContractJson.Parse(preview), ContractJson.Parse(firstLine!));
            Assert.False(chat.ContinuationReleased,
                "The HTTP first record should be observable before the upstream stream continues.");

            chat.ReleaseContinuation();
            var remainder = await reader.ReadToEndAsync(timeout.Token)
                .WaitAsync(TestTimeout, timeout.Token);
            Assert.EndsWith("\n", remainder);
            var lines = new[] { firstLine! }.Concat(
                remainder.Split('\n', StringSplitOptions.RemoveEmptyEntries)).ToArray();
            AssertJsonPatchDocument(lines);
        }
        finally
        {
            chat.ReleaseContinuation();
            response?.Dispose();
            request.Dispose();
        }
    }

    [Fact]
    public async Task InvalidProviderTypeBeforeAFirstRecordReturnsBadGateway()
    {
        var invalid = ContractJson.Patch("add", "/elements/model-preview",
            new { type = "NotInTheCatalog", props = new { } });
        var chat = new ScriptedChatClient([invalid + "\n"]);
        using var host = new ContractTestHost(chat);
        using var client = host.CreateContractClient();
        using var timeout = new CancellationTokenSource(TestTimeout);

        using var response = await client.PostAsJsonAsync(
            "/api/generate-ui", new { prompt = "Render a preview" }, timeout.Token);
        Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);

        var problem = await ContractJson.ReadAsync(response, timeout.Token);
        Assert.Equal(502, problem.GetProperty("status").GetInt32());
        Assert.Contains("known catalog type", problem.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task InvalidProviderPropsAfterARecordAbortTheStartedResponse()
    {
        var valid = ContractJson.Patch("add", "/elements/model-preview",
            new
            {
                type = "DataTable",
                props = new { headers = new[] { "Column" }, rows = new[] { new[] { "ready" } } }
            });
        var invalid = ContractJson.Patch("replace", "/elements/model-preview",
            new
            {
                type = "DataTable",
                props = new { headers = new[] { "Column" }, rows = new[] { new object[] { 7 } } }
            });
        var chat = new ScriptedChatClient(
            [valid + "\n", invalid + "\n"], pauseAfterChunk: 0);
        using var host = new ContractTestHost(chat);
        using var client = host.CreateContractClient();
        using var timeout = new CancellationTokenSource(TestTimeout);
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/generate-ui")
        {
            Content = JsonContent.Create(new { prompt = "Render a preview" })
        };

        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead,
            timeout.Token);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
        using var reader = new StreamReader(stream, Encoding.UTF8);

        var firstLine = await reader.ReadLineAsync(timeout.Token).AsTask()
            .WaitAsync(TestTimeout, timeout.Token);
        Assert.NotNull(firstLine);
        ContractJson.Equal(ContractJson.Parse(valid), ContractJson.Parse(firstLine!));
        await chat.Paused.WaitAsync(TestTimeout, timeout.Token);
        chat.ReleaseContinuation();

        var readFailure = await Record.ExceptionAsync(async () =>
            await reader.ReadToEndAsync(timeout.Token).WaitAsync(TestTimeout, timeout.Token));
        Assert.NotNull(readFailure);
        Assert.IsNotType<TimeoutException>(readFailure);
        Assert.IsNotType<OperationCanceledException>(readFailure);
    }

    private static void AssertJsonPatchDocument(string[] lines)
    {
        Assert.NotEmpty(lines);
        var root = string.Empty;
        var elements = new Dictionary<string, JsonElement>(StringComparer.Ordinal);

        foreach (var line in lines)
        {
            using var document = JsonDocument.Parse(line);
            var patch = document.RootElement;
            ContractJson.HasProperties(patch, "op", "path", "value");
            var op = patch.GetProperty("op").GetString();
            var path = patch.GetProperty("path").GetString();
            var value = patch.GetProperty("value");
            Assert.Contains(op, new[] { "add", "replace" });
            Assert.NotNull(path);

            if (path == "/root")
            {
                Assert.Equal("add", op);
                Assert.Equal(JsonValueKind.String, value.ValueKind);
                Assert.True(elements.ContainsKey(value.GetString()!));
                root = value.GetString()!;
                continue;
            }

            Assert.StartsWith("/elements/", path);
            var id = path!["/elements/".Length..];
            Assert.Matches("^[A-Za-z0-9_-]{1,64}$", id);
            Assert.Equal(elements.ContainsKey(id) ? "replace" : "add", op);
            AssertElement(value);
            elements[id] = value.Clone();
        }

        Assert.Equal("root", root);
        var preview = elements["model-preview"];
        Assert.Equal("DataTable", preview.GetProperty("type").GetString());
        Assert.Equal("Column", preview.GetProperty("props").GetProperty("headers")[0].GetString());

        var visited = new HashSet<string>(StringComparer.Ordinal);
        var pending = new Stack<string>();
        pending.Push(root);
        while (pending.TryPop(out var id))
        {
            Assert.True(visited.Add(id), $"Element {id} is reachable more than once.");
            Assert.True(elements.TryGetValue(id, out var element), $"Missing mounted element {id}.");
            if (element.TryGetProperty("children", out var children))
            {
                foreach (var child in children.EnumerateArray())
                    pending.Push(child.GetString()!);
            }
        }

        Assert.Equal(elements.Count, visited.Count);
    }

    private static void AssertElement(JsonElement element)
    {
        Assert.Equal(JsonValueKind.Object, element.ValueKind);
        var names = element.EnumerateObject().Select(property => property.Name).ToArray();
        Assert.True(names.Order(StringComparer.Ordinal).SequenceEqual(
            names.Length == 2
                ? new[] { "props", "type" }
                : new[] { "children", "props", "type" }));
        var type = element.GetProperty("type");
        Assert.Equal(JsonValueKind.String, type.ValueKind);
        Assert.Equal(JsonValueKind.Object, element.GetProperty("props").ValueKind);
        var isLeaf = type.GetString() is "DataTable" or "Metric" or "ActionButton";
        if (isLeaf)
        {
            Assert.False(element.TryGetProperty("children", out _),
                $"Leaf element {type.GetString()} must omit children.");
        }
        else if (element.TryGetProperty("children", out var children))
        {
            Assert.Equal(JsonValueKind.Array, children.ValueKind);
            Assert.All(children.EnumerateArray(), child =>
                Assert.Equal(JsonValueKind.String, child.ValueKind));
        }
    }
}
