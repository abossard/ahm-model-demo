using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Azure.Core;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;
using Microsoft.AspNetCore.Http.Features;

namespace DecGenUiLab;

/// <summary>
/// The routes of the A2UI health model builder. The browser holds only the owner cookie. The server owns the conversation binding,
/// every Azure read and every check of an agent reply before it reaches the browser.
/// </summary>
internal static class A2uiBuilderEndpoints
{
    private const string RateLimitPolicy = "session-turns";
    private const string Json = "application/json; charset=utf-8";
    private const string Ndjson = "application/x-ndjson; charset=utf-8";
    private const string ProblemJson = "application/problem+json; charset=utf-8";
    private const int MaxScopeGroups = 5;
    private const string ResourceGroupRule = "resourceGroup has 1 to 90 letters, digits, '-', '_', '.' or parentheses, and does not end with '.'.";
    private const string EmptySubscriptionId = "00000000-0000-0000-0000-000000000000";

    private static readonly Lazy<string> CatalogJson = new(() => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "health-builder-catalog.json")));
    private static readonly Lazy<string> WorkloadsJson = new(() => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "starter-workloads.json")));
    private static readonly Lazy<HashSet<string>> StarterSubscriptionIds = new(() =>
    {
        var subscriptionIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { EmptySubscriptionId };
        var catalog = StarterWorkloadCatalog.Parse(WorkloadsJson.Value);
        if (Guid.TryParse(catalog.SubscriptionId, out _))
            subscriptionIds.Add(catalog.SubscriptionId);
        return subscriptionIds;
    });

    public static void MapA2uiBuilderEndpoints(this WebApplication app)
    {
        var builder = app.MapGroup("/api/a2ui-builder");

        builder.MapGet("/catalog", () => Results.Text(CatalogJson.Value, Json));

        builder.MapGet("/workloads", (IAzureResourceDiscoveryService discovery) =>
        {
            var catalog = (JsonObject)JsonNode.Parse(WorkloadsJson.Value)!;
            if (discovery.DefaultScope is { } scope)
                catalog["defaultAzureScope"] = JsonSerializer.SerializeToNode(scope, A2uiJson.Options);
            return Results.Text(catalog.ToJsonString(), Json);
        });

        builder.MapGet("/azure/default-scope", (IAzureResourceDiscoveryService discovery) =>
            discovery.DefaultScope is { } scope
                ? Reply(StatusCodes.Status200OK, scope)
                : Problem(StatusCodes.Status404NotFound, "No default scope", "AZURE_SUBSCRIPTION_ID and AZURE_RESOURCE_GROUP are not both set."));

        builder.MapGet("/azure/resource-groups", async (IAzureResourceDiscoveryService discovery, IEntraOboService obo, HttpContext context) =>
        {
            try
            {
                var userCredential = await obo.ResolveUserAzureCredentialAsync(context, context.RequestAborted);
                var groups = await discovery.ListResourceGroupsAsync(context.RequestAborted, userCredential);
                return Reply(StatusCodes.Status200OK, new BuilderAzureResourceGroups(userCredential is not null || discovery.AllowAnyScope, discovery.DefaultScope, groups));
            }
            catch (EntraAuthException exception)
            {
                return EntraAuthProblem(exception, context);
            }
            catch (AzureDiscoveryException exception)
            {
                return DiscoveryProblem(exception);
            }
        }).RequireRateLimiting(RateLimitPolicy);

        builder.MapGet("/azure/resources", async (string? subscriptionId, string? resourceGroup, IAzureResourceDiscoveryService discovery, IEntraOboService obo, HttpContext context) =>
        {
            var errors = new Dictionary<string, string[]>();
            if (!AzureResourceDiscoveryService.IsSubscriptionId(subscriptionId))
                errors["subscriptionId"] = ["subscriptionId is a GUID."];
            if (!AzureResourceDiscoveryService.IsResourceGroup(resourceGroup))
                errors["resourceGroup"] = [ResourceGroupRule];
            if (errors.Count > 0)
                return Validation(errors);

            try
            {
                var userCredential = await obo.ResolveUserAzureCredentialAsync(context, context.RequestAborted);
                var resources = await discovery.DiscoverAsync(subscriptionId!, resourceGroup!, context.RequestAborted, userCredential);
                return Reply(StatusCodes.Status200OK, new BuilderAzureResources(subscriptionId!, resourceGroup!, Usable(resources)));
            }
            catch (EntraAuthException exception)
            {
                return EntraAuthProblem(exception, context);
            }
            catch (AzureDiscoveryException exception)
            {
                return DiscoveryProblem(exception);
            }
        }).RequireRateLimiting(RateLimitPolicy);

        builder.MapPost("/sessions", CreateSessionAsync).RequireRateLimiting(RateLimitPolicy);
        builder.MapGet("/sessions/{sessionId}", GetSessionAsync);
        builder.MapPost("/sessions/{sessionId}/turns", TurnAsync).RequireRateLimiting(RateLimitPolicy);
        builder.MapPost("/sessions/{sessionId}/turns/stream", StreamTurnAsync).RequireRateLimiting(RateLimitPolicy);
        builder.MapGet("/sessions/{sessionId}/transcript", TranscriptAsync);
    }

    // ---- sessions ----

    private static async Task<IResult> CreateSessionAsync(
        HttpContext context,
        OwnerIdentityService owners,
        A2uiBuilderTransport transport,
        IAzureResourceDiscoveryService discovery,
        IEntraOboService obo)
    {
        var (body, bad) = await ReadBodyAsync(context);
        if (bad is not null)
            return bad;
        var issues = A2uiSchemaRegistry.Shared.ValidateWire("CreateSessionRequest", body);
        if (issues.Count > 0)
            return Validation(issues);

        var request = body.Deserialize<A2uiCreateSessionRequest>(A2uiJson.Options)!;
        if (request.WorkloadId is null && request.CustomScope is null)
            return Problem(StatusCodes.Status422UnprocessableEntity, "The request is not valid", "Provide workloadId or customScope.");
        if (request.CustomScope is { } scope && ScopeProblems(scope) is { Count: > 0 } scopeProblems)
            return Validation(scopeProblems);

        var ownerId = owners.GetOrIssueOwnerId(context);
        JsonObject? builderPayload = null;
        if (request.CustomScope is { } custom)
        {
            try
            {
                var userCredential = await obo.ResolveUserAzureCredentialAsync(context, context.RequestAborted);
                var found = new List<AzureResourceRecord>();
                foreach (var group in ScopeGroups(custom))
                    found.AddRange(await discovery.DiscoverAsync(custom.SubscriptionId, group, context.RequestAborted, userCredential));
                builderPayload = new JsonObject { ["availableResources"] = JsonSerializer.SerializeToNode(Usable(found), A2uiJson.Options) };
            }
            catch (EntraAuthException exception)
            {
                return EntraAuthProblem(exception, context);
            }
            catch (AzureDiscoveryException exception)
            {
                return DiscoveryProblem(exception);
            }
        }

        var sessionId = "ses_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        try
        {
            var conversationId = await transport.CreateConversationAsync(context.RequestAborted);
            var envelope = new AgentRequestEnvelope(
                Op: "create_session",
                SessionId: sessionId,
                OwnerId: ownerId,
                ConversationId: conversationId,
                AgentRoute: A2uiBuilderRoute.Name,
                Payload: body,
                BuilderPayload: builderPayload);
            // Detached persistence of the owned revision-0 session. The server owns the conversation binding.
            var created = await transport.SendAsync(envelope, conversationId: null, attachConversation: false, context.RequestAborted);
            if (created.Status != "ok" || created.Snapshot is null || created.Etag is null)
                return ProblemResult(BuilderWire.ProblemOf(created, StatusCodes.Status422UnprocessableEntity));

            context.Response.Headers.Location = $"/api/a2ui-builder/sessions/{sessionId}";
            return Reply(StatusCodes.Status201Created, BuilderWire.Created(created));
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidOperationException)
        {
            return Problem(StatusCodes.Status502BadGateway, "Session creation failed", exception.Message);
        }
    }

    private static async Task<IResult> GetSessionAsync(string sessionId, HttpContext context, OwnerIdentityService owners, A2uiBuilderTransport transport)
    {
        var (reply, failure) = await ReadOwnedAsync("get_session", sessionId, context, owners, transport);
        return failure ?? (reply!.Snapshot is null
            ? Problem(StatusCodes.Status502BadGateway, "Session lookup failed", "The agent returned no snapshot.")
            : Reply(StatusCodes.Status200OK, reply.Snapshot));
    }

    private static async Task<IResult> TranscriptAsync(string sessionId, string? direction, HttpContext context, OwnerIdentityService owners, A2uiBuilderTransport transport)
    {
        if (direction is not (null or "agent_to_renderer" or "renderer_to_agent"))
            return Validation(new Dictionary<string, string[]> { ["direction"] = ["direction is agent_to_renderer or renderer_to_agent."] });

        var (reply, failure) = await ReadOwnedAsync("get_transcript", sessionId, context, owners, transport);
        if (failure is not null)
            return failure;

        var entries = reply!.Transcript ?? [];
        var lines = direction is null
            ? BuilderWire.Transcript(entries).Select(BuilderWire.Serialize)
            : entries.Where(entry => entry.Direction == direction).Select(entry => entry.Message.ToJsonString());
        return Results.Text(string.Concat(lines.Select(line => line + "\n")), Ndjson);
    }

    // ---- turns ----

    private sealed record TurnInput(
        string SessionId,
        string OwnerId,
        string TurnId,
        int ExpectedRevision,
        JsonElement Message,
        string? ConversationId,
        HealthBuilderState? State)
    {
        public AgentRequestEnvelope Envelope => new(
            Op: "turn",
            SessionId: SessionId,
            OwnerId: OwnerId,
            TurnId: TurnId,
            Kind: "action",
            ActionId: ActionIdOf(Message),
            Payload: Message,
            ExpectedRevision: ExpectedRevision,
            ConversationId: ConversationId,
            AgentRoute: A2uiBuilderRoute.Name);

        // The agent request always names an action. A renderer error has none, so its code names it.
        private static string? ActionIdOf(JsonElement message)
        {
            if (message.TryGetProperty("action", out var action) && action.TryGetProperty("name", out var name))
                return Truncate(name.GetString());

            var code = message.TryGetProperty("error", out var error) && error.TryGetProperty("code", out var value) && value.ValueKind == JsonValueKind.String
                ? value.GetString()?.Trim()
                : null;
            return string.IsNullOrEmpty(code) ? "renderer_error" : Truncate(code);
        }

        private static string? Truncate(string? text) => text is { Length: > 64 } ? text[..64] : text;
    }

    private static async Task<IResult> TurnAsync(
        string sessionId,
        HttpContext context,
        OwnerIdentityService owners,
        A2uiBuilderTransport transport,
        IAzureDeepAnalysisService deepAnalysis,
        IAzureResourceDiscoveryService discovery,
        IEntraOboService obo)
    {
        var (turn, failure) = await PrepareTurnAsync(sessionId, context, owners, transport);
        if (failure is not null)
            return failure;
        var (envelope, enrichmentFailure) = await EnrichDeepAnalysisAsync(turn!, context, deepAnalysis, discovery, obo);
        if (enrichmentFailure is not null)
            return enrichmentFailure;

        A2uiBuilderResponse reply;
        try
        {
            reply = await transport.SendAsync(envelope!, turn!.ConversationId, !string.IsNullOrWhiteSpace(turn.ConversationId), context.RequestAborted);
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            return Results.Empty;
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidOperationException)
        {
            return Problem(StatusCodes.Status502BadGateway, "Hosted agent unreachable", exception.Message);
        }

        if (reply.Status != "ok")
            return ProblemResult(BuilderWire.ProblemOf(reply));
        if (ReplyProblem(reply) is { } invalid)
            return ProblemResult(invalid);

        WriteHeaders(context.Response, reply);
        return Reply(StatusCodes.Status200OK, BuilderWire.Turn(reply));
    }

    private static async Task<IResult> StreamTurnAsync(
        string sessionId,
        HttpContext context,
        OwnerIdentityService owners,
        A2uiBuilderTransport transport,
        IAzureDeepAnalysisService deepAnalysis,
        IAzureResourceDiscoveryService discovery,
        IEntraOboService obo)
    {
        var (turn, failure) = await PrepareTurnAsync(sessionId, context, owners, transport);
        if (failure is not null)
            return failure;
        var (envelope, enrichmentFailure) = await EnrichDeepAnalysisAsync(turn!, context, deepAnalysis, discovery, obo);
        if (enrichmentFailure is not null)
            return enrichmentFailure;

        // The stream opens with the first progress event, which the agent sends only after it checked ownership,
        // idempotency and revision. A stale or foreign turn therefore still gets a true HTTP status.
        var stream = new SseWriter(context);
        A2uiBuilderResponse reply;
        try
        {
            reply = await transport.SendStreamingAsync(
                envelope!,
                turn!.ConversationId,
                !string.IsNullOrWhiteSpace(turn.ConversationId),
                async progress => await stream.WriteAsync("progress", BuilderWire.Progress(progress)),
                context.RequestAborted);
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            return Results.Empty;
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidOperationException)
        {
            return await EndAsync(stream, "failed", BuilderWire.Problem(StatusCodes.Status502BadGateway, "Hosted agent unreachable", exception.Message));
        }

        var problem = reply.Status != "ok" ? BuilderWire.ProblemOf(reply) : ReplyProblem(reply);
        if (problem is not null)
            return await EndAsync(stream, reply.Status == "conflict" ? "conflict" : "failed", problem);

        var messages = reply.Messages!;
        for (var index = 0; index < messages.Count; index++)
            await stream.WriteAsync("a2ui_message", new BuilderMessageData(index, messages.Count, messages[index]));
        await stream.WriteAsync("assistant_reply", new BuilderAssistantData(reply.AssistantReply!));
        await stream.WriteAsync("committed", BuilderWire.Turn(reply));
        return Results.Empty;
    }

    private static async Task<IResult> EndAsync(SseWriter stream, string eventName, BuilderProblem problem)
    {
        if (!stream.Started)
            return ProblemResult(problem);

        await stream.WriteAsync(eventName, problem);
        return Results.Empty;
    }

    /// <summary>The checks that come before the agent: a valid body, the owner cookie and a session the owner can read.</summary>
    private static async Task<(TurnInput? Turn, IResult? Failure)> PrepareTurnAsync(
        string sessionId, HttpContext context, OwnerIdentityService owners, A2uiBuilderTransport transport)
    {
        if (!SessionIdentifiers.IsValidSessionId(sessionId))
            return (null, Validation(new Dictionary<string, string[]> { ["sessionId"] = ["Invalid session identifier."] }));

        var (body, bad) = await ReadBodyAsync(context);
        if (bad is not null)
            return (null, bad);
        var issues = A2uiSchemaRegistry.Shared.ValidateWire("TurnRequest", body);
        if (issues.Count > 0)
            return (null, Validation(issues));
        if (!body.GetProperty("expectedRevision").TryGetInt32(out var expectedRevision))
            return (null, Validation(new Dictionary<string, string[]> { ["/expectedRevision"] = ["expectedRevision is too large."] }));

        var (existing, failure) = await ReadOwnedAsync("get_session", sessionId, context, owners, transport);
        if (failure is not null)
            return (null, failure);

        return (new TurnInput(
            sessionId,
            owners.TryReadOwnerId(context, out var ownerId) ? ownerId : "",
            body.GetProperty("turnId").GetString()!,
            expectedRevision,
            body.GetProperty("message"),
            existing!.ConversationId,
            existing.Snapshot?.State), null);
    }

    private static async Task<(AgentRequestEnvelope? Envelope, IResult? Failure)> EnrichDeepAnalysisAsync(
        TurnInput turn,
        HttpContext context,
        IAzureDeepAnalysisService deepAnalysis,
        IAzureResourceDiscoveryService discovery,
        IEntraOboService obo)
    {
        var envelope = turn.Envelope;
        if (!ShouldRunDeepAnalysis(turn)
            || turn.State is not { } state)
            return (envelope, null);

        var targetResources = state.AvailableResources
            .Where(resource => !A2uiBuilderAgent.IsHealthModel(resource)
                && ArmResourceIds.IsValid(resource.Id)
                && !IsStarterResource(resource))
            .ToArray();
        if (targetResources.Length == 0)
            return (envelope, null);

        try
        {
            TokenCredential? userCredential = null;
            if (obo.IsEntraEnabled)
                userCredential = await obo.ResolveUserAzureCredentialAsync(context, context.RequestAborted);

            if (userCredential is null && !HasConfiguredArmScope(discovery))
                return (envelope, null);

            var enriched = await deepAnalysis.AnalyzeAsync(targetResources, context.RequestAborted, userCredential);
            var builderPayload = envelope.BuilderPayload is null ? new JsonObject() : (JsonObject)envelope.BuilderPayload.DeepClone();
            builderPayload["enrichedResources"] = JsonSerializer.SerializeToNode(enriched, A2uiJson.Options);
            return (envelope with { BuilderPayload = builderPayload }, null);
        }
        catch (EntraAuthException exception)
        {
            return (null, EntraAuthProblem(exception, context));
        }
    }

    private static bool ShouldRunDeepAnalysis(TurnInput turn)
    {
        if (turn.State is not { } state || state.DeepAnalysisCompleted)
            return false;

        if (turn.ExpectedRevision >= 1
            || !string.Equals(state.Stage, "intent", StringComparison.Ordinal))
            return true;

        return string.Equals(turn.Envelope.ActionId, "select_stage", StringComparison.Ordinal)
            && turn.Message.TryGetProperty("action", out var action)
            && action.TryGetProperty("context", out var turnContext)
            && turnContext.TryGetProperty("id", out var id)
            && id.ValueKind == JsonValueKind.String
            && id.GetString() is { } stage
            && (string.Equals(stage, "analysis", StringComparison.Ordinal)
                || string.Equals(stage, "plan", StringComparison.Ordinal));
    }

    private static bool HasConfiguredArmScope(IAzureResourceDiscoveryService discovery) =>
        discovery.AllowAnyScope
        || discovery.DefaultScope is { } scope
        && AzureResourceDiscoveryService.IsSubscriptionId(scope.SubscriptionId)
        && !StarterSubscriptionIds.Value.Contains(scope.SubscriptionId);

    private static bool IsStarterResource(AzureResourceRecord resource)
    {
        var parts = resource.Id.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 1
            && string.Equals(parts[0], "subscriptions", StringComparison.OrdinalIgnoreCase)
            && StarterSubscriptionIds.Value.Contains(parts[1]);
    }

    /// <summary>A detached read of the owner's session. Detached means no conversation id, so the Foundry conversation history stays clean.</summary>
    private static async Task<(A2uiBuilderResponse? Reply, IResult? Failure)> ReadOwnedAsync(
        string op, string sessionId, HttpContext context, OwnerIdentityService owners, A2uiBuilderTransport transport)
    {
        if (!SessionIdentifiers.IsValidSessionId(sessionId))
            return (null, Validation(new Dictionary<string, string[]> { ["sessionId"] = ["Invalid session identifier."] }));
        if (!owners.TryReadOwnerId(context, out var ownerId))
            return (null, ProblemResult(BuilderWire.ProblemOf(new A2uiBuilderResponse("not_found", sessionId, 0))));

        try
        {
            var reply = await transport.SendAsync(
                new AgentRequestEnvelope(op, sessionId, ownerId, AgentRoute: A2uiBuilderRoute.Name),
                conversationId: null,
                attachConversation: false,
                context.RequestAborted);
            return reply.Status == "ok"
                ? (reply, null)
                : (null, ProblemResult(reply.Status == "not_found"
                    ? BuilderWire.ProblemOf(reply)
                    : BuilderWire.Problem(StatusCodes.Status502BadGateway, "Session lookup failed", reply.Error ?? "Could not load the session.")));
        }
        catch (Exception exception) when (exception is HttpRequestException or InvalidOperationException)
        {
            return (null, Problem(StatusCodes.Status502BadGateway, "Hosted agent unreachable", exception.Message));
        }
    }

    /// <summary>A committed reply must still hold valid A2UI messages and a snapshot before the browser sees it.</summary>
    private static BuilderProblem? ReplyProblem(A2uiBuilderResponse reply)
    {
        if (reply.Messages is not { Count: > 0 } || reply.Snapshot is null || string.IsNullOrEmpty(reply.AssistantReply) || reply.Etag is null || reply.TurnId is null)
            return BuilderWire.Problem(StatusCodes.Status502BadGateway, "Invalid turn result", "The committed response did not include messages, a reply and a snapshot.");

        for (var index = 0; index < reply.Messages.Count; index++)
        {
            var issues = A2uiSchemaRegistry.Shared.ValidateAgentMessage(A2uiJson.ToElement(reply.Messages[index]));
            if (issues.Count > 0)
                return BuilderWire.Problem(StatusCodes.Status502BadGateway, "Invalid A2UI message", $"Message {index} is not valid A2UI v1.0: {issues[0].InstancePath} {issues[0].Message}");
        }

        return null;
    }

    private static void WriteHeaders(HttpResponse response, A2uiBuilderResponse reply)
    {
        response.Headers["X-Session-Id"] = reply.SessionId;
        response.Headers["X-Session-Base-Revision"] = (reply.BaseRevision ?? 0).ToString();
        response.Headers["X-Session-Revision"] = reply.Revision.ToString();
        if (!string.IsNullOrEmpty(reply.Etag))
            response.Headers["X-Session-Etag"] = reply.Etag;
        if (!string.IsNullOrEmpty(reply.TurnId))
            response.Headers["X-Turn-Id"] = reply.TurnId;
        response.Headers["X-Catalog-Version"] = A2uiBuilderSessions.CatalogVersion;
        if (reply.Usage is { } usage)
        {
            response.Headers["X-Turn-Tokens-In"] = usage.InputTokens.ToString();
            response.Headers["X-Turn-Tokens-Out"] = usage.OutputTokens.ToString();
            response.Headers["X-Turn-Tokens-Total"] = usage.TotalTokens.ToString();
            response.Headers["X-Turn-Tokens-Cached"] = usage.CachedTokens.ToString();
            response.Headers["X-Turn-Tokens-Reasoning"] = usage.ReasoningTokens.ToString();
            response.Headers["X-Turn-Latency-Ms"] = usage.LatencyMs.ToString();
        }
    }

    // ---- scope ----

    private static Dictionary<string, string[]> ScopeProblems(A2uiCustomScope scope)
    {
        var errors = new Dictionary<string, string[]>();
        if (!AzureResourceDiscoveryService.IsSubscriptionId(scope.SubscriptionId))
            errors["customScope.subscriptionId"] = ["subscriptionId is a GUID."];
        if (scope.ResourceGroup is not null && !AzureResourceDiscoveryService.IsResourceGroup(scope.ResourceGroup))
            errors["customScope.resourceGroup"] = [ResourceGroupRule];
        if (scope.ResourceIds?.FirstOrDefault(id => !id.StartsWith($"/subscriptions/{scope.SubscriptionId}/", StringComparison.OrdinalIgnoreCase)) is { } foreign)
            errors["customScope.resourceIds"] = [$"'{foreign}' is not in subscription {scope.SubscriptionId}."];
        else if (scope.ResourceIds?.FirstOrDefault(id => !IsPlainPath(id)) is { } unsafeId)
            errors["customScope.resourceIds"] = [$"'{unsafeId}' holds a '.' or '..' path segment, a backslash or a resource group name that Azure does not allow."];
        else if (errors.Count == 0 && ScopeGroups(scope).Count > MaxScopeGroups)
            errors["customScope.resourceIds"] = [$"The resources span more than {MaxScopeGroups} resource groups."];
        return errors;
    }

    /// <summary>The group of a resource ID goes into an ARM path, so the ID may not climb out of it.</summary>
    private static bool IsPlainPath(string resourceId) =>
        !resourceId.Contains('\\')
        && !resourceId.Split('/').Any(segment => segment is "." or "..")
        && (GroupOf(resourceId) is not { } group || AzureResourceDiscoveryService.IsResourceGroup(group));

    /// <summary>The groups to list: the named group and the group of every resource ID.</summary>
    private static List<string> ScopeGroups(A2uiCustomScope scope) =>
    [
        .. (scope.ResourceGroup is null ? [] : new[] { scope.ResourceGroup })
            .Concat((scope.ResourceIds ?? []).Select(GroupOf).OfType<string>())
            .Distinct(StringComparer.OrdinalIgnoreCase)
    ];

    private static string? GroupOf(string resourceId)
    {
        var parts = resourceId.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 3 && string.Equals(parts[2], "resourceGroups", StringComparison.OrdinalIgnoreCase) ? parts[3] : null;
    }

    private static IReadOnlyList<AzureResourceRecord> Usable(IEnumerable<AzureResourceRecord> resources) =>
        [.. resources.Where(resource => !A2uiBuilderAgent.IsHealthModel(resource))];

    // ---- results ----

    private static async Task<(JsonElement Body, IResult? Failure)> ReadBodyAsync(HttpContext context)
    {
        try
        {
            return (await JsonSerializer.DeserializeAsync<JsonElement>(context.Request.Body, cancellationToken: context.RequestAborted), null);
        }
        catch (JsonException)
        {
            return (default, Validation(new Dictionary<string, string[]> { ["body"] = ["The request body is not valid JSON."] }));
        }
    }

    private static IResult Validation(IReadOnlyList<SchemaIssue> issues) =>
        Validation(issues.GroupBy(issue => issue.InstancePath.Length == 0 ? "body" : issue.InstancePath, StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => group.Select(issue => issue.Message).Distinct().ToArray(), StringComparer.Ordinal));

    private static IResult Validation(Dictionary<string, string[]> errors) =>
        ProblemResult(BuilderWire.Problem(StatusCodes.Status400BadRequest, "The request is not valid", "One or more fields are not valid.", errors));

    private static IResult DiscoveryProblem(AzureDiscoveryException exception) => exception.Status switch
    {
        System.Net.HttpStatusCode.BadRequest => Problem(StatusCodes.Status400BadRequest, "Azure scope not valid", exception.Message),
        System.Net.HttpStatusCode.Forbidden => Problem(StatusCodes.Status403Forbidden, "Azure scope not allowed", exception.Message),
        System.Net.HttpStatusCode.NotFound => Problem(StatusCodes.Status404NotFound, "Azure scope not found", exception.Message),
        _ => Problem(StatusCodes.Status502BadGateway, "Azure discovery failed", exception.Message)
    };

    private static IResult EntraAuthProblem(EntraAuthException exception, HttpContext context)
    {
        if (!string.IsNullOrEmpty(exception.Claims))
            context.Response.Headers["X-Entra-Claims"] = exception.Claims;
        return ProblemResult(BuilderWire.Problem(
            (int)exception.Status,
            exception.Title,
            exception.Message,
            new Dictionary<string, string[]> { ["auth"] = [exception.ErrorCode] }));
    }

    private static IResult Problem(int status, string title, string detail) => ProblemResult(BuilderWire.Problem(status, title, detail));

    private static IResult ProblemResult(BuilderProblem problem) => Results.Text(BuilderWire.Serialize(problem), ProblemJson, statusCode: problem.Status);

    private static IResult Reply<T>(int status, T value) => Results.Text(BuilderWire.Serialize(value), Json, statusCode: status);

    private sealed class SseWriter(HttpContext context)
    {
        public bool Started { get; private set; }

        public async Task WriteAsync(string eventName, object data)
        {
            if (!Started)
            {
                Started = true;
                context.Response.ContentType = "text/event-stream; charset=utf-8";
                context.Response.Headers.CacheControl = "no-store";
                context.Response.Headers["X-Accel-Buffering"] = "no";
                context.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
            }

            await context.Response.WriteAsync($"event: {eventName}\ndata: {BuilderWire.Serialize(data)}\n\n", context.RequestAborted);
            await context.Response.Body.FlushAsync(context.RequestAborted);
        }
    }
}
