using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core;

public sealed class InMemorySessionStateStore : ISessionStateStore
{
    private sealed class Entry
    {
        public required SessionDocument Document { get; set; }
        public required long Version { get; set; }
        public string Etag => $"\"{Version.ToString(CultureInfo.InvariantCulture)}\"";
    }

    private readonly ConcurrentDictionary<string, Entry> items = new(StringComparer.Ordinal);
    private readonly object gate = new();

    public Task<SessionStoreSnapshot?> GetAsync(string ownerId, string sessionId, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (gate)
        {
            if (!items.TryGetValue(KeyOf(ownerId, sessionId), out var entry))
                return Task.FromResult<SessionStoreSnapshot?>(null);

            return Task.FromResult<SessionStoreSnapshot?>(new SessionStoreSnapshot(Clone(entry.Document), entry.Etag));
        }
    }

    public Task<SessionStoreSnapshot> CreateAsync(SessionDocument document, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var key = KeyOf(document.OwnerId, document.SessionId);
        lock (gate)
        {
            if (items.TryGetValue(key, out var existing))
                throw new SessionConflictException(existing.Document.Revision, existing.Etag, "Session already exists.");

            var created = new Entry { Document = Clone(document), Version = 1 };
            items[key] = created;
            return Task.FromResult(new SessionStoreSnapshot(Clone(created.Document), created.Etag));
        }
    }

    public Task<SessionStoreSnapshot> ReplaceAsync(
        SessionDocument document,
        string expectedEtag,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var key = KeyOf(document.OwnerId, document.SessionId);
        lock (gate)
        {
            if (!items.TryGetValue(key, out var existing))
                throw new SessionConflictException(0, null, "Session does not exist.");

            if (!string.Equals(existing.Etag, expectedEtag, StringComparison.Ordinal))
                throw new SessionConflictException(
                    existing.Document.Revision,
                    existing.Etag,
                    $"ETag precondition failed: expected {expectedEtag}, current is {existing.Etag}.");

            existing.Document = Clone(document);
            existing.Version++;
            return Task.FromResult(new SessionStoreSnapshot(Clone(existing.Document), existing.Etag));
        }
    }

    private static string KeyOf(string ownerId, string sessionId) => $"{ownerId}\0{sessionId}";

    private static SessionDocument Clone(SessionDocument document) => document with
    {
        LastTurnPatches = document.LastTurnPatches.ToArray(),
        State = (JsonObject)document.State.DeepClone(),
        UiSpec = new UiSpec(
            document.UiSpec.Root,
            document.UiSpec.Elements.ToDictionary(pair => pair.Key, pair => pair.Value.Clone(), StringComparer.Ordinal)),
        History = document.History.ToArray(),
        TurnReceipts = (document.TurnReceipts ?? []).ToArray()
    };
}
