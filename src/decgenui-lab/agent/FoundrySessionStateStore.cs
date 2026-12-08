#pragma warning disable AAAS004
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Azure;
using Azure.AI.AgentServer.Core.Storage;
using Azure.Core;
using DecGenUiLab.Core;

namespace DecGenUiLab.Agent;

public sealed class FoundrySessionStateStore : ISessionStateStore
{
    public const string DefaultStoreName = "decgenui/sessions";
    private const string DocumentField = "document";

    private readonly TokenCredential credential;
    private readonly string storeName;
    private readonly bool isHostedInFoundry;
    private readonly SemaphoreSlim initGate = new(1, 1);
    private FoundryStateStore? store;

    public FoundrySessionStateStore(
        TokenCredential credential,
        string? storeName = null,
        bool? isHostedInFoundry = null)
    {
        this.credential = credential;
        this.storeName = string.IsNullOrWhiteSpace(storeName) ? DefaultStoreName : storeName.Trim();
        this.isHostedInFoundry = isHostedInFoundry
            ?? !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("FOUNDRY_HOSTING_ENVIRONMENT"));
    }

    public bool IsHostedInFoundry => isHostedInFoundry;

    public async Task<SessionStoreSnapshot?> GetAsync(
        string ownerId,
        string sessionId,
        CancellationToken cancellationToken)
    {
        var client = await GetStoreAsync(cancellationToken);
        var item = await client.GetItemAsync(ItemKey(ownerId, sessionId), cancellationToken: cancellationToken);
        if (item is null)
            return null;

        if (!item.Value.TryGetValue(DocumentField, out var raw))
            return null;

        var document = raw.ToObjectFromJson<SessionDocument>(UiJson.Options);
        if (document is null || !string.Equals(document.OwnerId, ownerId, StringComparison.Ordinal))
            return null;

        return new SessionStoreSnapshot(document, item.Etag.ToString());
    }

    public async Task<SessionStoreSnapshot> CreateAsync(
        SessionDocument document,
        CancellationToken cancellationToken)
    {
        var client = await GetStoreAsync(cancellationToken);
        var key = ItemKey(document.OwnerId, document.SessionId);
        var value = ToItemValue(document);
        var tags = ToTags(document);

        try
        {
            var created = await client.CreateItemAsync(key, value, tags, cancellationToken: cancellationToken);
            return new SessionStoreSnapshot(document, created.Etag.ToString());
        }
        catch (FoundryStorageConflictException ex)
        {
            throw new SessionConflictException(document.Revision, null, ex.Message);
        }
    }

    public async Task<SessionStoreSnapshot> ReplaceAsync(
        SessionDocument document,
        string expectedEtag,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(expectedEtag) || string.Equals(expectedEtag.Trim(), "*", StringComparison.Ordinal))
            throw new SessionConflictException(document.Revision, null, "A specific ETag is required for conditional updates.");

        var client = await GetStoreAsync(cancellationToken);
        var key = ItemKey(document.OwnerId, document.SessionId);
        var value = ToItemValue(document);
        var tags = ToTags(document);

        try
        {
            // Azure.AI.AgentServer.Core 1.0.0 rejects combining ifMatch with requireExists; ifMatch alone enforces existence and concurrency.
            var replaced = await client.SetItemAsync(
                key,
                value,
                tags,
                ifMatch: new ETag(expectedEtag),
                cancellationToken: cancellationToken);
            return new SessionStoreSnapshot(document, replaced.Etag.ToString());
        }
        catch (FoundryStoragePreconditionException ex)
        {
            var currentEtag = ex.CurrentETag == default ? null : ex.CurrentETag.ToString();
            throw new SessionConflictException(
                document.Revision,
                currentEtag,
                "ETag precondition failed during state commit.");
        }
        catch (FoundryStorageNotFoundException ex)
        {
            throw new SessionConflictException(0, null, ex.Message);
        }
    }

    private async Task<FoundryStateStore> GetStoreAsync(CancellationToken cancellationToken)
    {
        if (store is not null)
            return store;

        await initGate.WaitAsync(cancellationToken);
        try
        {
            if (store is not null)
                return store;

            // Core 1.0.0 throws locally when userIsolation is true, so enable userIsolation only on Foundry hosting.
            store = isHostedInFoundry
                ? await FoundryStateStore.GetOrCreateAsync(
                    storeName,
                    credential,
                    userIsolation: true,
                    description: "Durable canonical session state for decgenui-lab.",
                    cancellationToken: cancellationToken)
                : await FoundryStateStore.GetOrCreateAsync(
                    storeName,
                    description: "Local durable canonical session state for decgenui-lab.",
                    cancellationToken: cancellationToken);
            return store;
        }
        finally
        {
            initGate.Release();
        }
    }

    private static string ItemKey(string ownerId, string sessionId)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(ownerId)))[..24].ToLowerInvariant();
        return $"s/{hash}/{sessionId}";
    }

    private static Dictionary<string, BinaryData> ToItemValue(SessionDocument document) =>
        new(StringComparer.Ordinal)
        {
            [DocumentField] = BinaryData.FromObjectAsJson(document, UiJson.Options)
        };

    private static Dictionary<string, string> ToTags(SessionDocument document) =>
        new(StringComparer.Ordinal)
        {
            ["kind"] = "session",
            ["domain"] = SanitizeTagValue(document.Domain)
        };

    private static string SanitizeTagValue(string value)
    {
        var clean = string.IsNullOrWhiteSpace(value) ? "general" : value.Trim();
        return clean.Length <= 64 ? clean : clean[..64];
    }
}
#pragma warning restore AAAS004
