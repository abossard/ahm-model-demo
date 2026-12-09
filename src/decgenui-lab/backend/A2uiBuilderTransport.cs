using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab;

/// <summary>
/// The BFF side of the builder route. It sends builder envelopes to the agent that hosts A2UIBuilderAgent:
/// the dedicated A2UI_AGENT_NAME agent when one is configured, else the legacy agent, which runs the same image.
/// The conversation binding stays here on the server and never reaches the browser.
/// </summary>
public sealed class A2uiBuilderTransport(IAgentTransport inner, string agentName)
{
    public const string ServiceKey = "a2ui-builder";

    public string AgentName => agentName;

    public string Mode => inner.Mode;

    public Task<string?> CreateConversationAsync(CancellationToken cancellationToken) => inner.CreateConversationAsync(cancellationToken);

    public async Task<A2uiBuilderResponse> SendAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        CancellationToken cancellationToken) =>
        Unwrap(envelope, await inner.SendAsync(Route(envelope), conversationId, attachConversation, cancellationToken));

    public async Task<A2uiBuilderResponse> SendStreamingAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        Func<TurnProgressEvent, ValueTask> onProgress,
        CancellationToken cancellationToken) =>
        Unwrap(envelope, await inner.SendStreamingAsync(Route(envelope), conversationId, attachConversation, onProgress, cancellationToken));

    private static AgentRequestEnvelope Route(AgentRequestEnvelope envelope) => envelope with { AgentRoute = A2uiBuilderRoute.Name };

    private static A2uiBuilderResponse Unwrap(AgentRequestEnvelope envelope, AgentTurnResponse reply) =>
        reply.Builder
        ?? new A2uiBuilderResponse(
            reply.Status == "ok" ? "failed" : reply.Status,
            envelope.SessionId,
            reply.Revision,
            reply.Etag,
            Error: reply.Error ?? "The hosted agent answered without a builder payload.");
}
