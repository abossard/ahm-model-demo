import type {
  Provenance,
  QuestionResponse,
  QuestionValue,
  QuestionWidget,
  RequestForAnswers,
  RequestQuestion,
  ResourceChoice,
} from "./types";

const PERCENT_PATH = /^(\/[^/\s]+)+$/;
const QUESTION_ID_PATTERN = /^Q_[A-Z0-9_]+$/;
const VALID_PROVENANCE = new Set<Provenance>(["inventory", "reader", "measurement", "assumption", "user"]);

export function normalizeProvenance(value: string): Provenance {
  if (value === "userInput") return "user";
  if (VALID_PROVENANCE.has(value as Provenance)) return value as Provenance;
  return "assumption";
}

export function computeScopeHash(
  workloadIds: string | Iterable<string>,
  architecture: string | Readonly<Record<string, string>>,
  selectedTypes: Iterable<string>,
  resourceIds: Iterable<string> = [],
): string {
  const workloads = [...new Set(
    (typeof workloadIds === "string" ? [workloadIds] : [...workloadIds])
      .map(item => item.trim().toLowerCase())
      .filter(Boolean),
  )].sort();
  const types = [...new Set([...selectedTypes].map(item => item.trim().toLowerCase()).filter(Boolean))].sort();
  const resources = [...new Set([...resourceIds].map(item => item.trim().toLowerCase()).filter(Boolean))].sort();
  let arch = "";
  if (typeof architecture === "string") {
    arch = !architecture || architecture === "unknown" || architecture === "other"
      ? ""
      : architecture.trim().toLowerCase();
  } else {
    const entries = Object.entries(architecture)
      .map(([workload, flavor]) => [workload.trim().toLowerCase(), flavor.trim().toLowerCase()] as const)
      .filter(([workload, flavor]) => Boolean(workload) &&
        (!workloads.length || workloads.includes(workload)) &&
        Boolean(flavor) && flavor !== "unknown" && flavor !== "other")
      .sort(([left], [right]) => left.localeCompare(right));
    if (entries.length === 1 && workloads.length === 1 && entries[0]![0] === workloads[0]) {
      arch = entries[0]![1];
    } else if (entries.length > 0) {
      arch = entries.map(([workload, flavor]) => `${workload}:${flavor}`).join(",");
    }
  }
  const canonical = `v1|w=${workloads.join(",")}|a=${arch}|t=${types.join(",")}|r=${resources.join(",")}`;
  const bytes = new TextEncoder().encode(canonical);
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

export function dryRunResourceId(resource: ResourceChoice): string {
  if (resource.id.toLowerCase().startsWith("/subscriptions/")) return resource.id;
  const [provider, ...types] = resource.type.split("/");
  const sampleName = resource.sampleName || resource.id;
  let id = `/subscriptions/dry-run/resourceGroups/dry-run/providers/${provider}`;
  types.forEach((type, index) => {
    const name = index === types.length - 1 ? sampleName : `${resource.id}-${index + 1}`;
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
  _resources?: readonly ResourceChoice[],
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
      return value;
    }
  }
}

export function questionValueFits(
  widget: QuestionWidget,
  value: unknown,
  resources?: readonly ResourceChoice[],
): boolean {
  return normalizeQuestionValue(widget, value, resources) !== null;
}

export function numberInputStep(
  widget: Extract<QuestionWidget, { readonly type: "number" }>,
): number {
  if (widget.unit === "min") return 1;
  if (widget.unit === "s" || widget.unit === "%") return 0.1;
  if (widget.min !== undefined && !Number.isInteger(widget.min)) return 0.1;
  if (widget.max !== undefined && !Number.isInteger(widget.max)) return 0.1;
  return 1;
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnly(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(value).every(key => set.has(key));
}

function validateWidgetShape(value: unknown): QuestionWidget | null {
  if (!isPlainRecord(value) || typeof value.type !== "string") return null;
  switch (value.type) {
    case "boolean":
      if (!hasOnly(value, ["type", "proposed"])) return null;
      if (value.proposed !== undefined && typeof value.proposed !== "boolean") return null;
      return value as QuestionWidget;
    case "number": {
      if (!hasOnly(value, ["type", "unit", "min", "max", "proposed"])) return null;
      if (value.unit !== undefined && (typeof value.unit !== "string" || !value.unit)) return null;
      if (value.min !== undefined && (typeof value.min !== "number" || !Number.isFinite(value.min))) return null;
      if (value.max !== undefined && (typeof value.max !== "number" || !Number.isFinite(value.max))) return null;
      if (value.min !== undefined && value.max !== undefined && (value.min as number) > (value.max as number)) return null;
      const widget = value as Extract<QuestionWidget, { readonly type: "number" }>;
      if (widget.proposed !== undefined && normalizeQuestionValue(widget, widget.proposed) === null) return null;
      return widget;
    }
    case "text":
      if (!hasOnly(value, ["type", "proposed"])) return null;
      if (value.proposed !== undefined && normalizeQuestionValue({ type: "text" }, value.proposed) === null) return null;
      return value as QuestionWidget;
    case "single_select":
    case "multi_select": {
      if (!hasOnly(value, ["type", "options", "allow_other", "proposed"])) return null;
      if (!Array.isArray(value.options) || value.options.length === 0) return null;
      const seen = new Set<string>();
      for (const opt of value.options) {
        if (!isPlainRecord(opt) || !hasOnly(opt, ["value", "label"]) ||
            typeof opt.value !== "string" || !opt.value ||
            typeof opt.label !== "string" || !opt.label ||
            seen.has(opt.value)) return null;
        seen.add(opt.value);
      }
      if (value.allow_other !== undefined && typeof value.allow_other !== "boolean") return null;
      const widget = value as QuestionWidget;
      if ("proposed" in value && value.proposed !== undefined && normalizeQuestionValue(widget, value.proposed) === null) return null;
      return widget;
    }
    case "select_resource": {
      if (!hasOnly(value, ["type", "resource_types", "scope", "proposed"])) return null;
      if (value.resource_types !== undefined && (
        !Array.isArray(value.resource_types) || value.resource_types.length === 0 ||
        !value.resource_types.every(item => typeof item === "string" && item.length > 0)
      )) return null;
      if (value.scope !== undefined && (typeof value.scope !== "string" || !value.scope.startsWith("/subscriptions/"))) return null;
      const widget = value as Extract<QuestionWidget, { readonly type: "select_resource" }>;
      if (widget.proposed !== undefined && normalizeQuestionValue(widget, widget.proposed) === null) return null;
      return widget;
    }
    default:
      return null;
  }
}

export type RequestForAnswersParseResult =
  | { readonly ok: true; readonly value: RequestForAnswers }
  | { readonly ok: false; readonly errors: readonly string[] };

/** Validate a serialized request_for_answers.json (1.0.0) without accepting graph-only metadata. */
export function parseRequestForAnswers(raw: unknown): RequestForAnswersParseResult {
  const errors: string[] = [];
  if (!isPlainRecord(raw)) return { ok: false, errors: ["Request payload must be a JSON object."] };
  if (!hasOnly(raw, ["schema_version", "questions"])) {
    const extra = Object.keys(raw).filter(key => key !== "schema_version" && key !== "questions");
    errors.push(`Unexpected top-level properties: ${extra.join(", ")}.`);
  }
  if (raw.schema_version !== "1.0.0") {
    errors.push("schema_version must be \"1.0.0\".");
  }
  if (!Array.isArray(raw.questions)) {
    errors.push("questions must be an array.");
    return { ok: false, errors };
  }
  const seenIds = new Set<string>();
  const questions: RequestQuestion[] = [];
  raw.questions.forEach((item, index) => {
    const prefix = `questions[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${prefix} must be an object.`);
      return;
    }
    if (!hasOnly(item, ["id", "gap_refs", "question", "rationale", "widget", "response"])) {
      const extra = Object.keys(item).filter(key =>
        !["id", "gap_refs", "question", "rationale", "widget", "response"].includes(key));
      errors.push(`${prefix} contains graph-only or unknown properties: ${extra.join(", ")}.`);
      return;
    }
    if (typeof item.id !== "string" || !QUESTION_ID_PATTERN.test(item.id)) {
      errors.push(`${prefix}.id must match ^Q_[A-Z0-9_]+$.`);
      return;
    }
    if (seenIds.has(item.id)) {
      errors.push(`${prefix}.id '${item.id}' is duplicated.`);
      return;
    }
    seenIds.add(item.id);
    if (!Array.isArray(item.gap_refs) || item.gap_refs.length === 0 ||
        !item.gap_refs.every(ref => typeof ref === "string" && ref.length > 0)) {
      errors.push(`${prefix}.gap_refs must be a non-empty list of strings.`);
      return;
    }
    if (typeof item.question !== "string" || !item.question.trim()) {
      errors.push(`${prefix}.question must be non-empty text.`);
      return;
    }
    if (typeof item.rationale !== "string" || !item.rationale.trim()) {
      errors.push(`${prefix}.rationale must be non-empty text.`);
      return;
    }
    const widget = validateWidgetShape(item.widget);
    if (!widget) {
      errors.push(`${prefix}.widget is not a valid widget definition.`);
      return;
    }
    let response: QuestionResponse | undefined;
    if (item.response !== undefined) {
      if (!isPlainRecord(item.response) || !hasOnly(item.response, ["state", "value", "by", "at"])) {
        errors.push(`${prefix}.response must contain only state, optional value, by, and at.`);
        return;
      }
      if (item.response.by !== undefined && typeof item.response.by !== "string") {
        errors.push(`${prefix}.response.by must be text.`);
        return;
      }
      if (item.response.at !== undefined && typeof item.response.at !== "string") {
        errors.push(`${prefix}.response.at must be text.`);
        return;
      }
      if (item.response.state === "answered") {
        const normalized = normalizeQuestionValue(widget, item.response.value);
        if (normalized === null) {
          errors.push(`${prefix}.response.value does not match its ${widget.type} widget.`);
          return;
        }
        response = {
          state: "answered",
          value: normalized,
          ...(typeof item.response.by === "string" ? { by: item.response.by } : {}),
          ...(typeof item.response.at === "string" ? { at: item.response.at } : {}),
        };
      } else if (item.response.state === "unknown" || item.response.state === "declined") {
        if (item.response.value !== undefined) {
          errors.push(`${prefix}.response.value must be omitted when state is ${item.response.state}.`);
          return;
        }
        response = {
          state: item.response.state,
          ...(typeof item.response.by === "string" ? { by: item.response.by } : {}),
          ...(typeof item.response.at === "string" ? { at: item.response.at } : {}),
        };
      } else {
        errors.push(`${prefix}.response.state must be answered, unknown, or declined.`);
        return;
      }
    }
    questions.push({
      id: item.id,
      gap_refs: [...item.gap_refs],
      question: item.question,
      rationale: item.rationale,
      widget,
      ...(response ? { response } : {}),
    });
  });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { schema_version: "1.0.0", questions } };
}
