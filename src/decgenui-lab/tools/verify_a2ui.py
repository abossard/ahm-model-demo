"""Check lab A2UI messages against the A2UI v1.0 schemas.

  verify_a2ui.py [base_url]            Live reviewed-plan replay against the upstream Basic Catalog. Needs the network.
  verify_a2ui.py --verify-vendored     Vendored schemas and the health builder catalog. Works offline.
  verify_a2ui.py --catalog             The health graph components of the catalog, the wire contract of the catalog and
                                       sample graphs that the catalog must accept or reject. Works offline.
  verify_a2ui.py --builder-transcript T --builder-model M [--offline]
                                       A builder session: both transcript directions against the pinned upstream
                                       schemas and the health builder catalog, and the compiled CloudHealth model
                                       against model-resources.schema.json. T and M are files or URLs.

No schema is changed or loosened. The upstream schemas are used as they are, and the lab catalog stands in for
catalog.json, as the A2UI spec lets a surface choose its catalog.
"""

import argparse
import json
import sys
from pathlib import Path
from urllib.parse import urljoin
from urllib.request import urlopen

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

REVISION = "e832da6f4c03324164b0ce31fb73533c7ebb428d"
UPSTREAM = f"https://raw.githubusercontent.com/a2ui-project/a2ui/{REVISION}/"
SCHEMAS = "specification/v1_0/json/"
BASIC = "catalogs/basic/v1/"

LAB = Path(__file__).resolve().parent.parent
VENDORED = LAB / "shared" / "a2ui"
LAB_BASE = "https://decgenui-lab.local/a2ui/"
HEALTH_CATALOG_ID = LAB_BASE + "catalogs/health-builder/catalog.json"
MODEL_RESOURCES_URI = LAB_BASE + "model-resources.schema.json"

# vendored file -> upstream path
UPSTREAM_COPIES = {
    "v1_0/agent_to_renderer.json": SCHEMAS + "agent_to_renderer.json",
    "v1_0/renderer_to_agent.json": SCHEMAS + "renderer_to_agent.json",
    "v1_0/common_types.json": SCHEMAS + "common_types.json",
    "v1_0/basic_catalog.json": BASIC + "catalog.json",
}
BASIC_COMPONENTS = [
    "Text", "Row", "Column", "List", "Card", "Tabs", "Modal", "Divider",
    "Button", "TextField", "CheckBox", "ChoicePicker", "Slider", "Icon",
]
GRAPH_COMPONENTS = ["HealthGraphCanvas", "HealthEntityNode", "HealthSignalRow", "HealthRelationshipEdge"]
HEALTH_COMPONENTS = ["HealthModelPreview", "HealthDiffLedger", "HealthMilestoneStrip", "HealthReadinessBar", *GRAPH_COMPONENTS]
AGENT_KINDS = ("createSurface", "updateComponents", "updateDataModel", "deleteSurface")
# The upstream schema also lets an agent send these two. A builder surface does not use them.
OTHER_AGENT_KINDS = ("callRendererFunction", "agentFunctionResponse")
WRITABLE_ROOTS = ("draft", "ui")


def read_text(source):
    if source.startswith(("http://", "https://")):
        with urlopen(source, timeout=30) as response:
            return response.read().decode("utf-8")
    return Path(source).read_text(encoding="utf-8")


def read_json(source):
    return json.loads(read_text(source))


def vendored(name):
    return json.loads((VENDORED / name).read_text(encoding="utf-8"))


# ---- registries ----


def upstream_documents():
    return {name: read_json(UPSTREAM + path) for name, path in UPSTREAM_COPIES.items()}


def vendored_documents():
    return {name: vendored(name) for name in UPSTREAM_COPIES}


def registry_for(documents, catalog):
    """Every schema under the URI its $refs name. The A2UI message schemas keep their text. `catalog` is the surface catalog."""
    agent = documents["v1_0/agent_to_renderer.json"]
    renderer = documents["v1_0/renderer_to_agent.json"]
    common = documents["v1_0/common_types.json"]
    basic = documents["v1_0/basic_catalog.json"]
    state = vendored("health-builder-state.schema.json")
    tools = vendored("health-builder-agent-tools.schema.json")
    wire = vendored("health-builder-wire.schema.json")
    model_resources = vendored("model-resources.schema.json")

    resources = [(document["$id"], Resource.from_contents(document)) for document in (agent, renderer, common, basic, state, tools, wire)]
    resources += [
        # The agent envelope names its catalog by a relative reference.
        (urljoin(agent["$id"], "catalog.json"), Resource.from_contents(catalog)),
        (urljoin(catalog["$id"], "common_types.json"), Resource.from_contents(common)),
        (urljoin(basic["$id"], "common_types.json"), Resource.from_contents(common)),
        (catalog["$id"], Resource.from_contents(catalog)),
        # The lab schemas name the upstream message schemas under their own base URI.
        (LAB_BASE + "v1_0/agent_to_renderer.json", Resource.from_contents(agent)),
        (LAB_BASE + "v1_0/renderer_to_agent.json", Resource.from_contents(renderer)),
        (LAB_BASE + "v1_0/common_types.json", Resource.from_contents(common)),
        (LAB_BASE + "v1_0/catalog.json", Resource.from_contents(catalog)),
        # A definition-only schema has no root and no $id. It is registered by URI and consumed through a $defs pointer.
        (MODEL_RESOURCES_URI, Resource.from_contents(model_resources)),
    ]
    return Registry().with_resources(resources)


def validator_for(reference, registry):
    return Draft202012Validator({"$ref": reference}, registry=registry)


def errors_of(validator, instance):
    return sorted(validator.iter_errors(instance), key=lambda error: list(error.absolute_path))


def expect_valid(validator, instance, label):
    errors = errors_of(validator, instance)
    if errors:
        first = errors[0]
        raise ValueError(f"{label} is not valid at /{'/'.join(map(str, first.absolute_path))}: {first.message[:300]}")


def expect_invalid(validator, instance, label):
    if not errors_of(validator, instance):
        raise ValueError(f"{label} must be rejected, and it passed.")


AGENT_MESSAGE = "https://a2ui.org/specification/v1_0/agent_to_renderer.json"


# ---- vendored check ----


def verify_vendored():
    documents = vendored_documents()
    health = vendored("health-builder-catalog.json")
    basic = documents["v1_0/basic_catalog.json"]
    lab_files = [
        "health-builder-catalog.json", "health-builder-state.schema.json", "health-builder-agent-tools.schema.json",
        "health-builder-wire.schema.json", "model-resources.schema.json",
    ]

    for name, document in [*documents.items(), *((name, vendored(name)) for name in lab_files)]:
        # Upstream patterns use ECMAScript syntax, not Python's regex dialect.
        Draft202012Validator.check_schema(document, format_checker=None)
    print(f"{len(documents) + len(lab_files)} vendored schemas are valid Draft 2020-12.")

    if health["$id"] != HEALTH_CATALOG_ID or health["catalogId"] != HEALTH_CATALOG_ID:
        raise ValueError("The health catalog id and $id differ from the frozen catalog id.")
    if health["protocolVersion"] != "1.0":
        raise ValueError("The health catalog is not for A2UI v1.0.")
    if sorted(health["components"]) != sorted(BASIC_COMPONENTS + HEALTH_COMPONENTS):
        raise ValueError("The health catalog holds other components than the 14 Basic ones and the 8 health ones.")
    for name in BASIC_COMPONENTS:
        if health["components"][name] != basic["components"][name]:
            raise ValueError(f"The health catalog changed the upstream Basic component {name}.")
    if health["functions"] != basic["functions"]:
        raise ValueError("The health catalog changed the upstream Basic functions.")
    if health["$defs"]["Weight"] != basic["$defs"]["Weight"]:
        raise ValueError("The health catalog changed the upstream Weight definition.")
    print("The health catalog keeps the 14 Basic components, all functions and Weight unchanged, and adds 8 health components.")

    registry = registry_for(documents, health)
    agent = validator_for(AGENT_MESSAGE, registry)
    for message in SAMPLE_AGENT_MESSAGES:
        expect_valid(agent, message, "A sample agent message")
    for label, message in REJECTED_AGENT_MESSAGES:
        expect_invalid(agent, message, label)

    basic_agent = validator_for(AGENT_MESSAGE, registry_for(documents, basic))
    for message in SAMPLE_BASIC_MESSAGES:
        expect_valid(basic_agent, message, "A sample Basic Catalog message")
    print(f"{len(SAMPLE_AGENT_MESSAGES)} health-catalog and {len(SAMPLE_BASIC_MESSAGES)} Basic-catalog samples pass. {len(REJECTED_AGENT_MESSAGES)} bad ones are rejected.")
    verify_catalog(registry)

    turn = validator_for(LAB_BASE + "health-builder-wire.schema.json#/$defs/RendererTurnMessage", registry)
    for message in SAMPLE_RENDERER_MESSAGES:
        expect_valid(turn, message, "A sample renderer message")
    for label, message in REJECTED_RENDERER_MESSAGES:
        expect_invalid(turn, message, label)
    print(f"{len(SAMPLE_RENDERER_MESSAGES)} renderer samples pass. {len(REJECTED_RENDERER_MESSAGES)} bad ones are rejected.")

    check_transcript(SAMPLE_AGENT_MESSAGES + [CREATE], registry)
    for label, messages, expected in REJECTED_TRANSCRIPTS:
        try:
            check_transcript(messages, registry)
        except ValueError as error:
            if expected not in str(error):
                raise ValueError(f"{label} was rejected for another reason: {error}") from error
        else:
            raise ValueError(f"{label} must be rejected, and it passed.")
    print(f"A transcript that deletes and recreates its surface passes. {len(REJECTED_TRANSCRIPTS)} bad transcripts are rejected.")

    expect_valid(validator_for(LAB_BASE + "health-builder-wire.schema.json#/$defs/StarterWorkloadCatalog", registry),
                 vendored("starter-workloads.json"), "starter-workloads.json")
    print("starter-workloads.json matches the wire contract.")

    fixture = LAB / "backend" / "Fixtures" / "reviewed-plan.json"
    if fixture.exists():
        validate_model(json.loads(fixture.read_text(encoding="utf-8"))["after"], registry)
        print("The reviewed-plan model matches model-resources.schema.json.")
    print("Vendored schemas and the health builder catalog pass.")


def message(kind, body):
    return {"version": "1.0", kind: body}


SURFACE = "health-builder"
CHROME = [
    {"id": "strip", "component": "HealthMilestoneStrip", "milestones": {"@path": "/milestones"},
     "selectAction": {"event": {"name": "select_stage", "context": {}}}},
    {"id": "readiness", "component": "HealthReadinessBar", "readiness": {"@path": "/readiness"}},
]
SAMPLE_AGENT_MESSAGES = [
    message("createSurface", {"surfaceId": SURFACE, "catalogId": HEALTH_CATALOG_ID, "dataModel": {"draft": {"note": ""}, "ui": {}}}),
    message("updateComponents", {"surfaceId": SURFACE, "components": [
        {"id": "root", "component": "Column", "children": ["strip", "readiness", "card", "preview", "ledger"]},
        *CHROME,
        {"id": "card", "component": "Card", "child": "body"},
        {"id": "body", "component": "Column", "children": ["note", "go"]},
        {"id": "note", "component": "TextField", "label": "Note", "value": {"@path": "/draft/note"},
         "@checks": [{"condition": {"@call": "required", "args": {"value": {"@path": "/draft/note"}}}, "message": "Add a note."}]},
        {"id": "go", "component": "Button", "child": "go-label", "variant": "primary",
         "action": {"event": {"name": "answer_question", "context": {"note": {"@path": "/draft/note"}}}}},
        {"id": "go-label", "component": "Text", "text": "Save"},
        {"id": "preview", "component": "HealthModelPreview", "model": {"@path": "/model"}, "diff": {"@path": "/diff"}},
        {"id": "ledger", "component": "HealthDiffLedger", "diff": {"@path": "/diff"}, "model": {"@path": "/model"}},
    ]}),
    message("updateDataModel", {"surfaceId": SURFACE, "path": "/draft/note", "value": "Checked."}),
    message("deleteSurface", {"surfaceId": SURFACE}),
]
REJECTED_AGENT_MESSAGES = [
    ("A component the catalog lacks", message("updateComponents", {"surfaceId": SURFACE, "components": [{"id": "root", "component": "Gauge"}]})),
    ("A health component without its required binding", message("updateComponents", {"surfaceId": SURFACE, "components": [{"id": "root", "component": "HealthModelPreview"}]})),
    ("A component with an unknown property", message("updateComponents", {"surfaceId": SURFACE, "components": [{"id": "root", "component": "Text", "text": "x", "colour": "red"}]})),
    ("A message of the wrong version", {"version": "0.8", "deleteSurface": {"surfaceId": SURFACE}}),
    ("A message with two kinds", {"version": "1.0", "deleteSurface": {"surfaceId": SURFACE}, "updateDataModel": {"surfaceId": SURFACE, "value": {}}}),
]
def surface_message(kind, **body):
    return message(kind, {"surfaceId": SURFACE, **body})


CREATE = SAMPLE_AGENT_MESSAGES[0]
DELETE = SAMPLE_AGENT_MESSAGES[3]
# (label, messages, a part of the expected error). Every message passes its schema, so only a surface rule can reject the transcript.
REJECTED_TRANSCRIPTS = [
    ("A createSurface that writes a server-owned root", [surface_message("createSurface", catalogId=HEALTH_CATALOG_ID, dataModel={"draft": {}, "model": {}})], "/model"),
    ("A createSurface without the health catalog id", [surface_message("createSurface")], "another catalog"),
    ("A second createSurface while the surface exists", [CREATE, CREATE], "Send deleteSurface first"),
    ("An updateDataModel after deleteSurface", [CREATE, DELETE, SAMPLE_AGENT_MESSAGES[2]], "before createSurface"),
    ("An updateComponents after deleteSurface", [CREATE, DELETE, SAMPLE_AGENT_MESSAGES[1]], "before createSurface"),
    ("A renderer function call from the agent", [CREATE, message("callRendererFunction", {"functionCallId": "c1", "callFunction": {"@call": "required", "args": {"value": 1}, "catalogId": HEALTH_CATALOG_ID}})], "takes only"),
]
SAMPLE_BASIC_MESSAGES = [
    {"version": "1.0", "createSurface": {"surfaceId": "gallery", "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}},
    {"version": "1.0", "updateComponents": {"surfaceId": "gallery", "components": [{"id": "root", "component": "Text", "text": "Hello"}]}},
]
ACTION = {"name": "go", "surfaceId": SURFACE, "sourceComponentId": "go", "timestamp": "2026-12-09T00:00:00Z", "context": {}}
SAMPLE_RENDERER_MESSAGES = [
    message("action", ACTION),
    message("action", {**ACTION, "name": "chat_message", "userMessage": "Why?", "sourceComponentId": "chat-rail"}),
    message("error", {"code": "VALIDATION_FAILED", "surfaceId": SURFACE, "path": "/components/0/text", "message": "Bad."}),
]
REJECTED_RENDERER_MESSAGES = [
    ("A chat message without its text", message("action", {**ACTION, "name": "chat_message", "sourceComponentId": "chat-rail"})),
    ("A chat message from another component", message("action", {**ACTION, "name": "chat_message", "userMessage": "Hi"})),
    ("An action without context", message("action", {key: value for key, value in ACTION.items() if key != "context"})),
    ("A renderer function call", message("callAgentFunction", {"surfaceId": SURFACE, "functionCallId": "c1", "callFunction": {"call": "required", "args": {"value": 1}}})),
    ("A message of the wrong version", {"version": "0.8", "action": ACTION}),
]


# ---- the CloudHealth model ----


def validate_model(model, registry):
    """Entities, relationships and signal definitions against the $defs of the definition-only schema. No override."""
    targets = {
        "entities": validator_for(MODEL_RESOURCES_URI + "#/$defs/entity", registry),
        "relationships": validator_for(MODEL_RESOURCES_URI + "#/$defs/relationship", registry),
        "signalDefinitions": validator_for(MODEL_RESOURCES_URI + "#/$defs/signalDefinition", registry),
    }
    name = validator_for(MODEL_RESOURCES_URI + "#/$defs/armName", registry)
    names = {}
    for kind, validator in targets.items():
        for index, item in enumerate(model.get(kind, [])):
            expect_valid(name, item["name"], f"The name of {kind}/{index}")
            expect_valid(validator, item["properties"], f"{kind}/{index} ({item['name']})")
            if names.setdefault((kind, item["name"].lower()), index) != index:
                raise ValueError(f"{kind} holds the name {item['name']} more than once.")

    entity_names = {item["name"].lower() for item in model.get("entities", [])}
    for link in model.get("relationships", []):
        for end in ("parentEntityName", "childEntityName"):
            if link["properties"][end].lower() not in entity_names:
                raise ValueError(f"Relationship {link['name']} names {link['properties'][end]}, which is not an entity.")
    return len(model.get("entities", []))


def find_model(document):
    """The model of a bare model, a compiled preview, a session snapshot or a surface data model."""
    for path in (
        (), ("model",), ("compiledPreview", "model"), ("state", "compiledPreview", "model"),
        ("snapshot", "compiledPreview", "model"), ("surface", "dataModel", "model"),
    ):
        node = document
        for key in path:
            node = node.get(key) if isinstance(node, dict) else None
        if isinstance(node, dict) and "entities" in node:
            return node
    raise ValueError("The document holds no model with entities.")


def verify_model(source, registry):
    count = validate_model(find_model(read_json(source)), registry)
    print(f"The compiled model has {count} entities and matches model-resources.schema.json.")


# ---- the builder transcript ----


def data_root(path):
    parts = path.split("/")
    return parts[1] if len(parts) > 1 else ""


def classify(line):
    """(direction, message, turn) of a wrapped transcript record or a raw message."""
    if "direction" in line and "message" in line:
        return line["direction"], line["message"], line.get("turnId")
    if any(kind in line for kind in AGENT_KINDS + OTHER_AGENT_KINDS):
        return "agent_to_renderer", line, None
    return "renderer_to_agent", line, None


def verify_transcript(source, registry):
    lines = [json.loads(text) for text in read_text(source).splitlines() if text.strip()]
    counts = check_transcript(lines, registry)
    print(f"The transcript holds {counts['agent_to_renderer']} agent_to_renderer and {counts['renderer_to_agent']} renderer_to_agent messages. All pass.")


def check_transcript(lines, registry):
    """Every line against its schema, then the surface rules of a builder session. Raises ValueError on the first fault."""
    agent = validator_for(AGENT_MESSAGE, registry)
    renderer = validator_for(LAB_BASE + "health-builder-wire.schema.json#/$defs/RendererTurnMessage", registry)
    wrapped = validator_for(LAB_BASE + "health-builder-wire.schema.json#/$defs/TranscriptRecord", registry)

    if not lines:
        raise ValueError("The transcript is empty.")

    surface = None
    counts = {"agent_to_renderer": 0, "renderer_to_agent": 0}
    for index, line in enumerate(lines):
        direction, body, _ = classify(line)
        if direction not in counts:
            raise ValueError(f"Line {index + 1} has the unknown direction {direction}.")
        if "direction" in line:
            expect_valid(wrapped, line, f"Transcript line {index + 1}")
        expect_valid(agent if direction == "agent_to_renderer" else renderer, body, f"Transcript line {index + 1} ({direction})")
        counts[direction] += 1

        if direction == "agent_to_renderer":
            kind = next((name for name in AGENT_KINDS if name in body), None)
            if kind is None:
                sent = ", ".join(key for key in body if key != "version")
                raise ValueError(f"Line {index + 1} sends {sent}. A builder surface takes only {', '.join(AGENT_KINDS)}.")
            content = body[kind]
            if kind == "createSurface":
                if surface is not None:
                    raise ValueError(f"Line {index + 1} creates a surface while {surface} exists. Send deleteSurface first.")
                if content.get("catalogId") != HEALTH_CATALOG_ID:
                    raise ValueError(f"Line {index + 1} creates a surface for another catalog.")
                for root in content.get("dataModel", {}):
                    if root not in WRITABLE_ROOTS:
                        raise ValueError(f"Line {index + 1} creates the data model root /{root}. Only /draft and /ui are writable.")
                surface = content["surfaceId"]
            elif surface is None:
                raise ValueError(f"Line {index + 1} sends {kind} before createSurface.")
            elif kind == "updateDataModel" and data_root(content.get("path", "")) not in WRITABLE_ROOTS:
                raise ValueError(f"Line {index + 1} writes {content.get('path', 'the whole data model')}. Only /draft and /ui are writable.")
            if content["surfaceId"] != surface:
                raise ValueError(f"Line {index + 1} targets the surface {content['surfaceId']}, not {surface}.")
            if kind == "deleteSurface":
                surface = None
        elif "action" in body and surface is not None and body["action"]["surfaceId"] != surface:
            raise ValueError(f"Line {index + 1} acts on the surface {body['action']['surfaceId']}, not {surface}.")

    return counts


# ---- the health graph catalog (--catalog) ----

# An entity list is the children of a canvas, and a signal list is the children of an entity. nodes and signals are their aliases.
SPELLINGS = {"children": ("children", "children"), "aliases": ("nodes", "signals")}


def graph_message(kind, **body):
    return {"version": "1.0", kind: {"surfaceId": "graph-demo", **body}}


def canvas(entities, **more):
    """The canvas of the static graph. `entities` is the property that lists its entities: children, or its alias nodes."""
    return {"id": "graph", "component": "HealthGraphCanvas", entities: ["web", "api", "db"], "edges": ["web-api", "api-db"],
            "layoutMode": "vertical", "showSignals": {"@path": "/ui/showSignals"}, "selectedEntityId": {"@path": "/ui/selected"},
            "selectAction": {"event": {"name": "select_entity", "context": {"source": "graph"}}},
            "moveAction": {"event": {"name": "move_entity", "context": {"source": "graph"}}}, **more}


def static_graph(nodes, signals):
    """Every part is a component. `signals` is the property that lists the signal rows of an entity: children, or its alias signals."""
    return [
        {"id": "root", "component": "Column", "children": ["graph"]},
        canvas(nodes),
        {"id": "web", "component": "HealthEntityNode", "label": "Web app", "state": "Healthy", "icon": "web", signals: ["web-p95"],
         "position": {"x": 40, "y": {"@path": "/ui/webTop"}}},
        {"id": "api", "component": "HealthEntityNode", "label": {"@path": "/draft/apiName"}, "state": {"@path": "/ui/apiState"},
         "impact": "Limited", "badge": "changed", "collapsed": {"@path": "/ui/apiCollapsed"}, signals: ["api-errors"],
         "position": {"@path": "/ui/apiPosition"}},
        {"id": "db", "component": "HealthEntityNode", "label": "Database", "state": "Unhealthy", "showSignals": False},
        {"id": "web-p95", "component": "HealthSignalRow", "label": "P95 latency", "state": "Healthy", "value": 120, "series": [110, 118, 120],
         "signalKind": "AzureResourceMetric", "unit": "ms", "verification": "verified"},
        {"id": "api-errors", "component": "HealthSignalRow", "label": "Error rate", "state": {"@path": "/ui/apiState"}, "value": {"@path": "/ui/errorRate"},
         "series": {"@path": "/ui/errorSeries"}, "signalKind": {"@path": "/ui/kind"}, "unit": {"@path": "/ui/unit"}, "verification": {"@path": "/ui/verification"}},
        {"id": "web-api", "component": "HealthRelationshipEdge", "source": "web", "target": "api", "label": "calls",
         "rollup": {"policy": "MinHealthy", "impact": "Limited", "weight": 2, "threshold": 1}},
        {"id": "api-db", "component": "HealthRelationshipEdge", "source": "api", "target": "db", "badge": "added",
         "rollup": {"policy": {"@path": "/ui/policy"}, "impact": {"@path": "/ui/impact"}, "weight": {"@path": "/ui/weight"}, "threshold": {"@path": "/ui/threshold"}}},
    ]


def templated_graph(nodes, signals):
    """The lists are templates over /draft. The data model holds the entities, the signal rows and the edges."""
    return [
        {"id": "root", "component": "HealthGraphCanvas", nodes: {"componentId": "node", "path": "/draft/nodes"},
         "edges": {"componentId": "edge", "path": "/draft/edges"}, "layoutMode": {"@path": "/ui/layout"},
         "moveAction": {"event": {"name": "move_entity"}}},
        {"id": "node", "component": "HealthEntityNode", "entityId": {"@path": "id"}, "label": {"@path": "name"}, "state": {"@path": "state"},
         "impact": {"@path": "impact"}, "collapsed": {"@path": "collapsed"}, "position": {"@path": "position"},
         signals: {"componentId": "signal", "path": "signals"}},
        {"id": "signal", "component": "HealthSignalRow", "label": {"@path": "name"}, "state": {"@path": "state"},
         "value": {"@path": "value"}, "series": {"@path": "series"}, "signalKind": {"@path": "kind"}, "unit": {"@path": "unit"},
         "verification": {"@path": "verification"}},
        {"id": "edge", "component": "HealthRelationshipEdge", "source": {"@path": "from"}, "target": {"@path": "to"},
         "label": {"@path": "label"}, "rollup": {"@path": "rollup"}},
    ]


TEMPLATED_DATA = {"draft": {
    "nodes": [{"id": "web", "name": "Web app", "state": "Healthy", "position": {"x": 0, "y": 0}, "signals": [
                  {"name": "P95", "state": "Healthy", "value": 120, "unit": "ms", "kind": "LogAnalyticsQuery", "verification": "not_run", "series": [1, 2, 3]}]},
              {"id": "api", "name": "Orders API", "state": "Degraded", "impact": "Limited", "signals": []}],
    "edges": [{"from": "web", "to": "api", "label": "calls", "rollup": {"policy": "WorstOf", "weight": 3}}]}}
PREVIEW = {"id": "preview", "component": "HealthModelPreview", "model": {"@path": "/model"}, "diff": {"@path": "/diff"},
           "selectedEntityId": {"@path": "/ui/selected"}, "layoutMode": "horizontal", "selectAction": {"event": {"name": "select_entity"}}}


def patched_graph(nodes):
    """Patches that add, reparent, update, collapse and move the parts of a graph, by component and by data."""
    return [
        graph_message("updateComponents", components=[{**canvas(nodes), nodes: ["db", "api", "web", "cache"], "edges": ["web-api", "api-db", "api-cache"]},
                                                      {"id": "cache", "component": "HealthEntityNode", "label": "Cache"},
                                                      {"id": "api-cache", "component": "HealthRelationshipEdge", "source": "api", "target": "cache"}]),
        graph_message("updateComponents", components=[{"id": "api-db", "component": "HealthRelationshipEdge", "source": "web", "target": "db", "label": "reads", "rollup": "BestOf"}]),
        graph_message("updateDataModel", path="/draft/nodes/0/state", value="Unhealthy"),
        graph_message("updateDataModel", path="/draft/nodes/-", value={"id": "db", "name": "Database", "signals": []}),
        graph_message("updateDataModel", path="/draft/nodes/0/signals/-", value={"name": "Errors", "state": "Degraded", "value": 2.4}),
        graph_message("updateDataModel", path="/draft/nodes/1/collapsed", value=True),
        graph_message("updateDataModel", path="/draft/edges/0/label", value=None),
        graph_message("updateDataModel", path="/draft/nodes/0/position", value={"x": 240, "y": 96}),
        graph_message("updateComponents", components=[{"id": "web", "component": "HealthEntityNode", "label": "Web app", "position": {"x": 240, "y": 96}}]),
    ]


# Each batch is one surface: the static, the templated and the patched graph in each spelling, and the preview.
GRAPH_ACCEPTED = {
    "preview": [graph_message("updateComponents", components=[{"id": "root", "component": "Column", "children": ["preview"]}, PREVIEW,
                                                              {"id": "model-only", "component": "HealthModelPreview", "model": {"@path": "/model"}}])],
}
for spelling, (nodes, signals) in SPELLINGS.items():
    GRAPH_ACCEPTED |= {
        f"static graph with {spelling}": [graph_message("createSurface", catalogId=HEALTH_CATALOG_ID, components=static_graph(nodes, signals))],
        f"templated graph with {spelling}": [graph_message("createSurface", catalogId=HEALTH_CATALOG_ID,
                                                           components=templated_graph(nodes, signals), dataModel=TEMPLATED_DATA)],
        f"patched graph with {spelling}": patched_graph(nodes),
    }


def update(**component):
    return graph_message("updateComponents", components=[component])


def entity(**more):
    return {"id": "n", "component": "HealthEntityNode", "label": "N", **more}


def signal_row(**more):
    return {"id": "s", "component": "HealthSignalRow", "label": "S", **more}


def link(**more):
    return {"id": "e", "component": "HealthRelationshipEdge", "source": "a", "target": "b", **more}


# A catalog that accepts anything proves nothing, so each of these must fail. Each is one edit of a message that the catalog accepts.
GRAPH_REJECTED = {
    "canvas with children and nodes": update(**canvas("children"), nodes=["web"]),
    "canvas without children and nodes": update(**{key: value for key, value in canvas("children").items() if key != "children"}),
    "entity with children and signals": update(**entity(children=["s"], signals=["s"])),
    "edge list as a string": update(**canvas("children", edges="web-api")),
    "unknown state": update(**entity(state="Great")),
    "unknown property": update(**entity(x=10)),
    "series with a string": update(**signal_row(series=["a"])),
    "edge without a target": update(id="e", component="HealthRelationshipEdge", source="a"),
    "preview with a literal model": update(id="p", component="HealthModelPreview", model="x"),
    "position without y": update(**entity(position={"x": 1})),
    "position as a string": update(**entity(position="10,20")),
    "move action as a string": update(**canvas("children", moveAction="move")),
    "unknown signal kind": update(**signal_row(signalKind="Gauge")),
    "unknown verification": update(**signal_row(verification="passed")),
    "unit as a number": update(**signal_row(unit=5)),
    "rollup with an unknown member": update(**link(rollup={"bias": 1})),
    "rollup with a weight as a string": update(**link(rollup={"weight": "heavy"})),
}
for slot in ("children", "nodes"):
    GRAPH_REJECTED |= {
        f"canvas {slot} as a string": update(**canvas(slot, **{slot: "web"})),
        f"canvas {slot} template without a path": update(**canvas(slot, **{slot: {"componentId": "node"}})),
    }
for slot in ("children", "signals"):
    GRAPH_REJECTED |= {
        f"entity {slot} as a string": update(**entity(**{slot: "s"})),
        f"entity {slot} template without a path": update(**entity(**{slot: {"componentId": "s"}})),
    }


def verify_catalog(registry):
    """The graph components of the catalog against the frozen schemas, and the catalog against the wire contract."""
    catalog = vendored("health-builder-catalog.json")
    listed = {option["$ref"].rsplit("/", 1)[-1] for option in catalog["$defs"]["anyComponent"]["oneOf"]}
    if set(catalog["components"]) != listed or not set(GRAPH_COMPONENTS) <= listed:
        raise ValueError(f"The catalog holds {len(catalog['components'])} components and lists {len(listed)} in anyComponent.")
    wire = validator_for(LAB_BASE + "health-builder-wire.schema.json#/$defs/CatalogDocument", registry)
    expect_valid(wire, catalog, "The catalog")
    # A wire contract that accepts any catalog proves nothing, so each drift must fail.
    expect_invalid(wire, {**catalog, "components": {**catalog["components"], "Gauge": {"type": "object"}}}, "A catalog with a component more")
    expect_invalid(wire, {**catalog, "components": {key: value for key, value in catalog["components"].items() if key != "HealthSignalRow"}},
                   "A catalog with a component less")
    agent = validator_for(AGENT_MESSAGE, registry)
    accepted = 0
    for label, messages in GRAPH_ACCEPTED.items():
        for item in messages:
            expect_valid(agent, item, f"The {label}")
            accepted += 1
    for label, item in GRAPH_REJECTED.items():
        expect_invalid(agent, item, f"A message with {label}")
    print(f"draft202012-ok: the catalog accepts {accepted} graph messages and rejects {len(GRAPH_REJECTED)} invalid ones.")


# ---- the live reviewed-plan replay (the original check) ----


def verify(base):
    documents = upstream_documents()
    agent = documents["v1_0/agent_to_renderer.json"]
    renderer = documents["v1_0/renderer_to_agent.json"]
    common = documents["v1_0/common_types.json"]
    catalog = documents["v1_0/basic_catalog.json"]
    for schema in documents.values():
        Draft202012Validator.check_schema(schema, format_checker=None)
    registry = Registry().with_resources(
        (schema["$id"], Resource.from_contents(schema)) for schema in (agent, renderer, common, catalog)
    )
    # The agent envelope's catalog reference is resolved with the selected catalog.
    registry = registry.with_resources([
        (urljoin(agent["$id"], "catalog.json"), Resource.from_contents(catalog)),
        (urljoin(catalog["$id"], "common_types.json"), Resource.from_contents(common)),
    ])
    validator = Draft202012Validator(agent, registry=registry)

    example = read_json(UPSTREAM + BASIC + "examples/scaffold-simple-text.json")
    for item in example["messages"]:
        validator.validate(item)

    with urlopen(base + "/api/fixtures/reviewed-plan/a2ui", timeout=15) as response:
        if response.headers.get_content_type() != "application/x-ndjson":
            raise ValueError("The lab replay is not served as NDJSON.")
        creation, before, components, after = (json.loads(line) for line in response)
    for item in (creation, before, components, after):
        validator.validate(item)

    surface = creation["createSurface"]["surfaceId"]
    if creation["createSurface"]["catalogId"] != catalog["catalogId"]:
        raise ValueError("The replay does not select the Basic Catalog.")
    if any(update["surfaceId"] != surface for update in (
        before["updateDataModel"], components["updateComponents"], after["updateDataModel"]
    )):
        raise ValueError("All replay updates must target the created surface.")
    if not any(component["id"] == "root" for component in components["updateComponents"]["components"]):
        raise ValueError("The replay does not mount the canonical root component.")

    fixture = read_json(base + "/api/fixtures/reviewed-plan")
    revised = after["updateDataModel"]["value"]
    if before["updateDataModel"]["value"]["model"] != fixture["before"] or (
        revised["model"], revised["diff"]
    ) != (fixture["after"], fixture["diff"]):
        raise ValueError("The replay does not match the fixture's before, after, and diff.")
    print("The lab replay and upstream example pass A2UI v1.0 Basic Catalog validation.")


def builder_registry(offline):
    """The pinned upstream schemas, or the vendored copies offline. With the network, the copies must equal upstream."""
    vendored_copies = vendored_documents()
    if offline:
        documents = vendored_copies
    else:
        documents = upstream_documents()
        for name, document in documents.items():
            if document != vendored_copies[name]:
                raise ValueError(f"The vendored {name} differs from upstream revision {REVISION}.")
        print(f"The vendored A2UI schemas equal upstream revision {REVISION[:12]}.")
    return registry_for(documents, vendored("health-builder-catalog.json"))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("base_url", nargs="?", default="http://127.0.0.1:5081", help="the lab base URL for the replay check")
    parser.add_argument("--verify-vendored", action="store_true", help="check the vendored schemas and the health builder catalog offline")
    parser.add_argument("--catalog", action="store_true", help="check the health graph components of the catalog and its wire contract offline")
    parser.add_argument("--builder-transcript", metavar="PATH_OR_URL", help="an NDJSON transcript of a builder session")
    parser.add_argument("--builder-model", metavar="PATH_OR_URL", help="a compiled preview, a model or a session snapshot as JSON")
    parser.add_argument("--offline", action="store_true", help="use the vendored schemas instead of the pinned upstream ones")
    args = parser.parse_args()

    if args.verify_vendored:
        verify_vendored()
    if args.catalog:
        verify_catalog(registry_for(vendored_documents(), vendored("health-builder-catalog.json")))
    if args.builder_transcript or args.builder_model:
        registry = builder_registry(args.offline or args.verify_vendored)
        if args.builder_transcript:
            verify_transcript(args.builder_transcript, registry)
        if args.builder_model:
            verify_model(args.builder_model, registry)
    if not (args.verify_vendored or args.catalog or args.builder_transcript or args.builder_model):
        verify(args.base_url.rstrip("/"))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError) as error:
        print(f"FAILED: {error}", file=sys.stderr)
        sys.exit(1)
