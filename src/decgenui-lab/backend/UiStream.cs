using System.Runtime.CompilerServices;
using System.Text;
using DecGenUiLab.Core;
using Microsoft.Extensions.AI;

namespace DecGenUiLab;

internal sealed class UiStream(UiCatalog catalog, IChatClient chat)
{
    public async IAsyncEnumerable<string> GenerateAsync(string prompt,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        ChatMessage[] messages = [new(ChatRole.System, catalog.SystemPrompt), new(ChatRole.User, prompt)];
        var tree = new PatchTree(catalog);
        var buffer = new StringBuilder();

        await foreach (var update in chat.GetStreamingResponseAsync(messages,
            new ChatOptions { MaxOutputTokens = 4_096 }, cancellationToken))
        {
            var text = update.Text;
            for (var start = 0; start < text.Length;)
            {
                var newline = text.IndexOf('\n', start);
                var end = newline < 0 ? text.Length : newline;
                if (end - start > PatchTree.MaxLineLength - buffer.Length)
                    throw new InvalidUiStreamException("A patch exceeded the maximum line length.");

                buffer.Append(text, start, end - start);
                if (newline < 0)
                    break;

                var line = buffer.ToString().Trim();
                buffer.Clear();
                if (line.Length > 0)
                    yield return tree.Accept(line);
                start = end + 1;
            }
        }

        var tail = buffer.ToString().Trim();
        if (tail.Length > 0)
            yield return tree.Accept(tail);

        tree.Complete();
    }
}
