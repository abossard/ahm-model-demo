using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using Azure.AI.AgentServer.Responses;
using Azure.AI.AgentServer.Responses.Models;
using DecGenUiLab.Core;

namespace DecGenUiLab.Agent;

public sealed class DecGenUiResponseHandler(TurnEngine engine, ILogger<DecGenUiResponseHandler> logger)
    : ResponseHandler
{
    public override async IAsyncEnumerable<ResponseStreamEvent> CreateAsync(
        CreateResponse request,
        ResponseContext context,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var stream = new ResponseEventStream(context, request);
        yield return stream.EmitCreated();
        yield return stream.EmitInProgress();

        var inputText = await context.GetInputTextAsync(cancellationToken: cancellationToken);
        var envelope = ParseEnvelope(inputText);

        if (envelope is null)
        {
            var errJson = JsonSerializer.Serialize(
                new AgentTurnResponse("failed", "", 0, Error: "Request input must be a valid JSON envelope."),
                UiJson.Options);
            foreach (var evt in stream.OutputItemMessage(errJson))
                yield return evt;
            yield return stream.EmitCompleted();
            yield break;
        }

        logger.LogInformation(
            "Handling op={Op} session={SessionId} expectedRevision={ExpectedRevision} stream={Stream}",
            envelope.Op,
            envelope.SessionId,
            envelope.ExpectedRevision,
            request.Stream);

        // Non-streaming requests (get_session, create_session, sync turns) return plain JSON AgentTurnResponse.
        if (request.Stream != true || envelope.Op != "turn")
        {
            var payload = await engine.ExecuteAsync(envelope, cancellationToken);
            var json = JsonSerializer.Serialize(payload, UiJson.Options);
            foreach (var evt in stream.OutputItemMessage(json))
                yield return evt;
            yield return stream.EmitCompleted();
            yield break;
        }

        // Streaming turn: push newline-delimited progress and final result frames over Responses SSE in real time.
        var channel = Channel.CreateUnbounded<string>(new UnboundedChannelOptions { SingleReader = true });
        var workTask = Task.Run(async () =>
        {
            try
            {
                var result = await engine.ExecuteAsync(
                    envelope,
                    cancellationToken,
                    async progress =>
                    {
                        var frame = JsonSerializer.Serialize(new { kind = "progress", progress }, UiJson.Options) + "\n";
                        await channel.Writer.WriteAsync(frame, cancellationToken);
                    });
                var finalFrame = JsonSerializer.Serialize(new { kind = "result", result }, UiJson.Options) + "\n";
                await channel.Writer.WriteAsync(finalFrame, cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                // Client disconnected.
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Streaming turn failed unexpectedly.");
                var err = new AgentTurnResponse("failed", envelope.SessionId, envelope.ExpectedRevision ?? 0, Error: ex.Message);
                var errFrame = JsonSerializer.Serialize(new { kind = "result", result = err }, UiJson.Options) + "\n";
                await channel.Writer.WriteAsync(errFrame, CancellationToken.None);
            }
            finally
            {
                channel.Writer.TryComplete();
            }
        }, cancellationToken);

        var message = stream.AddOutputItemMessage();
        yield return message.EmitAdded();
        var text = message.AddTextContent();
        yield return text.EmitAdded();

        var fullText = new StringBuilder();
        await foreach (var delta in channel.Reader.ReadAllAsync(cancellationToken))
        {
            fullText.Append(delta);
            yield return text.EmitDelta(delta);
        }

        await workTask;
        yield return text.EmitTextDone(fullText.ToString());
        yield return text.EmitDone();
        yield return message.EmitDone();
        yield return stream.EmitCompleted();
    }

    private static AgentRequestEnvelope? ParseEnvelope(string? inputText)
    {
        if (string.IsNullOrWhiteSpace(inputText))
            return null;

        try
        {
            return JsonSerializer.Deserialize<AgentRequestEnvelope>(inputText, UiJson.Options);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
