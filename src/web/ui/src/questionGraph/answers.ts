import type { QuestionValue, QuestionWidget, ResourceOption } from "./types";

const PERCENT_PATH = /^(\/[^/\s]+)+$/;

export function dryRunResourceId(resource: ResourceOption): string {
  const [provider, ...types] = resource.type.split("/");
  let id = `/subscriptions/dry-run/resourceGroups/dry-run/providers/${provider}`;
  types.forEach((type, index) => {
    const name = index === types.length - 1 ? resource.sampleName : `${resource.id}-${index + 1}`;
    id += `/${type}/${name}`;
  });
  return id;
}

function resourceValueFits(widget: Extract<QuestionWidget, { readonly type: "select_resource" }>, value: string): boolean {
  if (!PERCENT_PATH.test(value)) return false;
  const parts = value.split("/").filter(Boolean);
  const provider = parts.findIndex(part => part.toLowerCase() === "providers");
  if (parts[0]?.toLowerCase() !== "subscriptions" || !parts[1] ||
      provider < 2 || !parts[provider + 1] || (parts.length - provider - 2) < 2 ||
      (parts.length - provider - 2) % 2 !== 0) return false;
  if (widget.scope) {
    const root = widget.scope.replace(/\/+$/, "").toLowerCase();
    if (value.toLowerCase() !== root && !value.toLowerCase().startsWith(`${root}/`)) return false;
  }
  const type = [parts[provider + 1], ...parts.slice(provider + 2).filter((_part, index) => index % 2 === 0)].join("/");
  return !widget.resource_types?.length ||
    widget.resource_types.some(item => item.toLowerCase() === type.toLowerCase());
}

export function normalizeQuestionValue(
  widget: QuestionWidget,
  value: unknown,
  resources?: readonly ResourceOption[],
): QuestionValue | null {
  switch (widget.type) {
    case "boolean":
      return typeof value === "boolean" ? value : null;
    case "number":
      return typeof value === "number" && Number.isFinite(value) &&
        (widget.min === undefined || value >= widget.min) &&
        (widget.max === undefined || value <= widget.max) ? value : null;
    case "text": {
      if (typeof value !== "string") return null;
      const text = value.trim();
      return text ? text : null;
    }
    case "single_select": {
      if (typeof value !== "string") return null;
      const selected = value.trim();
      return selected && (widget.allow_other === true || widget.options.some(option => option.value === selected))
        ? selected
        : null;
    }
    case "multi_select": {
      if (!Array.isArray(value) || value.length === 0 || !value.every(item => typeof item === "string")) return null;
      const selected = value.map(item => item.trim());
      if (selected.some(item => !item) || new Set(selected).size !== selected.length) return null;
      return selected.every(item => widget.allow_other === true || widget.options.some(option => option.value === item))
        ? selected
        : null;
    }
    case "select_resource": {
      if (typeof value !== "string" || !resourceValueFits(widget, value)) return null;
      if (resources && !resources.some(resource =>
        (!widget.resource_types?.length || widget.resource_types.includes(resource.type)) &&
        dryRunResourceId(resource) === value)) return null;
      return value;
    }
  }
}

export function questionValueFits(
  widget: QuestionWidget,
  value: unknown,
  resources?: readonly ResourceOption[],
): boolean {
  return normalizeQuestionValue(widget, value, resources) !== null;
}

export function combineMultiSelectValues(
  listed: readonly string[],
  otherText: string,
): readonly string[] {
  return [...new Set([
    ...listed,
    ...otherText.split(",").map(item => item.trim()).filter(Boolean),
  ])];
}
