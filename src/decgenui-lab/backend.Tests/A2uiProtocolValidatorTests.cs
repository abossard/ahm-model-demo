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

    // ---- Health graph catalog (C1 to C4, C9, C10) ----

    // The fixtures spell the entity list of a canvas and the signal list of an entity as children. A test that takes a spelling
    // runs once with children and once with the aliases nodes and signals, which AsAliases writes in place of children.
    private const string Canvas = """{"id":"root","component":"HealthGraphCanvas","children":["web","api","db"],"edges":["web-api","api-db"]}""";
    private const string WebNode = """{"id":"web","component":"HealthEntityNode","label":"Web app","state":"Healthy","children":["web-p95"]}""";
    private const string ApiNode = """{"id":"api","component":"HealthEntityNode","label":"Orders API","state":"Degraded","impact":"Limited","children":["api-errors"]}""";
    private const string DbNode = """{"id":"db","component":"HealthEntityNode","label":"Database","state":"Unhealthy"}""";
    private const string P95Row = """{"id":"web-p95","component":"HealthSignalRow","label":"P95 latency","state":"Healthy","value":"120 ms","series":[110,118,120]}""";
    private const string ErrorRow = """{"id":"api-errors","component":"HealthSignalRow","label":"Error rate","state":"Degraded","value":2.4}""";
    private const string WebApiEdge = """{"id":"web-api","component":"HealthRelationshipEdge","source":"web","target":"api","label":"calls","rollup":"WorstOf"}""";
    private const string ApiDbEdge = """{"id":"api-db","component":"HealthRelationshipEdge","source":"api","target":"db"}""";
    private static readonly string Graph = string.Join(",", Canvas, WebNode, ApiNode, DbNode, P95Row, ErrorRow, WebApiEdge, ApiDbEdge);
    private static readonly string[] GraphIds = ["root", "web", "api", "db", "web-p95", "api-errors", "web-api", "api-db"];

    private const string TemplatedGraph = """
        {"id":"root","component":"HealthGraphCanvas","children":{"componentId":"node","path":"/draft/nodes"},"edges":{"componentId":"edge","path":"/draft/edges"}},
        {"id":"node","component":"HealthEntityNode","entityId":{"@path":"id"},"label":{"@path":"name"},"state":{"@path":"state"},"collapsed":{"@path":"collapsed"},"children":{"componentId":"signal","path":"signals"}},
        {"id":"signal","component":"HealthSignalRow","label":{"@path":"name"},"state":{"@path":"state"},"value":{"@path":"value"},"series":{"@path":"series"}},
        {"id":"edge","component":"HealthRelationshipEdge","source":{"@path":"from"},"target":{"@path":"to"},"label":{"@path":"label"},"rollup":{"@path":"rollup"}}
        """;
    private const string TemplatedData = """{"draft":{"nodes":[{"id":"web","name":"Web app","state":"Healthy","signals":[{"name":"P95","state":"Healthy","value":"120 ms","series":[1,2,3]}]},{"id":"api","name":"Orders API","state":"Degraded","signals":[]}],"edges":[{"from":"web","to":"api","label":"calls","rollup":"WorstOf"}]}}""";
    private static readonly string[] TemplatedIds = ["root", "node", "signal", "edge"];

    private const string FullPreview = """{"id":"preview","component":"HealthModelPreview","model":{"@path":"/model"},"diff":{"@path":"/diff"},"selectedEntityId":{"@path":"/ui/selected"},"layoutMode":"horizontal","selectAction":{"event":{"name":"select_entity","context":{"source":"preview"}}}}""";
    private const string FullCanvas = """{"id":"root","component":"HealthGraphCanvas","children":["web","api","db"],"edges":["web-api","api-db"],"layoutMode":"horizontal","showSignals":false,"selectedEntityId":"web","selectAction":{"event":{"name":"select_entity"}},"weight":1}""";
    private const string BoundNode = """{"id":"n","component":"HealthEntityNode","label":{"@path":"/draft/title"},"state":{"@path":"/ui/state"},"impact":{"@path":"/ui/impact"},"icon":{"@path":"/ui/icon"},"badge":{"@path":"/ui/badge"},"collapsed":{"@path":"/ui/collapsed"},"showSignals":{"@path":"/ui/showSignals"},"entityId":{"@path":"/ui/entity"}}""";
    private const string BoundCanvas = """{"id":"root","component":"HealthGraphCanvas","children":["n"],"layoutMode":{"@path":"/ui/layout"},"showSignals":{"@path":"/ui/showSignals"},"selectedEntityId":{"@path":"/ui/selected"},"selectAction":{"event":{"name":"select_entity"}}}""";

    private static string GraphAs(string prefix) => GraphIds.Aggregate(Graph, (json, id) => json.Replace($"\"{id}\"", $"\"{prefix}{id}\""));

    private static string CreateWith(string components, string dataModel = "") =>
        Create($$$""","components":[{{{components}}}]""" + (dataModel.Length == 0 ? "" : $$$""","dataModel":{{{dataModel}}}"""));

    private static CommittedSurface ExistingGraph(string spelling, bool templated)
    {
        var (surface, errors) = A2uiSurfaceReducer.Apply(null, ParseSpelled(spelling, templated ? CreateWith(TemplatedGraph, TemplatedData) : CreateWith(Graph)), new JsonObject());
        Assert.Empty(errors);
        return surface!;
    }

    private static string Errors(IReadOnlyList<SubmitMessageError> errors) => string.Join("; ", errors.Select(error => $"{error.Code} {error.Path} {error.Message}"));

    public static readonly string[] Spellings = ["children", "aliases"];

    /// <summary>Each case once for each spelling. The spelling is the first argument of the test.</summary>
    private static IEnumerable<object[]> InEachSpelling(IEnumerable<object[]> cases) =>
        Spellings.SelectMany(spelling => cases.Select(values => (object[])[spelling, .. values]));

    /// <summary>The value with the alias of the registry in place of every list that has one, such as nodes in place of the children of a canvas.</summary>
    private static JsonNode? WithAliases(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject item:
                var renames = item["component"] is JsonValue kind && kind.TryGetValue<string>(out var name)
                    ? A2uiSchemaRegistry.ChildSlots(name).Where(slot => slot.Alias is not null).ToDictionary(slot => slot.Property, slot => slot.Alias!)
                    : new Dictionary<string, string>();
                var copy = new JsonObject();
                foreach (var (key, value) in item)
                    copy[renames.GetValueOrDefault(key, key)] = WithAliases(value);
                return copy;
            case JsonArray items:
                return new JsonArray([.. items.Select(WithAliases)]);
            default:
                return node?.DeepClone();
        }
    }

    private static List<JsonElement> ParseSpelled(string spelling, params string[] json) =>
        Parse([.. json.Select(text => spelling == "children" ? text : WithAliases(JsonNode.Parse(text))!.ToJsonString())]);

    /// <summary>A path with {nodes} and {signals}, which are children, or the alias of a canvas and of an entity.</summary>
    private static string SpelledPath(string spelling, string path) =>
        spelling == "children" ? path.Replace("{nodes}", "children").Replace("{signals}", "children") : path.Replace("{nodes}", "nodes").Replace("{signals}", "signals");

    public static IEnumerable<object[]> HealthGraphComponents() =>
        from name in new[] { "HealthGraphCanvas", "HealthEntityNode", "HealthSignalRow", "HealthRelationshipEdge", "HealthModelPreview" }
        select new object[] { name };

    [Theory]
    [MemberData(nameof(HealthGraphComponents))]
    public void C1_RegistersTheHealthGraphComponentsAndKeepsThePreview(string name) =>
        Assert.Contains(name, A2uiSchemaRegistry.Shared.ComponentNames);

    [Fact]
    public void C1_RegistersTwentyTwoCatalogComponents() => Assert.Equal(22, A2uiSchemaRegistry.Shared.ComponentNames.Count);

    // The five vendored upstream schemas are frozen. Their SHA-256 hashes are those of main 9898559, which kept those of main 9dda0ca.
    [Theory]
    [InlineData("common_types.json", "c4e78305be1de73eecb37f8179ba169730250611703683af291b18135a6430dc")]
    [InlineData("agent_to_renderer.json", "2f575f783fdda0e4d175fe5d331661655e4a4901613262322792dae7e823761d")]
    [InlineData("renderer_to_agent.json", "58ecde02101f0f37566b5e238dc6ef6af628c3ff312fce0e17ab7670b7215465")]
    [InlineData("basic_catalog.json", "d4ce11f8fff2da8d5fd0b2793db524f6aa7eef541eefb6fe2b71f0efc17cbfa9")]
    [InlineData("scaffold-simple-text.json", "543cba95041aceb0baadd5d048efb83c1ae4ef88cb1a3843a99329eaf0b43736")]
    public void C1_C28_KeepsTheVendoredV1SchemasByteIdenticalToMain(string file, string sha256) =>
        Assert.Equal(sha256, Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(
            File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "a2ui", "v1_0", file)))));

    public static IEnumerable<object[]> AcceptedGraphBatches() => InEachSpelling(
    [
        ["static graph", new[] { Create(), Components(Graph) }],
        ["static graph in the create message", new[] { CreateWith(Graph) }],
        ["templated graph with a nested signal template", new[] { CreateWith(TemplatedGraph, TemplatedData) }],
        ["templated graph with data that arrives after the components", new[] { Create(), Components(TemplatedGraph), Data("/draft/nodes", """[{"id":"web","name":"Web app"}]"""), Data("/draft/edges", "[]") }],
        ["templated graph over a server root", new[] { Create(), Components(TemplatedGraph.Replace("/draft/nodes", "/model/entities").Replace("/draft/edges", "/model/relationships")) }],
        ["fields bound to the data model", new[] { Create(), Components(BoundCanvas + "," + BoundNode) }],
        ["empty canvas without edges", new[] { Create(), Components("""{"id":"root","component":"HealthGraphCanvas","children":[]}""") }],
        ["canvas with every field", new[] { Create(), Components(string.Join(",", FullCanvas, WebNode, ApiNode, DbNode, P95Row, ErrorRow, WebApiEdge, ApiDbEdge)) }],
        ["canvas inside a tab, a card and a column", new[] { Create(), Components(string.Join(",",
            """{"id":"root","component":"Tabs","tabs":[{"title":"Graph","child":"card"}]}""",
            """{"id":"card","component":"Card","child":"column"}""",
            """{"id":"column","component":"Column","children":["g-root"]}""",
            GraphAs("g-"))) }],
        ["two canvases and a preview", new[] { Create(), Components(string.Join(",",
            """{"id":"root","component":"Row","children":["l-root","r-root","preview"]}""",
            GraphAs("l-"),
            GraphAs("r-"),
            FullPreview)) }],
        ["preview with a model only", new[] { Create(), Components(Preview.Replace("\"id\":\"preview\"", "\"id\":\"root\"")) }],
        ["preview with a diff, layout, selection and action", new[] { Create(), Components(FullPreview.Replace("\"id\":\"preview\"", "\"id\":\"root\"")) }],
    ]);

    [Theory]
    [MemberData(nameof(AcceptedGraphBatches))]
    public void C2_C3_C9_C23_AcceptsStaticTemplatedAndPreviewGraphs(string spelling, string name, string[] messages)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(ParseSpelled(spelling, messages), null);
        Assert.True(errors.Count == 0, $"{spelling}, {name}: {Errors(errors)}");
    }

    public static IEnumerable<object[]> RejectedGraphBatches() => InEachSpelling(
    [
        ["node of the wrong type", """{"id":"root","component":"HealthGraphCanvas","children":["title"]},{"id":"title","component":"Text","text":"x"}""", "GRAPH_INVALID", "/components/root/{nodes}/0"],
        ["edge in the entity list of a canvas", """{"id":"root","component":"HealthGraphCanvas","children":["a-b"]},""" + ApiDbEdge.Replace("api-db", "a-b"), "GRAPH_INVALID", "/components/root/{nodes}/0"],
        ["node in the edges of a canvas", """{"id":"root","component":"HealthGraphCanvas","children":[],"edges":["db"]},""" + DbNode, "GRAPH_INVALID", "/components/root/edges/0"],
        ["signal of the wrong type", """{"id":"root","component":"HealthGraphCanvas","children":["n"]},{"id":"n","component":"HealthEntityNode","label":"N","children":["t"]},{"id":"t","component":"Text","text":"x"}""", "GRAPH_INVALID", "/components/n/{signals}/0"],
        ["template of the wrong type", """{"id":"root","component":"HealthGraphCanvas","children":{"componentId":"t","path":"/draft/nodes"}},{"id":"t","component":"Text","text":"x"}""", "GRAPH_INVALID", "/components/root/{nodes}/componentId"],
        ["node template that names no component", """{"id":"root","component":"HealthGraphCanvas","children":{"componentId":"ghost","path":"/draft/nodes"}}""", "GRAPH_INVALID", "/components/root/{nodes}/componentId"],
        ["invalid pointer in a node template path", TemplatedGraph.Replace("/draft/nodes", "/draft/a~2b"), "GRAPH_INVALID", "/components/root/{nodes}/path"],
        ["reserved key in an edge template path", TemplatedGraph.Replace("/draft/edges", "/draft/__proto__"), "RESERVED_DATA_PATH", "/components/root/edges/path"],
        ["invalid pointer in a signal template path", TemplatedGraph.Replace("\"path\":\"signals\"", "\"path\":\"signals/a~2b\""), "GRAPH_INVALID", "/components/node/{signals}/path"],
        ["invalid pointer in a bound field", Graph.Replace("\"label\":\"Database\"", "\"label\":{\"@path\":\"/draft/a~2b\"}"), "GRAPH_INVALID", "/components/db/label/@path"],
        ["edge to an unknown entity", Graph.Replace("\"target\":\"db\"", "\"target\":\"ghost\""), "GRAPH_INVALID", "/components/api-db/target"],
        ["edge from an unknown entity", Graph.Replace("\"source\":\"api\",\"target\":\"db\"", "\"source\":\"ghost\",\"target\":\"db\""), "GRAPH_INVALID", "/components/api-db/source"],
        ["edge that names an entity by a component id the entityId replaced", Graph.Replace("\"id\":\"web\",\"component\":\"HealthEntityNode\"", "\"id\":\"web\",\"entityId\":\"front\",\"component\":\"HealthEntityNode\""), "GRAPH_INVALID", "/components/web-api/source"],
        ["edge from an entity to itself", Graph.Replace("\"source\":\"api\",\"target\":\"db\"", "\"source\":\"api\",\"target\":\"api\""), "GRAPH_INVALID", "/components/api-db"],
        ["relationships in a cycle", Graph.Replace("\"edges\":[\"web-api\",\"api-db\"]", "\"edges\":[\"web-api\",\"api-db\",\"db-web\"]") + """,{"id":"db-web","component":"HealthRelationshipEdge","source":"db","target":"web"}""", "GRAPH_INVALID", "/components/db-web"],
        ["node listed by two canvases", """{"id":"root","component":"Row","children":["a","b"]},{"id":"a","component":"HealthGraphCanvas","children":["db"]},{"id":"b","component":"HealthGraphCanvas","children":["db"]},""" + DbNode, "GRAPH_INVALID", "/components/b/{nodes}/0"],
        ["node that no canvas lists", Graph + """,{"id":"orphan","component":"HealthEntityNode","label":"Orphan"}""", "GRAPH_INVALID", "/components/orphan"],
        ["signal that no node lists", Graph + """,{"id":"orphan","component":"HealthSignalRow","label":"Orphan"}""", "GRAPH_INVALID", "/components/orphan"],
        ["entity list as a string", """{"id":"root","component":"HealthGraphCanvas","children":"web"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/{nodes}"],
        ["entity template without a path", """{"id":"root","component":"HealthGraphCanvas","children":{"componentId":"node"}}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/{nodes}"],
        ["signal list as a string", """{"id":"root","component":"HealthEntityNode","label":"N","children":"s"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/{signals}"],
        ["signal template without a path", """{"id":"root","component":"HealthEntityNode","label":"N","children":{"componentId":"s"}}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/{signals}"],
        ["node without a label", """{"id":"root","component":"HealthEntityNode"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0"],
        ["edge without a target", """{"id":"root","component":"HealthRelationshipEdge","source":"a"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0"],
        ["unknown state", """{"id":"root","component":"HealthEntityNode","label":"N","state":"Great"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/state"],
        ["unknown impact", """{"id":"root","component":"HealthEntityNode","label":"N","impact":"Heavy"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/impact"],
        ["unknown rollup", """{"id":"root","component":"HealthRelationshipEdge","source":"a","target":"b","rollup":"Average"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/rollup"],
        ["unknown layout mode", """{"id":"root","component":"HealthGraphCanvas","children":[],"layoutMode":"diagonal"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/layoutMode"],
        ["series with a string", """{"id":"root","component":"HealthSignalRow","label":"S","series":["a"]}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/series"],
        ["unknown property of a node", """{"id":"root","component":"HealthEntityNode","label":"N","colour":"red"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/colour"],
        ["x on a node outside its position", """{"id":"root","component":"HealthEntityNode","label":"N","x":10}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/x"],
        ["preview with a literal model", """{"id":"root","component":"HealthModelPreview","model":"x"}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0/model"],
        ["preview without a model", """{"id":"root","component":"HealthModelPreview","diff":{"@path":"/diff"}}""", "A2UI_VALIDATION", "/messages/1/updateComponents/components/0"],
    ]);

    [Theory]
    [MemberData(nameof(RejectedGraphBatches))]
    public void C3_C4_C9_C23_RejectsInvalidGraphsWithAPathAndARepairHint(string spelling, string name, string components, string code, string path)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(ParseSpelled(spelling, Create(), Components(components)), null);
        var expected = SpelledPath(spelling, path);
        Assert.True(errors.Any(error => error.Code == code && error.Path.StartsWith(expected, StringComparison.Ordinal)),
            $"{spelling}, {name}: expected {code} at {expected}, got {Errors(errors)}");
        Assert.All(errors, error =>
        {
            Assert.NotEmpty(error.Message);
            Assert.True(error.Repairable);
        });
    }

    public static IEnumerable<object[]> GraphPatches() => InEachSpelling(
    [
        ["add a node and an edge", false,
            new[] { Components("""{"id":"root","component":"HealthGraphCanvas","children":["web","api","db","cache"],"edges":["web-api","api-db","api-cache"]},{"id":"cache","component":"HealthEntityNode","label":"Cache"},{"id":"api-cache","component":"HealthRelationshipEdge","source":"api","target":"cache","label":"reads"}""") },
            GraphIds.Append("cache").Append("api-cache").ToArray()],
        ["move a node by changing the order", false,
            new[] { Components("""{"id":"root","component":"HealthGraphCanvas","children":["db","api","web"],"edges":["web-api","api-db"]}""") }, GraphIds],
        ["reparent a node by changing the source of its edge", false,
            new[] { Components("""{"id":"api-db","component":"HealthRelationshipEdge","source":"web","target":"db"}""") }, GraphIds],
        ["remove a node and its edge", false,
            new[] { Components("""{"id":"root","component":"HealthGraphCanvas","children":["web","api"],"edges":["web-api"]}""") },
            new[] { "root", "web", "api", "web-p95", "api-errors", "web-api" }],
        ["remove the signal rows of a node", false,
            new[] { Components("""{"id":"web","component":"HealthEntityNode","label":"Web app","state":"Healthy","children":[]}""") },
            new[] { "root", "web", "api", "db", "api-errors", "web-api", "api-db" }],
        ["remove one edge", false,
            new[] { Components("""{"id":"root","component":"HealthGraphCanvas","children":["web","api","db"],"edges":["web-api"]}""") },
            new[] { "root", "web", "api", "db", "web-p95", "api-errors", "web-api" }],
        ["collapse a node", false,
            new[] { Components("""{"id":"api","component":"HealthEntityNode","label":"Orders API","state":"Degraded","collapsed":true,"children":["api-errors"]}""") }, GraphIds],
        ["update the state of a node", false,
            new[] { Components("""{"id":"db","component":"HealthEntityNode","label":"Database","state":"Healthy"}""") }, GraphIds],
        ["add a signal to a node", false,
            new[] { Components("""{"id":"db","component":"HealthEntityNode","label":"Database","state":"Unhealthy","children":["db-connections"]},{"id":"db-connections","component":"HealthSignalRow","label":"Connections","value":42}""") },
            GraphIds.Append("db-connections").ToArray()],
        ["update the label and the rollup of an edge", false,
            new[] { Components("""{"id":"web-api","component":"HealthRelationshipEdge","source":"web","target":"api","label":"invokes","rollup":"BestOf"}""") }, GraphIds],
        ["add a node to the data", true, new[] { Data("/draft/nodes/-", """{"id":"db","name":"Database","state":"Unhealthy","signals":[]}""") }, TemplatedIds],
        ["reparent an entity in the data", true, new[] { Data("/draft/edges/0/from", "\"api\""), Data("/draft/edges/0/to", "\"web\"") }, TemplatedIds],
        ["remove a node and its edge from the data", true, new[] { Data("/draft/edges/0", "null"), Data("/draft/nodes/1", "null") }, TemplatedIds],
        ["collapse a node in the data", true, new[] { Data("/draft/nodes/0/collapsed", "true") }, TemplatedIds],
        ["update the state in the data", true, new[] { Data("/draft/nodes/0/state", "\"Unhealthy\"") }, TemplatedIds],
        ["add a signal to a node in the data", true, new[] { Data("/draft/nodes/0/signals/-", """{"name":"Errors","state":"Degraded","value":2.4}""") }, TemplatedIds],
        ["remove one signal of a node in the data", true, new[] { Data("/draft/nodes/0/signals/0", "null") }, TemplatedIds],
        ["update the label and the rollup in the data", true, new[] { Data("/draft/edges/0/label", "\"invokes\""), Data("/draft/edges/0/rollup", "\"BestOf\"") }, TemplatedIds],
        ["replace the lists in the data", true, new[] { Data("/draft/nodes", "[]"), Data("/draft/edges", "[]") }, TemplatedIds],
    ]);

    [Theory]
    [MemberData(nameof(GraphPatches))]
    public void C4_C8_C18_C23_AppliesGraphPatchesAndPrunesWhatLosesItsParent(string spelling, string name, bool templated, string[] messages, string[] remaining)
    {
        var (next, errors) = A2uiSurfaceReducer.Apply(ExistingGraph(spelling, templated), ParseSpelled(spelling, messages), new JsonObject());
        Assert.True(errors.Count == 0, $"{spelling}, {name}: {Errors(errors)}");
        Assert.Equal(remaining.Order(StringComparer.Ordinal), next!.Components.Select(component => component["id"]!.GetValue<string>()).Order(StringComparer.Ordinal));
    }

    public static IEnumerable<object[]> RejectedGraphPatches() => InEachSpelling(
    [
        ["node removed while its edge stays", false, Components("""{"id":"root","component":"HealthGraphCanvas","children":["web","api"],"edges":["web-api","api-db"]}"""), "GRAPH_INVALID", "/components/api-db/target"],
        ["signal sent again after its node dropped it", false, Components("""{"id":"web","component":"HealthEntityNode","label":"Web app","children":[]},""" + P95Row), "GRAPH_INVALID", "/components/web-p95"],
        ["node sent again after its canvas dropped it", false, Components("""{"id":"root","component":"HealthGraphCanvas","children":["web","api"],"edges":["web-api"]},""" + DbNode), "GRAPH_INVALID", "/components/db"],
        ["edge reparented to a cycle", false, Components("""{"id":"api-db","component":"HealthRelationshipEdge","source":"api","target":"web"}"""), "GRAPH_INVALID", "/components/api-db"],
        ["edge reparented to an unknown entity", false, Components("""{"id":"api-db","component":"HealthRelationshipEdge","source":"ghost","target":"db"}"""), "GRAPH_INVALID", "/components/api-db/source"],
        ["node replaced by another component type", false, Components("""{"id":"db","component":"Text","text":"x"}"""), "GRAPH_INVALID", "/components/root/{nodes}/2"],
        ["write below a server root", true, Data("/model/entities", "[]"), "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["reserved key in the data of a node", true, Data("/draft/nodes/0", """{"__proto__":{"x":1}}"""), "RESERVED_DATA_PATH", "/messages/0/updateDataModel/value/__proto__"],
        ["node template path that no pointer can name", true, Components("""{"id":"root","component":"HealthGraphCanvas","children":{"componentId":"node","path":"/draft/a~2b"},"edges":{"componentId":"edge","path":"/draft/edges"}}"""), "GRAPH_INVALID", "/components/root/{nodes}/path"],
    ]);

    [Theory]
    [MemberData(nameof(RejectedGraphPatches))]
    public void C4_C23_RejectsGraphPatchesThatBreakTheGraphAndKeepsTheCurrentSurface(string spelling, string name, bool templated, string message, string code, string path)
    {
        var current = ExistingGraph(spelling, templated);
        var (next, errors) = A2uiSurfaceReducer.Apply(current, ParseSpelled(spelling, message), new JsonObject());
        var expected = SpelledPath(spelling, path);
        Assert.True(errors.Any(error => error.Code == code && error.Path.StartsWith(expected, StringComparison.Ordinal)),
            $"{spelling}, {name}: expected {code} at {expected}, got {Errors(errors)}");
        Assert.Same(current, next);
    }

    // ---- Health graph catalog, second pass: slots, relationship data and the fields of C24 and C25 (C12, C13, C20, C23, C24, C25) ----

    private static string Item(string id) => $$$"""{"id":"{{{id}}}","name":"N","signals":[]}""";

    private static string Link(string from, string to) => $$$"""{"from":"{{{from}}}","to":"{{{to}}}"}""";

    private static string Draft(string[] nodes, string[] edges)
    {
        var (items, links) = (string.Join(",", nodes), string.Join(",", edges));
        return $$$"""{"draft":{"nodes":[{{{items}}}],"edges":[{{{links}}}]}}""";
    }

    // The names of a prototype, and the blank keys, that no entity may have. The Vitest table of the renderer holds the same names.
    private static readonly string[] HostileKeys =
    [
        "", " ", "__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable",
        "toLocaleString", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"
    ];

    public static IEnumerable<object[]> HostileKeyCases() => HostileKeys.Select(key => new object[] { key });

    public static IEnumerable<object[]> UnknownComponentNames() =>
        [["HealthGraphCanvasX"], ["healthgraphcanvas"], ["Gauge"], ["Surface"], [""]];

    [Theory]
    [MemberData(nameof(UnknownComponentNames))]
    public void C12_ReturnsOneSchemaIssueThatListsTheCatalogForAnUnknownComponent(string name)
    {
        using var component = JsonDocument.Parse("""{"id":"x","component":"Text","text":"x"}""");
        var issue = Assert.Single(A2uiSchemaRegistry.Shared.ValidateComponent(name, component.RootElement));
        Assert.Equal("/component", issue.InstancePath);
        Assert.Contains($"'{name}'", issue.Message);
        Assert.All(A2uiSchemaRegistry.Shared.ComponentNames, known => Assert.Contains(known, issue.Message));
    }

    // A slot is written property|alias>type, with ! when one of the two must be set.
    public static IEnumerable<object[]> ChildSlotsOfTheCatalog() =>
    [
        ["Column", new[] { "children" }],
        ["Row", new[] { "children" }],
        ["List", new[] { "children" }],
        ["HealthGraphCanvas", new[] { "children|nodes>HealthEntityNode!", "edges>HealthRelationshipEdge" }],
        ["HealthEntityNode", new[] { "children|signals>HealthSignalRow" }],
        ["HealthSignalRow", Array.Empty<string>()],
        ["HealthRelationshipEdge", Array.Empty<string>()],
        ["HealthModelPreview", Array.Empty<string>()],
        ["Card", Array.Empty<string>()],
        ["Gauge", Array.Empty<string>()],
    ];

    [Theory]
    [MemberData(nameof(ChildSlotsOfTheCatalog))]
    public void C12_C23_TheRegistryOwnsTheChildSlotsOfTheComponents(string name, string[] slots) =>
        Assert.Equal(slots, A2uiSchemaRegistry.ChildSlots(name).Select(slot =>
            slot.Property + (slot.Alias is null ? "" : "|" + slot.Alias) + (slot.Component is null ? "" : ">" + slot.Component) + (slot.Required ? "!" : "")));

    [Fact]
    public void C12_C23_TheChildSlotsAreTheChildListsOfTheCatalog()
    {
        using var catalog = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "health-builder-catalog.json")));
        foreach (var component in catalog.RootElement.GetProperty("components").EnumerateObject())
        {
            var lists = component.Value.TryGetProperty("properties", out var properties)
                ? properties.EnumerateObject()
                    .Where(property => property.Value.TryGetProperty("$ref", out var reference) && reference.GetString()!.EndsWith("/$defs/ChildList", StringComparison.Ordinal))
                    .Select(property => property.Name)
                : [];
            Assert.True(lists.Order(StringComparer.Ordinal).SequenceEqual(A2uiSchemaRegistry.ChildSlots(component.Name).SelectMany(slot => slot.Names).Order(StringComparer.Ordinal)),
                $"{component.Name}: the child slots of the registry are not the ChildList properties of the catalog.");
        }
    }

    public static IEnumerable<object[]> EachSpelling() => Spellings.Select(spelling => new object[] { spelling });

    // One template in each slot. {0} is the data path of the template.
    private static readonly (string Slot, string Owner, string Template)[] SlotTemplates =
    [
        ("children", "root", """{"id":"root","component":"Column","children":{"componentId":"item","path":"{0}"}},{"id":"item","component":"Text","text":{"@path":"name"}}"""),
        ("{nodes}", "root", """{"id":"root","component":"HealthGraphCanvas","children":{"componentId":"item","path":"{0}"}},{"id":"item","component":"HealthEntityNode","label":{"@path":"name"}}"""),
        ("edges", "root", """{"id":"root","component":"HealthGraphCanvas","children":[],"edges":{"componentId":"item","path":"{0}"}},{"id":"item","component":"HealthRelationshipEdge","source":{"@path":"from"},"target":{"@path":"to"}}"""),
        ("{signals}", "n", """{"id":"root","component":"HealthGraphCanvas","children":["n"]},{"id":"n","component":"HealthEntityNode","label":"N","children":{"componentId":"item","path":"{0}"}},{"id":"item","component":"HealthSignalRow","label":{"@path":"name"}}"""),
    ];

    public static IEnumerable<object[]> ChildListTemplates() => InEachSpelling(
        from template in SlotTemplates
        from probe in new (string Path, string Code)[] { ("/draft/list", ""), ("/draft/a~2b", "GRAPH_INVALID"), ("/draft/__proto__", "RESERVED_DATA_PATH") }
        select new object[] { template.Slot, template.Owner, template.Template.Replace("{0}", probe.Path), probe.Code });

    [Theory]
    [MemberData(nameof(ChildListTemplates))]
    public void C23_ResolvesATemplateInEveryChildSlotAndNamesAnInvalidPath(string spelling, string slot, string owner, string components, string code)
    {
        var (_, errors) = A2uiSurfaceReducer.Apply(null, ParseSpelled(spelling, CreateWith(components, """{"draft":{"list":[]}}""")), new JsonObject());
        var path = SpelledPath(spelling, $"/components/{owner}/{slot}/path");
        if (code.Length == 0)
            Assert.True(errors.Count == 0, $"{spelling}, {slot}: {Errors(errors)}");
        else
            Assert.True(errors.Any(error => error.Code == code && error.Path == path), $"{spelling}, {slot}: expected {code} at {path}, got {Errors(errors)}");
    }

    public static IEnumerable<object[]> TemplatesOfTheWrongType() => InEachSpelling(
    [
        ["{nodes}", """{"id":"root","component":"HealthGraphCanvas","children":{"componentId":"t","path":"/draft/list"}},{"id":"t","component":"HealthSignalRow","label":"x"}""", "/components/root/{nodes}/componentId"],
        ["edges", """{"id":"root","component":"HealthGraphCanvas","children":[],"edges":{"componentId":"t","path":"/draft/list"}},{"id":"t","component":"HealthEntityNode","label":"x"}""", "/components/root/edges/componentId"],
        ["{signals}", """{"id":"root","component":"HealthGraphCanvas","children":["n"]},{"id":"n","component":"HealthEntityNode","label":"N","children":{"componentId":"t","path":"/draft/list"}},{"id":"t","component":"Text","text":"x"}""", "/components/n/{signals}/componentId"],
    ]);

    [Theory]
    [MemberData(nameof(TemplatesOfTheWrongType))]
    public void C23_RejectsATemplateOfTheWrongTypeInATypedSlot(string spelling, string slot, string components, string path)
    {
        var (_, errors) = A2uiSurfaceReducer.Apply(null, ParseSpelled(spelling, CreateWith(components)), new JsonObject());
        var expected = SpelledPath(spelling, path);
        Assert.True(errors.Any(error => error.Code == "GRAPH_INVALID" && error.Path == expected), $"{spelling}, {slot}: expected {expected}, got {Errors(errors)}");
    }

    public static IEnumerable<object[]> AcceptedRelationshipData() => InEachSpelling(
    [
        ["a diamond", Draft([Item("a"), Item("b"), Item("c"), Item("d")], [Link("a", "b"), Link("a", "c"), Link("b", "d"), Link("c", "d")])],
        ["numeric keys", Draft(["""{"id":1,"name":"One"}""", """{"id":2,"name":"Two"}"""], ["""{"from":1,"to":2}"""])],
        ["names that only look like prototype names", Draft([Item("Constructor"), Item("proto"), Item("__proto"), Item("constructors"), Item("a/b"), Item(" a "), Item("0")], [Link("proto", "Constructor")])],
        ["entities and no edges", Draft([Item("a"), Item("b")], [])],
        ["no entities and no edges", Draft([], [])],
    ]);

    [Theory]
    [MemberData(nameof(AcceptedRelationshipData))]
    public void C13_AcceptsTemplatedDataThatKeepsTheRelationships(string spelling, string name, string data)
    {
        var (_, errors) = A2uiSurfaceReducer.Apply(null, ParseSpelled(spelling, CreateWith(TemplatedGraph, data)), new JsonObject());
        Assert.True(errors.Count == 0, $"{spelling}, {name}: {Errors(errors)}");
    }

    [Theory]
    [MemberData(nameof(EachSpelling))]
    public void C13_KeepsOneKeyForTwoCanvasesOfTheSameSurface(string spelling)
    {
        var components = string.Join(",",
            """{"id":"root","component":"Row","children":["l","r"]}""",
            """{"id":"l","component":"HealthGraphCanvas","children":["ln"]},{"id":"ln","component":"HealthEntityNode","label":"L","entityId":"x"}""",
            """{"id":"r","component":"HealthGraphCanvas","children":["rn"]},{"id":"rn","component":"HealthEntityNode","label":"R","entityId":"x"}""");
        var (_, errors) = A2uiSurfaceReducer.Apply(null, ParseSpelled(spelling, CreateWith(components)), new JsonObject());
        Assert.True(errors.Count == 0, Errors(errors));
    }

    public static IEnumerable<object[]> RejectedRelationshipData() => InEachSpelling(RejectedRelationshipCases());

    private static IEnumerable<object[]> RejectedRelationshipCases()
    {
        yield return ["a cycle of two entities", Draft([Item("a"), Item("b")], [Link("a", "b"), Link("b", "a")]), "/components/edge"];
        yield return ["a cycle of three entities", Draft([Item("a"), Item("b"), Item("c")], [Link("a", "b"), Link("b", "c"), Link("c", "a")]), "/components/edge"];
        yield return ["a self-loop", Draft([Item("a")], [Link("a", "a")]), "/components/edge"];
        yield return ["an edge to an unknown entity", Draft([Item("a")], [Link("a", "ghost")]), "/components/edge/target"];
        yield return ["an edge from an unknown entity", Draft([Item("a")], [Link("ghost", "a")]), "/components/edge/source"];
        yield return ["an edge without a source", Draft([Item("a")], ["""{"to":"a"}"""]), "/components/edge/source"];
        yield return ["an edge with a blank target", Draft([Item("a")], [Link("a", "")]), "/components/edge/target"];
        yield return ["two entities with one entityId", Draft([Item("x"), Item("x")], []), "/components/node/entityId"];
        yield return ["two entities with one entityId that an edge names", Draft([Item("x"), Item("x"), Item("b")], [Link("x", "b")]), "/components/node/entityId"];
        foreach (var key in HostileKeys)
        {
            yield return [$"an entity with the key '{key}'", Draft([Item(key)], []), "/components/node/entityId"];
            yield return [$"an edge to the key '{key}'", Draft([Item("a")], [Link("a", key)]), "/components/edge/target"];
        }
    }

    [Theory]
    [MemberData(nameof(RejectedRelationshipData))]
    public void C13_C23_RejectsTemplatedDataThatBreaksTheRelationships(string spelling, string name, string data, string path)
    {
        var (next, errors) = A2uiSurfaceReducer.Apply(null, ParseSpelled(spelling, CreateWith(TemplatedGraph, data)), new JsonObject());
        Assert.True(errors.Any(error => error.Code == "GRAPH_INVALID" && error.Path == path), $"{spelling}, {name}: expected GRAPH_INVALID at {path}, got {Errors(errors)}");
        Assert.Null(next);
    }

    private const string StaticCanvas = """{"id":"root","component":"HealthGraphCanvas","children":["web","api","db","extra"],"edges":["web-api","api-db"]}""";

    public static IEnumerable<object[]> RejectedStaticRelationships() => InEachSpelling(RejectedStaticRelationshipCases());

    private static IEnumerable<object[]> RejectedStaticRelationshipCases()
    {
        yield return ["a node that repeats the entityId of another", "extra", "\"entityId\":\"web\"", "/components/extra/entityId"];
        yield return ["a node whose entityId is the component id of another", "extra", "\"entityId\":\"db\"", "/components/extra/entityId"];
        yield return ["a node that repeats a key that bound data gives", "extra", "\"entityId\":{\"@path\":\"/ui/key\"}", "/components/extra/entityId"];
        foreach (var key in HostileKeys)
        {
            yield return [$"a node with the entityId '{key}'", "extra", $"\"entityId\":\"{key}\"", "/components/extra/entityId"];
            if (key.Trim().Length > 0)
                yield return [$"a node with the component id '{key}'", key, "", $"/components/{key}"];
        }
    }

    [Theory]
    [MemberData(nameof(RejectedStaticRelationships))]
    public void C13_C23_RejectsStaticNodesThatBreakTheKeys(string spelling, string name, string id, string fields, string path)
    {
        var extra = "{\"id\":\"" + id + "\",\"component\":\"HealthEntityNode\",\"label\":\"Extra\"" + (fields.Length > 0 ? "," + fields : "") + "}";
        var components = Graph.Replace(Canvas, "").TrimStart(',') + "," + StaticCanvas.Replace("\"extra\"", $"\"{id}\"") + "," + extra;
        var (next, errors) = A2uiSurfaceReducer.Apply(null, ParseSpelled(spelling, CreateWith(components, """{"ui":{"key":"web"}}""")), new JsonObject());
        Assert.True(errors.Any(error => error.Code == "GRAPH_INVALID" && error.Path == path), $"{spelling}, {name}: expected GRAPH_INVALID at {path}, got {Errors(errors)}");
        Assert.Null(next);
    }

    public static IEnumerable<object[]> RejectedRelationshipPatches() => InEachSpelling(
    [
        ["a cycle that a new edge closes", true, Data("/draft/edges/-", Link("api", "web")), "/components/edge"],
        ["a self-loop that a new edge adds", true, Data("/draft/edges/-", Link("web", "web")), "/components/edge"],
        ["a new edge to an unknown entity", true, Data("/draft/edges/-", Link("web", "ghost")), "/components/edge/target"],
        ["a new edge from an unknown entity", true, Data("/draft/edges/-", Link("ghost", "api")), "/components/edge/source"],
        ["a new entity that repeats a key", true, Data("/draft/nodes/-", Item("web")), "/components/node/entityId"],
        ["a new entity with a blank key", true, Data("/draft/nodes/-", Item("")), "/components/node/entityId"],
        ["a new entity named __proto__", true, Data("/draft/nodes/-", Item("__proto__")), "/components/node/entityId"],
        ["a node removed while its edge stays", true, Data("/draft/nodes/1", "null"), "/components/edge/target"],
        ["an id removed from a node that an edge names", true, Data("/draft/nodes/0/id", "null"), "/components/edge/source"],
        ["an edge end changed to an unknown entity", true, Data("/draft/edges/0/to", "\"ghost\""), "/components/edge/target"],
        ["a static node that repeats a key", false, Components("""{"id":"root","component":"HealthGraphCanvas","children":["web","api","db","dup"],"edges":["web-api","api-db"]},{"id":"dup","component":"HealthEntityNode","label":"Dup","entityId":"web"}"""), "/components/dup/entityId"],
        ["a static node with a blank entityId", false, Components("""{"id":"web","component":"HealthEntityNode","label":"Web app","entityId":""}"""), "/components/web/entityId"],
        ["a static edge with a blank end", false, Components("""{"id":"api-db","component":"HealthRelationshipEdge","source":"","target":"db"}"""), "/components/api-db/source"],
        ["a static edge closed to a self-loop", false, Components("""{"id":"api-db","component":"HealthRelationshipEdge","source":"db","target":"db"}"""), "/components/api-db"],
    ]);

    [Theory]
    [MemberData(nameof(RejectedRelationshipPatches))]
    public void C13_C23_RejectsPatchesThatBreakTheRelationshipsAndKeepsTheCurrentSurface(string spelling, string name, bool templated, string message, string path)
    {
        var current = ExistingGraph(spelling, templated);
        var (next, errors) = A2uiSurfaceReducer.Apply(current, ParseSpelled(spelling, message), new JsonObject());
        Assert.True(errors.Any(error => error.Code == "GRAPH_INVALID" && error.Path == path), $"{spelling}, {name}: expected GRAPH_INVALID at {path}, got {Errors(errors)}");
        Assert.Same(current, next);
    }

    // The fields that C24 and C25 add to the catalog, in components and in data.
    private const string PinnedWeb = """{"id":"web","component":"HealthEntityNode","label":"Web app","children":["web-p95"],"position":{"x":40,"y":{"@path":"/ui/top"}}}""";
    private const string PlacedWeb = """{"id":"web","component":"HealthEntityNode","label":"Web app","children":["web-p95"],"position":{"@path":"/ui/place"}}""";
    private const string MovableCanvas = """{"id":"root","component":"HealthGraphCanvas","children":["web","api","db"],"edges":["web-api","api-db"],"moveAction":{"event":{"name":"move_entity","context":{"scene":"a"}}}}""";
    private const string DetailedRow = """{"id":"web-p95","component":"HealthSignalRow","label":"P95","value":120,"unit":"ms","signalKind":"LogAnalyticsQuery","verification":"not_run"}""";
    private const string BoundRow = """{"id":"web-p95","component":"HealthSignalRow","label":"P95","signalKind":{"@path":"/ui/kind"},"unit":{"@path":"/ui/unit"},"verification":{"@path":"/ui/verification"}}""";
    private const string PolicyEdge = """{"id":"web-api","component":"HealthRelationshipEdge","source":"web","target":"api","rollup":{"policy":"MinHealthy","impact":"Limited","weight":2,"threshold":3}}""";
    private const string BoundPolicyEdge = """{"id":"web-api","component":"HealthRelationshipEdge","source":"web","target":"api","rollup":{"policy":{"@path":"/ui/policy"},"impact":{"@path":"/ui/impact"},"weight":{"@path":"/ui/weight"},"threshold":{"@path":"/ui/threshold"}}}""";
    private const string BoundRollupEdge = """{"id":"web-api","component":"HealthRelationshipEdge","source":"web","target":"api","rollup":{"@path":"/ui/rollup"}}""";
    private const string WeightEdge = """{"id":"web-api","component":"HealthRelationshipEdge","source":"web","target":"api","rollup":{"weight":2}}""";

    public static IEnumerable<object[]> AcceptedGraphFields() => InEachSpelling(
    [
        ["a card with a position of a literal and a binding", Graph.Replace(WebNode, PinnedWeb)],
        ["a card with a position that is a path", Graph.Replace(WebNode, PlacedWeb)],
        ["a canvas with a move action", Graph.Replace(Canvas, MovableCanvas)],
        ["a signal row with a kind, a unit and a verification", Graph.Replace(P95Row, DetailedRow)],
        ["a signal row with bound details", Graph.Replace(P95Row, BoundRow)],
        ["an edge with a policy, an impact, a weight and a threshold", Graph.Replace(WebApiEdge, PolicyEdge)],
        ["an edge with a rollup whose members are bound", Graph.Replace(WebApiEdge, BoundPolicyEdge)],
        ["an edge with a rollup that is a path to an object", Graph.Replace(WebApiEdge, BoundRollupEdge)],
        ["an edge with a rollup that holds only a weight", Graph.Replace(WebApiEdge, WeightEdge)],
    ]);

    [Theory]
    [MemberData(nameof(AcceptedGraphFields))]
    public void C24_C25_AcceptsPositionsMoveActionsSignalDetailsAndRollupConfigurations(string spelling, string name, string components)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(ParseSpelled(spelling, Create(), Components(components)), null);
        Assert.True(errors.Count == 0, $"{spelling}, {name}: {Errors(errors)}");
    }

    public static IEnumerable<object[]> RejectedGraphFields() => InEachSpelling(
    [
        ["position without y", """{"id":"root","component":"HealthEntityNode","label":"N","position":{"x":1}}""", "A2UI_VALIDATION", "/components/0/position"],
        ["position with a string for x", """{"id":"root","component":"HealthEntityNode","label":"N","position":{"x":"left","y":1}}""", "A2UI_VALIDATION", "/components/0/position"],
        ["position with a third member", """{"id":"root","component":"HealthEntityNode","label":"N","position":{"x":1,"y":2,"z":3}}""", "A2UI_VALIDATION", "/components/0/position"],
        ["position that is a string", """{"id":"root","component":"HealthEntityNode","label":"N","position":"10,20"}""", "A2UI_VALIDATION", "/components/0/position"],
        ["move action that is a string", """{"id":"root","component":"HealthGraphCanvas","children":[],"moveAction":"move"}""", "A2UI_VALIDATION", "/components/0/moveAction"],
        ["move action without an event name", """{"id":"root","component":"HealthGraphCanvas","children":[],"moveAction":{"event":{}}}""", "A2UI_VALIDATION", "/components/0/moveAction"],
        ["unknown signal kind", """{"id":"root","component":"HealthSignalRow","label":"S","signalKind":"Gauge"}""", "A2UI_VALIDATION", "/components/0/signalKind"],
        ["unknown verification", """{"id":"root","component":"HealthSignalRow","label":"S","verification":"passed"}""", "A2UI_VALIDATION", "/components/0/verification"],
        ["unit that is a number", """{"id":"root","component":"HealthSignalRow","label":"S","unit":5}""", "A2UI_VALIDATION", "/components/0/unit"],
        ["rollup with an unknown member", """{"id":"root","component":"HealthRelationshipEdge","source":"a","target":"b","rollup":{"bias":1}}""", "A2UI_VALIDATION", "/components/0/rollup"],
        ["rollup with an unknown policy", """{"id":"root","component":"HealthRelationshipEdge","source":"a","target":"b","rollup":{"policy":"Average"}}""", "A2UI_VALIDATION", "/components/0/rollup"],
        ["rollup with an unknown impact", """{"id":"root","component":"HealthRelationshipEdge","source":"a","target":"b","rollup":{"impact":"Heavy"}}""", "A2UI_VALIDATION", "/components/0/rollup"],
        ["rollup with a weight that is a string", """{"id":"root","component":"HealthRelationshipEdge","source":"a","target":"b","rollup":{"weight":"heavy"}}""", "A2UI_VALIDATION", "/components/0/rollup"],
        ["rollup with a threshold that is a list", """{"id":"root","component":"HealthRelationshipEdge","source":"a","target":"b","rollup":{"threshold":[1]}}""", "A2UI_VALIDATION", "/components/0/rollup"],
        ["position member bound to an invalid pointer", """{"id":"root","component":"HealthEntityNode","label":"N","position":{"x":{"@path":"/draft/a~2b"},"y":1}}""", "GRAPH_INVALID", "/components/root/position/x/@path"],
        ["move action context bound to a prototype key", """{"id":"root","component":"HealthGraphCanvas","children":[],"moveAction":{"event":{"name":"move","context":{"k":{"@path":"/draft/__proto__"}}}}}""", "RESERVED_DATA_PATH", "/components/root/moveAction/event/context/k/@path"],
        ["signal unit bound to an invalid pointer", """{"id":"root","component":"HealthSignalRow","label":"S","unit":{"@path":"/draft/a~2b"}}""", "GRAPH_INVALID", "/components/root/unit/@path"],
        ["rollup member bound to an invalid pointer", """{"id":"root","component":"HealthRelationshipEdge","source":"a","target":"b","rollup":{"weight":{"@path":"/draft/a~2b"}}}""", "GRAPH_INVALID", "/components/root/rollup/weight/@path"],
    ]);

    [Theory]
    [MemberData(nameof(RejectedGraphFields))]
    public void C24_C25_RejectsInvalidPositionsMoveActionsSignalDetailsAndRollupConfigurations(string spelling, string name, string component, string code, string path)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(ParseSpelled(spelling, Create(), Components(component)), null);
        var expected = path.StartsWith("/components/root", StringComparison.Ordinal) ? path : "/messages/1/updateComponents" + path;
        Assert.True(errors.Any(error => error.Code == code && error.Path.StartsWith(expected, StringComparison.Ordinal)), $"{spelling}, {name}: expected {code} at {expected}, got {Errors(errors)}");
    }

    // A patch that removes one signal row or one edge removes that item only. Its cards and its siblings stay (C18).
    private static IEnumerable<string> Ids(CommittedSurface surface) => surface.Components.Select(component => component["id"]!.GetValue<string>()).Order(StringComparer.Ordinal);

    [Theory]
    [MemberData(nameof(EachSpelling))]
    public void C18_RemovesOneSignalRowAndOneEdgeAndKeepsTheirSiblings(string spelling)
    {
        var web = """{"id":"web","component":"HealthEntityNode","label":"Web app","children":["web-p95","web-p99"]},{"id":"web-p99","component":"HealthSignalRow","label":"P99"}""";
        var (created, errors) = A2uiSurfaceReducer.Apply(null, ParseSpelled(spelling, CreateWith(Graph.Replace(WebNode, web))), new JsonObject());
        Assert.Empty(errors);

        var (oneRow, rowErrors) = A2uiSurfaceReducer.Apply(created, ParseSpelled(spelling, Components("""{"id":"web","component":"HealthEntityNode","label":"Web app","children":["web-p95"]}""")), new JsonObject());
        Assert.Empty(rowErrors);
        Assert.Equal(Ids(created!).Where(id => id != "web-p99"), Ids(oneRow!));

        var (oneEdge, edgeErrors) = A2uiSurfaceReducer.Apply(oneRow, ParseSpelled(spelling, Components("""{"id":"root","component":"HealthGraphCanvas","children":["web","api","db"],"edges":["web-api"]}""")), new JsonObject());
        Assert.Empty(edgeErrors);
        Assert.Equal(Ids(oneRow!).Where(id => id != "api-db"), Ids(oneEdge!));
    }

    // ---- A list and its alias together, and a canvas without a list (C26) ----

    // The component that breaks the rule, and the property that the problem points at, or none for the component.
    public static IEnumerable<object[]> BrokenChildLists() =>
    [
        ["a canvas with children and nodes", """{"id":"root","component":"HealthGraphCanvas","children":["web"],"nodes":["web"]},{"id":"web","component":"HealthEntityNode","label":"Web"}""", "root", "nodes"],
        ["a canvas with different children and nodes", """{"id":"root","component":"HealthGraphCanvas","children":["web"],"nodes":["db"]},{"id":"web","component":"HealthEntityNode","label":"Web"},{"id":"db","component":"HealthEntityNode","label":"Database"}""", "root", "nodes"],
        ["a canvas with a template in children and a list in nodes", """{"id":"root","component":"HealthGraphCanvas","children":{"componentId":"node","path":"/draft/nodes"},"nodes":["node"]},{"id":"node","component":"HealthEntityNode","label":"Node"}""", "root", "nodes"],
        ["an entity with children and signals", """{"id":"root","component":"HealthGraphCanvas","children":["web"]},{"id":"web","component":"HealthEntityNode","label":"Web","children":["p95"],"signals":["p95"]},{"id":"p95","component":"HealthSignalRow","label":"P95"}""", "web", "signals"],
        ["an entity with different children and signals", """{"id":"root","component":"HealthGraphCanvas","children":["web"]},{"id":"web","component":"HealthEntityNode","label":"Web","children":["p95"],"signals":["p99"]},{"id":"p95","component":"HealthSignalRow","label":"P95"},{"id":"p99","component":"HealthSignalRow","label":"P99"}""", "web", "signals"],
        ["a canvas without children and nodes", """{"id":"root","component":"HealthGraphCanvas","edges":[]}""", "root", ""],
    ];

    [Theory]
    [MemberData(nameof(BrokenChildLists))]
    public void C26_TheCatalogRejectsAListWithItsAliasAndACanvasWithoutAList(string name, string components, string id, string at)
    {
        var errors = A2uiProtocolValidator.ValidateAgentMessages(Parse(Create(), Components(components)), null);
        var index = JsonDocument.Parse($"[{components}]").RootElement.EnumerateArray().ToList().FindIndex(item => item.GetProperty("id").GetString() == id);
        var path = $"/messages/1/updateComponents/components/{index}" + (at.Length == 0 ? "" : "/" + at);
        var issue = Assert.Single(errors, error => error.Path == path);
        Assert.Equal("A2UI_VALIDATION", issue.Code);
        Assert.True(issue.Repairable, name);
        Assert.Contains(at.Length == 0 ? "'children' is not set" : $"its alias '{at}'", issue.Message);
        Assert.DoesNotContain(errors, error => error.Message.Contains("subschema") || error.Message.Contains("Required properties"));
    }

    [Theory]
    [MemberData(nameof(BrokenChildLists))]
    public void C26_TheReducerRejectsAListWithItsAliasAndACanvasWithoutAList(string name, string components, string id, string at)
    {
        var (next, errors) = A2uiSurfaceReducer.Apply(null, Parse(CreateWith(components, """{"draft":{"nodes":[]}}""")), new JsonObject());
        Assert.Null(next);
        var path = $"/components/{id}" + (at.Length == 0 ? "" : "/" + at);
        var issue = Assert.Single(errors, error => error.Path == path);
        Assert.Equal("GRAPH_INVALID", issue.Code);
        Assert.Contains($"'{id}'", issue.Message);
        Assert.Contains(at.Length == 0 ? "'children' is not set" : $"its alias '{at}'", issue.Message);
        Assert.True(errors.All(error => error.Code == "GRAPH_INVALID"), $"{name}: {Errors(errors)}");
    }

    [Theory]
    [MemberData(nameof(BrokenChildLists))]
    public void C26_TheMessageSchemaOfTheCatalogRejectsTheSameComponents(string name, string components, string id, string at)
    {
        var issues = A2uiSchemaRegistry.Shared.ValidateAgentMessage(Parse(Components(components))[0]);
        Assert.True(issues.Count > 0, $"{name}: the catalog accepts {id}{(at.Length == 0 ? "" : " with " + at)}.");
    }

    // ---- The wire contract of the catalog (C20) ----

    private static JsonObject CatalogFile() =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "health-builder-catalog.json")))!.AsObject();

    private static bool WireAccepts(JsonObject catalog)
    {
        var options = new Json.Schema.BuildOptions { SchemaRegistry = new Json.Schema.SchemaRegistry() };
        var wire = Json.Schema.JsonSchema.FromText(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "health-builder-wire.schema.json")), options);
        var document = Json.Schema.JsonSchema.FromText("{\"$ref\":\"" + wire.BaseUri.OriginalString + "#/$defs/CatalogDocument\"}", options);
        return document.Evaluate(JsonSerializer.SerializeToElement(catalog)).IsValid;
    }

    [Fact]
    public void C20_TheWireContractAcceptsTheCatalogWithAllTwentyTwoComponents()
    {
        var catalog = CatalogFile();
        Assert.Equal(22, catalog["components"]!.AsObject().Count);
        Assert.True(WireAccepts(catalog));
    }

    public static IEnumerable<object[]> DriftedCatalogs() =>
        [["a component that the wire contract lacks"], ["a component less"], ["another catalog id"], ["an unknown property of the catalog"], ["a function less"]];

    [Theory]
    [MemberData(nameof(DriftedCatalogs))]
    public void C20_TheWireContractRejectsACatalogThatDrifted(string drift)
    {
        var catalog = CatalogFile();
        switch (drift)
        {
            case "a component that the wire contract lacks": catalog["components"]!["Gauge"] = new JsonObject { ["type"] = "object" }; break;
            case "a component less": catalog["components"]!.AsObject().Remove("HealthSignalRow"); break;
            case "another catalog id": catalog["catalogId"] = "https://example.test/other.json"; break;
            case "an unknown property of the catalog": catalog["extra"] = 1; break;
            case "a function less": catalog["functions"]!.AsObject().Remove("openUrl"); break;
        }

        Assert.False(WireAccepts(catalog), drift);
    }
}
