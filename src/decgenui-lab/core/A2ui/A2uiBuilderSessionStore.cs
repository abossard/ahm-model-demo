using System.Globalization;
using System.Text.Json;

namespace DecGenUiLab.Core.A2ui;

public sealed record A2uiBuilderStoreSnapshot(A2uiBuilderSessionDocument Document, string Etag);

/// <summary>
/// Durable builder sessions with optimistic concurrency. A document is visible only to its owner.
/// ReplaceAsync commits only when the ETag still matches. Otherwise it throws SessionConflictException and writes nothing.
/// </summary>
public interface IA2uiBuilderSessionStore
{
    Task<A2uiBuilderStoreSnapshot?> GetAsync(string ownerId, string sessionId, CancellationToken cancellationToken);
    Task<A2uiBuilderStoreSnapshot> CreateAsync(A2uiBuilderSessionDocument document, CancellationToken cancellationToken);
    Task<A2uiBuilderStoreSnapshot> ReplaceAsync(A2uiBuilderSessionDocument document, string expectedEtag, CancellationToken cancellationToken);
}

/// <summary>Keeps each document as JSON, as a durable store does, so no caller shares mutable state with the store.</summary>
public sealed class InMemoryA2uiBuilderSessionStore : IA2uiBuilderSessionStore
{
    private sealed record Entry(string Json, long Version)
    {
        public string Etag => $"\"{Version.ToString(CultureInfo.InvariantCulture)}\"";
        public A2uiBuilderSessionDocument Read() => JsonSerializer.Deserialize<A2uiBuilderSessionDocument>(Json, A2uiJson.Options)!;
    }

    private readonly Dictionary<string, Entry> items = new(StringComparer.Ordinal);
    private readonly object gate = new();

    public Task<A2uiBuilderStoreSnapshot?> GetAsync(string ownerId, string sessionId, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (gate)
            return Task.FromResult(items.TryGetValue(KeyOf(ownerId, sessionId), out var entry)
                ? new A2uiBuilderStoreSnapshot(entry.Read(), entry.Etag)
                : null);
    }

    public Task<A2uiBuilderStoreSnapshot> CreateAsync(A2uiBuilderSessionDocument document, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var key = KeyOf(document.OwnerId, document.SessionId);
        lock (gate)
        {
            if (items.TryGetValue(key, out var existing))
                throw new SessionConflictException(existing.Read().Revision, existing.Etag, "Session already exists.");

            var created = new Entry(JsonSerializer.Serialize(document, A2uiJson.Options), 1);
            items[key] = created;
            return Task.FromResult(new A2uiBuilderStoreSnapshot(created.Read(), created.Etag));
        }
    }

    public Task<A2uiBuilderStoreSnapshot> ReplaceAsync(A2uiBuilderSessionDocument document, string expectedEtag, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var key = KeyOf(document.OwnerId, document.SessionId);
        lock (gate)
        {
            if (!items.TryGetValue(key, out var existing))
                throw new SessionConflictException(0, null, "Session does not exist.");

            if (!string.Equals(existing.Etag, expectedEtag, StringComparison.Ordinal))
                throw new SessionConflictException(existing.Read().Revision, existing.Etag,
                    $"ETag precondition failed: expected {expectedEtag}, current is {existing.Etag}.");

            var replaced = new Entry(JsonSerializer.Serialize(document, A2uiJson.Options), existing.Version + 1);
            items[key] = replaced;
            return Task.FromResult(new A2uiBuilderStoreSnapshot(replaced.Read(), replaced.Etag));
        }
    }

    private static string KeyOf(string ownerId, string sessionId) => $"{ownerId}\0{sessionId}";
}
