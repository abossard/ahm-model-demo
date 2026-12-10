using System.Runtime.CompilerServices;
using System.Text.Json;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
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
        builder.ConfigureServices(services =>
        {
            services.RemoveAll<IAzureDeepAnalysisService>();
            services.AddSingleton<IAzureDeepAnalysisService, FakeAzureDeepAnalysis>();
            if (chatClient is not null)
            {
                services.RemoveAll<IChatClient>();
                services.AddSingleton(chatClient);
            }
        });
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

// ---- A2UI builder host ----

internal delegate Task<A2uiBuilderTurnProposal> BuilderScript(
    A2uiBuilderTurnContext context,
    A2uiBuilderTransaction transaction,
    CancellationToken cancellationToken,
    Func<TurnProgressEvent, ValueTask>? onProgress);

/// <summary>A model stand-in. The script plays the tool calls a model would make, so the real transaction and engine do the work.</summary>
internal sealed class ScriptedBuilderGenerator(BuilderScript script) : IA2uiBuilderTurnGenerator
{
    private int calls;

    public BuilderScript Script { get; set; } = script;
    public int Calls => Volatile.Read(ref calls);

    public Task<A2uiBuilderTurnProposal> GenerateTurnAsync(
        A2uiBuilderTurnContext context,
        A2uiBuilderTransaction transaction,
        CancellationToken cancellationToken,
        Func<TurnProgressEvent, ValueTask>? onProgress = null)
    {
        Interlocked.Increment(ref calls);
        return Script(context, transaction, cancellationToken, onProgress);
    }
}

internal sealed class FakeAzureDiscovery : IAzureResourceDiscoveryService
{
    private readonly List<(string Subscription, string Group)> calls = [];

    public AzureDefaultScope? DefaultScope { get; init; }
    public bool AllowAnyScope { get; init; }
    public Func<IReadOnlyList<AzureResourceGroupRecord>> ResourceGroups { get; set; } = () => [];
    public Func<string, string, IReadOnlyList<AzureResourceRecord>> Resources { get; set; } = (_, _) => [];
    public Exception? Failure { get; set; }

    public IReadOnlyList<(string Subscription, string Group)> Calls
    {
        get
        {
            lock (calls)
                return [.. calls];
        }
    }

    public Task<IReadOnlyList<AzureResourceGroupRecord>> ListResourceGroupsAsync(CancellationToken cancellationToken, Azure.Core.TokenCredential? userCredential = null) =>
        Failure is null ? Task.FromResult(ResourceGroups()) : Task.FromException<IReadOnlyList<AzureResourceGroupRecord>>(Failure);

    public Task<IReadOnlyList<AzureResourceRecord>> DiscoverAsync(string subscriptionId, string resourceGroup, CancellationToken cancellationToken, Azure.Core.TokenCredential? userCredential = null)
    {
        lock (calls)
            calls.Add((subscriptionId, resourceGroup));
        return Failure is null ? Task.FromResult(Resources(subscriptionId, resourceGroup)) : Task.FromException<IReadOnlyList<AzureResourceRecord>>(Failure);
    }
}

internal sealed class FakeAzureDeepAnalysis : IAzureDeepAnalysisService
{
    private int calls;

    public int Calls => Volatile.Read(ref calls);
    public Func<IReadOnlyList<AzureResourceRecord>, IReadOnlyList<AzureResourceRecord>> Analyze { get; set; } =
        resources => [.. resources.Where(resource => !A2uiBuilderAgent.IsHealthModel(resource))];

    public Task<IReadOnlyList<AzureResourceRecord>> AnalyzeAsync(
        IReadOnlyList<AzureResourceRecord> resources,
        CancellationToken cancellationToken,
        Azure.Core.TokenCredential? userCredential = null)
    {
        cancellationToken.ThrowIfCancellationRequested();
        Interlocked.Increment(ref calls);
        return Task.FromResult(Analyze(resources));
    }
}

internal sealed record TransportCall(string Op, string? Route, string? ConversationId, bool AttachConversation, AgentRequestEnvelope? Envelope = null);

/// <summary>The hosted agent in the same process: the BFF talks to the real A2uiBuilderAgent through the transport seam.</summary>
internal sealed class InProcessBuilderTransport(A2uiBuilderAgent agent) : IAgentTransport
{
    private readonly List<TransportCall> calls = [];

    public string Mode => "InProcess";

    public IReadOnlyList<TransportCall> Calls
    {
        get
        {
            lock (calls)
                return [.. calls];
        }
    }

    public Task<string?> CreateConversationAsync(CancellationToken cancellationToken) => Task.FromResult<string?>("conv_builder_01");

    public async Task<AgentTurnResponse> SendAsync(AgentRequestEnvelope envelope, string? conversationId, bool attachConversation, CancellationToken cancellationToken)
    {
        Record(envelope, conversationId, attachConversation);
        return (await agent.ExecuteAsync(envelope, cancellationToken)).ToTransport();
    }

    public async Task<AgentTurnResponse> SendStreamingAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        Func<TurnProgressEvent, ValueTask> onProgress,
        CancellationToken cancellationToken)
    {
        Record(envelope, conversationId, attachConversation);
        return (await agent.ExecuteAsync(envelope, cancellationToken, onProgress)).ToTransport();
    }

    private void Record(AgentRequestEnvelope envelope, string? conversationId, bool attachConversation)
    {
        lock (calls)
            calls.Add(new TransportCall(envelope.Op, envelope.AgentRoute, conversationId, attachConversation, envelope));
    }
}

/// <summary>The legacy engine behind the legacy transport seam. It records every envelope it gets.</summary>
internal sealed class RecordingLegacyTransport : IAgentTransport
{
    private sealed class NoGenerator : IModelTurnGenerator
    {
        public Task<ModelTurnProposal> GenerateTurnAsync(
            ModelTurnContext context,
            StateTransaction transaction,
            CancellationToken cancellationToken,
            Func<TurnProgressEvent, ValueTask>? onProgress = null) =>
            throw new InvalidOperationException("The route test makes no legacy turn.");
    }

    private readonly TurnEngine engine = new(
        UiCatalog.Load(Path.Combine(AppContext.BaseDirectory, "component-catalog.json")),
        new InMemorySessionStateStore(),
        new NoGenerator());
    private readonly List<TransportCall> calls = [];

    public string Mode => "InProcess";

    public IReadOnlyList<TransportCall> Calls
    {
        get
        {
            lock (calls)
                return [.. calls];
        }
    }

    public Task<string?> CreateConversationAsync(CancellationToken cancellationToken) => Task.FromResult<string?>(null);

    public Task<AgentTurnResponse> SendAsync(AgentRequestEnvelope envelope, string? conversationId, bool attachConversation, CancellationToken cancellationToken)
    {
        lock (calls)
            calls.Add(new TransportCall(envelope.Op, envelope.AgentRoute, conversationId, attachConversation));
        return engine.ExecuteAsync(envelope, cancellationToken);
    }
}

/// <summary>The BFF with an in-memory builder agent. Every client of the host gets its own cookie jar, so its own owner.</summary>
internal sealed class A2uiBuilderTestHost : WebApplicationFactory<Program>
{
    public A2uiBuilderTestHost(ScriptedBuilderGenerator? generator = null, FakeAzureDiscovery? discovery = null)
    {
        Generator = generator ?? new ScriptedBuilderGenerator((_, _, _, _) => throw new InvalidOperationException("No script is set."));
        Discovery = discovery ?? new FakeAzureDiscovery();
        DeepAnalysis = new FakeAzureDeepAnalysis();
        Store = new InMemoryA2uiBuilderSessionStore();
        Agent = new A2uiBuilderAgent(
            Store,
            Generator,
            StarterWorkloadCatalog.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "starter-workloads.json"))));
        Builder = new InProcessBuilderTransport(Agent);
        Legacy = new RecordingLegacyTransport();
    }

    public ScriptedBuilderGenerator Generator { get; }
    public FakeAzureDiscovery Discovery { get; }
    public FakeAzureDeepAnalysis DeepAnalysis { get; }
    public InMemoryA2uiBuilderSessionStore Store { get; }
    public A2uiBuilderAgent Agent { get; }
    public InProcessBuilderTransport Builder { get; }
    public RecordingLegacyTransport Legacy { get; }

    public HttpClient CreateCookieClient()
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = true });
        client.Timeout = Timeout.InfiniteTimeSpan;
        return client;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["DECGENUI_OWNER_KEY"] = "test-stable-hmac-signing-key",
            ["RateLimiting:TurnsPerMinute"] = "1000"
        }));
        builder.ConfigureServices(services =>
        {
            services.RemoveAll<IAgentTransport>();
            services.AddSingleton<IAgentTransport>(Legacy);
            services.AddKeyedSingleton<IAgentTransport>(DecGenUiLab.A2uiBuilderTransport.ServiceKey, Builder);
            services.RemoveAll<IAzureResourceDiscoveryService>();
            services.AddSingleton<IAzureResourceDiscoveryService>(Discovery);
            services.RemoveAll<IAzureDeepAnalysisService>();
            services.AddSingleton<IAzureDeepAnalysisService>(DeepAnalysis);
        });
    }
}
