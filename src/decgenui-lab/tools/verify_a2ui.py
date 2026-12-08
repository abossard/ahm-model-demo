"""Check the live lab replay and an independent example against upstream A2UI v1.0."""

import json
import sys
from urllib.parse import urljoin
from urllib.request import urlopen

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

REVISION = "e832da6f4c03324164b0ce31fb73533c7ebb428d"
UPSTREAM = f"https://raw.githubusercontent.com/a2ui-project/a2ui/{REVISION}/"
SCHEMAS = "specification/v1_0/json/"
BASIC = "catalogs/basic/v1/"


def read_json(url):
    with urlopen(url, timeout=15) as response:
        return json.load(response)


def verify(base):
    agent = read_json(UPSTREAM + SCHEMAS + "agent_to_renderer.json")
    renderer = read_json(UPSTREAM + SCHEMAS + "renderer_to_agent.json")
    common = read_json(UPSTREAM + SCHEMAS + "common_types.json")
    catalog = read_json(UPSTREAM + BASIC + "catalog.json")
    for schema in (agent, renderer, common, catalog):
        # Upstream patterns use ECMAScript syntax, not Python's regex dialect.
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
    for message in example["messages"]:
        validator.validate(message)

    with urlopen(base + "/api/fixtures/reviewed-plan/a2ui", timeout=15) as response:
        if response.headers.get_content_type() != "application/x-ndjson":
            raise ValueError("The lab replay is not served as NDJSON.")
        creation, before, components, after = (json.loads(line) for line in response)
    for message in (creation, before, components, after):
        validator.validate(message)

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


if __name__ == "__main__":
    verify(sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://127.0.0.1:5081")
