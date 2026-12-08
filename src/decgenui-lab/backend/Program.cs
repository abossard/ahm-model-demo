using System.ClientModel;
using System.Text.Json;
using DecGenUiLab;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.AI;
using OpenAI;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 64 * 1024);
builder.Services.AddProblemDetails();
builder.Services.AddCors(options => options.AddDefaultPolicy(policy => policy
    .WithOrigins(builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [])
    .WithMethods("GET", "POST")
    .WithHeaders("Content-Type")));

var catalog = UiCatalog.Load(Path.Combine(AppContext.BaseDirectory, "component-catalog.json"));
var fixture = ReviewedPlan.Load(Path.Combine(AppContext.BaseDirectory, "Fixtures", "reviewed-plan.json"));
builder.Services.AddSingleton(catalog);
builder.Services.AddSingleton(fixture);
builder.Services.AddSingleton<IChatClient>(_ => builder.Configuration["Generator:Provider"] switch
{
    "Mock" => new FixtureChatClient(fixture, builder.Configuration.GetValue<int>("Generator:MockDelayMilliseconds")),
    "OpenAI" => new OpenAIClient(RequiredSetting("OpenAI:ApiKey"))
        .GetChatClient(RequiredSetting("OpenAI:Model")).AsIChatClient(),
    _ => throw new InvalidOperationException("Generator:Provider must be Mock or OpenAI.")
});
builder.Services.AddSingleton<UiStream>();

var app = builder.Build();
_ = app.Services.GetRequiredService<IChatClient>();
app.UseExceptionHandler();
app.UseCors();

app.MapGet("/healthz", () => Results.Ok(new { status = "ok" }));
app.MapGet("/api/fixtures/reviewed-plan", (ReviewedPlan plan) => Results.Ok(plan));
app.MapGet("/api/fixtures/reviewed-plan/patches", async (HttpContext context, ReviewedPlan plan) =>
{
    StartNdjson(context);
    foreach (var patch in plan.InitialPatches())
        await WriteLine(context, JsonSerializer.Serialize(patch, UiJson.Options));
});
app.MapGet("/api/fixtures/reviewed-plan/a2ui", async (HttpContext context, ReviewedPlan plan) =>
{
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

app.MapPost("/api/ui-action", (UiActionRequest action, ReviewedPlan plan, UiCatalog schemas) =>
    plan.HandleAction(action, schemas));

app.Run();

string RequiredSetting(string key) =>
    builder.Configuration[key] is { } value && !string.IsNullOrWhiteSpace(value)
        ? value
        : throw new InvalidOperationException($"Set {key} when using OpenAI.");

static void StartNdjson(HttpContext context)
{
    context.Response.ContentType = "application/x-ndjson; charset=utf-8";
    context.Response.Headers.CacheControl = "no-store";
    context.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
}

static async Task WriteLine(HttpContext context, string line)
{
    await context.Response.WriteAsync(line + "\n", context.RequestAborted);
    await context.Response.Body.FlushAsync(context.RequestAborted);
}

internal sealed record GenerateUiRequest(string? Prompt);
internal sealed record UiActionRequest(string? ActionId, JsonElement Payload);

public partial class Program { }
