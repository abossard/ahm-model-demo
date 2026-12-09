import { describe, expect, it } from "vitest";
import {
  filterChoices,
  ICON_PATHS,
  iconPathFor,
  nextChoiceValue,
  nextTabIndex,
  sanitizeSvgPath,
  shouldSendOnKey,
  sliderStep,
  clampNumber,
} from "./controls";
import { ICON_NAMES } from "./contracts";

describe("choice picker", () => {
  it.each<[string, string[], string, boolean, string[]]>([
    ["a single choice replaces the selection", ["a"], "b", false, ["b"]],
    ["a single choice keeps the same option selected", ["a"], "a", false, ["a"]],
    ["a single choice starts from nothing", [], "a", false, ["a"]],
    ["a multiple choice adds an option", ["a"], "b", true, ["a", "b"]],
    ["a multiple choice removes a selected option", ["a", "b"], "a", true, ["b"]],
    ["a multiple choice can end empty", ["a"], "a", true, []],
  ])("%s", (_name, current, option, multiple, expected) => {
    const before = [...current];
    expect(nextChoiceValue(current, option, multiple)).toEqual(expected);
    expect(current).toEqual(before);
  });

  it.each([
    ["", ["Availability", "Latency", "Cost"]],
    ["  ", ["Availability", "Latency", "Cost"]],
    ["lat", ["Latency"]],
    ["COST", ["Cost"]],
    ["a", ["Availability", "Latency"]],
    ["zzz", []],
  ])("filters the options by %j", (query, expected) => {
    const options = ["Availability", "Latency", "Cost"].map(label => ({ label }));
    expect(filterChoices(options, query).map(option => option.label)).toEqual(expected);
  });
});

describe("tabs, slider and composer", () => {
  it.each<[number, string, number, number | null]>([
    [0, "ArrowRight", 3, 1],
    [2, "ArrowRight", 3, 0],
    [0, "ArrowLeft", 3, 2],
    [1, "ArrowDown", 3, 2],
    [1, "ArrowUp", 3, 0],
    [2, "Home", 3, 0],
    [0, "End", 3, 2],
    [1, "Enter", 3, null],
    [1, "a", 3, null],
  ])("tab %i and key %s of %i tabs selects %j", (current, key, count, expected) => {
    expect(nextTabIndex(current, key, count)).toBe(expected);
  });

  it.each<[number, number, number | undefined, number | "any"]>([
    [0, 10, undefined, "any"],
    [0, 10, 5, 2],
    [1, 5, 4, 1],
  ])("slider range %i to %i with steps %j has step %j", (min, max, steps, expected) => {
    expect(sliderStep(min, max, steps)).toBe(expected);
  });

  it.each([[5, 0, 10, 5], [-1, 0, 10, 0], [11, 0, 10, 10]])("clamps %i into %i..%i as %i", (value, min, max, expected) => {
    expect(clampNumber(value, min, max)).toBe(expected);
  });

  it.each([
    ["Enter", false, false, true],
    ["Enter", true, false, false],
    ["Enter", false, true, false],
    ["a", false, false, false],
    ["Escape", false, false, false],
  ])("key %s with shift %s and composing %s sends: %s", (key, shiftKey, isComposing, expected) => {
    expect(shouldSendOnKey({ key, shiftKey, isComposing })).toBe(expected);
  });
});

describe("icons", () => {
  it("maps every icon name of the catalog to a path, and no other name", () => {
    expect(Object.keys(ICON_PATHS).sort()).toEqual([...ICON_NAMES].sort());
  });

  it.each(["check", "warning", "send"])("returns the path of %s", name => {
    expect(iconPathFor(name)).toBe(ICON_PATHS[name as keyof typeof ICON_PATHS]);
  });

  it.each(["nope", "__proto__", "constructor", ""])("falls back to the help icon for %j", name => {
    expect(iconPathFor(name)).toBe(ICON_PATHS.help);
  });

  it.each<[string, string | null]>([
    ["M1 1L5 5z", "M1 1L5 5z"],
    ["M0,0 C1.5,2 3e2,-4 5 5", "M0,0 C1.5,2 3e2,-4 5 5"],
    ['M0 0"/><script>alert(1)</script>', null],
    ["M0 0 url(javascript:alert(1))", null],
    ["", null],
    ["M".repeat(2001), null],
  ])("passes the svg path %j as %j", (path, expected) => {
    expect(sanitizeSvgPath(path)).toBe(expected);
  });
});
