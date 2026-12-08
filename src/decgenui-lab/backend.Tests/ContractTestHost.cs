using System.Runtime.CompilerServices;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace DecGenUiLab.Backend.Tests;

internal sealed class ContractTestHost : WebApplicationFactory<Program>
{
    private readonly IChatClient? chatClient;

    public ContractTestHost(IChatClient? chatClient = null)
    {
        this.chatClient = chatClient;
    }

    public HttpClient CreateContractClient()
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
        client.Timeout = Timeout.InfiniteTimeSpan;
        return client;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        if (chatClient is not null)
        {
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IChatClient>();
                services.AddSingleton(chatClient);
            });
        }
    }
}

internal sealed class ScriptedChatClient : IChatClient
{
    private readonly IReadOnlyList<string> chunks;
    private readonly int? pauseAfterChunk;
    private readonly TaskCompletionSource paused =
        new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly TaskCompletionSource continuation =
        new(TaskCreationOptions.RunContinuationsAsynchronously);

    public ScriptedChatClient(IEnumerable<string> chunks, int? pauseAfterChunk = null)
    {
        this.chunks = chunks.ToArray();
        this.pauseAfterChunk = pauseAfterChunk;
    }

    public Task Paused => paused.Task;
    public bool ContinuationReleased => continuation.Task.IsCompleted;

    public void ReleaseContinuation() => continuation.TrySetResult();

    public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages,
        ChatOptions? options = null, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(new ChatResponse(
            new ChatMessage(ChatRole.Assistant, string.Concat(chunks))));
    }

    public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> messages, ChatOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        for (var index = 0; index < chunks.Count; index++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            yield return new ChatResponseUpdate(ChatRole.Assistant, chunks[index]);
            if (index == pauseAfterChunk)
            {
                paused.TrySetResult();
                await continuation.Task.WaitAsync(cancellationToken);
            }
        }
    }

    public object? GetService(Type serviceType, object? serviceKey = null) =>
        serviceKey is null && serviceType.IsInstanceOfType(this) ? this : null;

    public void Dispose()
    {
        ReleaseContinuation();
    }
}

internal static class ContractJson
{
    public static JsonSerializerOptions Web { get; } = new(JsonSerializerDefaults.Web);

    public static string Patch(string op, string path, object value) =>
        JsonSerializer.Serialize(new { op, path, value }, Web);

    public static async Task<JsonElement> ReadAsync(
        HttpResponseMessage response, CancellationToken cancellationToken)
    {
        var text = await response.Content.ReadAsStringAsync(cancellationToken);
        using var document = JsonDocument.Parse(text);
        return document.RootElement.Clone();
    }

    public static async Task<JsonElement[]> ReadNdjsonAsync(
        HttpResponseMessage response, CancellationToken cancellationToken)
    {
        var text = await response.Content.ReadAsStringAsync(cancellationToken);
        Assert.EndsWith("\n", text);

        return text.Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(line =>
            {
                Assert.DoesNotContain('\r', line);
                using var document = JsonDocument.Parse(line);
                Assert.Equal(JsonValueKind.Object, document.RootElement.ValueKind);
                return document.RootElement.Clone();
            })
            .ToArray();
    }

    public static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    public static void Equal(JsonElement expected, JsonElement actual)
    {
        Assert.True(JsonValueEqual(expected, actual),
            $"Expected JSON:{Environment.NewLine}{expected.GetRawText()}" +
            $"{Environment.NewLine}Actual JSON:{Environment.NewLine}{actual.GetRawText()}");
    }

    public static void HasProperties(JsonElement element, params string[] names)
    {
        Assert.Equal(JsonValueKind.Object, element.ValueKind);
        Assert.Equal(
            names.Order(StringComparer.Ordinal),
            element.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal));
    }

    private static bool JsonValueEqual(JsonElement left, JsonElement right)
    {
        if (left.ValueKind != right.ValueKind)
            return false;

        return left.ValueKind switch
        {
            JsonValueKind.Object => left.EnumerateObject().Count() == right.EnumerateObject().Count()
                && left.EnumerateObject().All(property => right.TryGetProperty(property.Name, out var other)
                    && JsonValueEqual(property.Value, other)),
            JsonValueKind.Array => left.GetArrayLength() == right.GetArrayLength()
                && left.EnumerateArray().Zip(right.EnumerateArray())
                    .All(pair => JsonValueEqual(pair.First, pair.Second)),
            JsonValueKind.Number => left.GetRawText() == right.GetRawText(),
            JsonValueKind.String => left.GetString() == right.GetString(),
            JsonValueKind.True or JsonValueKind.False => left.GetBoolean() == right.GetBoolean(),
            _ => true
        };
    }
}
