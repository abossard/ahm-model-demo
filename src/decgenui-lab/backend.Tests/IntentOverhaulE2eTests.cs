extern alias AgentApp;

using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Azure.Core;
using DecGenUiLab.Core.A2ui;
using Xunit;
using Executor = AgentApp::DecGenUiLab.Agent.A2ui.A2uiBuilderToolExecutor;

namespace DecGenUiLab.Backend.Tests;

public sealed class IntentOverhaulE2eTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 9, 16, 0, 0, TimeSpan.Zero);

    public static IEnumerable<object[]> SyncedSkillFiles() =>
    [
        ["SKILL.md", "SKILL.md"],
        ["templates/modelspec.md", "templates/modelspec.md"],
        ["templates/plan.md", "templates/plan.md"]
    ];

    [Theory]
    [MemberData(nameof(SyncedSkillFiles))]
    public void HealthModelPlanSkillFilesStayByteIdentical(string agentPath, string sharedPath)
    {
        var root = RepositoryRoot();
        var expected = File.ReadAllBytes(Path.Combine(root, "src", "agent", "skills", "healthmodel-plan", agentPath));
        var actualPath = Path.Combine(root, "src", "decgenui-lab", "shared", "skills", "healthmodel-plan", sharedPath);

        Assert.True(File.Exists(actualPath), $"Missing {actualPath}");
        Assert.Equal(expected, File.ReadAllBytes(actualPath));
    }

    [Theory]
    [InlineData("# Health model plan")]
    [InlineData("## What this skill owns")]
    [InlineData("### Cover every user flow")]
    [InlineData("### Account for every resource and impact")]
    [InlineData("### Define signals")]
    [InlineData("Q_APPLICATION_IDENTITY")]
    public void BuilderPromptLoadsTheHealthModelPlanMethodology(string heading)
    {
        Assert.Contains(heading, AgentApp::DecGenUiLab.Agent.A2ui.A2uiBuilderPrompt.System, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("contoso-commerce")]
    [InlineData("sepa-clearing-core")]
    [InlineData("legal-rag-copilot")]
    [InlineData("clinical-dicom-hub")]
    public async Task ReadBuilderStateExcludesScenarioTitleAndHintsForEveryStarterWorkload(string workloadId)
    {
        var catalogPath = Path.Combine(RepositoryRoot(), "src", "decgenui-lab", "shared", "a2ui", "starter-workloads.json");
        var catalog = StarterWorkloadCatalog.Parse(File.ReadAllText(catalogPath));
        var workload = catalog.Workloads.Single(item => item.Id == workloadId);
        using var host = new A2uiBuilderTestHost();
        using var client = host.CreateCookieClient();
        using var created = await PostAsync(client, "/api/a2ui-builder/sessions", new JsonObject { ["workloadId"] = workloadId });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var sessionId = (await ContractJson.ReadAsync(created, CancellationToken.None)).GetProperty("sessionId").GetString()!;
        var createEnvelope = Assert.Single(host.Builder.Calls, call => call.Op == "create_session").Envelope!;
        var persisted = await host.Store.GetAsync(createEnvelope.OwnerId, sessionId, CancellationToken.None);
        Assert.NotNull(persisted);
        var executor = new Executor(new A2uiBuilderTransaction(persisted.Document, Now));

        var rawRead = executor.Execute("read_builder_state", "{}");
        var state = JsonNode.Parse(rawRead)!["state"]!;

        Assert.DoesNotContain(workload.Name, rawRead, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(workload.Description, rawRead, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("unclassified", state["workloadClass"]!.GetValue<string>());
        Assert.Equal("unknown", state["architectureFlavor"]!.GetValue<string>());
        Assert.Empty(state["outcomes"]!.AsArray());
        Assert.Equal($"hm-{workload.ResourceGroup}", state["modelName"]!.GetValue<string>());
        Assert.Equal(workload.ResourceIds.Count, state["availableResources"]!.AsArray().Count);
    }

    [Fact]
    public async Task ANewSessionStartsAtIntentWithFourEnforcedMilestones()
    {
        var document = await NewDocument();

        Assert.Equal("intent", document.State.Stage);
        Assert.Equal(["intent", "analysis", "plan", "review"], document.State.CompiledPreview.Milestones.Select(item => item.Id));
        Assert.False(document.State.WorkloadConfirmed);
    }

    [Fact]
    public async Task ProposingIntentHypothesesKeepsTheWorkloadUnconfirmed()
    {
        var transaction = await NewTransaction();
        var result = Apply(transaction,
            """
            {
              "type": "propose_intent_hypotheses",
              "hypotheses": [
                {
                  "id": "H_WORKLOAD_CLASS",
                  "kind": "workload_class",
                  "title": "Interactive commerce site",
                  "rationale": "The discovered endpoint and web app serve customer requests.",
                  "suggestedValue": "interactive_website",
                  "status": "proposed"
                }
              ]
            }
            """);

        Assert.True(result.Accepted, Describe(result));
        Assert.False(transaction.Staged.WorkloadConfirmed);
        var hypothesis = Assert.Single(StateJson(transaction.Staged)["intentHypotheses"]!.AsArray());
        Assert.Equal("H_WORKLOAD_CLASS", hypothesis!["id"]!.GetValue<string>());
        Assert.Equal("workload_class", hypothesis["kind"]!.GetValue<string>());
        Assert.Equal("Interactive commerce site", hypothesis["title"]!.GetValue<string>());
        Assert.Equal("interactive_website", hypothesis["suggestedValue"]!.GetValue<string>());
        Assert.Equal("proposed", hypothesis["status"]!.GetValue<string>());
    }

    [Fact]
    public async Task SettingAQuestionListStoresOpenFreeformPlanningQuestions()
    {
        var transaction = await NewTransaction();
        var result = Apply(transaction, QuestionList(
            Question("Q_OUTCOME", "outcome", "Which result matters most?", "The workload outcome is not explicit.",
                ["Availability", "Low latency"], "Availability")));

        Assert.True(result.Accepted, Describe(result));
        var question = Assert.Single(StateJson(transaction.Staged)["questionList"]!.AsArray());
        Assert.Equal("Q_OUTCOME", question!["id"]!.GetValue<string>());
        Assert.Equal("outcome", question["topic"]!.GetValue<string>());
        Assert.Equal("Which result matters most?", question["prompt"]!.GetValue<string>());
        Assert.Equal("The workload outcome is not explicit.", question["rationale"]!.GetValue<string>());
        Assert.Equal(["Availability", "Low latency"], question["options"]!.AsArray().Select(item => item!.GetValue<string>()));
        Assert.True(question["allowFreeform"]!.GetValue<bool>());
        Assert.Equal("Availability", question["defaultOption"]!.GetValue<string>());
        Assert.Equal("open", question["status"]!.GetValue<string>());
    }

    public static IEnumerable<object[]> BlockedStages() =>
    [
        ["analysis"],
        ["plan"]
    ];

    [Theory]
    [MemberData(nameof(BlockedStages))]
    public async Task AStageChangeIsAtomicWhileAPlanningQuestionRemainsOpen(string stage)
    {
        var transaction = await NewTransaction();
        Assert.True(Apply(transaction, QuestionList(
            Question("Q_SCOPE", "scope", "Which traffic should the model cover?", "The caller traffic is ambiguous.",
                ["External", "Internal"], "External"))).Accepted);
        var before = A2uiJson.ToNode(transaction.Staged)!.DeepClone();

        var result = Apply(transaction, $$"""{"type":"set_stage","stage":"{{stage}}"}""");

        Assert.False(result.Accepted);
        var error = Assert.Single(result.DomainErrors);
        Assert.Equal("INTENT_INCOMPLETE", error.Code);
        Assert.Equal("/stage", error.Path);
        Assert.True(JsonNode.DeepEquals(before, A2uiJson.ToNode(transaction.Staged)));
    }

    public static IEnumerable<object?[]> QuestionResolutions() =>
    [
        ["choice", "answered", """{"selectedOptions":["Availability"]}""", "known"],
        ["freeform", "answered", """{"freeformText":"Reliable order completion"}""", "known"],
        ["skip", "skipped", "{}", "unknown-or-declined"]
    ];

    [Theory]
    [MemberData(nameof(QuestionResolutions))]
    public async Task ResolvingAQuestionUpdatesItsStatusAndAppendsTheAnswerLedger(
        string name,
        string status,
        string answerJson,
        string ledgerState)
    {
        var transaction = await NewTransaction();
        Assert.True(Apply(transaction, QuestionList(
            Question("Q_OUTCOME", "outcome", "Which result matters most?", "Choose a measurable result.",
                ["Availability", "Low latency"], "Availability"))).Accepted);
        var answer = JsonNode.Parse(answerJson)!.AsObject();
        answer["type"] = "resolve_question";
        answer["questionId"] = "Q_OUTCOME";
        answer["status"] = status;

        var result = Apply(transaction, answer.ToJsonString());

        Assert.True(result.Accepted, $"{name}: {Describe(result)}");
        var question = Assert.Single(StateJson(transaction.Staged)["questionList"]!.AsArray());
        Assert.Equal(status, question!["status"]!.GetValue<string>());
        var ledger = Assert.Single(transaction.Staged.AnswerLedger);
        Assert.Equal("Q_OUTCOME", ledger.QuestionId);
        if (ledgerState == "known")
            Assert.Equal("known", ledger.State);
        else
            Assert.Contains(ledger.State, new[] { "unknown", "declined" });
    }

    [Theory]
    [InlineData("answered", "Q_ANSWERED")]
    [InlineData("skipped", "Q_ANSWERED")]
    public async Task ResettingAQuestionListNeverReopensAResolvedQuestion(string resolvedStatus, string resolvedId)
    {
        var transaction = await NewTransaction();
        Assert.True(Apply(transaction, QuestionList(
            Question(resolvedId, "outcome", "Original prompt", "Original rationale.",
                ["Availability", "Low latency"], "Availability"),
            Question("Q_OPEN", "scope", "Which scope?", "Scope is unknown.",
                ["Workload", "Resource group"], "Workload"))).Accepted);
        var resolution = resolvedStatus == "answered"
            ? """{"type":"resolve_question","questionId":"Q_ANSWERED","status":"answered","selectedOptions":["Availability"]}"""
            : """{"type":"resolve_question","questionId":"Q_ANSWERED","status":"skipped"}""";
        Assert.True(Apply(transaction, resolution).Accepted);

        var result = Apply(transaction, QuestionList(
            Question(resolvedId, "outcome", "Rewritten prompt", "New evidence changed the wording.",
                ["Availability", "Low latency"], "Availability"),
            Question("Q_OPEN", "scope", "Which scope?", "Scope is unknown.",
                ["Workload", "Resource group"], "Workload")));

        Assert.True(result.Accepted, Describe(result));
        var questions = StateJson(transaction.Staged)["questionList"]!.AsArray();
        Assert.Equal(resolvedStatus, questions.Single(item => item!["id"]!.GetValue<string>() == resolvedId)!["status"]!.GetValue<string>());
        Assert.Equal("open", questions.Single(item => item!["id"]!.GetValue<string>() == "Q_OPEN")!["status"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("accepted")]
    [InlineData("edited")]
    [InlineData("rejected")]
    public async Task ProposingIntentHypothesesNeverRevertsResolvedHypotheses(string resolvedStatus)
    {
        var transaction = await NewTransaction();
        Assert.True(Apply(transaction,
            """
            {
              "type": "propose_intent_hypotheses",
              "hypotheses": [
                {"id": "H_CLASS", "kind": "workload_class", "title": "Commerce site", "suggestedValue": "interactive_website", "status": "proposed"},
                {"id": "H_OPEN", "kind": "scope", "title": "Include cache", "status": "proposed"}
              ]
            }
            """).Accepted);
        var resolveJson = resolvedStatus == "edited"
            ? """{"type":"resolve_intent_hypothesis","hypothesisId":"H_CLASS","status":"edited","editedValue":"api_gateway"}"""
            : $$"""{"type":"resolve_intent_hypothesis","hypothesisId":"H_CLASS","status":"{{resolvedStatus}}"}""";
        Assert.True(Apply(transaction, resolveJson).Accepted);

        var reproposed = Apply(transaction,
            """
            {
              "type": "propose_intent_hypotheses",
              "hypotheses": [
                {"id": "H_CLASS", "kind": "workload_class", "title": "Commerce site revised", "suggestedValue": "interactive_website", "status": "proposed"},
                {"id": "H_OPEN", "kind": "scope", "title": "Include cache", "status": "proposed"}
              ]
            }
            """);

        Assert.True(reproposed.Accepted, Describe(reproposed));
        var hypotheses = StateJson(transaction.Staged)["intentHypotheses"]!.AsArray();
        var resolved = hypotheses.Single(item => item!["id"]!.GetValue<string>() == "H_CLASS")!;
        Assert.Equal(resolvedStatus, resolved["status"]!.GetValue<string>());
        if (resolvedStatus == "edited")
            Assert.Equal("api_gateway", resolved["suggestedValue"]!.GetValue<string>());
        Assert.Equal("proposed", hypotheses.Single(item => item!["id"]!.GetValue<string>() == "H_OPEN")!["status"]!.GetValue<string>());
    }

    [Fact]
    public async Task IntentSurfaceWithoutDuplicateTextFieldIsAcceptedWhileQuestionsStayOpen()
    {
        var transaction = await NewTransaction();
        Assert.True(Apply(transaction, QuestionList(
            Question("Q_SCOPE", "scope", "Which scope?", "Scope is open.", ["External", "Internal"], "External"))).Accepted);
        var compactIntentSurface = """
            {"version":"1.0","updateComponents":{"surfaceId":"health-builder","components":[
              {"id":"root","component":"Column","children":["strip","readiness","summary","tabs"]},
              {"id":"strip","component":"HealthMilestoneStrip","milestones":{"@path":"/milestones"}},
              {"id":"readiness","component":"HealthReadinessBar","readiness":{"@path":"/readiness"}},
              {"id":"summary","component":"Card","child":"summary-body"},
              {"id":"summary-body","component":"Column","children":["summary-text","skip-all"]},
              {"id":"summary-text","component":"Text","text":"Use Candidate hypotheses and Question list above, or continue with assumptions."},
              {"id":"skip-all","component":"Button","child":"skip-all-label","action":{"event":{"name":"mark_gaps_unknown","context":{"questionIds":["Q_SCOPE"]}}}},
              {"id":"skip-all-label","component":"Text","text":"Use assumptions and continue"},
              {"id":"tabs","component":"Tabs","tabs":[{"title":"Model","child":"health-graph"}]},
              {"id":"health-graph","component":"HealthGraphCanvas","children":[],"edges":[]}
            ]}}
            """;

        using var doc = JsonDocument.Parse(compactIntentSurface);
        var submitted = transaction.Submit([doc.RootElement.Clone()], "Select hypotheses or answer questions above.", "Intent ready.", requireWorkingSurface: true);

        Assert.True(submitted.Accepted, JsonSerializer.Serialize(submitted, A2uiJson.Options));
    }

    [Fact]
    public async Task UpdateIntentPlanningActionStagesHypothesesAndQuestionsDeterministicallyBeforeModelRuns()
    {
        HealthBuilderState? stagedBeforeModel = null;
        var turnNumber = 0;
        var generator = new ScriptedBuilderGenerator((_, transaction, _, _) =>
        {
            turnNumber++;
            if (turnNumber == 1)
            {
                Assert.True(Apply(transaction,
                    """
                    {
                      "type": "propose_intent_hypotheses",
                      "hypotheses": [
                        {"id": "H_CLASS", "kind": "workload_class", "title": "Interactive storefront", "suggestedValue": "interactive_website", "status": "proposed"},
                        {"id": "H_SCOPE", "kind": "scope", "title": "Include background queue", "status": "proposed"}
                      ]
                    }
                    """,
                    QuestionList(
                        Question("Q_PATH", "scope", "Which ingress path is primary?", "Ingress is ambiguous.", ["Front Door -> Web", "Direct Web"], "Front Door -> Web"),
                        Question("Q_GOAL", "outcome", "What is the main customer goal?", "Goal is open.", [], ""),
                        Question("Q_TRAFFIC", "traffic", "When does peak load happen?", "Traffic pattern is unknown.", ["Business hours"], "Business hours"))).Accepted);
            }
            else
            {
                stagedBeforeModel = transaction.Staged;
            }

            using var message = JsonDocument.Parse(A2uiBuilderContractTests.GoodSurface);
            var submitted = transaction.Submit([message.RootElement.Clone()], "Recorded intent updates.", "Recorded updates.", requireWorkingSurface: true);
            Assert.True(submitted.Accepted, JsonSerializer.Serialize(submitted, A2uiJson.Options));
            return Task.FromResult(transaction.Accepted!);
        });

        using var host = new A2uiBuilderTestHost(generator);
        using var client = host.CreateCookieClient();
        using var created = await PostAsync(client, "/api/a2ui-builder/sessions", new JsonObject { ["workloadId"] = "contoso-commerce" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var sessionId = (await ContractJson.ReadAsync(created, CancellationToken.None)).GetProperty("sessionId").GetString()!;

        using var initTurn = await PostAsync(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_init", 0, ActionMessage("analyze_workload")));
        Assert.Equal(HttpStatusCode.OK, initTurn.StatusCode);

        var updateContext = new JsonObject
        {
            ["hypotheses"] = new JsonArray
            {
                new JsonObject { ["hypothesisId"] = "H_CLASS", ["status"] = "accepted" },
                new JsonObject { ["hypothesisId"] = "H_SCOPE", ["status"] = "rejected" }
            },
            ["questions"] = new JsonArray
            {
                new JsonObject { ["questionId"] = "Q_PATH", ["status"] = "answered", ["selectedOptions"] = new JsonArray { "Front Door -> Web" } },
                new JsonObject { ["questionId"] = "Q_GOAL", ["status"] = "answered", ["freeformText"] = "Checkout stays available" },
                new JsonObject { ["questionId"] = "Q_TRAFFIC", ["status"] = "skipped" }
            }
        };
        using var updateTurn = await PostAsync(
            client,
            $"/api/a2ui-builder/sessions/{sessionId}/turns",
            TurnBody("trn_update", 1, ActionMessage("update_intent_planning", "Update 2 hypotheses and 3 questions.", updateContext, "intent-summary")));

        Assert.Equal(HttpStatusCode.OK, updateTurn.StatusCode);
        Assert.NotNull(stagedBeforeModel);
        Assert.True(stagedBeforeModel!.WorkloadConfirmed);
        Assert.Equal("interactive_website", stagedBeforeModel.WorkloadClass);
        Assert.Equal("accepted", stagedBeforeModel.IntentHypotheses!.Single(h => h.Id == "H_CLASS").Status);
        Assert.Equal("rejected", stagedBeforeModel.IntentHypotheses!.Single(h => h.Id == "H_SCOPE").Status);
        Assert.Equal("answered", stagedBeforeModel.QuestionList!.Single(q => q.Id == "Q_PATH").Status);
        Assert.Equal(["Front Door -> Web"], stagedBeforeModel.QuestionList!.Single(q => q.Id == "Q_PATH").SelectedOptions);
        Assert.Equal("Checkout stays available", stagedBeforeModel.QuestionList!.Single(q => q.Id == "Q_GOAL").FreeformText);
        Assert.Equal("skipped", stagedBeforeModel.QuestionList!.Single(q => q.Id == "Q_TRAFFIC").Status);
        Assert.Equal(3, stagedBeforeModel.AnswerLedger.Count);

        var body = await ContractJson.ReadAsync(updateTurn, CancellationToken.None);
        var state = body.GetProperty("snapshot").GetProperty("state");
        Assert.True(state.GetProperty("workloadConfirmed").GetBoolean());
        Assert.All(state.GetProperty("questionList").EnumerateArray(), item => Assert.NotEqual("open", item.GetProperty("status").GetString()));
    }

    public static IEnumerable<object[]> InvalidIntentUpdateContexts() =>
    [
        ["empty context", "{}"],
        ["unknown hypothesis id", """{"hypotheses":[{"hypothesisId":"H_MISSING","status":"accepted"}]}"""],
        ["invalid hypothesis status", """{"hypotheses":[{"hypothesisId":"H_CLASS","status":"proposed"}]}"""],
        ["answered question without content", """{"questions":[{"questionId":"Q_PATH","status":"answered"}]}"""],
        ["unknown question id", """{"questions":[{"questionId":"Q_MISSING","status":"skipped"}]}"""]
    ];

    [Theory]
    [MemberData(nameof(InvalidIntentUpdateContexts))]
    public async Task InvalidUpdateIntentPlanningPayloadsFailBeforeCallingTheModel(string name, string contextJson)
    {
        var generatorCalls = 0;
        var generator = new ScriptedBuilderGenerator((_, transaction, _, _) =>
        {
            generatorCalls++;
            if (generatorCalls == 1)
            {
                Assert.True(Apply(transaction,
                    """{"type":"propose_intent_hypotheses","hypotheses":[{"id":"H_CLASS","kind":"workload_class","title":"Storefront","status":"proposed"}]}""",
                    QuestionList(Question("Q_PATH", "scope", "Which path?", "Ambiguous.", ["Web"], "Web"))).Accepted);
            }
            using var message = JsonDocument.Parse(A2uiBuilderContractTests.GoodSurface);
            var submitted = transaction.Submit([message.RootElement.Clone()], "Ready.", "Ready.", requireWorkingSurface: true);
            Assert.True(submitted.Accepted, JsonSerializer.Serialize(submitted, A2uiJson.Options));
            return Task.FromResult(transaction.Accepted!);
        });

        using var host = new A2uiBuilderTestHost(generator);
        using var client = host.CreateCookieClient();
        using var created = await PostAsync(client, "/api/a2ui-builder/sessions", new JsonObject { ["workloadId"] = "contoso-commerce" });
        var sessionId = (await ContractJson.ReadAsync(created, CancellationToken.None)).GetProperty("sessionId").GetString()!;

        using var initTurn = await PostAsync(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_init", 0, ActionMessage("analyze_workload")));
        Assert.Equal(HttpStatusCode.OK, initTurn.StatusCode);
        Assert.Equal(1, generatorCalls);

        var badContext = JsonNode.Parse(contextJson)!.AsObject();
        using var badTurn = await PostAsync(
            client,
            $"/api/a2ui-builder/sessions/{sessionId}/turns",
            TurnBody("trn_bad", 1, ActionMessage("update_intent_planning", "Bad update.", badContext, "intent-summary")));

        Assert.Equal(HttpStatusCode.BadRequest, badTurn.StatusCode);
        Assert.True(generatorCalls == 1, $"{name}: expected model not to be invoked after invalid intent update.");
    }

    [Fact]
    public async Task ResolvedQuestionsAllowTheServerEnforcedFourStageSequence()
    {
        var transaction = await NewTransaction();
        var resource = transaction.Staged.AvailableResources[0];
        Assert.True(Apply(transaction, QuestionList(
            Question("Q_GOAL", "outcome", "Which goal?", "A measurable goal is needed.",
                ["Availability"], "Availability"),
            Question("Q_SCOPE", "scope", "Which scope?", "The scope is not known.",
                ["External"], "External"))).Accepted);
        Assert.True(Apply(transaction,
            """{"type":"resolve_question","questionId":"Q_GOAL","status":"answered","selectedOptions":["Availability"]}""").Accepted);
        Assert.True(Apply(transaction,
            """{"type":"resolve_question","questionId":"Q_SCOPE","status":"skipped"}""").Accepted);

        var analysis = Apply(transaction, """{"type":"set_stage","stage":"analysis"}""");
        Assert.True(analysis.Accepted, Describe(analysis));
        Assert.Equal("analysis", transaction.Staged.Stage);

        Assert.True(Apply(transaction,
            $$"""{"type":"select_resources","resourceIds":["{{resource.Id}}"]}""",
            $$"""
            {
              "type": "add_flow",
              "flow": {
                "id": "flow-main",
                "name": "Main request",
                "objective": "Serve requests cleanly.",
                "healthObjective": 99.9,
                "components": [
                  {
                    "id": "comp-main",
                    "name": "Primary app",
                    "purpose": "Serve requests.",
                    "impact": "Standard",
                    "resourceBindings": [{"id": "bind-main", "resourceId": "{{resource.Id}}", "purpose": "Host the primary app.", "impact": "Standard"}],
                    "signals": [{"id": "sig-main", "name": "Resource health", "kind": "AzureResourceHealth", "resourceId": "{{resource.Id}}"}]
                  }
                ]
              }
            }
            """).Accepted);

        foreach (var stage in new[] { "plan", "review" })
        {
            var result = Apply(transaction, $$"""{"type":"set_stage","stage":"{{stage}}"}""");
            Assert.True(result.Accepted, $"{stage}: {Describe(result)}");
            Assert.Equal(stage, transaction.Staged.Stage);
        }
    }

    [Theory]
    [InlineData("plan")]
    [InlineData("review")]
    public async Task AdvancingToPlanOrReviewWithoutFlowsAndSignalsIsRejected(string stage)
    {
        var transaction = await NewTransaction();
        Assert.True(Apply(transaction, QuestionList(
            Question("Q_SCOPE", "scope", "Which scope?", "Scope is open.", ["External"], "External"))).Accepted);
        Assert.True(Apply(transaction,
            """{"type":"resolve_question","questionId":"Q_SCOPE","status":"answered","selectedOptions":["External"]}""").Accepted);

        var result = Apply(transaction, $$"""{"type":"set_stage","stage":"{{stage}}"}""");

        Assert.False(result.Accepted);
        Assert.Contains(result.DomainErrors, error => error.Code == "MODEL_INCOMPLETE" && error.Path?.Contains("/stage", StringComparison.Ordinal) == true);
    }

    [Fact]
    public async Task DuplicateFlowNamesAreRejectedAndPlanLedgerKeepsOnlyLatestAnswerPerQuestion()
    {
        var transaction = await NewTransaction();
        var resource = transaction.Staged.AvailableResources[0];
        var flowJson = $$"""
            {
              "type": "add_flow",
              "flow": {
                "id": "flow-1",
                "name": "Order checkout",
                "objective": "Complete checkout.",
                "healthObjective": 99.9,
                "components": [
                  {
                    "id": "comp-1",
                    "name": "Checkout API",
                    "purpose": "Process checkout.",
                    "impact": "Standard",
                    "resourceBindings": [{"id": "bind-1", "resourceId": "{{resource.Id}}", "purpose": "Run checkout.", "impact": "Standard"}],
                    "signals": [{"id": "sig-1", "name": "Resource health", "kind": "AzureResourceHealth", "resourceId": "{{resource.Id}}"}]
                  }
                ]
              }
            }
            """;
        Assert.True(Apply(transaction, flowJson).Accepted);

        var duplicate = Apply(transaction, flowJson.Replace("flow-1", "flow-2").Replace("comp-1", "comp-2").Replace("bind-1", "bind-2").Replace("sig-1", "sig-2"));
        Assert.False(duplicate.Accepted);
        Assert.Contains(duplicate.DomainErrors, error => error.Code == "DUPLICATE_FLOW");

        Assert.True(Apply(transaction,
            """{"type":"record_planning_answer","questionId":"Q_SLO","state":"known","provenance":"user","value":"99.5%"}""",
            """{"type":"record_planning_answer","questionId":"Q_SLO","state":"known","provenance":"user","value":"99.99%"}""").Accepted);

        var preview = HealthModelCompiler.Compile(transaction.Staged, compiledAtUtc: Now);
        var docs = HealthPlanMarkdownProjector.Project(transaction.Staged, preview, Now);
        Assert.DoesNotContain("| Q_SLO | known | user | 99.5% |", docs.PlanMarkdown, StringComparison.Ordinal);
        Assert.Contains("| Q_SLO | known | user | 99.99% |", docs.PlanMarkdown, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("component", "Limited", "Limited", "Limited")]
    [InlineData("resourceBinding", "Standard", "Standard", "Standard")]
    public async Task SetImpactKeepsComponentAndBindingImpactSynchronized(
        string targetKind,
        string impact,
        string expectedComponentImpact,
        string expectedBindingImpact)
    {
        var transaction = await NewTransaction();
        var resource = transaction.Staged.AvailableResources[0];
        Assert.True(Apply(transaction, $$"""
            {
              "type": "add_flow",
              "flow": {
                "id": "flow-1",
                "name": "Core flow",
                "objective": "Serve requests.",
                "healthObjective": 99.9,
                "components": [
                  {
                    "id": "comp-1",
                    "name": "Primary service",
                    "purpose": "Serve traffic.",
                    "impact": "Limited",
                    "resourceBindings": [{"id": "bind-1", "resourceId": "{{resource.Id}}", "purpose": "Host service.", "impact": "Limited"}],
                    "signals": [{"id": "sig-1", "name": "Resource health", "kind": "AzureResourceHealth", "resourceId": "{{resource.Id}}"}]
                  }
                ]
              }
            }
            """).Accepted);

        var mutation = targetKind == "component"
            ? $$"""{"type":"set_impact","targetKind":"component","flowId":"flow-1","componentId":"comp-1","impact":"{{impact}}"}"""
            : $$"""{"type":"set_impact","targetKind":"resourceBinding","flowId":"flow-1","componentId":"comp-1","bindingId":"bind-1","impact":"{{impact}}"}""";
        var result = Apply(transaction, mutation);

        Assert.True(result.Accepted, Describe(result));
        var component = Assert.Single(Assert.Single(transaction.Staged.Flows).Components);
        Assert.Equal(expectedComponentImpact, component.Impact);
        Assert.Equal(expectedBindingImpact, Assert.Single(component.ResourceBindings).Impact);
    }

    [Fact]
    public async Task SubmitRejectsWhenTheLastDomainBatchFailedAndClearsAfterRepair()
    {
        var transaction = await NewTransaction();
        var bad = Apply(transaction, """{"type":"remove_flow","flowId":"does-not-exist"}""");
        Assert.False(bad.Accepted);

        using var surface = JsonDocument.Parse(A2uiBuilderContractTests.GoodSurface);
        var blocked = transaction.Submit([surface.RootElement.Clone()], "Pretend it worked.", "Pretend.", requireWorkingSurface: true);
        Assert.False(blocked.Accepted);
        Assert.Contains(blocked.Errors, error => error.Code == "DOMAIN_BATCH_FAILED");

        var fixedDomain = Apply(transaction, """{"type":"set_model_identity","modelName":"hm-clean-test"}""");
        Assert.True(fixedDomain.Accepted, Describe(fixedDomain));

        var accepted = transaction.Submit([surface.RootElement.Clone()], "Updated the model name.", "Updated model.", requireWorkingSurface: true);
        Assert.True(accepted.Accepted, JsonSerializer.Serialize(accepted, A2uiJson.Options));
    }

    [Theory]
    [InlineData("ChoicePicker", """{"id":"in","component":"ChoicePicker","label":"Role","variant":"mutuallyExclusive","displayStyle":"chips","options":[{"label":"Primary","value":"primary"}],"value":["primary"]}""")]
    [InlineData("TextField", """{"id":"in","component":"TextField","label":"Target","variant":"shortText","value":"99.9"}""")]
    [InlineData("CheckBox", """{"id":"in","component":"CheckBox","label":"Include","value":true}""")]
    [InlineData("Slider", """{"id":"in","component":"Slider","label":"SLO","min":99,"max":100,"value":99.9}""")]
    public void InteractiveInputsMustBindValueToWritableDraftOrUiPath(string name, string componentJson)
    {
        var message = """
            {"version":"1.0","updateComponents":{"surfaceId":"health-builder","components":[
              {"id":"root","component":"Column","children":["strip","readiness","in","go"]},
              {"id":"strip","component":"HealthMilestoneStrip","milestones":{"@path":"/milestones"}},
              {"id":"readiness","component":"HealthReadinessBar","readiness":{"@path":"/readiness"}},
              @@COMPONENT@@,
              {"id":"go","component":"Button","child":"go-label","action":{"event":{"name":"apply","context":{}}}},
              {"id":"go-label","component":"Text","text":"Apply"}
            ]}}
            """.Replace("@@COMPONENT@@", componentJson, StringComparison.Ordinal);
        var baseSurface = A2uiSurfaceReducer.Apply(null, InitialSurface.Messages, new JsonObject()).Next!;
        using var doc = JsonDocument.Parse(message);
        var errors = A2uiProtocolValidator.ValidateAgentMessages([doc.RootElement.Clone()], baseSurface);

        Assert.Contains(errors, error => error.Path.EndsWith("/value", StringComparison.Ordinal) && error.Message.Contains(name, StringComparison.Ordinal));
    }

    [Fact]
    public async Task TurnOneProjectsAnIntentSkeletonWithEveryDiscoveredResourceAsAdded()
    {
        var document = await NewDocument();
        var state = document.State with { Stage = "intent", Flows = [] };
        var preview = HealthModelCompiler.Compile(state, compiledAtUtc: Now);

        var patch = HealthGraphProjector.ProjectIncrementalPatch(null, state, preview, null);
        var components = Components(patch);
        var graph = components.Single(component => component.GetProperty("component").GetString() == "HealthGraphCanvas");

        Assert.Equal("1.0", patch.GetProperty("version").GetString());
        Assert.Equal("health-graph", graph.GetProperty("id").GetString());
        Assert.Equal("health-builder", patch.GetProperty("updateComponents").GetProperty("surfaceId").GetString());
        Assert.Equal(document.State.AvailableResources.Count + 1, components.Count(item => item.GetProperty("component").GetString() == "HealthEntityNode"));
        Assert.Contains(components, component =>
            component.GetProperty("component").GetString() == "HealthEntityNode"
            && component.GetProperty("label").GetString() == state.ModelName);
        foreach (var resource in document.State.AvailableResources)
        {
            var node = components.Single(component =>
                component.GetProperty("component").GetString() == "HealthEntityNode"
                && component.GetProperty("label").GetString() == resource.Name);
            Assert.Equal("added", node.GetProperty("badge").GetString());
        }
    }

    [Fact]
    public async Task IncrementalProjectionEmitsOnlyTheNewSignalAndItsParentEntity()
    {
        var document = await NewDocument();
        var previousState = ModelState(document.State);
        var previousPreview = HealthModelCompiler.Compile(previousState, compiledAtUtc: Now);
        var previousPatch = HealthGraphProjector.ProjectIncrementalPatch(null, previousState, previousPreview, null);
        Assert.Equal(
            ["HealthEntityNode", "HealthGraphCanvas", "HealthRelationshipEdge", "HealthSignalRow"],
            Components(previousPatch).Select(component => component.GetProperty("component").GetString()).Distinct().Order());
        var previousSurface = SurfaceFrom(previousPatch);
        var nextState = WithExtraSignal(previousState);
        var nextPreview = HealthModelCompiler.Compile(nextState, compiledAtUtc: Now.AddMinutes(1), baseline: previousPreview.Model);

        var patch = HealthGraphProjector.ProjectIncrementalPatch(previousSurface, nextState, nextPreview, previousPreview.Model);
        var components = Components(patch);

        Assert.DoesNotContain(components, component => component.GetProperty("component").GetString() == "HealthGraphCanvas");
        Assert.DoesNotContain(components, component => component.GetProperty("component").GetString() == "HealthRelationshipEdge");
        Assert.Equal(["HealthEntityNode", "HealthSignalRow"],
            components.Select(component => component.GetProperty("component").GetString()).Order());
        Assert.Equal("Component one", components.Single(component => component.GetProperty("component").GetString() == "HealthEntityNode")
            .GetProperty("label").GetString());
        Assert.DoesNotContain(components, component =>
            component.GetProperty("component").GetString() == "HealthEntityNode"
            && component.GetProperty("label").GetString() == "Component two");
    }

    [Fact]
    public async Task CompilingAgainstThePreviousTurnMarksOnlyNewGraphParts()
    {
        var document = await NewDocument();
        var revOneState = OneFlowState(document.State);
        var revOne = HealthModelCompiler.Compile(revOneState, compiledAtUtc: Now);
        var revTwoState = revOneState with
        {
            Flows =
            [
                revOneState.Flows[0] with
                {
                    Components = [.. revOneState.Flows[0].Components, Component(document.State.AvailableResources[1], "component-two", "Component two")]
                }
            ],
            SelectedResourceIds = [.. revOneState.SelectedResourceIds, document.State.AvailableResources[1].Id]
        };

        var revTwo = HealthModelCompiler.Compile(revTwoState, compiledAtUtc: Now.AddMinutes(1), baseline: revOne.Model);
        var oldEntityNames = revOne.Model.Entities.Select(item => item.Name).ToHashSet(StringComparer.Ordinal);
        var oldRelationshipNames = revOne.Model.Relationships.Select(item => item.Name).ToHashSet(StringComparer.Ordinal);
        var oldSignalNames = revOne.Model.SignalDefinitions.Select(item => item.Name).ToHashSet(StringComparer.Ordinal);

        Assert.Contains(revTwo.Diff.Changes, change => change.Kind == "entity" && change.Op == "add");
        Assert.Contains(revTwo.Diff.Changes, change => change.Kind == "signalDefinition" && change.Op == "add");
        Assert.All(revTwo.Diff.Changes, change =>
        {
            var previousNames = change.Kind switch
            {
                "entity" => oldEntityNames,
                "relationship" => oldRelationshipNames,
                "signalDefinition" => oldSignalNames,
                _ => []
            };
            Assert.DoesNotContain(change.Name, previousNames);
        });
    }

    [Fact]
    public async Task LegacyHealthModelPreviewRemainsAValidCommittedView()
    {
        var document = await NewDocument();

        var (prepared, errors) = A2uiBuilderCommit.Prepare(
            document.State,
            document.State.Surface,
            [JsonDocument.Parse(A2uiBuilderContractTests.GoodSurface).RootElement.Clone()],
            Now);

        Assert.Empty(errors);
        Assert.NotNull(prepared);
        Assert.Contains(prepared.Surface.Components,
            component => component["component"]!.GetValue<string>() == "HealthModelPreview");
    }

    [Fact]
    public async Task PrepareAutomaticallyProjectsIncrementalHealthGraphCanvasWhenReferenced()
    {
        var document = await NewDocument();
        var layout = """
            {"version":"1.0","updateComponents":{"surfaceId":"health-builder","components":[
              {"id":"root","component":"Column","children":["strip","readiness","health-graph","go"]},
              {"id":"strip","component":"HealthMilestoneStrip","milestones":{"@path":"/milestones"}},
              {"id":"readiness","component":"HealthReadinessBar","readiness":{"@path":"/readiness"}},
              {"id":"go","component":"Button","child":"go-label","action":{"event":{"name":"continue","context":{}}}},
              {"id":"go-label","component":"Text","text":"Continue"}
            ]}}
            """;

        var (rev1, errors1) = A2uiBuilderCommit.Prepare(
            document.State,
            document.State.Surface,
            [JsonDocument.Parse(layout).RootElement.Clone()],
            Now);

        Assert.Empty(errors1);
        Assert.NotNull(rev1);
        Assert.Equal(2, rev1.EffectiveMessages.Count);
        Assert.Contains(rev1.Surface.Components, component => component["id"]?.GetValue<string>() == "health-graph" && component["component"]?.GetValue<string>() == "HealthGraphCanvas");
        Assert.True(rev1.Surface.Components.Count(component => component["component"]?.GetValue<string>() == "HealthEntityNode") == document.State.AvailableResources.Count + 1);
    }

    [Fact]
    public async Task ReadBuilderStateOmitsDuplicatedServerRootsAndProjectedGraphChildren()
    {
        var document = await NewDocument();
        var layout = """
            {"version":"1.0","updateComponents":{"surfaceId":"health-builder","components":[
              {"id":"root","component":"Column","children":["strip","readiness","health-graph","go"]},
              {"id":"strip","component":"HealthMilestoneStrip","milestones":{"@path":"/milestones"}},
              {"id":"readiness","component":"HealthReadinessBar","readiness":{"@path":"/readiness"}},
              {"id":"go","component":"Button","child":"go-label","action":{"event":{"name":"continue","context":{}}}},
              {"id":"go-label","component":"Text","text":"Continue"}
            ]}}
            """;
        var (prepared, errors) = A2uiBuilderCommit.Prepare(
            document.State,
            document.State.Surface,
            [JsonDocument.Parse(layout).RootElement.Clone()],
            Now);

        Assert.Empty(errors);
        Assert.NotNull(prepared);
        Assert.Contains(prepared.Surface.Components,
            component => component["id"]?.GetValue<string>()?.StartsWith("hg-", StringComparison.Ordinal) == true);
        var projected = document with
        {
            State = document.State with
            {
                CompiledPreview = prepared.Preview,
                Surface = prepared.Surface
            }
        };
        var executor = new Executor(new A2uiBuilderTransaction(projected, Now));

        var read = JsonNode.Parse(executor.Execute("read_builder_state", "{}"))!;
        var state = read["state"]!;
        var dataModel = state["surface"]!["dataModel"]!.AsObject();
        var components = state["surface"]!["components"]!.AsArray();
        var componentIds = components.Select(component => component!["id"]!.GetValue<string>()).ToArray();

        Assert.Equal(["draft", "ui"], dataModel.Select(property => property.Key).Order(StringComparer.Ordinal));
        Assert.DoesNotContain(componentIds, id => id.StartsWith("hg-", StringComparison.Ordinal));
        Assert.Contains("health-graph", componentIds);
        Assert.Contains("root", componentIds);
        Assert.Contains("go", componentIds);
        Assert.Empty(state["surface"]!["messages"]!.AsArray());
        Assert.Equal(
            document.State.AvailableResources.Select(resource => resource.Id),
            state["availableResources"]!.AsArray().Select(resource => resource!["id"]!.GetValue<string>()));
    }

    [Fact]
    public async Task LiveChatFollowUpRunsDeepAnalysisOnceAndPersistsCompletion()
    {
        const string subscription = "11111111-1111-4111-8111-111111111111";
        const string group = "rg-live";
        var resource = new AzureResourceRecord(
            $"/subscriptions/{subscription}/resourceGroups/{group}/providers/Microsoft.Web/sites/live-app",
            "live-app",
            "Microsoft.Web/sites",
            group,
            "eastus2",
            "Unknown",
            []);
        var discovery = new FakeAzureDiscovery
        {
            DefaultScope = new AzureDefaultScope(subscription, group),
            Resources = (_, _) => [resource]
        };
        var generator = new ScriptedBuilderGenerator((_, transaction, _, _) =>
        {
            using var message = JsonDocument.Parse(A2uiBuilderContractTests.GoodSurface);
            var submitted = transaction.Submit(
                [message.RootElement.Clone()],
                "I reviewed the workload.",
                "Reviewed the workload.",
                requireWorkingSurface: true);
            Assert.True(submitted.Accepted, JsonSerializer.Serialize(submitted, A2uiJson.Options));
            return Task.FromResult(transaction.Accepted!);
        });
        using var host = new A2uiBuilderTestHost(generator, discovery);
        using var client = host.CreateCookieClient();
        using var created = await PostAsync(client, "/api/a2ui-builder/sessions", new JsonObject
        {
            ["customScope"] = new JsonObject
            {
                ["subscriptionId"] = subscription,
                ["resourceGroup"] = group
            }
        });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var sessionId = (await ContractJson.ReadAsync(created, CancellationToken.None)).GetProperty("sessionId").GetString()!;

        using var intent = await PostAsync(
            client,
            $"/api/a2ui-builder/sessions/{sessionId}/turns",
            TurnBody("trn_0001", 0, ActionMessage("analyze_workload")));
        Assert.Equal(HttpStatusCode.OK, intent.StatusCode);
        Assert.Equal(0, host.DeepAnalysis.Calls);

        using var followUp = await PostAsync(
            client,
            $"/api/a2ui-builder/sessions/{sessionId}/turns",
            TurnBody("trn_0002", 1, Chat("Continue with the proposed intent.")));
        Assert.Equal(HttpStatusCode.OK, followUp.StatusCode);
        var turn = await ContractJson.ReadAsync(followUp, CancellationToken.None);
        Assert.True(turn.GetProperty("snapshot").GetProperty("state").GetProperty("deepAnalysisCompleted").GetBoolean());
        Assert.Equal(1, host.DeepAnalysis.Calls);

        var create = Assert.Single(host.Builder.Calls, call => call.Op == "create_session").Envelope!;
        var persisted = await host.Store.GetAsync(create.OwnerId, sessionId, CancellationToken.None);
        Assert.NotNull(persisted);
        Assert.True(persisted.Document.State.DeepAnalysisCompleted);

        using var third = await PostAsync(
            client,
            $"/api/a2ui-builder/sessions/{sessionId}/turns",
            TurnBody("trn_0003", 2, Chat("What changed?")));
        Assert.Equal(HttpStatusCode.OK, third.StatusCode);
        Assert.Equal(1, host.DeepAnalysis.Calls);
    }

    [Fact]
    public async Task DeepAnalysisUsesOnlyArmGetEndpointsAndPopulatesVerifiedReadings()
    {
        var document = await NewDocument();
        var good = document.State.AvailableResources[0];
        var metrics = document.State.AvailableResources[1];
        var cloudHealth = CloudHealthResource();
        var handler = new DeepAnalysisHandler(RespondWithReadings);
        IAzureDeepAnalysisService service = new AzureDeepAnalysisService(new HttpClient(handler), new RecordingCredential("service"));

        var result = await service.AnalyzeAsync([good, metrics, cloudHealth], CancellationToken.None, new RecordingCredential("obo"));

        Assert.DoesNotContain(result, resource => resource.Type.StartsWith("Microsoft.CloudHealth/", StringComparison.OrdinalIgnoreCase));
        Assert.Equal("Available", result.Single(resource => resource.Id == good.Id).AvailabilityState);
        Assert.NotNull(result.Single(resource => resource.Id == metrics.Id).Metrics.Single(metric => metric.MetricName == metrics.Metrics[0].MetricName).ObservedValue);
        Assert.All(handler.Requests, request =>
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal("management.azure.com", request.Uri.Host, ignoreCase: true);
            Assert.True(
                request.Uri.AbsolutePath.Contains("/providers/Microsoft.ResourceHealth/availabilityStatuses/current", StringComparison.OrdinalIgnoreCase)
                || request.Uri.AbsolutePath.Contains("/providers/Microsoft.Insights/metrics", StringComparison.OrdinalIgnoreCase),
                request.Uri.ToString());
            Assert.DoesNotContain("Microsoft.CloudHealth", request.Uri.AbsolutePath, StringComparison.OrdinalIgnoreCase);
            Assert.Equal("obo", request.Token);
        });
    }

    public static IEnumerable<object[]> ArmFailures() =>
    [
        [403],
        [404],
        [500],
        [0],
        [-1]
    ];

    [Theory]
    [MemberData(nameof(ArmFailures))]
    public async Task DeepAnalysisKeepsTheBatchAndRedactsArmAndNetworkFailures(int failure)
    {
        var document = await NewDocument();
        var bad = document.State.AvailableResources[0];
        var good = document.State.AvailableResources[1];
        var handler = new DeepAnalysisHandler(request =>
        {
            var isBad = request.RequestUri!.AbsolutePath.Contains(bad.Name, StringComparison.Ordinal);
            if (!isBad)
                return RespondWithReadings(request);
            return failure switch
            {
                0 => throw new HttpRequestException("secret network details"),
                -1 => throw new TaskCanceledException("secret timeout details"),
                _ => Reply((HttpStatusCode)failure, """{"error":{"message":"secret ARM details"}}""")
            };
        });
        IAzureDeepAnalysisService service = new AzureDeepAnalysisService(new HttpClient(handler), new RecordingCredential("service"));

        var result = await service.AnalyzeAsync([bad, good], CancellationToken.None);

        Assert.Equal(2, result.Count);
        Assert.Equal("Unknown", result.Single(resource => resource.Id == bad.Id).AvailabilityState);
        Assert.Equal("Available", result.Single(resource => resource.Id == good.Id).AvailabilityState);
        Assert.DoesNotContain("secret", JsonSerializer.Serialize(result), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task MarkdownProjectorsReturnReviewablePlanAndModelSpecifications()
    {
        var transaction = await NewTransaction();
        Assert.True(Apply(transaction, QuestionList(
            Question("Q_OUTCOME", "outcome", "Which outcome matters?", "No user commitment was found.",
                ["Availability"], "Availability"))).Accepted);
        Assert.True(Apply(transaction,
            """{"type":"propose_intent_hypotheses","hypotheses":[{"id":"H_CLASS","kind":"workload_class","title":"Interactive website","rationale":"A web resource was discovered.","suggestedValue":"interactive_website","status":"proposed"}]}""").Accepted);
        var state = ModelState(transaction.Staged) with
        {
            OpenGaps =
            [
                new OpenGap("G_HEALTH_TARGET", "Confirm the availability target.", "needs_input",
                    QuestionId: "Q_OUTCOME", Severity: "warning")
            ]
        };
        var preview = HealthModelCompiler.Compile(state, compiledAtUtc: Now);

        var documents = HealthPlanMarkdownProjector.Project(state, preview, Now);

        Assert.Equal(Now, documents.GeneratedAtUtc);
        Assert.Contains("Workload summary", documents.PlanMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("User flows", documents.PlanMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("failure scenarios", documents.PlanMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("open assumptions", documents.PlanMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("```mermaid", documents.PlanMarkdown, StringComparison.Ordinal);
        Assert.Contains("<br/>", documents.PlanMarkdown, StringComparison.Ordinal);
        Assert.Contains("Stable IDs", documents.ModelSpecMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("High-level health model diagram", documents.ModelSpecMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Intent hypotheses", documents.ModelSpecMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Derived entity plan", documents.ModelSpecMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Signals", documents.ModelSpecMarkdown, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Gaps", documents.ModelSpecMarkdown, StringComparison.OrdinalIgnoreCase);
    }

    private static async Task<A2uiBuilderSessionDocument> NewDocument()
    {
        using var host = new A2uiBuilderTestHost();
        return await A2uiBuilderContractTests.CreateDocument(host, session: $"ses_intent_{Guid.NewGuid():N}");
    }

    private static async Task<A2uiBuilderTransaction> NewTransaction() =>
        new(await NewDocument(), Now);

    private static UpdateHealthModelDomainOutput Apply(A2uiBuilderTransaction transaction, params string[] mutations)
    {
        var elements = mutations.Select(mutation =>
        {
            using var document = JsonDocument.Parse(mutation);
            return document.RootElement.Clone();
        }).ToArray();
        return transaction.StageDomain(elements);
    }

    private static string QuestionList(params string[] questions) =>
        $$"""{"type":"set_question_list","questions":[{{string.Join(",", questions)}}]}""";

    private static string Question(string id, string topic, string prompt, string rationale, string[] options, string defaultOption) =>
        JsonSerializer.Serialize(new
        {
            id,
            topic,
            prompt,
            rationale,
            options,
            allowFreeform = true,
            defaultOption,
            status = "open"
        });

    private static JsonObject StateJson(HealthBuilderState state) => (JsonObject)A2uiJson.ToNode(state)!;

    private static HealthBuilderState OneFlowState(HealthBuilderState state)
    {
        var resource = state.AvailableResources[0];
        var flow = new HealthFlow(
            "flow-one",
            "Browse products",
            "Customers find and buy products.",
            [Component(resource, "component-one", "Component one")],
            "The storefront cannot complete a purchase.",
            99.9);
        return state with
        {
            Stage = "plan",
            SelectedResourceIds = [resource.Id],
            Flows = [flow]
        };
    }

    private static HealthBuilderState ModelState(HealthBuilderState state)
    {
        var first = OneFlowState(state);
        var secondResource = state.AvailableResources[1];
        var second = new HealthFlow(
            "flow-two",
            "Complete checkout",
            "Customers submit and complete orders.",
            [Component(secondResource, "component-two", "Component two")],
            "A customer cannot complete checkout.",
            99.95);
        return first with
        {
            SelectedResourceIds = [.. first.SelectedResourceIds, secondResource.Id],
            Flows = [.. first.Flows, second]
        };
    }

    private static HealthComponent Component(AzureResourceRecord resource, string id, string name)
    {
        var definition = resource.Metrics[0];
        return new HealthComponent(
            id,
            name,
            [new ResourceBinding($"binding-{id}", resource.Id, $"Runs {name}", "Standard")],
            [new MetricSignalSpec($"signal-{id}", definition.DisplayName, resource.Id, definition, definition.EvaluationRules!)]);
    }

    private static HealthBuilderState WithExtraSignal(HealthBuilderState state)
    {
        var flow = state.Flows[0];
        var component = flow.Components[0];
        var resourceId = component.ResourceBindings[0].ResourceId;
        var updated = component with
        {
            Signals =
            [
                .. component.Signals,
                new ResourceHealthSignalSpec("signal-component-one-availability", "Component one availability", resourceId)
            ]
        };
        return state with
        {
            Flows =
            [
                flow with { Components = [updated, .. flow.Components.Skip(1)] },
                .. state.Flows.Skip(1)
            ]
        };
    }

    private static JsonElement[] Components(JsonElement patch) =>
        patch.GetProperty("updateComponents").GetProperty("components").EnumerateArray().Select(item => item.Clone()).ToArray();

    private static CommittedSurface SurfaceFrom(JsonElement patch) =>
        new(
            "health-builder",
            "https://decgenui-lab.local/a2ui/catalogs/health-builder/catalog.json",
            1,
            [.. Components(patch).Select(item => (JsonObject)JsonNode.Parse(item.GetRawText())!)],
            new JsonObject(),
            [(JsonObject)JsonNode.Parse(patch.GetRawText())!],
            Now);

    private static AzureResourceRecord CloudHealthResource() =>
        new(
            "/subscriptions/00000000-0000-4000-8000-000000000001/resourceGroups/rg-live/providers/Microsoft.CloudHealth/healthmodels/hm-old",
            "hm-old",
            "Microsoft.CloudHealth/healthmodels",
            "rg-live",
            "eastus2",
            "Unknown",
            []);

    private static HttpResponseMessage RespondWithReadings(HttpRequestMessage request)
    {
        if (request.RequestUri!.AbsolutePath.Contains("/providers/Microsoft.ResourceHealth/", StringComparison.OrdinalIgnoreCase))
            return Reply(HttpStatusCode.OK, """{"properties":{"availabilityState":"Available","title":"Available"}}""");

        var metricName = request.RequestUri.Query.Contains("metricnames=", StringComparison.OrdinalIgnoreCase)
            ? Uri.UnescapeDataString(request.RequestUri.Query.Split("metricnames=", 2)[1].Split('&')[0].Split(',')[0])
            : "metric";
        return Reply(HttpStatusCode.OK,
            $$"""{"value":[{"name":{"value":"{{metricName}}","localizedValue":"Metric"},"timeseries":[{"metadatavalues":[],"data":[{"total":7.0,"average":7.0}]}]}]}""");
    }

    private static HttpResponseMessage Reply(HttpStatusCode status, string body) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static string Describe(UpdateHealthModelDomainOutput result) =>
        JsonSerializer.Serialize(result, A2uiJson.Options);

    private static JsonObject ActionMessage(string name, string? userMessage = null, JsonObject? context = null, string? sourceComponentId = null)
    {
        var action = new JsonObject
        {
            ["name"] = name,
            ["surfaceId"] = "health-builder",
            ["sourceComponentId"] = sourceComponentId ?? (name == "chat_message" ? "chat-rail" : "hero-go"),
            ["timestamp"] = "2026-12-09T00:00:00Z",
            ["context"] = context ?? new JsonObject()
        };
        if (userMessage is not null)
            action["userMessage"] = userMessage;
        return new JsonObject { ["version"] = "1.0", ["action"] = action };
    }

    private static JsonObject Chat(string text) => ActionMessage("chat_message", text);

    private static JsonObject TurnBody(string turnId, int expectedRevision, JsonObject message) => new()
    {
        ["turnId"] = turnId,
        ["expectedRevision"] = expectedRevision,
        ["message"] = message
    };

    private static Task<HttpResponseMessage> PostAsync(HttpClient client, string url, JsonNode body) =>
        client.PostAsync(url, new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"));

    private static string RepositoryRoot()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
            if (Directory.Exists(Path.Combine(directory.FullName, "src", "agent"))
                && Directory.Exists(Path.Combine(directory.FullName, "src", "decgenui-lab")))
                return directory.FullName;
        throw new DirectoryNotFoundException("The repository root was not found from the test output directory.");
    }

    private sealed record DeepRequest(HttpMethod Method, Uri Uri, string? Token);

    private sealed class DeepAnalysisHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        public List<DeepRequest> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(new DeepRequest(request.Method, request.RequestUri!, request.Headers.Authorization?.Parameter));
            return Task.FromResult(respond(request));
        }
    }

    private sealed class RecordingCredential(string token) : TokenCredential
    {
        public List<string[]> Scopes { get; } = [];

        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken)
        {
            Scopes.Add(requestContext.Scopes);
            return new AccessToken(token, DateTimeOffset.UtcNow.AddHours(1));
        }

        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken)
        {
            Scopes.Add(requestContext.Scopes);
            return ValueTask.FromResult(new AccessToken(token, DateTimeOffset.UtcNow.AddHours(1)));
        }
    }
}
