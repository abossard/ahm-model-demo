using System.Text.Json;
using System.Text.Json.Nodes;
using DecGenUiLab.Core.A2ui;
using Xunit;

namespace DecGenUiLab.Backend.Tests;

public sealed class A2uiProtocolValidatorTests
{
    private const string Catalog = "https://decgenui-lab.local/a2ui/catalogs/health-builder/catalog.json";

    private static string Create(string extra = "") =>
        $$$"""{"version":"1.0","createSurface":{"surfaceId":"builder","catalogId":"{{{Catalog}}}"{{{extra}}}}}""";

    private static string Components(string components, string surfaceId = "builder") =>
        $$$"""{"version":"1.0","updateComponents":{"surfaceId":"{{{surfaceId}}}","components":[{{{components}}}]}}""";

    private static string Data(string path, string value, string surfaceId = "builder") =>
        path.Length == 0
            ? $$$"""{"version":"1.0","updateDataModel":{"surfaceId":"{{{surfaceId}}}","value":{{{value}}}}}"""
            : $$$"""{"version":"1.0","updateDataModel":{"surfaceId":"{{{surfaceId}}}","path":"{{{path}}}","value":{{{value}}}}}""";

    private const string Root = """{"id":"root","component":"Column","children":["title","preview"]}""";
    private const string Title = """{"id":"title","component":"Text","text":"Health model"}""";
    private const string Preview = """{"id":"preview","component":"HealthModelPreview","model":{"@path":"/model"}}""";
    private static readonly string Tree = $"{Root},{Title},{Preview}";

    private static List<JsonElement> Parse(params string[] json) => [.. json.Select(text => JsonDocument.Parse(text).RootElement.Clone())];

    private static CommittedSurface Existing()
    {
        var roots = new JsonObject { ["model"] = new JsonObject(), ["stage"] = "resources" };
        var (surface, errors) = A2uiSurfaceReducer.Apply(null, Parse(Create(), Components(Tree)), roots);
        Assert.Empty(errors);
        return surface!;
    }

    public static IEnumerable<object[]> AcceptedBatches() =>
    [
        ["create then components", false, new[] { Create(), Components(Tree) }],
        ["create with inline components and draft", false, new[] { Create($$$""","components":[{{{Tree}}}],"dataModel":{"draft":{"name":"Contoso"}}""") }],
        ["layout and form controls", false, new[]
        {
            Create(),
            Components("""
                {"id":"root","component":"Card","child":"form"},
                {"id":"form","component":"Column","children":["name","go"]},
                {"id":"name","component":"TextField","label":"Name","value":{"@path":"/draft/name"}},
                {"id":"go","component":"Button","child":"label","action":{"event":{"name":"go","context":{"name":{"@path":"/draft/name"}}}}},
                {"id":"label","component":"Text","text":"Go"}
                """)
        }],
        ["tabs and modal references", false, new[]
        {
            Create(),
            Components("""
                {"id":"root","component":"Tabs","tabs":[{"title":"One","child":"one"},{"title":"Two","child":"modal"}]},
                {"id":"one","component":"Text","text":"One"},
                {"id":"modal","component":"Modal","trigger":"open","content":"body"},
                {"id":"open","component":"Text","text":"Open"},
                {"id":"body","component":"Text","text":"Body"}
                """)
        }],
        ["checks reading a server root on an input control", false, new[]
        {
            Create(),
            Components("""
                {"id":"root","component":"Column","children":["name"]},
                {"id":"name","component":"TextField","label":"Name","value":{"@path":"/draft/name"},
                 "@checks":[{"condition":{"@call":"required","args":{"value":{"@path":"/stage"}}},"message":"Required."}]}
                """)
        }],
        ["function call reading a server root as the value of an input control", false, new[]
        {
            Create(),
            Components("""
                {"id":"root","component":"Column","children":["score"]},
                {"id":"score","component":"TextField","label":"Score","value":{"@call":"formatNumber","args":{"value":{"@path":"/readiness/score"}}}}
                """)
        }],
        ["function call reading a server root in another property of an input control", false, new[]
        {
            Create(),
            Components("""
                {"id":"root","component":"Column","children":["score"]},
                {"id":"score","component":"TextField","label":"Score","value":{"@path":"/draft/score"},
                 "placeholder":{"@call":"formatNumber","args":{"value":{"@path":"/readiness/score"}}}}
                """)
        }],
        ["surface id of 128 characters", false, new[]
        {
            Create().Replace("\"surfaceId\":\"builder\"", $"\"surfaceId\":\"{new string('s', 128)}\""),
            Components(Tree, new string('s', 128))
        }],
        ["root dropped a child that the batch does not send again", true, new[]
        {
            Components("""{"id":"root","component":"Column","children":["title"]}""")
        }],
        ["data update below /draft", true, new[] { Data("/draft/name", "\"Contoso\"") }],
        ["data update below /ui with escaped key", true, new[] { Data("/ui/a~1b~0c", "1") }],
        ["data update of the /draft root with an object", true, new[] { Data("/draft", """{"name":"x"}""") }],
        ["null value removes a key", true, new[] { Data("/draft/name", "null") }],
        ["components update on an existing surface", true, new[] { Components("""{"id":"title","component":"Text","text":"Changed"}""") }],
        ["delete the surface", true, new[] { """{"version":"1.0","deleteSurface":{"surfaceId":"builder"}}""" }],
        ["delete then create again", true, new[] { """{"version":"1.0","deleteSurface":{"surfaceId":"builder"}}""", Create($$$""","components":[{{{Tree}}}]""") }],
    ];

    [Theory]
    [MemberData(nameof(AcceptedBatches))]
    public void AcceptsValidBatches(string name, bool onExistingSurface, string[] messages)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(Parse(messages), onExistingSurface ? Existing() : null);
        Assert.True(errors.Count == 0, $"{name}: {string.Join("; ", errors.Select(error => $"{error.Path} {error.Message}"))}");
    }

    public static IEnumerable<object[]> RejectedBatches() =>
    [
        ["wrong version", false, new[] { Create().Replace("\"1.0\"", "\"0.8\"") }, "A2UI_VALIDATION", "/messages/0/version"],
        ["unknown catalog", false, new[] { Create().Replace(Catalog, "https://example.test/other.json") }, "CATALOG_VALIDATION", "/messages/0/createSurface/catalogId"],
        ["missing catalog", false, new[] { """{"version":"1.0","createSurface":{"surfaceId":"builder"}}""" }, "CATALOG_VALIDATION", "/messages/0/createSurface/catalogId"],
        ["unknown component", false, new[] { Create(), Components($"{Root},{Title},{{\"id\":\"preview\",\"component\":\"Gauge\"}}") }, "CATALOG_VALIDATION", "/messages/1/updateComponents/components/2/component"],
        ["reserved Surface component", false, new[] { Create(), Components("""{"id":"root","component":"Surface","child":"root"}""") }, "CATALOG_VALIDATION", "/messages/1/updateComponents/components/0/component"],
        ["unknown component property", false, new[] { Create(), Components("""{"id":"root","component":"Text","txt":"x"}""") }, "A2UI_VALIDATION", "/messages/1/updateComponents/components/0"],
        ["missing component property", false, new[] { Create(), Components("""{"id":"root","component":"Text"}""") }, "A2UI_VALIDATION", "/messages/1/updateComponents/components/0"],
        ["missing root", false, new[] { Create(), Components(Title) }, "GRAPH_INVALID", "/components"],
        ["duplicate id", false, new[] { Create(), Components($"{Tree},{Title}") }, "GRAPH_INVALID", "/messages/1/updateComponents/components/3/id"],
        ["dangling child", false, new[] { Create(), Components($"{Root},{Title}") }, "GRAPH_INVALID", "/components/root/children/1"],
        ["cycle", false, new[] { Create(), Components("""
            {"id":"root","component":"Text","text":"x"},
            {"id":"a","component":"Column","children":["b"]},
            {"id":"b","component":"Column","children":["a"]}
            """) }, "GRAPH_INVALID", "/components/a"],
        ["more than one parent", false, new[] { Create(), Components("""
            {"id":"root","component":"Column","children":["a","b"]},
            {"id":"a","component":"Column","children":["leaf"]},
            {"id":"b","component":"Column","children":["leaf"]},
            {"id":"leaf","component":"Text","text":"x"}
            """) }, "GRAPH_INVALID", "/components/b/children/0"],
        ["root as a child", false, new[] { Create(), Components("""
            {"id":"root","component":"Column","children":["a"]},
            {"id":"a","component":"Card","child":"root"}
            """) }, "GRAPH_INVALID", "/components/a/child"],
        ["invalid pointer escape in a binding", false, new[] { Create(), Components("""{"id":"root","component":"Text","text":{"@path":"/draft/a~2b"}}""") }, "GRAPH_INVALID", "/components/root/text/@path"],
        ["input bound to a server root", false, new[] { Create(), Components("""{"id":"root","component":"TextField","label":"Name","value":{"@path":"/model/name"}}""") }, "RESERVED_DATA_PATH", "/components/root/value/@path"],
        ["invalid pointer escape in an update path", true, new[] { Data("/draft/a~2b", "1") }, "A2UI_VALIDATION", "/messages/0/updateDataModel/path"],
        ["write to a server root by path", true, new[] { Data("/model", "{}") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["write below a server root by path", true, new[] { Data("/diff/changes/0", "1") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["write to an unknown root", true, new[] { Data("/scratch/x", "1") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["update without a path", true, new[] { Data("", """{"draft":{"name":"x"},"ui":{}}""") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["update with an empty path", true, new[] { """{"version":"1.0","updateDataModel":{"surfaceId":"builder","path":"","value":{"draft":{}}}}""" }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["update at the root pointer", true, new[] { Data("/", """{"draft":{}}""") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["update without a path with a server root", true, new[] { Data("", """{"draft":{},"model":{}}""") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["update without a path that is not an object", true, new[] { Data("", "[]") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["update of a root with a string", true, new[] { Data("/draft", "\"x\"") }, "A2UI_VALIDATION", "/messages/0/updateDataModel/value"],
        ["write below a prototype key by path", true, new[] { Data("/draft/__proto__/x", "1") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["write to a constructor key by path", true, new[] { Data("/ui/constructor", "1") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["write to a nested prototype key by path", true, new[] { Data("/draft/a/prototype", "1") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["prototype key in an update value", true, new[] { Data("/draft/a", """{"b":{"__proto__":{"x":1}}}""") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/value/b/__proto__"],
        ["constructor key in an update value array", true, new[] { Data("/draft/a", """[{"constructor":1}]""") }, "RESERVED_DATA_PATH", "/messages/0/updateDataModel/value/0/constructor"],
        ["prototype key in the inline create model", false, new[] { Create(""","dataModel":{"draft":{"a":{"prototype":1}}}""") }, "RESERVED_DATA_PATH", "/messages/0/createSurface/dataModel/draft/a/prototype"],
        ["duplicate keys in the inline create model", false, new[] { Create(""","dataModel":{"draft":{"a":1,"a":2}}""") }, "A2UI_VALIDATION", "/messages/0/createSurface/dataModel/draft/a"],
        ["duplicate keys in an update value", true, new[] { Data("/draft/x", """{"a":1,"a":2}""") }, "A2UI_VALIDATION", "/messages/0/updateDataModel/value/a"],
        ["duplicate keys in a component", false, new[] { Create(), Components("""{"id":"root","component":"Text","text":"x","text":"y"}""") }, "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/text"],
        ["empty component id", false, new[] { Create(), Components("""{"id":"","component":"Text","text":"x"}""") }, "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/id"],
        ["empty surface id", false, new[] { Create().Replace("\"surfaceId\":\"builder\"", "\"surfaceId\":\"\"") }, "A2UI_VALIDATION", "/messages/0/createSurface/surfaceId"],
        ["surface id of 129 characters", false, new[] { Create().Replace("\"surfaceId\":\"builder\"", $"\"surfaceId\":\"{new string('s', 129)}\"") }, "A2UI_VALIDATION", "/messages/0/createSurface/surfaceId"],
        ["checks on a component that has none", false, new[] { Create(), Components("""{"id":"root","component":"Text","text":"x","@checks":[]}""") }, "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/@checks"],
        ["undeclared property on a checkable component", false, new[] { Create(), Components("""{"id":"root","component":"TextField","label":"Name","value":"x","@bogus":1}""") }, "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/@bogus"],
        ["orphan in a new surface", false, new[] { Create(), Components($"{Tree},{{\"id\":\"orphan\",\"component\":\"Text\",\"text\":\"x\"}}") }, "GRAPH_INVALID", "/components/orphan"],
        ["orphan sent to an existing surface", true, new[] { Components("""{"id":"orphan","component":"Text","text":"x"}""") }, "GRAPH_INVALID", "/components/orphan"],
        ["child sent again after its parent dropped it", true, new[] { Components("""
            {"id":"root","component":"Column","children":["title"]},
            {"id":"preview","component":"HealthModelPreview","model":{"@path":"/model"}}
            """) }, "GRAPH_INVALID", "/components/preview"],
        ["subtree of orphans", false, new[] { Create(), Components($"{Tree},{{\"id\":\"a\",\"component\":\"Card\",\"child\":\"b\"}},{{\"id\":\"b\",\"component\":\"Text\",\"text\":\"x\"}}") }, "GRAPH_INVALID", "/components/b"],
        ["inline create model with a server root", false, new[] { Create(""","dataModel":{"model":{"entities":[]}}""") }, "RESERVED_DATA_PATH", "/messages/0/createSurface/dataModel/model"],
        ["update before create", false, new[] { Components(Tree) }, "A2UI_VALIDATION", "/messages/0/updateComponents/surfaceId"],
        ["update of another surface", true, new[] { Components(Tree, "other") }, "A2UI_VALIDATION", "/messages/0/updateComponents/surfaceId"],
        ["create over an existing surface", true, new[] { Create() }, "A2UI_VALIDATION", "/messages/0/createSurface/surfaceId"],
        ["two kinds in one message", false, new[] { """{"version":"1.0","deleteSurface":{"surfaceId":"a"},"updateDataModel":{"surfaceId":"a","value":1}}""" }, "A2UI_VALIDATION", "/messages/0"],
        ["renderer function call", false, new[] { Create(), """{"version":"1.0","agentFunctionResponse":{"functionCallId":"c1","call":"x","value":1}}""" }, "A2UI_VALIDATION", "/messages/1"],
    ];

    [Theory]
    [MemberData(nameof(RejectedBatches))]
    public void RejectsInvalidBatchesWithAPathAndARepairHint(string name, bool onExistingSurface, string[] messages, string code, string path)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(Parse(messages), onExistingSurface ? Existing() : null);
        Assert.True(errors.Any(error => error.Code == code && error.Path.StartsWith(path, StringComparison.Ordinal)),
            $"{name}: expected {code} at {path}, got {string.Join("; ", errors.Select(error => $"{error.Code} {error.Path} {error.Message}"))}");
        Assert.All(errors, error =>
        {
            Assert.StartsWith("/", error.Path);
            Assert.NotEmpty(error.Message);
            Assert.True(error.Repairable);
        });
    }

    private static readonly string[] InputControls = ["TextField", "CheckBox", "ChoicePicker", "Slider"];

    private static string Control(string component, string value) => component switch
    {
        "TextField" => $$"""{"id":"field","component":"TextField","label":"Name","value":{{value}}}""",
        "CheckBox" => $$"""{"id":"field","component":"CheckBox","label":"On","value":{{value}}}""",
        "ChoicePicker" => $$"""{"id":"field","component":"ChoicePicker","options":[{"label":"A","value":"a"}],"value":{{value}}}""",
        _ => $$"""{"id":"field","component":"Slider","max":10,"value":{{value}}}"""
    };

    private const string Form = """{"id":"root","component":"Column","children":["field"]}""";
    private const string NestedTemplates = """{"id":"root","component":"List","children":{"componentId":"row","path":"%OUTER%"}},{"id":"row","component":"List","children":{"componentId":"field","path":"items"}}""";

    private static string Over(string path) => $$$"""{"id":"root","component":"List","children":{"componentId":"field","path":"{{{path}}}"}}""";

    public static IEnumerable<object[]> InputBindings() =>
        from control in InputControls
        from row in new (string Name, string Layout, string Binding, bool Accepted)[]
        {
            ("absolute below /draft", Form, "/draft/name", true),
            ("absolute below /ui", Form, "/ui/selectedTab", true),
            ("absolute below /draft with an escaped key", Form, "/draft/a~1b", true),
            ("absolute below /draft inside a template", Over("/draft/items"), "/draft/name", true),
            ("relative inside a template over /draft", Over("/draft/items"), "name", true),
            ("relative inside a template over /ui", Over("/ui/rows"), "name", true),
            ("relative inside nested templates over /draft", NestedTemplates.Replace("%OUTER%", "/draft/groups"), "name", true),
            ("relative outside every template", Form, "name", false),
            ("relative with a segment path outside every template", Form, "draft/name", false),
            ("the /draft root", Form, "/draft", false),
            ("the /ui root", Form, "/ui", false),
            ("the root pointer", Form, "/", false),
            ("a server root", Form, "/model/name", false),
            ("an unknown root", Form, "/scratch/name", false),
            ("relative inside a template over a server root", Over("/model/entities"), "name", false),
            ("relative inside a template over the /draft root", Over("/draft"), "name", false),
            ("relative inside a template over a relative path", Over("items"), "name", false),
            ("relative inside nested templates over a server root", NestedTemplates.Replace("%OUTER%", "/diff/changes"), "name", false),
            ("a prototype key below /draft", Form, "/draft/__proto__", false),
            ("a constructor key in a relative path", Over("/draft/items"), "constructor", false)
        }
        select new object[] { control, row.Name, row.Layout, row.Binding, row.Accepted };

    [Theory]
    [MemberData(nameof(InputBindings))]
    public void InputControlsWriteOnlyStrictlyBelowDraftOrUi(string control, string name, string layout, string binding, bool accepted)
    {
        var batch = Parse(Create(), Components($"{layout},{Control(control, $"{{\"@path\":\"{binding}\"}}")}"));
        var errors = A2uiProtocolValidator.ValidateAgentMessages(batch, null);
        if (accepted)
            Assert.True(errors.Count == 0, $"{control} {name}: {string.Join("; ", errors.Select(error => $"{error.Code} {error.Path} {error.Message}"))}");
        else
            Assert.True(errors.Any(error => error.Code == "RESERVED_DATA_PATH" && error.Path == "/components/field/value/@path"),
                $"{control} {name}: {string.Join("; ", errors.Select(error => $"{error.Code} {error.Path} {error.Message}"))}");
    }

    [Theory]
    [InlineData("TextField", """{"id":"field","component":"TextField","label":"Name","value":"x","@checks":[{"condition":{"@call":"required","args":{"value":{"@path":"/draft/name"}}},"message":"Required."}]}""")]
    [InlineData("CheckBox", """{"id":"field","component":"CheckBox","label":"On","value":true,"@checks":[{"condition":{"@path":"/draft/on"}}]}""")]
    [InlineData("ChoicePicker", """{"id":"field","component":"ChoicePicker","options":[{"label":"A","value":"a"}],"value":["a"],"@checks":[{"condition":{"@call":"required","args":{"value":{"@path":"/draft/pick"}}}}]}""")]
    [InlineData("Slider", """{"id":"field","component":"Slider","max":10,"value":1,"@checks":[{"condition":{"@call":"not","args":{"value":{"@path":"/draft/off"}}}}]}""")]
    [InlineData("Button", """{"id":"field","component":"Button","child":"label","action":{"event":{"name":"go"}},"@checks":[{"condition":{"@path":"/draft/ready"},"message":"Not ready."}]},{"id":"label","component":"Text","text":"Go"}""")]
    public void AcceptsChecksOnEveryCheckableComponent(string component, string json)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(Parse(Create(), Components($"{Form},{json}")), null);
        Assert.True(errors.Count == 0, $"{component}: {string.Join("; ", errors.Select(error => $"{error.Code} {error.Path} {error.Message}"))}");
    }

    public static IEnumerable<object[]> DetachedChildren() =>
    [
        ["root drops one child", """{"id":"root","component":"Column","children":["title"]}""", new[] { "root", "title" }],
        ["root drops every child", """{"id":"root","component":"Column","children":[]}""", new[] { "root" }],
        ["root swaps its children", """{"id":"root","component":"Column","children":["preview"]}""", new[] { "root", "preview" }],
        ["root becomes a leaf", """{"id":"root","component":"Text","text":"x"}""", new[] { "root" }],
        ["root wraps one child in a card that the batch adds", """{"id":"root","component":"Card","child":"wrapper"},{"id":"wrapper","component":"Card","child":"title"}""", new[] { "root", "wrapper", "title" }],
    ];

    [Theory]
    [MemberData(nameof(DetachedChildren))]
    public void PrunesComponentsThatLoseTheirParent(string name, string components, string[] remaining)
    {
        var (next, errors) = A2uiSurfaceReducer.Apply(Existing(), Parse(Components(components)), new JsonObject());
        Assert.True(errors.Count == 0, $"{name}: {string.Join("; ", errors.Select(error => $"{error.Path} {error.Message}"))}");
        Assert.Equal(remaining.Order(StringComparer.Ordinal), next!.Components.Select(component => component["id"]!.GetValue<string>()).Order(StringComparer.Ordinal));
        Assert.Equal(remaining.Length, next.Messages[0]["createSurface"]!["components"]!.AsArray().Count);
    }

    [Fact]
    public void PrunedComponentsStayPrunedWhenTheirIdsAreUsedAgain()
    {
        var (pruned, errors) = A2uiSurfaceReducer.Apply(Existing(), Parse(Components("""{"id":"root","component":"Column","children":["title"]}""")), new JsonObject());
        Assert.Empty(errors);

        var (next, again) = A2uiSurfaceReducer.Apply(pruned, Parse(Components("""{"id":"root","component":"Column","children":["title","preview"]}""")), new JsonObject());
        Assert.Equal("The reference 'preview' names no component.", Assert.Single(again).Message);
        Assert.Same(pruned, next);
    }

    [Fact]
    public void NamesTheAllowedPropertiesOfAComponentAndNothingElse()
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(
            Parse(Create(), Components("""{"id":"root","component":"Text","text":"x","txt":"y"}""")), null);
        var error = Assert.Single(errors);
        Assert.Equal("/messages/1/updateComponents/components/0/txt", error.Path);
        Assert.Contains("'txt' is not a property of Text", error.Message, StringComparison.Ordinal);
        Assert.Contains("text, variant, weight", error.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(0, true)]
    [InlineData(2, true)]
    [InlineData(3, false)]
    public void ErrorsCarryTheRepairAttemptAndStopBeingRepairableAtTheLimit(int attempt, bool repairable)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(Parse(Create().Replace("\"1.0\"", "\"0.8\"")), null, attempt);
        Assert.All(errors, error =>
        {
            Assert.Equal(attempt, error.RepairAttempt);
            Assert.Equal(repairable, error.Repairable);
        });
    }

    [Theory]
    [InlineData(0)]
    [InlineData(129)]
    public void RejectsBatchesOutsideTheToolLimits(int count)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(
            Parse([.. Enumerable.Repeat("""{"version":"1.0","deleteSurface":{"surfaceId":"builder"}}""", count)]), null);
        Assert.Contains(errors, error => error.Path == "/messages");
    }

    public static IEnumerable<object[]> RendererMessages() =>
    [
        ["chat message", """{"version":"1.0","action":{"name":"chat_message","userMessage":"Add a flow","surfaceId":"builder","sourceComponentId":"chat-rail","timestamp":"2026-12-09T00:00:00Z","context":{"draft":{}}}}""", true],
        ["button action", """{"version":"1.0","action":{"name":"select_entity","surfaceId":"builder","sourceComponentId":"preview","timestamp":"2026-12-09T00:00:00Z","context":{"entityId":"a"}}}""", true],
        ["validation error", """{"version":"1.0","error":{"code":"VALIDATION_FAILED","surfaceId":"builder","path":"/components/0/text","message":"Bad text."}}""", true],
        ["generic error", """{"version":"1.0","error":{"code":"RENDER_FAILED","message":"Boom.","surfaceId":"builder"}}""", true],
        ["wrong version", """{"version":"0.8","action":{"name":"a","surfaceId":"s","sourceComponentId":"c","timestamp":"2026-12-09T00:00:00Z","context":{}}}""", false],
        ["action without a source", """{"version":"1.0","action":{"name":"a","surfaceId":"s","timestamp":"2026-12-09T00:00:00Z","context":{}}}""", false],
        ["action with an unknown sibling", """{"version":"1.0","action":{"name":"a","surfaceId":"s","sourceComponentId":"c","timestamp":"2026-12-09T00:00:00Z","context":{}},"extra":1}""", false],
        ["validation error without a path", """{"version":"1.0","error":{"code":"VALIDATION_FAILED","surfaceId":"s","message":"Bad."}}""", false],
        ["agent message sent by the renderer", """{"version":"1.0","deleteSurface":{"surfaceId":"s"}}""", false],
    ];

    [Theory]
    [MemberData(nameof(RendererMessages))]
    public void ValidatesRendererMessagesAgainstTheRendererSchema(string name, string json, bool valid)
    {
        var errors = A2uiProtocolValidator.ValidateRendererMessage(JsonDocument.Parse(json).RootElement);
        Assert.True(valid == (errors.Count == 0), $"{name}: {string.Join("; ", errors.Select(error => $"{error.Path} {error.Message}"))}");
    }

    [Fact]
    public void ServerRootsStayAuthoritativeAndTheReplayMessageRebuildsTheSurface()
    {
        var current = Existing();
        var roots = new JsonObject { ["model"] = new JsonObject { ["entities"] = new JsonArray() }, ["stage"] = "review" };
        var (next, errors) = A2uiSurfaceReducer.Apply(
            current, Parse(Data("/draft/name", "\"Contoso\"")), roots, new DateTimeOffset(2026, 12, 9, 0, 0, 0, TimeSpan.Zero));

        Assert.Empty(errors);
        Assert.Equal(current.Revision + 1, next!.Revision);
        Assert.Equal("review", next.DataModel["stage"]!.GetValue<string>());
        Assert.NotNull(next.DataModel["model"]!["entities"]);
        Assert.Equal("Contoso", next.DataModel["draft"]!["name"]!.GetValue<string>());

        // The server writes the replay, so it may carry the server roots that an agent may not.
        var replay = Assert.Single(next.Messages);
        Assert.Empty(A2uiSchemaRegistry.Shared.ValidateAgentMessage(JsonSerializer.SerializeToElement(replay)));
        var body = replay["createSurface"]!;
        Assert.Equal(next.Components.Count, body["components"]!.AsArray().Count);
        Assert.True(JsonNode.DeepEquals(next.DataModel, body["dataModel"]));
    }

    [Theory]
    [InlineData("model", false)]
    [InlineData("stage", false)]
    [InlineData("draft", true)]
    [InlineData("scratch", true)]
    public void ReducerTakesOnlyServerOwnedRootsFromItsCaller(string root, bool throws)
    {
        IReadOnlyList<SubmitMessageError> Apply() =>
            A2uiSurfaceReducer.Apply(Existing(), Parse(Data("/draft/a", "1")), new JsonObject { [root] = new JsonObject() }).Errors;
        if (throws)
            Assert.Throws<ArgumentException>(Apply);
        else
            Assert.Empty(Apply());
    }

    [Fact]
    public void RejectedBatchesLeaveTheCurrentSurfaceUntouched()
    {
        var current = Existing();
        var (next, errors) = A2uiSurfaceReducer.Apply(current, Parse(Data("/draft/a", "1"), Data("/model", "{}")), new JsonObject());
        Assert.NotEmpty(errors);
        Assert.Same(current, next);
    }
}
