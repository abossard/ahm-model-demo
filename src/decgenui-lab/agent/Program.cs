using Azure.AI.AgentServer.Responses;
using Azure.Core;
using Azure.Identity;
using DecGenUiLab.Agent;
using DecGenUiLab.Core;

ResponsesServer.Run<DecGenUiResponseHandler>(args, configure: builder =>
{
    var projectEndpoint = RequiredEnv("FOUNDRY_PROJECT_ENDPOINT");
    var modelDeployment = Environment.GetEnvironmentVariable("AZURE_AI_MODEL_DEPLOYMENT_NAME");
    if (string.IsNullOrWhiteSpace(modelDeployment))
        modelDeployment = "gpt-54-mini";

    var credential = CreateCredential();
    var catalog = UiCatalog.Load(Path.Combine(AppContext.BaseDirectory, "component-catalog.json"));

    builder.Services.AddSingleton<TokenCredential>(credential);
    builder.Services.AddSingleton(catalog);
    builder.Services.AddSingleton<ISessionStateStore>(sp =>
        new FoundrySessionStateStore(
            sp.GetRequiredService<TokenCredential>(),
            Environment.GetEnvironmentVariable("DECGENUI_STATE_STORE_NAME")));

    builder.Services.AddHttpClient("FoundryModel", client =>
    {
        client.Timeout = TimeSpan.FromSeconds(120);
    });

    builder.Services.AddSingleton<IModelTurnGenerator>(sp =>
        new FoundryModelTurnGenerator(
            sp.GetRequiredService<IHttpClientFactory>().CreateClient("FoundryModel"),
            sp.GetRequiredService<TokenCredential>(),
            projectEndpoint,
            modelDeployment,
            sp.GetRequiredService<UiCatalog>(),
            sp.GetRequiredService<ILogger<FoundryModelTurnGenerator>>()));

    builder.Services.AddSingleton<TurnEngine>();
});

static TokenCredential CreateCredential()
{
    var mode = Environment.GetEnvironmentVariable("AZURE_TOKEN_CREDENTIALS");
    if (string.Equals(mode, "ManagedIdentityCredential", StringComparison.OrdinalIgnoreCase))
    {
        var clientId = Environment.GetEnvironmentVariable("AZURE_CLIENT_ID");
        var id = string.IsNullOrWhiteSpace(clientId)
            ? ManagedIdentityId.SystemAssigned
            : ManagedIdentityId.FromUserAssignedClientId(clientId.Trim());
        return new ManagedIdentityCredential(id);
    }

    return new DefaultAzureCredential();
}

static string RequiredEnv(string name)
{
    var value = Environment.GetEnvironmentVariable(name);
    if (string.IsNullOrWhiteSpace(value))
        throw new InvalidOperationException($"Environment variable {name} is required.");
    return value.Trim();
}
