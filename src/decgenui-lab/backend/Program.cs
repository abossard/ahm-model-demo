using System.ClientModel;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading.RateLimiting;
using Azure.Core;
using Azure.Identity;
using DecGenUiLab;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.AI;
using OpenAI;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 256 * 1024);
builder.Services.AddProblemDetails();
builder.Services.AddDataProtection();
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownIPNetworks.Clear();
    options.KnownProxies.Clear();
});
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("session-turns", context =>
    {
        var ip = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        var limit = builder.Configuration.GetValue("RateLimiting:TurnsPerMinute", 60);
        return RateLimitPartition.GetFixedWindowLimiter(ip, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = Math.Max(1, limit),
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        });
    });
});
builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
{
    var origins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [];
    if (origins.Length > 0)
    {
        policy.WithOrigins(origins)
            .AllowCredentials()
            .WithMethods("GET", "POST")
            .WithHeaders("Content-Type", "Authorization")
            .WithExposedHeaders(
                "X-Session-Id",
                "X-Session-Base-Revision",
                "X-Session-Revision",
                "X-Session-Etag",
                "X-Turn-Id",
                "X-Catalog-Version",
                "X-Turn-Tokens-In",
                "X-Turn-Tokens-Out",
                "X-Turn-Tokens-Total",
                "X-Turn-Tokens-Cached",
                "X-Turn-Tokens-Reasoning",
                "X-Turn-Latency-Ms",
                "X-Entra-Claims");
    }
}));

var catalogPath = Path.Combine(AppContext.BaseDirectory, "component-catalog.json");
var catalog = UiCatalog.Load(catalogPath);

builder.Services.AddSingleton(catalog);
builder.Services.AddSingleton(sp =>
{
    var config = sp.GetRequiredService<IConfiguration>();
    var path = config["Fixtures:ReviewedPlanPath"]
        ?? Path.Combine(AppContext.BaseDirectory, "Fixtures", "reviewed-plan.json");
    return new LazyReviewedPlan(path);
});
builder.Services.AddSingleton<OwnerIdentityService>();

builder.Services.AddSingleton(sp => ResolveAgentOptions(sp.GetRequiredService<IConfiguration>()));
builder.Services.AddHttpClient("HostedAgent", client =>
{
    client.Timeout = TimeSpan.FromSeconds(180);
});

builder.Services.AddSingleton<IAgentTransport>(sp =>
{
    var config = sp.GetRequiredService<IConfiguration>();
    var opts = sp.GetRequiredService<AgentTransportOptions>();
    var http = sp.GetRequiredService<IHttpClientFactory>().CreateClient("HostedAgent");
    TokenCredential? credential = string.Equals(opts.Mode, "Foundry", StringComparison.OrdinalIgnoreCase)
        ? CreateCredential(config)
        : null;
    var logger = sp.GetRequiredService<ILogger<FoundryResponsesTransport>>();
    return new FoundryResponsesTransport(http, credential, opts, logger);
});

// The builder route may run on its own hosted agent (A2UI_AGENT_NAME). Without one, the legacy agent hosts it: both run the same image.
builder.Services.AddKeyedSingleton<IAgentTransport>(A2uiBuilderTransport.ServiceKey, (sp, _) =>
{
    var config = sp.GetRequiredService<IConfiguration>();
    var opts = sp.GetRequiredService<AgentTransportOptions>();
    var http = sp.GetRequiredService<IHttpClientFactory>().CreateClient("HostedAgent");
    TokenCredential? credential = string.Equals(opts.Mode, "Foundry", StringComparison.OrdinalIgnoreCase)
        ? CreateCredential(config)
        : null;
    var builderOptions = new AgentTransportOptions
    {
        Mode = opts.Mode,
        LocalEndpoint = opts.LocalEndpoint,
        ProjectEndpoint = opts.ProjectEndpoint,
        AgentName = ResolveBuilderAgentName(config, opts.AgentName)
    };
    return new FoundryResponsesTransport(http, credential, builderOptions, sp.GetRequiredService<ILogger<FoundryResponsesTransport>>());
});
builder.Services.AddSingleton(sp => new A2uiBuilderTransport(
    sp.GetRequiredKeyedService<IAgentTransport>(A2uiBuilderTransport.ServiceKey),
    ResolveBuilderAgentName(sp.GetRequiredService<IConfiguration>(), sp.GetRequiredService<AgentTransportOptions>().AgentName)));

builder.Services.AddHttpClient("AzureArm", client => client.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddHttpClient("EntraObo", client => client.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddSingleton<IEntraOboService>(sp => new EntraOboService(
    sp.GetRequiredService<IHttpClientFactory>().CreateClient("EntraObo"),
    sp.GetRequiredService<IConfiguration>()));
builder.Services.AddSingleton<IAzureResourceDiscoveryService>(sp =>
{
    var config = sp.GetRequiredService<IConfiguration>();
    return new AzureResourceDiscoveryService(sp.GetRequiredService<IHttpClientFactory>().CreateClient("AzureArm"), CreateCredential(config), config);
});
builder.Services.AddSingleton<IAzureDeepAnalysisService>(sp =>
{
    var config = sp.GetRequiredService<IConfiguration>();
    return new AzureDeepAnalysisService(sp.GetRequiredService<IHttpClientFactory>().CreateClient("AzureArm"), CreateCredential(config));
});

builder.Services.AddSingleton<IChatClient>(sp => builder.Configuration["Generator:Provider"] switch
{
    "Mock" => new FixtureChatClient(
        sp.GetRequiredService<LazyReviewedPlan>(),
        builder.Configuration.GetValue<int>("Generator:MockDelayMilliseconds")),
    "OpenAI" => new OpenAIClient(RequiredSetting("OpenAI:ApiKey"))
        .GetChatClient(RequiredSetting("OpenAI:Model")).AsIChatClient(),
    _ => throw new InvalidOperationException("Generator:Provider must be Mock or OpenAI.")
});
builder.Services.AddSingleton<UiStream>();

var app = builder.Build();
_ = app.Services.GetRequiredService<IChatClient>();
_ = app.Services.GetRequiredService<IAgentTransport>();
_ = app.Services.GetRequiredService<A2uiBuilderTransport>();
app.UseForwardedHeaders();
app.UseExceptionHandler();
app.UseCors();
app.UseAccessKeyGate();
app.UseRateLimiter();

var webRoot = Path.Combine(app.Environment.ContentRootPath, "wwwroot");
var hasStaticUi = Directory.Exists(webRoot) && File.Exists(Path.Combine(webRoot, "index.html"));
if (hasStaticUi)
{
    app.UseDefaultFiles();
    app.UseStaticFiles();
}

app.MapGet("/healthz", (IAgentTransport transport, UiCatalog uiCatalog, A2uiBuilderTransport builderTransport, IConfiguration configuration) => Results.Ok(new
{
    status = "ok",
    agentMode = transport.Mode,
    catalogVersion = uiCatalog.Version,
    a2uiBuilder = new
    {
        agentName = builderTransport.AgentName,
        dedicated = !string.IsNullOrWhiteSpace(configuration["A2UI_AGENT_NAME"])
    }
}));

app.MapGet("/api/auth/config", (IEntraOboService obo) => Results.Ok(obo.Config));

app.MapGet("/api/catalog", (UiCatalog uiCatalog) =>
    Results.Text(uiCatalog.Specification, "application/json; charset=utf-8"));

app.MapPost("/api/sessions", async (
    HttpContext context,
    OwnerIdentityService owners,
    IAgentTransport transport) =>
{
    var ownerId = owners.GetOrIssueOwnerId(context);
    var sessionId = "ses_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
    try
    {
        var conversationId = await transport.CreateConversationAsync(context.RequestAborted);
        var createEnvelope = new AgentRequestEnvelope(
            Op: "create_session",
            SessionId: sessionId,
            OwnerId: ownerId,
            ConversationId: conversationId);
        // Detached persistence of owned revision-0 session (server owns conversation binding).
        var created = await transport.SendAsync(createEnvelope, conversationId: null, attachConversation: false, context.RequestAborted);
        if (created.Status != "ok")
        {
            return Results.Problem(
                statusCode: StatusCodes.Status502BadGateway,
                title: "Session creation failed",
                detail: created.Error ?? "Could not initialize durable session.");
        }

        return Results.Created($"/api/sessions/{sessionId}", new
        {
            sessionId = created.SessionId,
            revision = created.Revision,
            etag = created.Etag,
            catalogVersion = created.CatalogVersion,
            agentMode = transport.Mode
        });
    }
    catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException)
    {
        return Results.Problem(
            statusCode: StatusCodes.Status502BadGateway,
            title: "Session creation failed",
            detail: ex.Message);
    }
}).RequireRateLimiting("session-turns");

app.MapGet("/api/sessions/{sessionId}", async (
    string sessionId,
    HttpContext context,
    OwnerIdentityService owners,
    IAgentTransport transport) =>
{
    if (!SessionIdentifiers.IsValidSessionId(sessionId))
        return Results.ValidationProblem(new Dictionary<string, string[]> { ["sessionId"] = ["Invalid session identifier."] });

    if (!owners.TryReadOwnerId(context, out var ownerId))
        return Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Session not found", detail: "Session not found.");

    var envelope = new AgentRequestEnvelope("get_session", sessionId, ownerId);
    // Detached read: never attach conversationId so Foundry conversation history stays clean.
    var reply = await transport.SendAsync(envelope, conversationId: null, attachConversation: false, context.RequestAborted);

    if (reply.Status == "not_found")
        return Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Session not found", detail: "Session not found.");
    if (reply.Status != "ok")
        return Results.Problem(statusCode: StatusCodes.Status502BadGateway, title: "Session lookup failed", detail: reply.Error ?? "Could not load session.");

    return Results.Ok(new
    {
        sessionId = reply.SessionId,
        revision = reply.Revision,
        etag = reply.Etag,
        turnId = reply.TurnId,
        catalogVersion = reply.CatalogVersion,
        title = reply.Title,
        domain = reply.Domain,
        summary = reply.Summary,
        state = reply.State,
        uiSpec = reply.UiSpec,
        history = reply.History ?? []
    });
});

app.MapPost("/api/sessions/{sessionId}/turns", async (
    string sessionId,
    SessionTurnRequest request,
    HttpContext context,
    OwnerIdentityService owners,
    IAgentTransport transport,
    UiCatalog uiCatalog) =>
{
    if (!SessionIdentifiers.IsValidSessionId(sessionId))
    {
        await Results.ValidationProblem(new Dictionary<string, string[]> { ["sessionId"] = ["Invalid session identifier."] }).ExecuteAsync(context);
        return;
    }

    var errors = ValidateTurnRequest(request);
    if (errors.Count > 0)
    {
        await Results.ValidationProblem(errors).ExecuteAsync(context);
        return;
    }

    if (!owners.TryReadOwnerId(context, out var ownerId))
    {
        await Results.Problem(
            statusCode: StatusCodes.Status404NotFound,
            title: "Session not found",
            detail: "Session not found.").ExecuteAsync(context);
        return;
    }

    // Read server-owned session metadata first so conversation binding is never supplied by the browser.
    AgentTurnResponse existing;
    try
    {
        existing = await transport.SendAsync(
            new AgentRequestEnvelope("get_session", sessionId, ownerId),
            conversationId: null,
            attachConversation: false,
            context.RequestAborted);
    }
    catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException)
    {
        await Results.Problem(
            statusCode: StatusCodes.Status502BadGateway,
            title: "Hosted agent unreachable",
            detail: ex.Message).ExecuteAsync(context);
        return;
    }

    if (existing.Status == "not_found")
    {
        await Results.Problem(
            statusCode: StatusCodes.Status404NotFound,
            title: "Session not found",
            detail: "Session not found.").ExecuteAsync(context);
        return;
    }

    if (existing.Status != "ok")
    {
        await Results.Problem(
            statusCode: StatusCodes.Status502BadGateway,
            title: "Session lookup failed",
            detail: existing.Error ?? "Could not inspect session.").ExecuteAsync(context);
        return;
    }

    var turnId = string.IsNullOrWhiteSpace(request.TurnId)
        ? "trn_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant()
        : request.TurnId.Trim();

    var boundConversationId = existing.ConversationId;
    var envelope = new AgentRequestEnvelope(
        Op: "turn",
        SessionId: sessionId,
        OwnerId: ownerId,
        TurnId: turnId,
        Kind: request.Kind!,
        Prompt: request.Prompt?.Trim(),
        ActionId: request.ActionId?.Trim(),
        Payload: request.Payload,
        ExpectedRevision: request.ExpectedRevision,
        ConversationId: boundConversationId);

    AgentTurnResponse reply;
    try
    {
        var attachConversation = !string.IsNullOrWhiteSpace(boundConversationId);
        reply = await transport.SendAsync(envelope, boundConversationId, attachConversation, context.RequestAborted);
    }
    catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
    {
        return;
    }
    catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException)
    {
        await Results.Problem(
            statusCode: StatusCodes.Status502BadGateway,
            title: "Hosted agent unreachable",
            detail: ex.Message).ExecuteAsync(context);
        return;
    }

    if (reply.Status == "conflict")
    {
        await Results.Problem(
            statusCode: StatusCodes.Status409Conflict,
            title: "Stale session revision",
            detail: reply.Error ?? "The session advanced to a newer revision. Reload and try again.",
            extensions: new Dictionary<string, object?>
            {
                ["currentRevision"] = reply.Revision,
                ["currentEtag"] = reply.Etag
            }).ExecuteAsync(context);
        return;
    }

    if (reply.Status == "not_found")
    {
        await Results.Problem(
            statusCode: StatusCodes.Status404NotFound,
            title: "Session not found",
            detail: "Session not found.").ExecuteAsync(context);
        return;
    }

    if (reply.Status != "ok" || reply.Patches is null || reply.Patches.Count == 0)
    {
        await Results.Problem(
            statusCode: StatusCodes.Status502BadGateway,
            title: "Turn failed",
            detail: reply.Error ?? "The hosted agent could not complete this turn.").ExecuteAsync(context);
        return;
    }

    if (reply.UiSpec is null || string.IsNullOrEmpty(reply.UiSpec.Root))
    {
        await Results.Problem(
            statusCode: StatusCodes.Status502BadGateway,
            title: "Invalid UI snapshot",
            detail: "The committed response did not include a valid mounted UI tree.").ExecuteAsync(context);
        return;
    }

    try
    {
        _ = new PatchTree(uiCatalog, reply.UiSpec);
    }
    catch (InvalidUiStreamException ex)
    {
        await Results.Problem(
            statusCode: StatusCodes.Status502BadGateway,
            title: "Invalid UI snapshot",
            detail: ex.Message).ExecuteAsync(context);
        return;
    }

    StartNdjson(context);
    context.Response.Headers["X-Session-Id"] = reply.SessionId;
    context.Response.Headers["X-Session-Base-Revision"] = (reply.BaseRevision ?? request.ExpectedRevision).ToString();
    context.Response.Headers["X-Session-Revision"] = reply.Revision.ToString();
    if (!string.IsNullOrEmpty(reply.Etag))
        context.Response.Headers["X-Session-Etag"] = reply.Etag;
    if (!string.IsNullOrEmpty(reply.TurnId))
        context.Response.Headers["X-Turn-Id"] = reply.TurnId;
    if (!string.IsNullOrEmpty(reply.CatalogVersion))
        context.Response.Headers["X-Catalog-Version"] = reply.CatalogVersion;
    if (reply.Usage is not null)
    {
        context.Response.Headers["X-Turn-Tokens-In"] = reply.Usage.InputTokens.ToString();
        context.Response.Headers["X-Turn-Tokens-Out"] = reply.Usage.OutputTokens.ToString();
        context.Response.Headers["X-Turn-Tokens-Total"] = reply.Usage.TotalTokens.ToString();
        context.Response.Headers["X-Turn-Tokens-Cached"] = reply.Usage.CachedTokens.ToString();
        context.Response.Headers["X-Turn-Tokens-Reasoning"] = reply.Usage.ReasoningTokens.ToString();
        context.Response.Headers["X-Turn-Latency-Ms"] = reply.Usage.LatencyMs.ToString();
    }

    foreach (var patchLine in reply.Patches)
        await WriteLine(context, patchLine);
}).RequireRateLimiting("session-turns");

app.MapPost("/api/sessions/{sessionId}/turns/stream", async (
    string sessionId,
    SessionTurnRequest request,
    HttpContext context,
    OwnerIdentityService owners,
    IAgentTransport transport,
    UiCatalog uiCatalog) =>
{
    if (!SessionIdentifiers.IsValidSessionId(sessionId))
    {
        await Results.ValidationProblem(new Dictionary<string, string[]> { ["sessionId"] = ["Invalid session identifier."] }).ExecuteAsync(context);
        return;
    }

    var errors = ValidateTurnRequest(request);
    if (errors.Count > 0)
    {
        await Results.ValidationProblem(errors).ExecuteAsync(context);
        return;
    }

    if (!owners.TryReadOwnerId(context, out var ownerId))
    {
        await Results.Problem(
            statusCode: StatusCodes.Status404NotFound,
            title: "Session not found",
            detail: "Session not found.").ExecuteAsync(context);
        return;
    }

    AgentTurnResponse existing;
    try
    {
        existing = await transport.SendAsync(
            new AgentRequestEnvelope("get_session", sessionId, ownerId),
            conversationId: null,
            attachConversation: false,
            context.RequestAborted);
    }
    catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException)
    {
        await Results.Problem(
            statusCode: StatusCodes.Status502BadGateway,
            title: "Hosted agent unreachable",
            detail: ex.Message).ExecuteAsync(context);
        return;
    }

    if (existing.Status == "not_found")
    {
        await Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Session not found", detail: "Session not found.").ExecuteAsync(context);
        return;
    }
    if (existing.Status != "ok")
    {
        await Results.Problem(statusCode: StatusCodes.Status502BadGateway, title: "Session lookup failed", detail: existing.Error ?? "Could not inspect session.").ExecuteAsync(context);
        return;
    }

    // Reject early stale revisions with true HTTP 409 before opening the SSE stream.
    if (request.ExpectedRevision != existing.Revision)
    {
        await Results.Problem(
            statusCode: StatusCodes.Status409Conflict,
            title: "Stale session revision",
            detail: $"Revision conflict: expected {request.ExpectedRevision}, current is {existing.Revision}.",
            extensions: new Dictionary<string, object?>
            {
                ["currentRevision"] = existing.Revision,
                ["currentEtag"] = existing.Etag
            }).ExecuteAsync(context);
        return;
    }

    var turnId = string.IsNullOrWhiteSpace(request.TurnId)
        ? "trn_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant()
        : request.TurnId.Trim();

    var boundConversationId = existing.ConversationId;
    var envelope = new AgentRequestEnvelope(
        Op: "turn",
        SessionId: sessionId,
        OwnerId: ownerId,
        TurnId: turnId,
        Kind: request.Kind!,
        Prompt: request.Prompt?.Trim(),
        ActionId: request.ActionId?.Trim(),
        Payload: request.Payload,
        ExpectedRevision: request.ExpectedRevision,
        ConversationId: boundConversationId);

    StartSse(context);
    await WriteSseEvent(context, "progress", new TurnProgressEvent("started", "Dispatched turn to hosted agent"));

    AgentTurnResponse reply;
    try
    {
        var attachConversation = !string.IsNullOrWhiteSpace(boundConversationId);
        reply = await transport.SendStreamingAsync(
            envelope,
            boundConversationId,
            attachConversation,
            async progress => await WriteSseEvent(context, "progress", progress),
            context.RequestAborted);
    }
    catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
    {
        return;
    }
    catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException)
    {
        await WriteSseEvent(context, "failed", new { status = 502, title = "Hosted agent unreachable", detail = ex.Message });
        return;
    }

    if (reply.Status == "conflict")
    {
        await WriteSseEvent(context, "conflict", new
        {
            status = 409,
            title = "Stale session revision",
            detail = reply.Error ?? "The session advanced to a newer revision. Reload and try again.",
            currentRevision = reply.Revision,
            currentEtag = reply.Etag
        });
        return;
    }

    if (reply.Status != "ok" || reply.Patches is null || reply.Patches.Count == 0 || reply.UiSpec is null || string.IsNullOrEmpty(reply.UiSpec.Root))
    {
        await WriteSseEvent(context, "failed", new
        {
            status = 502,
            title = "Turn failed",
            detail = reply.Error ?? "The hosted agent could not complete this turn."
        });
        return;
    }

    try
    {
        _ = new PatchTree(uiCatalog, reply.UiSpec);
    }
    catch (InvalidUiStreamException ex)
    {
        await WriteSseEvent(context, "failed", new { status = 502, title = "Invalid UI snapshot", detail = ex.Message });
        return;
    }

    // Stream each committed, validated patch progressively so the browser builds the UI smoothly.
    for (var i = 0; i < reply.Patches.Count; i++)
    {
        using var patchDoc = JsonDocument.Parse(reply.Patches[i]);
        await WriteSseEvent(context, "patch", new
        {
            index = i,
            total = reply.Patches.Count,
            patch = patchDoc.RootElement.Clone()
        });
    }

    await WriteSseEvent(context, "committed", new
    {
        sessionId = reply.SessionId,
        baseRevision = reply.BaseRevision ?? request.ExpectedRevision,
        revision = reply.Revision,
        etag = reply.Etag,
        turnId = reply.TurnId,
        catalogVersion = reply.CatalogVersion,
        title = reply.Title,
        domain = reply.Domain,
        summary = reply.Summary,
        usage = reply.Usage,
        state = reply.State,
        uiSpec = reply.UiSpec,
        history = reply.History ?? []
    });
}).RequireRateLimiting("session-turns");

// Isolated read-only fixture endpoints for the Experiments tab (never required at startup).
app.MapGet("/api/fixtures/reviewed-plan", (LazyReviewedPlan fixture) =>
    fixture.TryGet() is { } plan
        ? Results.Ok(plan)
        : Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Fixture unavailable", detail: "The optional reviewed-plan fixture is not installed."));

app.MapGet("/api/fixtures/reviewed-plan/patches", async (HttpContext context, LazyReviewedPlan fixture) =>
{
    if (fixture.TryGet() is not { } plan)
    {
        await Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Fixture unavailable", detail: "The optional reviewed-plan fixture is not installed.").ExecuteAsync(context);
        return;
    }

    StartNdjson(context);
    foreach (var patch in plan.InitialPatches())
        await WriteLine(context, JsonSerializer.Serialize(patch, UiJson.Options));
});

app.MapGet("/api/fixtures/reviewed-plan/a2ui", async (HttpContext context, LazyReviewedPlan fixture) =>
{
    if (fixture.TryGet() is not { } plan)
    {
        await Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Fixture unavailable", detail: "The optional reviewed-plan fixture is not installed.").ExecuteAsync(context);
        return;
    }

    StartNdjson(context);
    foreach (var message in plan.A2uiReplay())
        await WriteLine(context, JsonSerializer.Serialize(message, UiJson.Options));
});

app.MapPost("/api/generate-ui", async (GenerateUiRequest request, HttpContext context,
    UiStream stream, ILogger<UiStream> logger) =>
{
    if (string.IsNullOrWhiteSpace(request.Prompt) || request.Prompt.Length > 4_000)
    {
        await Results.ValidationProblem(new Dictionary<string, string[]>
        {
            ["prompt"] = ["Enter a prompt of 1 to 4,000 characters."]
        }).ExecuteAsync(context);
        return;
    }

    StartNdjson(context);
    try
    {
        await foreach (var line in stream.GenerateAsync(request.Prompt.Trim(), context.RequestAborted))
            await WriteLine(context, line);
    }
    catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
    {
        logger.LogDebug("The user cancelled UI generation.");
    }
    catch (Exception exception) when (exception is InvalidUiStreamException or ClientResultException or HttpRequestException)
    {
        var reason = exception is InvalidUiStreamException
            ? exception.Message
            : "The AI provider could not complete this request.";
        logger.LogWarning("UI stream rejected: {Reason}", reason);
        if (context.Response.HasStarted)
        {
            context.Abort();
            return;
        }

        context.Response.Clear();
        await Results.Problem(statusCode: StatusCodes.Status502BadGateway,
            title: "UI generation failed", detail: reason).ExecuteAsync(context);
    }
});

app.MapPost("/api/ui-action", (UiActionRequest action, LazyReviewedPlan fixture, UiCatalog schemas) =>
{
    if (action.ActionId == "acknowledge")
    {
        if (action.Payload.ValueKind != JsonValueKind.Object)
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["payload"] = ["An action payload must be a JSON object."] });
        return Results.Ok(new { action.ActionId, status = "confirmed" });
    }

    return fixture.TryGet() is { } plan
        ? plan.HandleAction(action, schemas)
        : Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Fixture unavailable", detail: "The optional reviewed-plan fixture is not installed.");
});

app.MapA2uiBuilderEndpoints();

if (hasStaticUi)
{
    app.MapFallbackToFile("index.html");
}

app.Run();

string RequiredSetting(string key) =>
    builder.Configuration[key] is { } value && !string.IsNullOrWhiteSpace(value)
        ? value
        : throw new InvalidOperationException($"Set {key} when using OpenAI.");

static AgentTransportOptions ResolveAgentOptions(IConfiguration configuration)
{
    var projectEndpoint = configuration["FOUNDRY_PROJECT_ENDPOINT"]
        ?? configuration["Agent:ProjectEndpoint"]
        ?? "";
    var agentName = configuration["FOUNDRY_DECGENUI_AGENT_NAME"]
        ?? configuration["FOUNDRY_AGENT_NAME"]
        ?? configuration["Agent:AgentName"]
        ?? "decgenui-agent";
    var localEndpoint = configuration["Agent:LocalEndpoint"]
        ?? configuration["DECGENUI_LOCAL_AGENT_URL"]
        ?? "http://127.0.0.1:8088";
    var explicitMode = configuration["Agent:Mode"];
    var mode = !string.IsNullOrWhiteSpace(explicitMode)
        ? explicitMode
        : (!string.IsNullOrWhiteSpace(projectEndpoint) ? "Foundry" : "LocalContainer");

    if (string.Equals(mode, "Foundry", StringComparison.OrdinalIgnoreCase) && string.IsNullOrWhiteSpace(projectEndpoint))
        throw new InvalidOperationException("Set FOUNDRY_PROJECT_ENDPOINT (or Agent:ProjectEndpoint) when Agent:Mode is Foundry.");

    return new AgentTransportOptions
    {
        Mode = mode,
        LocalEndpoint = localEndpoint,
        ProjectEndpoint = projectEndpoint,
        AgentName = agentName
    };
}

static string ResolveBuilderAgentName(IConfiguration configuration, string legacyAgentName) =>
    configuration["A2UI_AGENT_NAME"] is { } name && !string.IsNullOrWhiteSpace(name) ? name.Trim() : legacyAgentName;

static TokenCredential CreateCredential(IConfiguration configuration)
{
    var credentialMode = configuration["AZURE_TOKEN_CREDENTIALS"];
    if (string.Equals(credentialMode, "ManagedIdentityCredential", StringComparison.OrdinalIgnoreCase))
    {
        var clientId = configuration["AZURE_CLIENT_ID"];
        var id = string.IsNullOrWhiteSpace(clientId)
            ? ManagedIdentityId.SystemAssigned
            : ManagedIdentityId.FromUserAssignedClientId(clientId.Trim());
        return new ManagedIdentityCredential(id);
    }

    return new DefaultAzureCredential();
}

static Dictionary<string, string[]> ValidateTurnRequest(SessionTurnRequest request)
{
    var errors = new Dictionary<string, string[]>();
    if (request.Kind is not ("prompt" or "action"))
        errors["kind"] = ["Kind must be 'prompt' or 'action'."];
    if (request.Kind == "prompt" && (string.IsNullOrWhiteSpace(request.Prompt) || request.Prompt.Length > 4_000))
        errors["prompt"] = ["Enter a prompt of 1 to 4,000 characters."];
    if (request.Kind == "action" && (string.IsNullOrWhiteSpace(request.ActionId) || request.ActionId.Length > 64))
        errors["actionId"] = ["Provide an actionId of 1 to 64 characters."];
    if (request.ExpectedRevision < 0)
        errors["expectedRevision"] = ["expectedRevision must be zero or positive."];
    if (!string.IsNullOrWhiteSpace(request.TurnId) && !SessionIdentifiers.IsValidTurnId(request.TurnId.Trim()))
        errors["turnId"] = ["turnId must be 4 to 64 ASCII letters, digits, '-' or '_'."];
    return errors;
}

static void StartNdjson(HttpContext context)
{
    context.Response.ContentType = "application/x-ndjson; charset=utf-8";
    context.Response.Headers.CacheControl = "no-store";
    context.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
}

static void StartSse(HttpContext context)
{
    context.Response.ContentType = "text/event-stream; charset=utf-8";
    context.Response.Headers.CacheControl = "no-store";
    context.Response.Headers["X-Accel-Buffering"] = "no";
    context.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
}

static async Task WriteSseEvent(HttpContext context, string eventName, object payload)
{
    var json = JsonSerializer.Serialize(payload, UiJson.Options);
    await context.Response.WriteAsync($"event: {eventName}\ndata: {json}\n\n", context.RequestAborted);
    await context.Response.Body.FlushAsync(context.RequestAborted);
}

static async Task WriteLine(HttpContext context, string line)
{
    await context.Response.WriteAsync(line + "\n", context.RequestAborted);
    await context.Response.Body.FlushAsync(context.RequestAborted);
}

internal sealed record GenerateUiRequest(string? Prompt);
internal sealed record UiActionRequest(string? ActionId, JsonElement Payload);
internal sealed record SessionTurnRequest(
    string? TurnId,
    string? Kind,
    string? Prompt,
    string? ActionId,
    JsonElement? Payload,
    int ExpectedRevision);

public partial class Program { }
