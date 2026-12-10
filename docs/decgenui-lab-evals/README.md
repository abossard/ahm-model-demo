# Blind PO evaluation models and prompts

This folder holds model-only screenshots of `10` achieved Azure health models (`a2ui-builder-agent` v11 on `gpt-54`), separate `plan.md` and `modelspec.md` files, per-agent Q&A journeys, split prompt documentation in [`PROMPTS.md`](PROMPTS.md), and Application Insights telemetry in [`telemetry/appinsights-report.md`](telemetry/appinsights-report.md).

The `10` screenshots come from a fresh replay run on `a2ui-builder-agent` v11 (`gpt-54`) started after Round 4 (Round 4 browser cookies were already removed). Each PNG shows only the final model view (`HealthGraphCanvas` and review header), while `plan.md` and `modelspec.md` live in `models/<slot>/`. The table below keeps each Round 4 scored run separate from each screenshot's own revision, entity count, signal count, and readiness bar.

## Round 4 scores and fresh screenshot replay

| Slot | Workload ID | R1 | R4 | R4 Click-only | R4 Ent/Sig | R4 Readiness | Shot Rev | Shot Ent/Sig | Shot Readiness | Artifacts |
|---|---|---:|---:|---:|---:|---|---:|---:|---|---|
| `01-banking` | `sepa-clearing-core` | 1.8 | **8.8** | 100% | 22 / 9 | 80/100 | rev 5 | 30 / 13 | 80/100 | [Model](screenshots/01-banking.png) · [Journey](journeys/01-banking.md) · [Plan](models/01-banking/plan.md) · [Spec](models/01-banking/modelspec.md) |
| `02-healthcare` | `clinical-dicom-hub` | 4.8 | **9** | 100% | 23 / 11 | 90/100 | rev 4 | 20 / 12 | 80/100 | [Model](screenshots/02-healthcare.png) · [Journey](journeys/02-healthcare.md) · [Plan](models/02-healthcare/plan.md) · [Spec](models/02-healthcare/modelspec.md) |
| `03-manufacturing` | `plant-iiot-telemetry` | 3.4 | **8.7** | 87% | 23 / 16 | 100/100 | rev 5 | 27 / 17 | 80/100 | [Model](screenshots/03-manufacturing.png) · [Journey](journeys/03-manufacturing.md) · [Plan](models/03-manufacturing/plan.md) · [Spec](models/03-manufacturing/modelspec.md) |
| `04-energy` | `grid-ami-dispatch` | 2.0 | **8.4** | 86% | 22 / 16 | 80/100 | rev 5 | 23 / 16 | 80/100 | [Model](screenshots/04-energy.png) · [Journey](journeys/04-energy.md) · [Plan](models/04-energy/plan.md) · [Spec](models/04-energy/modelspec.md) |
| `05-aviation` | `airside-turnaround-ops` | 4.6 | **8.7** | 100% | 22 / 13 | 95/100 | rev 5 | 27 / 20 | 80/100 | [Model](screenshots/05-aviation.png) · [Journey](journeys/05-aviation.md) · [Plan](models/05-aviation/plan.md) · [Spec](models/05-aviation/modelspec.md) |
| `06-logistics` | `fleet-coldchain-track` | 6.4 | **9.1** | 89% | 24 / 10 | 80/100 | rev 8 | 22 / 13 | 80/100 | [Model](screenshots/06-logistics.png) · [Journey](journeys/06-logistics.md) · [Plan](models/06-logistics/plan.md) · [Spec](models/06-logistics/modelspec.md) |
| `07-media-ott` | `ott-live-broadcast` | 4.6 | **8.3** | 100% | 20 / 9 | 85/100 | rev 6 | 20 / 12 | 85/100 | [Model](screenshots/07-media-ott.png) · [Journey](journeys/07-media-ott.md) · [Plan](models/07-media-ott/plan.md) · [Spec](models/07-media-ott/modelspec.md) |
| `08-legal-ai` | `legal-rag-copilot` | 5.3 | **7.8** | 100% | 19 / 9 | 100/100 | rev 4 | 25 / 17 | 100/100 | [Model](screenshots/08-legal-ai.png) · [Journey](journeys/08-legal-ai.md) · [Plan](models/08-legal-ai/plan.md) · [Spec](models/08-legal-ai/modelspec.md) |
| `09-telecom` | `telco-5g-mediation` | 6.4 | **8.9** | 92% | 17 / 10 | 80/100 | rev 8 | 21 / 9 | 100/100 | [Model](screenshots/09-telecom.png) · [Journey](journeys/09-telecom.md) · [Plan](models/09-telecom/plan.md) · [Spec](models/09-telecom/modelspec.md) |
| `10-public-sector` | `civic-tax-portal` | 4.2 | **8.7** | 93% | 18 / 12 | 80/100 | rev 7 | 22 / 9 | 80/100 | [Model](screenshots/10-public-sector.png) · [Journey](journeys/10-public-sector.md) · [Plan](models/10-public-sector/plan.md) · [Spec](models/10-public-sector/modelspec.md) |

## Summary across rounds

- Round 1 (`gpt-54-mini` at `500` TPM): average `4.35 / 10`, click-only `15%`, `42` text complaints, `21` errors, `6 / 10` reached `review`.
- Round 2 (`gpt-54-mini` at `1900` TPM, `v9`): average `7.09 / 10`, click-only `67%`, `24` text complaints, `2` errors, `9 / 10` reached `review`.
- Round 3 (`gpt-54-mini`, `v10`): average `6.15 / 10`, click-only `69%`, `26` text complaints, `8` errors, `9 / 10` reached `review`.
- Round 4 (`gpt-54` flagship at `1000` TPM, `v11`): average `8.64 / 10`, click-only `95%`, `12` text complaints, `0` errors, `10 / 10` reached `review`, `10 / 10` noise-clean.

## Documentation and official harness

- [`PROMPTS.md`](PROMPTS.md): index linking [`prompts/builder-system-prompt.md`](prompts/builder-system-prompt.md), [`prompts/skill-rules.md`](prompts/skill-rules.md), [`prompts/eval-protocol.md`](prompts/eval-protocol.md), and the `10` per-workload briefs under `prompts/workloads/`.
- [`telemetry/appinsights-report.md`](telemetry/appinsights-report.md): redacted Application Insights query report and evidence boundary between operational telemetry and eval turn archives.
- [`RUBBERDUCK-REVIEW.md`](RUBBERDUCK-REVIEW.md): independent `claude-sonnet-5.5` critique and ratings of the builder prompt (`5/10`), evaluation protocol (`4/10`), and Round 1 to Round 4 credibility (`5/10`).
- [`proposed-skill/blind-persona-eval-loop/SKILL.md`](proposed-skill/blind-persona-eval-loop/SKILL.md): reusable Agent Skill for running blind browser persona evaluations without leakage, confounding, or self-grading.
- [`src/decgenui-lab/eval/README.md`](../../src/decgenui-lab/eval/README.md): official stateful Playwright eval harness (`driver.mjs`, `grader.py`, `export_journeys.py`, `export_appinsights.py`, `crop_model_screenshots.py`, and golden specs).
