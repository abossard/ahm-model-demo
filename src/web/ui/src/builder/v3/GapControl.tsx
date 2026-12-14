import { useState } from "react";
import {
  combineMultiSelectValues,
  normalizeQuestionValue,
  numberInputStep,
} from "../../questionGraph/answers";
import type { DryRunAnswer, LiveAzureResource, QuestionValue } from "../../questionGraph/types";
import type { PressingGap, V3AnswerEdit } from "../types";
import {
  formatQuestionValue,
  PROVENANCE_INFO,
  sameAnswerResponse,
  type DraftEntry,
} from "./model";

export interface GapControlProps {
  gap: PressingGap;
  recorded: DryRunAnswer | undefined;
  draft: DraftEntry | undefined;
  resources: readonly LiveAzureResource[];
  density: "popover" | "card" | "strip" | "inline" | "compact";
  busy: boolean;
  slotIndex?: number;
  targetLabel?: string;
  onDraftChange: (questionId: string, entry: DraftEntry | null) => void;
  onDefer: (questionId: string) => void;
  onFocusNode?: () => void;
}

export function GapControl({
  gap,
  recorded,
  draft,
  resources,
  density,
  busy,
  slotIndex,
  targetLabel,
  onDraftChange,
  onDefer,
  onFocusNode,
}: GapControlProps) {
  const [showWhy, setShowWhy] = useState(false);
  const widget = gap.widget;
  const effectiveResponse: V3AnswerEdit["response"] | DryRunAnswer | null | undefined =
    draft !== undefined ? draft.response : recorded?.stale ? undefined : recorded;
  const currentValue: QuestionValue | undefined =
    effectiveResponse?.state === "answered" ? effectiveResponse.value : undefined;
  const isDirty = draft !== undefined && !sameAnswerResponse(draft.response, recorded);
  const isInvalid = draft !== undefined && draft.response === null;
  const prov = PROVENANCE_INFO[gap.provenance] ?? PROVENANCE_INFO.needs_input;
  const fieldId = `v3-gap-${density}-${gap.questionId}`;

  const stageValue = (next: unknown, raw?: string, other?: string) => {
    const normalized = normalizeQuestionValue(widget, next, resources);
    const response: V3AnswerEdit["response"] | null =
      normalized === null ? null : { state: "answered", value: normalized };
    if (response && sameAnswerResponse(response, recorded)) {
      onDraftChange(gap.questionId, null);
      return;
    }
    onDraftChange(gap.questionId, {
      response,
      ...(raw !== undefined ? { raw } : {}),
      ...(other !== undefined ? { other } : {}),
    });
  };

  const stageState = (state: "unknown" | "declined" | "cleared") => {
    const response: V3AnswerEdit["response"] = { state };
    if (sameAnswerResponse(response, recorded)) {
      onDraftChange(gap.questionId, null);
      return;
    }
    onDraftChange(gap.questionId, { response });
  };

  const proposed = widget.proposed;
  const proposedText = proposed !== undefined ? formatQuestionValue(widget, proposed, resources) : "";

  let inputEl;
  if (widget.type === "boolean") {
    inputEl = (
      <div className="v3-bool-row" role="group" aria-label={gap.title}>
        {[true, false].map(flag => (
          <button
            key={String(flag)}
            type="button"
            className="v3-tile-btn"
            aria-pressed={currentValue === flag}
            disabled={busy}
            onClick={() => stageValue(flag)}
          >
            {flag ? "Yes" : "No"}
          </button>
        ))}
      </div>
    );
  } else if (widget.type === "number") {
    const hasSlider =
      density !== "inline" &&
      widget.min !== undefined &&
      widget.max !== undefined &&
      widget.max > widget.min &&
      widget.max - widget.min <= 10000;
    const numericVal = typeof currentValue === "number" ? currentValue : (typeof proposed === "number" ? proposed : widget.min ?? 0);
    inputEl = (
      <div className="v3-number-control">
        <div className="v3-number-input-row">
          <input
            id={fieldId}
            type="number"
            aria-label={gap.title}
            min={widget.min}
            max={widget.max}
            step={numberInputStep(widget)}
            disabled={busy}
            value={draft?.raw ?? (typeof currentValue === "number" ? String(currentValue) : "")}
            placeholder={proposed !== undefined ? String(proposed) : "Value"}
            onChange={event => {
              const raw = event.target.value;
              stageValue(raw === "" ? null : Number(raw), raw);
            }}
          />
          {widget.unit && <span className="v3-unit">{widget.unit}</span>}
        </div>
        {hasSlider && (
          <input
            type="range"
            className="v3-slider"
            aria-label={`${gap.title} slider`}
            min={widget.min}
            max={widget.max}
            step={numberInputStep(widget)}
            disabled={busy}
            value={Math.max(widget.min!, Math.min(widget.max!, numericVal))}
            onChange={event => stageValue(Number(event.target.value), event.target.value)}
          />
        )}
      </div>
    );
  } else if (widget.type === "single_select") {
    if (widget.allow_other && density !== "inline") {
      inputEl = (
        <div className="v3-select-other">
          <input
            id={fieldId}
            list={`${fieldId}-list`}
            aria-label={gap.title}
            disabled={busy}
            value={draft?.raw ?? (typeof currentValue === "string" ? currentValue : "")}
            placeholder="Select or type an answer"
            onChange={event => stageValue(event.target.value, event.target.value)}
          />
          <datalist id={`${fieldId}-list`}>
            {widget.options.map(option => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </datalist>
        </div>
      );
    } else {
      inputEl = (
        <select
          id={fieldId}
          aria-label={gap.title}
          disabled={busy}
          value={typeof currentValue === "string" ? currentValue : ""}
          onChange={event => stageValue(event.target.value)}
        >
          <option value="">Choose an option</option>
          {widget.options.map(option => (
            <option key={option.value} value={option.value}>
              {option.label}{proposed === option.value ? " (Proposed)" : ""}
            </option>
          ))}
        </select>
      );
    }
  } else if (widget.type === "multi_select") {
    const selected = Array.isArray(currentValue) ? currentValue : [];
    const listed = selected.filter(item => widget.options.some(option => option.value === item));
    const other = draft?.other ?? selected.filter(item => !widget.options.some(option => option.value === item)).join(", ");
    inputEl = (
      <div className="v3-multi-control">
        <div className="v3-chip-group" role="group" aria-label={gap.title}>
          {widget.options.map(option => {
            const active = listed.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                className="v3-chip-btn"
                aria-pressed={active}
                disabled={busy}
                onClick={() => {
                  const next = active ? listed.filter(item => item !== option.value) : [...listed, option.value];
                  stageValue(combineMultiSelectValues(next, other), undefined, other);
                }}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        {widget.allow_other && density !== "inline" && (
          <input
            type="text"
            aria-label={`${gap.title} other values`}
            disabled={busy}
            value={other}
            placeholder="Other values separated by commas"
            onChange={event => stageValue(combineMultiSelectValues(listed, event.target.value), undefined, event.target.value)}
          />
        )}
      </div>
    );
  } else if (widget.type === "select_resource") {
    const matching = resources.filter(resource =>
      (!widget.resource_types?.length ||
        widget.resource_types.some(type => type.toLowerCase() === resource.type.toLowerCase())) &&
      normalizeQuestionValue(widget, resource.id, resources) !== null,
    );
    inputEl = (
      <select
        id={fieldId}
        aria-label={gap.title}
        disabled={busy}
        value={typeof currentValue === "string" ? currentValue : ""}
        onChange={event => stageValue(event.target.value)}
      >
        <option value="">Choose a resource</option>
        {matching.map(resource => (
          <option key={resource.id} value={resource.id}>{resource.name}</option>
        ))}
      </select>
    );
  } else {
    inputEl = (
      <input
        id={fieldId}
        type="text"
        aria-label={gap.title}
        maxLength={800}
        disabled={busy}
        value={draft?.raw ?? (typeof currentValue === "string" ? currentValue : "")}
        placeholder="Enter a short answer"
        onChange={event => stageValue(event.target.value, event.target.value)}
      />
    );
  }

  if (density === "inline") {
    return (
      <div
        className="v3-inline-gap"
        data-dirty={isDirty || undefined}
        data-reopened={gap.reopened || undefined}
        data-question-id={gap.questionId}
      >
        <div className="v3-inline-gap-head">
          <span className="v3-inline-gap-label" title={gap.question}>{gap.title}</span>
          {isDirty && <span className="v3-dirty-dot" title="Unsaved edit">●</span>}
          {gap.reopened && !isDirty && <span className="v3-edit-tag">EDIT</span>}
        </div>
        <div className="v3-inline-gap-input">{inputEl}</div>
        <div className="v3-inline-gap-foot">
          <button type="button" className="v3-micro-link" disabled={busy} onClick={() => onDefer(gap.questionId)}>
            Later
          </button>
          {isDirty && (
            <button type="button" className="v3-micro-link" disabled={busy} onClick={() => onDraftChange(gap.questionId, null)}>
              Discard
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <article
      className={`v3-gap-card v3-gap-card--${density}`}
      data-dirty={isDirty || undefined}
      data-reopened={gap.reopened || undefined}
      data-question-id={gap.questionId}
      onMouseEnter={onFocusNode}
      onFocus={onFocusNode}
    >
      <header className="v3-gap-head">
        <div className="v3-gap-title-row">
          {slotIndex !== undefined && (
            <span className="v3-slot-badge" aria-hidden="true">{slotIndex + 1}</span>
          )}
          <strong className="v3-gap-title">{gap.title}</strong>
          {gap.reopened && <span className="v3-edit-tag">Editing</span>}
          {isDirty && <span className="v3-unsaved-tag">Unsaved</span>}
        </div>
        <div className="v3-gap-meta">
          {targetLabel && <span className="v3-target-tag">{targetLabel}</span>}
          <span className={`v3-prov-chip v3-prov-chip--${prov.tone}`}>{prov.label}</span>
        </div>
      </header>

      <p className="v3-gap-prompt">{gap.question}</p>

      {proposed !== undefined && density !== "compact" && (
        <div className="v3-proposal-bar">
          <span>Proposed: <strong>{proposedText}</strong></span>
          <button type="button" className="v3-btn v3-btn--xs" disabled={busy} onClick={() => stageValue(proposed)}>
            Use suggestion
          </button>
        </div>
      )}

      <div className="v3-gap-control">{inputEl}</div>

      {isInvalid && (
        <p className="v3-inline-error" role="alert">Enter a valid value or choose Unknown.</p>
      )}

      {showWhy && (
        <p className="v3-gap-why">{gap.rationale}</p>
      )}

      <footer className="v3-gap-foot">
        <div className="v3-gap-foot-left">
          <button
            type="button"
            className="v3-btn v3-btn--xs"
            aria-expanded={showWhy}
            onClick={() => setShowWhy(current => !current)}
          >
            Why needed?
          </button>
          <button
            type="button"
            className="v3-btn v3-btn--xs"
            disabled={busy}
            onClick={() => onDefer(gap.questionId)}
          >
            Decide later
          </button>
          <button
            type="button"
            className="v3-btn v3-btn--xs"
            aria-pressed={effectiveResponse?.state === "unknown"}
            disabled={busy}
            onClick={() => stageState("unknown")}
          >
            Unknown
          </button>
        </div>
        <div className="v3-gap-foot-right">
          {isDirty && (
            <button
              type="button"
              className="v3-btn v3-btn--xs"
              disabled={busy}
              onClick={() => onDraftChange(gap.questionId, null)}
            >
              Discard
            </button>
          )}
          {recorded && !recorded.stale && !isDirty && (
            <button
              type="button"
              className="v3-btn v3-btn--xs"
              disabled={busy}
              onClick={() => stageState("cleared")}
            >
              Clear
            </button>
          )}
        </div>
      </footer>
    </article>
  );
}
