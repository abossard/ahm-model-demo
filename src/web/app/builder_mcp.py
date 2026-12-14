"""Authenticated MCP tools and sandboxed Views for Health Pulse."""

import hashlib
import logging
from urllib.parse import urlsplit

from azure.core.exceptions import AzureError
from fastapi.responses import HTMLResponse, PlainTextResponse
from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.lowlevel.helper_types import ReadResourceContents
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request

from builder import BuilderInput
from builder_apply import BuilderConflict
from config import INSTRUCTION_MAX_CHARS, MAX_BUILDER_RESOURCES
from contracts.show_me import HANDLES_SCHEMA
from obo import ConsentRequired, InteractionRequired
from sessions_store import SessionLimit, SessionNotFound, StoreUnavailable, TaskLimit
from task_runner import AgentsBusy, TaskRunning, UserBusy

URI = "ui://health-models/builder-v1.html"
DIAGRAM_URI = "ui://health-models/diagram-v1.html"
DIAGRAM_TOOL = "show_health_model_diagram"
MIME = "text/html;profile=mcp-app"
EXTENSION = "io.modelcontextprotocol/ui"
VIEW_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-forms"
LOG = logging.getLogger("ahm-demo")


def obj(properties, required=()):
    return {"type": "object", "properties": properties, "additionalProperties": False, "required": list(required)}


def string(limit):
    return {"type": "string", "minLength": 1, "maxLength": limit}


ARM_ID = string(2048)
SESSION = {**string(64), "pattern": "^[A-Za-z0-9_-]+$"}
SEQUENCE = {"type": "integer", "minimum": 1, "maximum": 999999999}
PROPOSAL = {"sessionId": SESSION, "proposalSeq": SEQUENCE, "proposalId": string(128)}
LEDGER_COUNT = {"type": "integer", "minimum": 0}
ROW = obj({"resourceId": ARM_ID, "displayName": string(120), "purpose": string(800),
           "impact": {"enum": ["Standard", "Limited", "Suppressed"]}}, ("resourceId", "purpose", "impact"))
REVIEWED = {"sessionId": SESSION, "analysisSeq": SEQUENCE,
            "rows": {"type": "array", "minItems": 1, "maxItems": MAX_BUILDER_RESOURCES, "items": ROW}}
TURN = {"showMeHandles": HANDLES_SCHEMA}

STATE = {"enum": ["Healthy", "Degraded", "Unhealthy", "Unknown", "Deleted"]}
SIGNAL_FIELDS = {
    "name": string(512), "displayName": {"type": ["string", "null"], "maxLength": 1024},
    "healthState": STATE, "value": {"type": ["string", "number", "null"], "maxLength": 1024},
}
ENTITY_FIELDS = {
    "name": string(512), "displayName": string(1024), "healthState": STATE, "impact": string(128),
    "signals": {"type": "array", "maxItems": 24, "items": obj(SIGNAL_FIELDS, SIGNAL_FIELDS)},
}
COUNT = {"type": "integer", "minimum": 0}
DIAGRAM_ENTITY = obj({**ENTITY_FIELDS, "signalCount": COUNT}, ENTITY_FIELDS)
DIAGRAM_INPUT = obj({"diagram": obj({
    "anchor": {"anyOf": [DIAGRAM_ENTITY, {"type": "null"}]},
    "neighbors": {"type": "array", "items": DIAGRAM_ENTITY, "maxItems": 6},
    "leaf": {"type": "boolean"}, "timeLabel": string(200), "neighborCount": COUNT,
}, ("anchor", "neighbors", "leaf"))})


def ids():
    return {"type": "array", "items": ARM_ID, "maxItems": MAX_BUILDER_RESOURCES, "uniqueItems": True}


def names(limit=100):
    return {"type": "array", "items": string(240), "maxItems": limit, "uniqueItems": True}


V2_SELECTION = obj({
    "workloadId": {"type": "string", "maxLength": 120}, "workloadIds": names(),
    "architectureId": {"type": "string", "maxLength": 120},
    "architectureFlavors": {"type": "object", "maxProperties": 100,
                            "additionalProperties": {"type": "string", "maxLength": 120}},
    "outcomeId": {"type": ["string", "null"], "maxLength": 120}, "outcomeIds": names(),
    "focusId": {"type": ["string", "null"], "maxLength": 120}, "focusIds": names(),
    "selectedResourceTypes": names(),
}, ("workloadIds", "outcomeIds", "focusIds", "selectedResourceTypes"))
V3_PARTIAL_SELECTION = obj({
    "workloadId": {"type": "string", "maxLength": 120}, "workloadIds": names(),
    "architectureId": {"type": "string", "maxLength": 120},
    "architectureFlavors": {"type": "object", "maxProperties": 100,
                            "additionalProperties": {"type": "string", "maxLength": 120}},
    "outcomeId": {"type": ["string", "null"], "maxLength": 120}, "outcomeIds": names(),
    "focusId": {"type": ["string", "null"], "maxLength": 120}, "focusIds": names(),
    "selectedResourceTypes": names(),
})
V2_RESPONSE = {
    "oneOf": [
        obj({"state": {"const": "answered"}, "value": {
            "anyOf": [{"type": "boolean"}, {"type": "number"}, string(800), names(12)]
        }}, ("state", "value")),
        obj({"state": {"enum": ["unknown", "declined", "cleared"]}}, ("state",)),
    ]
}
V3_RESPONSE = {
    "oneOf": [
        obj({"state": {"const": "answered"}, "value": {
            "anyOf": [{"type": "boolean"}, {"type": "number"}, string(800), names(12)]
        }}, ("state", "value")),
        obj({"state": {"enum": ["unknown", "declined", "cleared", "deferred"]}}, ("state",)),
    ]
}
V2_EDITS = {"type": "array", "maxItems": 100, "items": obj({
    "questionId": string(128), "response": V2_RESPONSE,
}, ("questionId", "response"))}
V3_EDITS = {"type": "array", "maxItems": 100, "items": obj({
    "questionId": string(128), "response": V3_RESPONSE,
}, ("questionId", "response"))}
STEERING_INTENT = {"enum": ["availability", "latency", "alerts", "assumptions", "outcomes", "resilience", "custom"]}
STEERING_OBJECT = obj({
    "text": {"type": "string", "maxLength": INSTRUCTION_MAX_CHARS},
    "intent": STEERING_INTENT,
    "targetNodeIds": names(32),
    "targetResourceIds": ids(),
})


TOOLS = {
    "builder_open": ("state", "Open the health model builder or restore a saved workload.",
                     obj({"sessionId": SESSION, "version": {"enum": ["v1", "v2", "v3"]}})),
    "builder_switch_version": ("switch_version", "Switch between independent builder drafts.",
                               obj({"sessionId": SESSION, "version": {"enum": ["v1", "v2", "v3"]}}, ("version",))),
    "builder_inventory": ("inventory", "List Azure resource groups or the resources in a group.", obj({"groupId": ARM_ID})),
    "builder_analyze": ("analyze", "Analyze selected Azure resources in a Session.",
                        obj({**TURN, "sessionId": SESSION, "groupIds": ids(), "resourceIds": ids(), "destinationGroupId": ARM_ID,
                             "modelName": string(27)}, ("groupIds", "resourceIds", "destinationGroupId", "modelName"))),
    "builder_revise": ("revise", "Revise the reviewed workload plan. A recorded planning answer can supply the revision without a prompt.",
                       obj({**TURN, **REVIEWED, "prompt": string(INSTRUCTION_MAX_CHARS)}, REVIEWED)),
    "builder_propose": ("propose", "Compare designs for the confirmed workload.", obj({**TURN, **REVIEWED}, REVIEWED)),
    "builder_preview": ("preview", "Inspect one compiled model, layout, plan and modelspec.",
                        obj({**PROPOSAL, "ledgerCount": LEDGER_COUNT}, PROPOSAL)),
    "builder_create": ("create", "Create the confirmed design in the destination shown to the user.",
                       obj({**PROPOSAL, "ledgerCount": LEDGER_COUNT, "confirmed": {"const": True}}, (*PROPOSAL, "confirmed"))),
    "builder_open_model": ("open_model", "Open the model created by this Session, optionally with a tour of its signals.",
                           obj({"sessionId": SESSION, "proposalSeq": SEQUENCE, "tour": {"const": "created"}},
                               ("sessionId", "proposalSeq"))),
    "builder_grant_monitoring": ("grant_monitoring", "Grant Monitoring Reader as the signed-in user on the approved signal sources.",
                                 obj({"sessionId": SESSION, "proposalSeq": SEQUENCE, "confirmed": {"const": True}},
                                     ("sessionId", "proposalSeq", "confirmed"))),
    "builder_planning_open": ("planning", "Read the Session's canonical planning graph and answer ledger.",
                              obj({"sessionId": SESSION}, ("sessionId",))),
    "builder_planning_scope": ("planning_scope", "Update the active workload scope for a Session planning graph.",
                               obj({"sessionId": SESSION, "selection": {"type": "object"}},
                                   ("sessionId", "selection"))),
    "builder_planning_answer": ("planning_answer", "Record one typed planning-question response in the Session answer ledger.",
                                obj({
                                    "sessionId": SESSION,
                                    "questionId": string(128),
                                    "response": {"type": "object"},
                                }, ("sessionId", "questionId", "response"))),
    "builder_planning_clear": ("planning_clear_answer", "Clear one recorded planning-question response.",
                               obj({"sessionId": SESSION, "questionId": string(128)},
                                   ("sessionId", "questionId"))),
    "builder_planning_import": ("planning_import", "Validate and merge a request_for_answers.json document into the Session planning graph.",
                                obj({"sessionId": SESSION, "document": {"type": "object"}},
                                    ("sessionId", "document"))),
    "builder_open_question_graph": ("open_question_graph", "Open the Session's full-screen question graph.",
                                    obj({"sessionId": SESSION}, ("sessionId",))),
    "builder_v2_start": ("v2_start", "Compile a resource-only model from selected Azure resources.",
                         obj({"sessionId": SESSION, "groupIds": ids(), "resourceIds": ids(),
                              "destinationGroupId": ARM_ID, "modelName": string(27),
                              "version": {"enum": ["v2", "v3"]}, "autoAnalyze": {"type": "boolean"}},
                             ("groupIds", "resourceIds", "destinationGroupId", "modelName"))),
    "builder_v3_start": ("v3_start", "Start a unified V3 builder Session with instant baseline and dynamic workloads.",
                         obj({"sessionId": SESSION, "groupIds": ids(), "resourceIds": ids(),
                              "destinationGroupId": ARM_ID, "modelName": string(27),
                              "autoAnalyze": {"type": "boolean"}},
                             ("groupIds", "resourceIds", "destinationGroupId", "modelName"))),
    "builder_v2_update": ("v2_update", "Save a batch of planning decisions and update the model with the agent.",
                          obj({"sessionId": SESSION, "selection": V2_SELECTION, "answers": V2_EDITS,
                               "requestId": SESSION, "expectedLedgerCount": LEDGER_COUNT,
                               "refinement": {"type": "string", "maxLength": INSTRUCTION_MAX_CHARS},
                               "editDecisionId": string(128), "steering": STEERING_OBJECT},
                              ("sessionId", "selection", "answers", "requestId", "expectedLedgerCount"))),
    "builder_v2_navigate": ("v2_navigate", "Save the current interactive builder stage and lens.",
                            obj({"sessionId": SESSION,
                                 "stage": {"enum": ["resources", "resource-model", "workload", "customize", "active", "review"]},
                                 "reviewFrom": {"enum": ["resource-model", "workload", "customize", "active"]},
                                 "lens": {"enum": ["graph75", "balanced", "inputs70"]},
                                 "composition": {"enum": ["r4-1", "r4-2", "r4-3", "r4-4", "r4-5", "r4-6"]}},
                                ("sessionId", "stage"))),
    "builder_steer": ("steer", "Steer the builder with chat instructions, batch edits, reopened decisions, or gap shuffling.",
                      obj({"sessionId": SESSION,
                           "instruction": {"type": "string", "maxLength": INSTRUCTION_MAX_CHARS},
                           "intent": STEERING_INTENT,
                           "targetNodeIds": names(32),
                           "targetResourceIds": ids(),
                           "selection": V3_PARTIAL_SELECTION,
                           "edits": V3_EDITS,
                           "editDecisionId": string(128),
                           "reopenQuestionId": string(128),
                           "shuffle": {"type": "boolean"},
                           "runAgent": {"type": "boolean"},
                           "requestId": SESSION,
                           "expectedLedgerCount": LEDGER_COUNT},
                          ("sessionId",))),
}


def error_result(code, message):
    return types.CallToolResult(isError=True, content=[types.TextContent(type="text", text=message)],
                                structuredContent={"error": {"code": code, "message": message}})


class BuilderServer(Server):
    def get_capabilities(self, *args, **kwargs):
        capabilities = super().get_capabilities(*args, **kwargs)
        capabilities.extensions = {EXTENSION: {"mimeTypes": [MIME]}}
        return capabilities


class BuilderMCP:
    def __init__(self, authenticated, service, dist):
        self.authenticated = authenticated
        self.views = {URI: ("Health model builder", dist / "builder.html"),
                      DIAGRAM_URI: ("Health model diagram", dist / "diagram.html")}
        self.server = BuilderServer("Health model builder", version="1")

        @self.server.list_tools()
        async def list_tools():
            builder_tools = [types.Tool(name=name, description=description, inputSchema=schema,
                               _meta={"ui": {"resourceUri": URI, "visibility": ["app", "model"] if name == "builder_open" else ["app"]}})
                    for name, (_, description, schema) in TOOLS.items()]
            return [*builder_tools, types.Tool(
                name=DIAGRAM_TOOL, description="Show the selected entity, its neighbors and their signal readings. "
                "For a leaf, neighbors are its parents. Otherwise they are its dependencies.",
                inputSchema=DIAGRAM_INPUT, annotations=types.ToolAnnotations(readOnlyHint=True),
                _meta={"ui": {"resourceUri": DIAGRAM_URI, "visibility": ["app", "model"]}},
            )]

        @self.server.list_resources()
        async def list_resources():
            return [types.Resource(uri=uri, name=name, mimeType=MIME) for uri, (name, _) in self.views.items()]

        @self.server.read_resource()
        async def read_resource(uri):
            if str(uri) not in self.views:
                raise ValueError("Unknown View.")
            _, path = self.views[str(uri)]
            return [ReadResourceContents(path.read_text(encoding="utf-8"), MIME, {"ui": {"csp": {}}})]

        @self.server.call_tool()
        async def call_tool(name, arguments):
            if name == DIAGRAM_TOOL:
                return types.CallToolResult(structuredContent={"diagram": arguments.get("diagram")},
                                            content=[types.TextContent(type="text", text="Health model diagram")])
            if name not in TOOLS:
                return error_result("unknown_tool", "Unknown builder action.")
            caller = self.server.request_context.request.state.builder_caller
            try:
                result = await service(caller).perform(TOOLS[name][0], arguments)
            except (BuilderInput, ValueError, BuilderConflict) as error:
                return error_result("builder_request", str(error))
            except (AgentsBusy, UserBusy, TaskRunning):
                return error_result("task_running", "Another Task is running. Reopen your session when it finishes.")
            except (SessionLimit, TaskLimit):
                return error_result("limit_reached", "The Session or Task limit has been reached.")
            except SessionNotFound:
                return error_result("not_found", "This builder session is unavailable.")
            except StoreUnavailable:
                return error_result("store_unavailable", "The Session store is unavailable. Try again.")
            except InteractionRequired:
                return error_result("interaction_required", "Azure needs a fresh sign-in. Sign in again and reopen this builder Session.")
            except ConsentRequired:
                return error_result("consent_required", "An administrator of your directory must approve the app's delegated Azure access.")
            except AzureError as error:
                status = getattr(error, "status_code", None)
                LOG.warning("builder action=%s azure_status=%s error_type=%s", name, status, type(error).__name__)
                message = ("Your account needs Azure access at the selected scope." if status == 403 else
                           "Azure could not complete this action. Check the selected scope and try again.")
                return error_result("azure_error", message)
            except Exception:
                LOG.exception("builder action failed action=%s", name)
                return error_result("builder_failed", "The builder could not complete this action. Reopen the session and try again.")
            return types.CallToolResult(structuredContent=result, content=[types.TextContent(type="text", text=TOOLS[name][1])])

    async def __call__(self, scope, receive, send):
        request = Request(scope)
        origin = request.headers.get("origin")
        if origin:
            try:
                source = urlsplit(origin)
                allowed = source.netloc == request.headers.get("host") and source.scheme in ("http", "https")
            except ValueError:
                allowed = False
            if not allowed:
                await PlainTextResponse("Unexpected origin", status_code=403)(scope, receive, send)
                return
        request.state.builder_caller = await run_in_threadpool(self.authenticated, request)
        manager = StreamableHTTPSessionManager(self.server, json_response=True, stateless=True)
        async with manager.run():
            await manager.handle_request(scope, receive, send)

    def sandbox_view(self, uri, digest):
        # The first-party host serves exactly the document it read through MCP in an opaque-origin frame.
        try:
            html = self.views[uri][1].read_bytes()
        except FileNotFoundError:
            return PlainTextResponse("The View is unavailable.", status_code=404)
        if digest != hashlib.sha256(html).hexdigest():
            return PlainTextResponse("The View has changed. Reopen it.", status_code=404)
        return HTMLResponse(html, headers={"Content-Security-Policy": VIEW_POLICY})
