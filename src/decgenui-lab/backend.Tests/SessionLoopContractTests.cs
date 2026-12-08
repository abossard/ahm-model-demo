extern alias AgentApp;

using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Azure.Core;
using DecGenUiLab.Core;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace DecGenUiLab.Backend.Tests;

public sealed class SessionLoopContractTests
{
    private static readonly TimeSpan TestTimeout = TimeSpan.FromSeconds(15);

    [Theory]
    [InlineData("incident-triage", "Track 2 outages", "mitigate-incident")]
    [InlineData("trip-budget", "Plan Lisbon 600 EUR budget", "add-expense")]
    [InlineData("study-checklist", "Study distributed consensus", "toggle-topic")]
    public async Task RunsUnrelatedDomainsAcrossPromptAndActionTurnsWithoutFixtureDependency(
        string domain,
        string initialPrompt,
        string actionId)
    {
        var store = new InMemorySessionStateStore();
        var transportSpy = new RecordingInProcessTransport(store, (context, tx) =>
        {
            if (context.Kind == "prompt")
            {
                tx.StageStateUpdate(
                    new JsonObject { ["domain"] = domain, ["items"] = 1, ["prompt"] = context.Prompt, ["untouched"] = "keep-me" },
                    $"Initialized {domain}",
                    title: $"Workspace {domain}",
                    domain: domain);
                return new ModelTurnProposal(
                    [
                        ContractJson.Patch("add", "/elements/m1", new { type = "Metric", props = new { label = "Items", value = "1" } }),
                        ContractJson.Patch("add", "/elements/btn1", new { type = "ActionButton", props = new { label = "Update", actionId, payload = new { step = 2 } } }),
                        ContractJson.Patch("add", "/elements/root", new { type = "Card", props = new { title = domain }, children = new[] { "m1", "btn1" } }),
                        ContractJson.Patch("add", "/root", "root")
                    ],
                    $"Initialized {domain}");
            }

            var currentCount = tx.StagedState["items"]?.GetValue<int>() ?? 0;
            var nextCount = currentCount + 1;
            var step = context.Payload?.GetProperty("step").GetInt32() ?? 0;
            // Only update changed keys; untouched keys must survive automatically.
            tx.StageStateUpdate(
                new JsonObject { ["items"] = nextCount, ["lastAction"] = context.ActionId, ["step"] = step },
                $"Applied {context.ActionId}",
                domain: domain);
            return new ModelTurnProposal(
                [
                    ContractJson.Patch("replace", "/elements/m1", new { type = "Metric", props = new { label = "Items", value = nextCount.ToString() } }),
                    ContractJson.Patch("replace", "/elements/root", new { type = "Card", props = new { title = domain }, children = new[] { "m1" } }),
                    JsonSerializer.Serialize(new { op = "remove", path = "/elements/btn1" }, UiJson.Options)
                ],
                $"Applied {context.ActionId}");
        });

        // Missing fixture file proves startup and primary session loop have zero reviewed-plan dependency.
        using var host = new SessionTestHost(transportSpy, missingFixture: true);
        using var client = host.CreateCookieClient();
        using var timeout = new CancellationTokenSource(TestTimeout);

        using var missingFixtureResponse = await client.GetAsync("/api/fixtures/reviewed-plan", timeout.Token);
        Assert.Equal(HttpStatusCode.NotFound, missingFixtureResponse.StatusCode);

        using var createdResponse = await client.PostAsync("/api/sessions", content: null, timeout.Token);
        Assert.Equal(HttpStatusCode.Created, createdResponse.StatusCode);
        var created = await ContractJson.ReadAsync(createdResponse, timeout.Token);
        var sessionId = created.GetProperty("sessionId").GetString()!;

        // Owned revision-0 session is immediately resumable before the first turn.
        using var initialGet = await client.GetAsync($"/api/sessions/{sessionId}", timeout.Token);
        Assert.Equal(HttpStatusCode.OK, initialGet.StatusCode);
        Assert.Equal(0, (await ContractJson.ReadAsync(initialGet, timeout.Token)).GetProperty("revision").GetInt32());

        using var turn1 = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
        {
            turnId = "trn_0001",
            kind = "prompt",
            prompt = initialPrompt,
            expectedRevision = 0
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, turn1.StatusCode);
        Assert.Equal("application/x-ndjson", turn1.Content.Headers.ContentType?.MediaType);
        Assert.Equal("1", turn1.Headers.GetValues("X-Session-Revision").Single());
        Assert.Equal("0", turn1.Headers.GetValues("X-Session-Base-Revision").Single());
        var patches1 = await ContractJson.ReadNdjsonAsync(turn1, timeout.Token);
        Assert.Equal(4, patches1.Length);

        using var turn2 = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
        {
            turnId = "trn_0002",
            kind = "action",
            actionId,
            payload = new { step = 2 },
            expectedRevision = 1
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, turn2.StatusCode);
        Assert.Equal("2", turn2.Headers.GetValues("X-Session-Revision").Single());
        var patches2 = await ContractJson.ReadNdjsonAsync(turn2, timeout.Token);
        Assert.Equal(3, patches2.Length);
        Assert.Equal("remove", patches2[2].GetProperty("op").GetString());

        using var resumed = await client.GetAsync($"/api/sessions/{sessionId}", timeout.Token);
        Assert.Equal(HttpStatusCode.OK, resumed.StatusCode);
        var snapshot = await ContractJson.ReadAsync(resumed, timeout.Token);
        Assert.Equal(2, snapshot.GetProperty("revision").GetInt32());
        Assert.Equal(domain, snapshot.GetProperty("domain").GetString());
        Assert.Equal(2, snapshot.GetProperty("state").GetProperty("items").GetInt32());
        Assert.Equal("keep-me", snapshot.GetProperty("state").GetProperty("untouched").GetString());
        Assert.False(snapshot.GetProperty("uiSpec").GetProperty("elements").TryGetProperty("btn1", out _));

        // Detached get_session must never attach Foundry conversationId.
        var lastCall = transportSpy.RecordedCalls.Last();
        Assert.Equal("get_session", lastCall.Op);
        Assert.False(lastCall.AttachConversation);
        Assert.Null(lastCall.ConversationId);
    }

    [Theory]
    [InlineData("early-stale-revision")]
    [InlineData("late-concurrent-race")]
    public async Task RejectsStaleUpdatesWithHttp409ConflictWithoutLostUpdates(string mode)
    {
        var store = new InMemorySessionStateStore();
        var raceStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseRace = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var transport = new RecordingInProcessTransport(store, async (context, tx, ct) =>
        {
            if (context.BaseRevision == 0)
            {
                tx.StageStateUpdate(new JsonObject { ["count"] = 1 }, "Init", domain: "counter");
                return SingleMetricPatches("1");
            }

            if (mode == "late-concurrent-race" && context.Prompt == "slow-writer")
            {
                raceStarted.TrySetResult();
                await releaseRace.Task.WaitAsync(ct);
            }

            var next = (tx.StagedState["count"]?.GetValue<int>() ?? 0) + 1;
            tx.StageStateUpdate(new JsonObject { ["count"] = next, ["winner"] = context.Prompt }, $"Set {next}", domain: "counter");
            return ReplaceMetricPatches(next.ToString());
        });

        using var host = new SessionTestHost(transport);
        using var client = host.CreateCookieClient();
        using var timeout = new CancellationTokenSource(TestTimeout);

        var sessionId = await CreateSessionAsync(client, timeout.Token);
        using var t1 = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
        {
            turnId = "trn_init",
            kind = "prompt",
            prompt = "init",
            expectedRevision = 0
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, t1.StatusCode);

        if (mode == "early-stale-revision")
        {
            using var stale = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
            {
                turnId = "trn_stale",
                kind = "prompt",
                prompt = "stale",
                expectedRevision = 0
            }, timeout.Token);
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
            Assert.Equal("application/problem+json", stale.Content.Headers.ContentType?.MediaType);
            var problem = await ContractJson.ReadAsync(stale, timeout.Token);
            Assert.Equal(409, problem.GetProperty("status").GetInt32());
            Assert.Equal(1, problem.GetProperty("currentRevision").GetInt32());
        }
        else
        {
            var slowTask = client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
            {
                turnId = "trn_slow",
                kind = "prompt",
                prompt = "slow-writer",
                expectedRevision = 1
            }, timeout.Token);
            await raceStarted.Task.WaitAsync(TestTimeout, timeout.Token);

            using var fast = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
            {
                turnId = "trn_fast",
                kind = "prompt",
                prompt = "fast-writer",
                expectedRevision = 1
            }, timeout.Token);
            Assert.Equal(HttpStatusCode.OK, fast.StatusCode);
            Assert.Equal("2", fast.Headers.GetValues("X-Session-Revision").Single());

            releaseRace.TrySetResult();
            using var slow = await slowTask;
            Assert.Equal(HttpStatusCode.Conflict, slow.StatusCode);
            var problem = await ContractJson.ReadAsync(slow, timeout.Token);
            Assert.Equal(2, problem.GetProperty("currentRevision").GetInt32());

            using var resumed = await client.GetAsync($"/api/sessions/{sessionId}", timeout.Token);
            var snapshot = await ContractJson.ReadAsync(resumed, timeout.Token);
            Assert.Equal("fast-writer", snapshot.GetProperty("state").GetProperty("winner").GetString());
        }
    }

    [Theory]
    [InlineData("unknown-component")]
    [InlineData("remove-referenced-child")]
    [InlineData("orphan-element")]
    [InlineData("empty-patches")]
    public async Task FailedTurnValidationLeavesCommittedStateUnchanged(string failureMode)
    {
        var store = new InMemorySessionStateStore();
        var transport = new RecordingInProcessTransport(store, (context, tx) =>
        {
            if (context.BaseRevision == 0)
            {
                tx.StageStateUpdate(new JsonObject { ["value"] = "good" }, "Committed", domain: "test");
                return SingleMetricPatches("good");
            }

            // Stage a state change that MUST NOT commit because UI patch validation fails.
            tx.StageStateUpdate(new JsonObject { ["value"] = "corrupted" }, "Should rollback", domain: "test");
            return failureMode switch
            {
                "unknown-component" => new ModelTurnProposal(
                    [ContractJson.Patch("replace", "/elements/m1", new { type = "UnknownWidget", props = new { } })],
                    "bad"),
                "remove-referenced-child" => new ModelTurnProposal(
                    [JsonSerializer.Serialize(new { op = "remove", path = "/elements/m1" }, UiJson.Options)],
                    "bad"),
                "orphan-element" => new ModelTurnProposal(
                    [ContractJson.Patch("add", "/elements/orphan", new { type = "Metric", props = new { label = "Orphan", value = "1" } })],
                    "bad"),
                "empty-patches" => new ModelTurnProposal([], "empty"),
                _ => throw new ArgumentOutOfRangeException(nameof(failureMode))
            };
        });

        using var host = new SessionTestHost(transport);
        using var client = host.CreateCookieClient();
        using var timeout = new CancellationTokenSource(TestTimeout);

        var sessionId = await CreateSessionAsync(client, timeout.Token);
        using var turn1 = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
        {
            turnId = "trn_ok",
            kind = "prompt",
            prompt = "init",
            expectedRevision = 0
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, turn1.StatusCode);

        using var badTurn = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
        {
            turnId = "trn_bad",
            kind = "prompt",
            prompt = "break it",
            expectedRevision = 1
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.BadGateway, badTurn.StatusCode);

        using var resumed = await client.GetAsync($"/api/sessions/{sessionId}", timeout.Token);
        var snapshot = await ContractJson.ReadAsync(resumed, timeout.Token);
        Assert.Equal(1, snapshot.GetProperty("revision").GetInt32());
        Assert.Equal("good", snapshot.GetProperty("state").GetProperty("value").GetString());
    }

    [Fact]
    public async Task TurnIdIdempotencyReplaysExactMatchesAcrossLaterTurnsAndRejectsMismatches()
    {
        var store = new InMemorySessionStateStore();
        var modelCalls = 0;
        var transport = new RecordingInProcessTransport(store, (context, tx) =>
        {
            var n = Interlocked.Increment(ref modelCalls);
            tx.StageStateUpdate(new JsonObject { ["calls"] = n }, $"Turn {n}", domain: "idem");
            return context.BaseRevision == 0 ? SingleMetricPatches(n.ToString()) : ReplaceMetricPatches(n.ToString());
        });

        using var host = new SessionTestHost(transport);
        using var client = host.CreateCookieClient();
        using var timeout = new CancellationTokenSource(TestTimeout);

        var sessionId = await CreateSessionAsync(client, timeout.Token);
        var turn1Payload = new { turnId = "trn_idem_1", kind = "prompt", prompt = "create", expectedRevision = 0 };

        using var first = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", turn1Payload, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal("1", first.Headers.GetValues("X-Session-Revision").Single());

        using var second = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
        {
            turnId = "trn_idem_2",
            kind = "prompt",
            prompt = "next",
            expectedRevision = 1
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Equal("2", second.Headers.GetValues("X-Session-Revision").Single());

        // Exact retry of older trn_idem_1 still returns rev 1 receipt without running inference again.
        using var exactOlderRetry = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", turn1Payload, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, exactOlderRetry.StatusCode);
        Assert.Equal("1", exactOlderRetry.Headers.GetValues("X-Session-Revision").Single());
        Assert.Equal(2, modelCalls);

        // Reusing trn_idem_1 with a different prompt or revision must fail with 409 Conflict.
        using var mismatchedRetry = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns", new
        {
            turnId = "trn_idem_1",
            kind = "prompt",
            prompt = "different payload",
            expectedRevision = 2
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.Conflict, mismatchedRetry.StatusCode);
        Assert.Equal(2, modelCalls);
    }

    [Fact]
    public async Task DistinctBrowserOwnersCannotReadOrMutateEachOthersSessions()
    {
        var store = new InMemorySessionStateStore();
        var transport = new RecordingInProcessTransport(store, (context, tx) =>
        {
            tx.StageStateUpdate(new JsonObject { ["secret"] = context.Prompt }, "Saved", domain: "private");
            return context.BaseRevision == 0 ? SingleMetricPatches("private") : ReplaceMetricPatches("updated");
        });

        using var host = new SessionTestHost(transport);
        using var ownerA = host.CreateCookieClient();
        using var ownerB = host.CreateCookieClient();
        using var timeout = new CancellationTokenSource(TestTimeout);

        var sessionA = await CreateSessionAsync(ownerA, timeout.Token);
        using var writeA = await ownerA.PostAsJsonAsync($"/api/sessions/{sessionA}/turns", new
        {
            turnId = "trn_a1",
            kind = "prompt",
            prompt = "owner A secret",
            expectedRevision = 0
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.OK, writeA.StatusCode);

        // Owner B has a different signed HttpOnly cookie and gets 404 on both GET and POST /turns.
        _ = await CreateSessionAsync(ownerB, timeout.Token);
        using var readByB = await ownerB.GetAsync($"/api/sessions/{sessionA}", timeout.Token);
        Assert.Equal(HttpStatusCode.NotFound, readByB.StatusCode);

        using var writeByB = await ownerB.PostAsJsonAsync($"/api/sessions/{sessionA}/turns", new
        {
            turnId = "trn_b1",
            kind = "prompt",
            prompt = "owner B overwrite attempt",
            expectedRevision = 1
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.NotFound, writeByB.StatusCode);

        using var verifyA = await ownerA.GetAsync($"/api/sessions/{sessionA}", timeout.Token);
        Assert.Equal(HttpStatusCode.OK, verifyA.StatusCode);
        var snapshotA = await ContractJson.ReadAsync(verifyA, timeout.Token);
        Assert.Equal("owner A secret", snapshotA.GetProperty("state").GetProperty("secret").GetString());
    }

    [Fact]
    public async Task StreamingTurnEndpointPushesProgressPatchesAndTokenUsageOverSse()
    {
        var store = new InMemorySessionStateStore();
        var usage = new TurnUsage(InputTokens: 1200, OutputTokens: 240, TotalTokens: 1440, LatencyMs: 850, CachedTokens: 300, ReasoningTokens: 40);
        var transport = new RecordingInProcessTransport(store, (context, tx) =>
        {
            tx.StageStateUpdate(new JsonObject { ["topic"] = "streaming" }, "Built UI", title: "Stream test", domain: "demo");
            var baseProposal = SingleMetricPatches("ok");
            return baseProposal with { Usage = usage };
        });

        using var host = new SessionTestHost(transport);
        using var client = host.CreateCookieClient();
        using var timeout = new CancellationTokenSource(TestTimeout);

        var sessionId = await CreateSessionAsync(client, timeout.Token);
        using var res = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns/stream", new
        {
            turnId = "trn_sse_01",
            kind = "prompt",
            prompt = "Build a stream test",
            expectedRevision = 0
        }, timeout.Token);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("text/event-stream", res.Content.Headers.ContentType?.MediaType);
        var body = await res.Content.ReadAsStringAsync(timeout.Token);

        Assert.Contains("event: progress\n", body);
        Assert.Contains("event: patch\n", body);
        Assert.Contains("event: committed\n", body);
        Assert.Contains("\"totalTokens\":1440", body);
        Assert.Contains("\"cachedTokens\":300", body);
        Assert.Contains("\"reasoningTokens\":40", body);

        // Stale revision on SSE endpoint still returns HTTP 409 before opening a stream.
        using var stale = await client.PostAsJsonAsync($"/api/sessions/{sessionId}/turns/stream", new
        {
            turnId = "trn_sse_stale",
            kind = "prompt",
            prompt = "stale",
            expectedRevision = 0
        }, timeout.Token);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
    }

    [Fact]
    public async Task FoundrySessionStateStorePersistsMultipleRevisionsAndEnforcesIfMatchOnRealSdk()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), $"decgenui-state-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempRoot);
        var previousRoot = Environment.GetEnvironmentVariable("AGENTSERVER_STATE_ROOT");
        var previousHosting = Environment.GetEnvironmentVariable("FOUNDRY_HOSTING_ENVIRONMENT");
        Environment.SetEnvironmentVariable("AGENTSERVER_STATE_ROOT", tempRoot);
        Environment.SetEnvironmentVariable("FOUNDRY_HOSTING_ENVIRONMENT", null);

        try
        {
            var store = new AgentApp::DecGenUiLab.Agent.FoundrySessionStateStore(new DummyCredential(), $"decgenui-test-{Guid.NewGuid():N}", isHostedInFoundry: false);
            var ownerA = "own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
            var ownerB = "own_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
            var sessionId = "ses_1234567890abcdef";

            var doc0 = new SessionDocument(
                sessionId, ownerA, 0, "v1", null, [], "conv_1", "New", "general",
                new JsonObject { ["step"] = 0 }, UiSpec.Empty, [], [], DateTimeOffset.UtcNow);
            var snap0 = await store.CreateAsync(doc0, CancellationToken.None);
            Assert.False(string.IsNullOrWhiteSpace(snap0.Etag));

            var doc1 = doc0 with { Revision = 1, State = new JsonObject { ["step"] = 1 } };
            var snap1 = await store.ReplaceAsync(doc1, snap0.Etag, CancellationToken.None);
            Assert.NotEqual(snap0.Etag, snap1.Etag);

            var doc2 = doc1 with { Revision = 2, State = new JsonObject { ["step"] = 2 } };
            var snap2 = await store.ReplaceAsync(doc2, snap1.Etag, CancellationToken.None);
            Assert.Equal(2, snap2.Document.Revision);

            // Stale ETag must throw SessionConflictException.
            await Assert.ThrowsAsync<SessionConflictException>(() =>
                store.ReplaceAsync(doc2 with { Revision = 3 }, snap0.Etag, CancellationToken.None));

            // Wildcard ETag must be rejected rather than overwriting unconditionally.
            await Assert.ThrowsAsync<SessionConflictException>(() =>
                store.ReplaceAsync(doc2 with { Revision = 3 }, "*", CancellationToken.None));

            // Cross-owner lookup must return null.
            var foreign = await store.GetAsync(ownerB, sessionId, CancellationToken.None);
            Assert.Null(foreign);

            // Same-owner lookup returns revision 2.
            var loaded = await store.GetAsync(ownerA, sessionId, CancellationToken.None);
            Assert.NotNull(loaded);
            Assert.Equal(2, loaded!.Document.Revision);
            Assert.Equal(2, loaded.Document.State["step"]?.GetValue<int>());
        }
        finally
        {
            Environment.SetEnvironmentVariable("AGENTSERVER_STATE_ROOT", previousRoot);
            Environment.SetEnvironmentVariable("FOUNDRY_HOSTING_ENVIRONMENT", previousHosting);
            if (Directory.Exists(tempRoot))
                Directory.Delete(tempRoot, recursive: true);
        }
    }

    private sealed class DummyCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("unused", DateTimeOffset.UtcNow.AddHours(1));

        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(new AccessToken("unused", DateTimeOffset.UtcNow.AddHours(1)));
    }

    private static async Task<string> CreateSessionAsync(HttpClient client, CancellationToken ct)
    {
        using var response = await client.PostAsync("/api/sessions", content: null, ct);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var body = await ContractJson.ReadAsync(response, ct);
        return body.GetProperty("sessionId").GetString()!;
    }

    private static ModelTurnProposal SingleMetricPatches(string value) => new(
        [
            ContractJson.Patch("add", "/elements/m1", new { type = "Metric", props = new { label = "State", value } }),
            ContractJson.Patch("add", "/elements/root", new { type = "Card", props = new { title = "Session" }, children = new[] { "m1" } }),
            ContractJson.Patch("add", "/root", "root")
        ],
        $"Metric={value}");

    private static ModelTurnProposal ReplaceMetricPatches(string value) => new(
        [
            ContractJson.Patch("replace", "/elements/m1", new { type = "Metric", props = new { label = "State", value } })
        ],
        $"Metric={value}");

    private sealed class SessionTestHost(IAgentTransport transport, bool missingFixture = false)
        : WebApplicationFactory<Program>
    {
        public HttpClient CreateCookieClient()
        {
            var client = CreateClient(new WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = false,
                HandleCookies = true
            });
            client.Timeout = Timeout.InfiniteTimeSpan;
            return client;
        }

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.ConfigureAppConfiguration((_, config) =>
            {
                var overrides = new Dictionary<string, string?>
                {
                    ["DECGENUI_OWNER_KEY"] = "test-stable-hmac-signing-key",
                    ["RateLimiting:TurnsPerMinute"] = "1000"
                };
                if (missingFixture)
                {
                    overrides["Fixtures:ReviewedPlanPath"] = Path.Combine(Path.GetTempPath(), $"missing-{Guid.NewGuid():N}.json");
                }
                config.AddInMemoryCollection(overrides);
            });

            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IAgentTransport>();
                services.AddSingleton(transport);
            });
        }
    }

    private sealed record TransportCall(string Op, string? ConversationId, bool AttachConversation);

    private sealed class RecordingInProcessTransport : IAgentTransport
    {
        private readonly ISessionStateStore store;
        private readonly Func<ModelTurnContext, StateTransaction, CancellationToken, Task<ModelTurnProposal>> handler;
        private readonly UiCatalog catalog;

        public RecordingInProcessTransport(
            ISessionStateStore store,
            Func<ModelTurnContext, StateTransaction, ModelTurnProposal> handler)
            : this(store, (ctx, tx, _) => Task.FromResult(handler(ctx, tx)))
        {
        }

        public RecordingInProcessTransport(
            ISessionStateStore store,
            Func<ModelTurnContext, StateTransaction, CancellationToken, Task<ModelTurnProposal>> handler)
        {
            this.store = store;
            this.handler = handler;
            catalog = UiCatalog.Load(Path.Combine(AppContext.BaseDirectory, "component-catalog.json"));
        }

        public List<TransportCall> RecordedCalls { get; } = [];
        public string Mode => "InProcess";

        public Task<string?> CreateConversationAsync(CancellationToken cancellationToken) =>
            Task.FromResult<string?>("conv_test_01");

        public Task<AgentTurnResponse> SendAsync(
            AgentRequestEnvelope envelope,
            string? conversationId,
            bool attachConversation,
            CancellationToken cancellationToken)
        {
            RecordedCalls.Add(new TransportCall(envelope.Op, conversationId, attachConversation));
            var engine = new TurnEngine(catalog, store, new DelegateGenerator(handler));
            return engine.ExecuteAsync(envelope, cancellationToken);
        }

        public Task<AgentTurnResponse> SendStreamingAsync(
            AgentRequestEnvelope envelope,
            string? conversationId,
            bool attachConversation,
            Func<TurnProgressEvent, ValueTask> onProgress,
            CancellationToken cancellationToken)
        {
            RecordedCalls.Add(new TransportCall(envelope.Op, conversationId, attachConversation));
            var engine = new TurnEngine(catalog, store, new DelegateGenerator(handler));
            return engine.ExecuteAsync(envelope, cancellationToken, onProgress);
        }

        private sealed class DelegateGenerator(
            Func<ModelTurnContext, StateTransaction, CancellationToken, Task<ModelTurnProposal>> handler)
            : IModelTurnGenerator
        {
            public Task<ModelTurnProposal> GenerateTurnAsync(
                ModelTurnContext context,
                StateTransaction transaction,
                CancellationToken cancellationToken,
                Func<TurnProgressEvent, ValueTask>? onProgress = null) =>
                handler(context, transaction, cancellationToken);
        }
    }
}
