import { describe, expect, it } from "vitest";
import type { DiffChange, PreviewEntity, PreviewModel } from "./contracts";
import {
  countDiff,
  diffOpsByEntity,
  entityNameOfChange,
  healthOf,
  kindLabelOf,
  layoutModel,
  NODE_HEIGHT,
  NODE_WIDTH,
  signalCountOf,
} from "./healthGraph";
import { diff, model, rootOnlyModel } from "./testFixtures";

const entity = (name: string, properties: PreviewEntity["properties"] = {}): PreviewEntity => ({ name, properties });
const link = (parent: string, child: string) => ({ name: `${parent}-${child}`, properties: { parentEntityName: parent, childEntityName: child } });
const tree = (parents: Record<string, string[]>): PreviewModel => {
  const names = new Set([...Object.keys(parents), ...Object.values(parents).flat()]);
  return {
    entities: [...names].map(name => entity(name)),
    relationships: Object.entries(parents).flatMap(([parent, children]) => children.map(child => link(parent, child))),
    signalDefinitions: [],
  };
};

const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  a.x < b.x + NODE_WIDTH && b.x < a.x + NODE_WIDTH && a.y < b.y + NODE_HEIGHT && b.y < a.y + NODE_HEIGHT;

describe("graph layout", () => {
  it.each(["vertical", "horizontal"] as const)("places a chain one level per step in the %s layout", mode => {
    const layout = layoutModel(model, mode);
    const at = (name: string) => layout.nodes.find(node => node.id === name)!;
    const chain = ["demo-model", "demo-model-flow-1", "demo-model-component-1-1", "demo-model-resource-1"].map(at);
    expect(chain.map(node => node.depth)).toEqual([0, 1, 2, 3]);
    const along = chain.map(node => (mode === "vertical" ? node.y : node.x));
    expect(along).toEqual([...along].sort((a, b) => a - b));
    expect(new Set(along).size).toBe(4);
    const across = chain.map(node => (mode === "vertical" ? node.x : node.y));
    expect(new Set(across).size).toBe(1);
    expect(layout.edges).toHaveLength(3);
    for (const edge of layout.edges) expect(edge.d).toMatch(/^M[\d. -]+C[\d. -]+$/);
  });

  it.each(["vertical", "horizontal"] as const)("centers a parent over its children and never overlaps two cards in the %s layout", mode => {
    const wide = tree({ root: ["f1", "f2", "f3"], f1: ["c1", "c2"], f2: ["c3"], f3: ["c4", "c5", "c6"] });
    const layout = layoutModel(wide, mode);
    const at = (name: string) => layout.nodes.find(node => node.id === name)!;
    const across = (name: string) => (mode === "vertical" ? at(name).x : at(name).y);
    const kids = ["f1", "f2", "f3"].map(across);
    expect(across("root")).toBeCloseTo((Math.min(...kids) + Math.max(...kids)) / 2);
    expect(across("f1")).toBeCloseTo((across("c1") + across("c2")) / 2);
    for (const [index, node] of layout.nodes.entries()) {
      for (const other of layout.nodes.slice(index + 1)) expect(overlaps(node, other), `${node.id} and ${other.id}`).toBe(false);
    }
    for (const node of layout.nodes) {
      expect(node.x + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
  });

  it("is taller than wide for a deep chain top down, and wider than tall left to right", () => {
    const vertical = layoutModel(model, "vertical");
    const horizontal = layoutModel(model, "horizontal");
    expect(vertical.height).toBeGreaterThan(horizontal.height);
    expect(vertical.width).toBeLessThan(horizontal.width);
  });

  it.each<[string, PreviewModel, number, number]>([
    ["an empty model", { entities: [], relationships: [], signalDefinitions: [] }, 0, 0],
    ["a root alone", rootOnlyModel, 1, 0],
    ["a relationship to an entity that does not exist", { ...tree({ a: ["b"] }), relationships: [link("a", "ghost"), link("ghost", "b")] }, 2, 0],
    ["an entity with two parents", { ...tree({ a: ["b", "c"], b: ["d"] }), relationships: [...tree({ a: ["b", "c"], b: ["d"] }).relationships, link("c", "d")] }, 4, 4],
    ["a cycle with no root", tree({ a: ["b"], b: ["a"] }), 2, 2],
    ["two separate trees", tree({ a: ["b"], x: ["y"] }), 4, 2],
  ])("lays out %s once per entity, without failing", (_name, input, nodes, edges) => {
    const layout = layoutModel(input, "vertical");
    expect(layout.nodes).toHaveLength(nodes);
    expect(layout.edges).toHaveLength(edges);
    expect(new Set(layout.nodes.map(node => node.id)).size).toBe(nodes);
    for (const [index, node] of layout.nodes.entries()) {
      for (const other of layout.nodes.slice(index + 1)) expect(overlaps(node, other)).toBe(false);
    }
  });
});

describe("entity facts", () => {
  it.each([[0, "Model"], [1, "Flow"], [2, "Component"], [3, "Resource"], [4, "Entity"]])("labels depth %i as %s", (depth, label) => {
    expect(kindLabelOf(depth)).toBe(label);
  });

  it.each<[string, PreviewEntity["properties"], number]>([
    ["no signal group", {}, 0],
    ["metric signals", { signalGroups: { azureResource: { signals: [{}, {}] } } }, 2],
    ["resource health", { signalGroups: { azureResource: { resourceHealth: { enabled: "Enabled" } } } }, 1],
    ["disabled resource health", { signalGroups: { azureResource: { resourceHealth: { enabled: "Disabled" } } } }, 0],
    ["every group", { signalGroups: { azureResource: { signals: [{}], resourceHealth: { enabled: "Enabled" } }, azureLogAnalytics: { signals: [{}, {}] }, azureMonitorWorkspace: { signals: [{}] } } }, 5],
  ])("counts the signals of an entity with %s", (_name, properties, expected) => {
    expect(signalCountOf(entity("e", properties))).toBe(expected);
  });

  it.each([
    [undefined, "unknown"], ["", "unknown"], ["Healthy", "healthy"], ["Degraded", "degraded"], ["Unhealthy", "unhealthy"], ["Unknown", "unknown"], ["weird", "unknown"],
  ])("reads the health state %j as %s", (state, expected) => {
    expect(healthOf(entity("e", state === undefined ? {} : { healthState: state }))).toBe(expected);
  });
});

describe("diff", () => {
  const change = (patch: Partial<DiffChange>): DiffChange => ({ id: "c", op: "add", kind: "entity", name: "n", reason: "r", after: {}, ...patch });

  it.each<[string, DiffChange, string | null]>([
    ["an entity", change({ name: "web" }), "web"],
    ["a relationship, by its child", change({ kind: "relationship", name: "r", after: { parentEntityName: "p", childEntityName: "kid" } }), "kid"],
    ["a removed relationship, by its child", change({ op: "remove", kind: "relationship", name: "r", after: undefined, before: { parentEntityName: "p", childEntityName: "old" } }), "old"],
    ["a relationship without a child", change({ kind: "relationship", name: "r", after: { parentEntityName: "p" } }), null],
    ["a relationship with a list payload", change({ kind: "relationship", name: "r", after: [1] }), null],
    ["a signal definition", change({ kind: "signalDefinition", name: "sig" }), null],
  ])("finds the entity of %s", (_name, input, expected) => {
    expect(entityNameOfChange(input)).toBe(expected);
  });

  it("maps entity changes to their operation and counts every change", () => {
    expect([...diffOpsByEntity(diff)]).toEqual([["demo-model-flow-1", "add"], ["demo-model-component-1-1", "add"], ["demo-model-resource-1", "change"]]);
    expect(countDiff(diff)).toEqual({ add: 3, change: 1, remove: 0 });
    expect(countDiff(null)).toEqual({ add: 0, change: 0, remove: 0 });
    expect(diffOpsByEntity(null).size).toBe(0);
  });
});
