#pragma warning disable AAAS004
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Azure;
using Azure.AI.AgentServer.Core.Storage;
using Azure.Core;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab.Agent.A2ui;

/// <summary>Builder sessions in their own Foundry state store, apart from the legacy RFC 6902 sessions. Replace is conditional on the ETag.</summary>
public sealed class FoundryA2uiBuilderSessionStore : IA2uiBuilderSessionStore
{
    public const string DefaultStoreName = "decgenui/a2ui-builder-sessions";
    private const string DocumentField = "document";

    private readonly TokenCredential credential;
    private readonly string storeName;
    private readonly bool isHostedInFoundry;
    private readonly SemaphoreSlim initGate = new(1, 1);
    private FoundryStateStore? store;

    public FoundryA2uiBuilderSessionStore(TokenCredential credential, string? storeName = null, bool? isHostedInFoundry = null)
    {
        this.credential = credential;
        this.storeName = string.IsNullOrWhiteSpace(storeName) ? DefaultStoreName : storeName.Trim();
        this.isHostedInFoundry = isHostedInFoundry
            ?? !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("FOUNDRY_HOSTING_ENVIRONMENT"));
    }

    public async Task<A2uiBuilderStoreSnapshot?> GetAsync(string ownerId, string sessionId, CancellationToken cancellationToken)
    {
        var client = await GetStoreAsync(cancellationToken);
        var item = await client.GetItemAsync(ItemKey(ownerId, sessionId), cancellationToken: cancellationToken);
        if (item is null || !item.Value.TryGetValue(DocumentField, out var raw))
            return null;

        var document = raw.ToObjectFromJson<A2uiBuilderSessionDocument>(A2uiJson.Options);
        return document is null || !string.Equals(document.OwnerId, ownerId, StringComparison.Ordinal)
            ? null
            : new A2uiBuilderStoreSnapshot(document, item.Etag.ToString());
    }

    public async Task<A2uiBuilderStoreSnapshot> CreateAsync(A2uiBuilderSessionDocument document, CancellationToken cancellationToken)
    {
        var client = await GetStoreAsync(cancellationToken);
        try
        {
            var created = await client.CreateItemAsync(ItemKey(document.OwnerId, document.SessionId), ToItemValue(document), Tags, cancellationToken: cancellationToken);
            return new A2uiBuilderStoreSnapshot(document, created.Etag.ToString());
        }
        catch (FoundryStorageConflictException exception)
        {
            throw new SessionConflictException(document.Revision, null, exception.Message);
        }
    }

    public async Task<A2uiBuilderStoreSnapshot> ReplaceAsync(A2uiBuilderSessionDocument document, string expectedEtag, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(expectedEtag) || string.Equals(expectedEtag.Trim(), "*", StringComparison.Ordinal))
            throw new SessionConflictException(document.Revision, null, "A specific ETag is required for conditional updates.");

        var client = await GetStoreAsync(cancellationToken);
        try
        {
            // ifMatch alone enforces both existence and concurrency. Core 1.0.0 rejects it together with requireExists.
            var replaced = await client.SetItemAsync(
                ItemKey(document.OwnerId, document.SessionId), ToItemValue(document), Tags, ifMatch: new ETag(expectedEtag), cancellationToken: cancellationToken);
            return new A2uiBuilderStoreSnapshot(document, replaced.Etag.ToString());
        }
        catch (FoundryStoragePreconditionException exception)
        {
            throw new SessionConflictException(document.Revision, exception.CurrentETag == default ? null : exception.CurrentETag.ToString(),
                "ETag precondition failed during state commit.");
        }
        catch (FoundryStorageNotFoundException exception)
        {
            throw new SessionConflictException(0, null, exception.Message);
        }
    }

    private static readonly Dictionary<string, string> Tags = new(StringComparer.Ordinal) { ["kind"] = "a2ui-builder-session" };

    private async Task<FoundryStateStore> GetStoreAsync(CancellationToken cancellationToken)
    {
        if (store is not null)
            return store;

        await initGate.WaitAsync(cancellationToken);
        try
        {
            // Core 1.0.0 throws locally when userIsolation is true, so user isolation is on only when Foundry hosts the agent.
            return store ??= isHostedInFoundry
                ? await FoundryStateStore.GetOrCreateAsync(storeName, credential, userIsolation: true,
                    description: "Durable A2UI health model builder sessions for decgenui-lab.", cancellationToken: cancellationToken)
                : await FoundryStateStore.GetOrCreateAsync(storeName,
                    description: "Local durable A2UI health model builder sessions for decgenui-lab.", cancellationToken: cancellationToken);
        }
        finally
        {
            initGate.Release();
        }
    }

    private static string ItemKey(string ownerId, string sessionId) =>
        $"s/{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(ownerId)))[..24].ToLowerInvariant()}/{sessionId}";

    private static Dictionary<string, BinaryData> ToItemValue(A2uiBuilderSessionDocument document) =>
        new(StringComparer.Ordinal) { [DocumentField] = BinaryData.FromObjectAsJson(document, A2uiJson.Options) };
}
#pragma warning restore AAAS004
