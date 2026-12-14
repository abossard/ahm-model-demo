# Topic Graph & Assumption-Rating Dashboard: UX & Interaction Design

Research date: 30 November 2026.  
Scope: UX and interaction design only (visualization tradeoffs, drill-down, filtering, path tracing, rating evidence and uncertainty, keyboard navigation, focus management, responsive alternatives, provenance, and export). Excludes backend storage, telemetry pipelines, and deployment topology.  
Codebase inspected: `/Users/abossard/Desktop/projects/ahm-model-demo` (`@xyflow/react` `^12.11.2`, `@fluentui/react-components` `^9.75.1`, `@dagrejs/dagre` `^3.0.0`, `elkjs` `0.12.0`, `d3-force` `3.0.0`, per `src/web/ui/package.json:11-23`).

---

## Executive Summary

Designing an easy, playful, accessible interactive topic graph and dashboard for investigating Azure health-model ideas and rating assumptions works best as a **dual-surface "Grouped Map + Inspectable Question Ledger" experience** rather than a single free-form node-link canvas:

1. **Grouped topic map as the exploratory center, backed by a virtualized outline/ledger**: A grouped map (layered lanes or compound topic clusters) lowers visual chaos when comparing competing health-model ideas, while a synchronized node-link **Cause / Assumption Path** traces dependencies across groups and a keyboard-native **Outline (`treegrid` / `FlatTree`)** guarantees full operability at any scale or zoom level.
2. **Playful micro-interactions without visual clutter or motion hazards**: Playfulness should come from tactile progressive disclosure ("fold healthy branches into chips", click-to-trace pulse lines, instant side-by-side confidence previews, and guided `Where next?` prompts) rather than decorative gradients, continuous spring physics, or multi-step drag requirements—preserving `.impeccable/design.json`'s *Signal-Only Color* and *Diagram Plane* rules while respecting `prefers-reduced-motion` and WCAG 2.2 SC 2.5.7 (*Dragging Movements*).
3. **Structured, explicit uncertainty & assumption rating**: Instead of opaque star ratings or color-only badges, each topic or model decision pairs **source basis** (`inventory`, `measurement`, `assumption`, `userInput`) with an interactive **confidence/support rating** (`radiogroup` or discrete step control with `aria-valuetext` and non-color glyphs), immediately projecting what changes if an assumption breaks.
4. **Strict separation of focus, selection, and highlight**: Keeping keyboard `:focus-visible` outlines separate from selection/trace rings (`box-shadow` / `::after`), avoiding automatic focus theft on background analysis (`focusIsFree`), providing single-pointer alternatives to canvas pan/zoom/reorder, and binding every claim to lazy `ShowMe` anchors and exportable `plan.md` / `modelspec.md` / JSON / accessible-table artifacts makes the dashboard trustworthy, shareable, and WCAG 2.2 AA conformant.

---

## Baseline: Existing `ahm-model-demo` UI & Design System Patterns

### Observed Facts

- **Design system & aesthetic constraints**: `.impeccable/design.json:1-92` establishes **"The Health Pulse"** north star: flat operational entity surfaces (`shadows: []`), **"The Signal-Only Color Rule"** (Electric Azure `#60a5fa` for action/selection; semantic colors strictly for health state), and **"The Diagram Plane Rule"** (elevation never implies a relationship absent from the health model). It forbids generic SaaS card grids, decorative gradients, and dense Azure Portal blades, and requires health to be shown with color, text, and icon together (`.impeccable/design.json:74-90`).
- **Domain-first wording**: `GLOSSARY.md:1-106` and `src/web/ui/src/model/wording.ts:1-162` translate internal concepts (`Task`, `Session`, `Health model diff`) into user questions on screen (*Questions*, *Why is `<entity>` `<state>`?*, *Proposed changes*, *How sure*).
- **Six interchangeable model views** (`src/web/ui/src/model/views.ts:1-38`, `src/web/ui/src/views/registry.ts:44-52`):
  - `cause` (default): Folds healthy, unknown, uncounted, and unconnected subtrees into expandable `cause-chip` buttons (`src/web/ui/src/views/CausePathView.tsx:94-134`, `src/web/ui/src/model/causePath.ts:1-60`).
  - `swimlanes`: Groups entities into horizontal layer lanes (`flows`, `systems`, `resources`, `context`) with folded healthy chips (`src/web/ui/src/views/SwimlanesView.tsx:89-108,301-570`, `src/web/ui/src/views/registry.ts:45`).
  - `tidy`: Layered tree with count tiles above `FOLD_ABOVE`, an unconnected shelf, and `Fit` / `First problem` / `Show healthy leaves` panel buttons (`src/web/ui/src/views/TidyView.tsx:130-147,348-368`).
  - `zoom`: React Flow graph with semantic zoom LOD (`card` >= 0.495, `pill` >= 0.28, `dot` >= 0.15, `speck` < 0.15; `SEMANTIC_FIT_AT = 60` in `src/web/ui/src/model/zoomLevels.ts:1-34`, `src/web/ui/src/components/EntityNode.tsx:259-302`), `<MiniMap pannable zoomable />`, and 8 layout engines (`dagre-*`, `elk-layered`, `elk-radial`, `d3-force`, `d3-force-adaptive` in `src/web/ui/tests/graph-ux.spec.ts:7-16`).
  - `outline`: Virtualized Fluent `FlatTree` sorted worst-first with `also:` reference rows for multi-parent DAG nodes, inline failing signal marks, type-ahead jump, and an `OutlineRibbon` overview rail (`src/web/ui/src/views/OutlineView.tsx:164-285,439-555`, `src/web/ui/src/model/outline.ts:1-155`).
  - `coverage`: SVG icicle/partition layout sized by leaf count below, `otherParents` arc overlays on selection/focus, 2D arrow-key `neighbour` navigation, subtree zoom with breadcrumb trail + `Shift+Enter`/`Escape` zoom out, and hatched `<pattern>` fills in dense `strips` mode (`src/web/ui/src/views/CoverageView.tsx:96-195,284-390`, `src/web/ui/src/model/coverage.ts:1-145`).
- **Evidence, uncertainty, and provenance primitives already in Builder & Workspace**:
  - `PlanDecisions` categorizes choices by `basis`: `"inventory"` (*Azure inventory*), `"measurement"` (*Signal check*), `"assumption"` (*Planning assumption*), and `"userInput"` (*Your adjustment*), rendered as distinct tinted badges plus `BuilderSource` buttons (`src/web/ui/src/builder/PlanDecisions.tsx:5-37`, `src/web/ui/src/builder/planDecisions.css:20-34`, `src/web/ui/src/builder/types.ts:39`).
  - `WorkloadPlan` plots observed metrics against proposed thresholds on a percentage scale bar and explicitly states *"Thresholds are proposed operating assumptions"* (`src/web/ui/src/builder/WorkloadPlan.tsx:31-67`).
  - `HowSure` renders `"high" | "medium" | "low"` confidence badges paired with explicit verification instructions (`src/web/ui/src/components/HowSure.tsx:11-25`, `src/web/ui/src/model/wording.ts:130-139`).
  - `ShowMe` (`src/web/ui/src/showMe/index.ts:1-123`, `ShowMeText.tsx:1-49`, `NextSteps.tsx:1-35`, `workspaceShowMe.ts:1-140`, `BuilderAnswer.tsx:69-142`) embeds `[[show:N]]` buttons in prose, defers navigation until user click, resolves targets lazily with `AbortController`, offers `Where next?` branching buttons, and attaches top-layer `popover="manual"` + `aria-describedby` callouts (`src/web/ui/src/showMe/index.ts:52-78`).
  - `DiagramView` provides a lightweight 1-hop interactive dependency map with 2-item pagination, CSS-animated `.hm-diagram__trace` pulses (gated by `prefers-reduced-motion: no-preference`), and `<details>` signal lists (`src/web/ui/src/diagram/DiagramView.tsx:10-118`, `src/web/ui/src/diagram/diagram.css:67-76`).

### Inferences

- `ahm-model-demo` already solves the hardest structural challenges of accessible health-model visualization (non-color `StateGlyph` shapes, dual-view `Outline` and `Coverage`, non-stealing `focusIsFree`, `useInertElsewhere` modal sheets, and `ShowMe` provenance links).
- What is **missing** for investigating health-model *ideas* and *rating assumptions* is an interactive **question/topic layer** where users can explore open design questions ("Should queue depth degrade Checkout or suppress noisy retries?"), inspect alternative groupings, interactively **rate or challenge assumptions and evidence**, see uncertainty propagate, and export/trace why an assumption held or changed—without breaking the flat, calm *Health Pulse* visual discipline.

---

## 1. Graph versus Grouped Map Tradeoffs

### Facts

- **Node-link graphs (e.g., React Flow / Dagre / ELK Layered / Force)**:
  - React Flow (`@xyflow/react`) supports custom HTML/React nodes and SVG edges, plus **Sub Flows** via `parentId` and `extent: 'parent'` to visually group nodes (`https://reactflow.dev/learn/layouting/sub-flows`, `https://reactflow.dev/api-reference/types/node`). However, React Flow's own layout guide notes that `@dagrejs/dagre` has an open limitation (`dagrejs/dagre#238`) preventing accurate sub-flow layout when cross-boundary edges exist (`https://reactflow.dev/learn/layouting/layouting`).
  - Cytoscape.js **compound nodes** (`parent` in element data) enclose child nodes automatically, but traditional graph algorithms (`eles.dijkstra()`, `eles.neighborhood()`) treat compound parents as regular nodes rather than inheriting descendant connections unless explicitly combined (`a.add(a.descendants()).neighborhood()`), and Cytoscape notes compound nodes and selectors (`$node node`) add rendering and style-calculation cost (`https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/notation.md`, `.../performance.md`).
  - ELK (`org.eclipse.elk.layered`) supports compound nodes and cross-hierarchy edges only when `org.eclipse.elk.hierarchyHandling` is explicitly set to `INCLUDE_CHILDREN` (default `INHERIT` resolves to `SEPARATE_CHILDREN`), while `org.eclipse.elk.rectpacking` packs unlinked groups preserving order and aspect ratio (`https://eclipse.dev/elk/reference/options/org-eclipse-elk-hierarchyHandling.html`, `.../org-eclipse-elk-layered.html`, `.../org-eclipse-elk-rectpacking.html`).
  - In `ahm-model-demo`, `.impeccable/design.json:77-80` explicitly warns: *Diagram Plane Rule* ("Elevation never implies a relationship absent from the Health Model") and forbids generic SaaS dashboard card grids.
- **Grouped / Space-Filling Maps (Swimlanes, Partitions / Icicles, Compound Clusters)**:
  - D3's `d3.partition()` replaces explicit edges with **spatial adjacency**, encoding quantitative size (e.g., child count or evidence weight) in area/width—making large hierarchies legible in one band, at the cost of losing non-tree cross-links (`https://d3js.org/d3-hierarchy/partition`).
  - `ahm-model-demo` demonstrates this exact split: `SwimlanesView` uses horizontal layer bands with explicit edges across lanes (`src/web/ui/src/views/SwimlanesView.tsx:89-108,301-570`), whereas `CoverageView` (`coverage.ts:1-145`, `CoverageView.tsx:319-331`) encodes weight by width and shows secondary DAG parents (`otherParents`) only as on-demand Bézier arcs upon focus or selection.
  - Highcharts Accessibility documentation advises exposing large dense groups at summary/group granularity (`exposeAsGroupOnly`) or offering a tabular data view rather than forcing users to step through hundreds of leaf shapes (`https://www.highcharts.com/docs/accessibility/configure-the-accessibility-module`).

### Inferences

| Dimension | Free / Layered Node-Link Graph | Grouped Map (Compound Clusters / Swimlanes) | Space-Filling Partition / Icicle Map | Structured Tree / Question Ledger (`Outline`) |
|---|---|---|---|---|
| **Best question answered** | "How does Assumption A depend on or cascade to Topic B?" | "Which topic cluster owns which questions and resources?" | "Where are assumptions dense, thin, or untested?" | "What needs my rating or attention right now, worst first?" |
| **DAG / multi-parent handling** | Native edges, though crossings grow rapidly past ~30–60 nodes | Good for 1 primary group per item; cross-group links still cross | Requires reference arcs (`otherParents`) or duplication | Clean via `also:` reference rows (`outline.ts:17-37`) |
| **Playfulness & cognitive load** | High exploration appeal, but force layouts drift and break spatial memory | Very approachable mental model ("buckets of ideas"); low visual noise | Satisfying zoom-in / proportional footprint; abstract for newcomers | Predictable, zero spatial disorientation; low playfulness alone |
| **Accessibility (keyboard & AT)** | High Tab/spatial cost (`tabindex` order vs 2D layout; edge focus awkward) | Group containers map cleanly to `region`/`group` landmarks or sub-trees | 2D grid/spatial arrow mapping (`neighbour()`) works well in SVG | Gold standard: APG `TreeView` / `Treegrid` with roving `tabindex` |
| **Compliance with `.impeccable/design.json`** | Follows *Diagram Plane Rule* when edges encode real model dependencies | Safe if group borders denote real model layers/flows, not arbitrary SaaS cards | Safe; represents true structural containment | Safe; pure operational hierarchy |

### Recommendations

- **Use a Grouped Map as the primary "Investigate Ideas" canvas, paired with an on-demand Path/Dependency Overlay and a synchronized Treegrid Ledger**:
  - Group question/topic nodes into **semantic containers** representing *Health Model Layers or User Flows* (e.g., *User Flows*, *Components & Rollup Rules*, *Signals & Thresholds*, *Open Assumptions*) using `ELK Layered` (`INCLUDE_CHILDREN`) or `Swimlanes`—**never** visual-only card grids that imply absent relationships (`.impeccable/design.json:77-80`).
  - Keep **Free Node-Link Graph** (`Cause path` / `Tidy`) and **Partition Coverage** as peer switchable views via `ViewSwitch` (`src/web/ui/src/components/ViewSwitch.tsx:1-63`), because investigating *dependencies* needs a graph while assessing *coverage and unrated gaps* needs a grouped/partition map.
  - Always keep a one-click / persistent **Outline / Question Table** view synchronized on the same selection and ratings so keyboard, screen-reader, and mobile users never lose structural parity.

### Risks

- **Accidental visual hierarchy**: Grouping ideas into decorative containers when no model relationship exists violates `.impeccable/design.json`'s *Diagram Plane Rule* and misleads users into thinking co-located assumptions share health rollup.
- **Dagre sub-flow breakage**: Using `@dagrejs/dagre` for grouped maps with cross-group links triggers known layout bugs (`dagrejs/dagre#238`, `https://reactflow.dev/learn/layouting/layouting`); `elkjs` (`INCLUDE_CHILDREN`) or custom lane geometry (`SwimlanesView`) is required instead.

### Unknowns

- Typical topic-graph cardinality in real health-model brainstorming sessions (e.g., 15–40 topic nodes in a single workload design vs. hundreds across an enterprise model like `hm-<env>-iot-factory`).

---

## 2. Drill-Down

### Facts

- React Flow documents collapsing large trees by toggling `node.hidden` (`https://reactflow.dev/learn/advanced-use/performance`), while `ahm-model-demo` avoids hiding nodes silently without counts:
  - `EntityNode` renders an explicit `HiddenSummary` count + state breakdown chips (`3 hidden`, broken down by `HealthState`) when collapsed (`src/web/ui/src/components/EntityNode.tsx:203-236`).
  - `CausePathView` and `TidyView` automatically fold healthy/quiet leaf branches above `FOLD_ABOVE` into interactive disclosure chips (`cause-chip` / `TidyFold`) with `aria-expanded` and explicit counts (`CausePathView.tsx:94-134`, `TidyView.tsx:130-147`).
  - `CoverageView` implements **contextual subtree zoom** (`zoom` focus state + breadcrumb bar *Whole model › Flow › Component* + `Shift+Enter` / double-click zoom in + `Escape` / `Backspace` zoom out, `CoverageView.tsx:259-357`).
  - `ZoomView` implements **semantic zoom** (zoom factor thresholds switch rendering from full `card` with signals/controls -> `pill` -> `dot` -> `speck`, `zoomLevels.ts:1-34`, `EntityNode.tsx:259-302`).
  - `DiagramView` demonstrates **1-hop focal drill-down** (`anchor` + paginated 2-per-page `neighbors` + `<details>` signal breakdown, `DiagramView.tsx:46-112`).
- WAI-ARIA Disclosure (`https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/`) specifies a `button` with `aria-expanded` (`true`/`false`) and optional `aria-controls`; WAI-ARIA Tree View (`https://www.w3.org/WAI/ARIA/apg/patterns/treeview/`) specifies `Right Arrow` to expand a closed node without moving focus, then `Right Arrow` again to enter the first child, and `Left Arrow` to collapse or return to parent.
- W3C COGA (*Making Content Usable*, Objective 5, `https://www.w3.org/TR/coga-usable/`) advises using headings and linked breadcrumbs so users oriented inside a drill-down can restore context after distraction or undo mistakes.

### Inferences

- For investigating health-model ideas and assumptions, **three distinct drill-down depths** match user intent better than deep arbitrary panning:
  1. **Landscape level (Grouped Map / Semantic Zoom `pill` or `Summary Cluster`)**: Each topic group shows its title, aggregate confidence/uncertainty tally, and count of unrated or contested assumptions.
  2. **Topic / Idea Focus (1-hop Neighborhood + Assumption Cards)**: Clicking or pressing `Enter` on a topic opens its immediate dependencies (what supports it, what breaks if it's false) and reveals its evidence/assumption cards—keeping healthy background noise folded behind counted disclosure chips (`+ 4 agreed`).
  3. **Signal / Evidence Inspection (Inline Drawer / `ShowMe` Target)**: Drilling into an assumption expands the raw metric sample, KQL rule, threshold comparison, or `WorkloadPlan` prediction bar without navigating away from the topic context.

### Recommendations

- **Provide explicit "Zoom into group" + Breadcrumb Trail (`Whole map › Group › Assumption`)**: Adopt `CoverageView`'s breadcrumb bar and `Escape`/`Backspace` step-out across grouped maps so users can focus on one flow or design question without losing where they sit in the wider model.
- **Use counted, stateful collapse chips instead of silent hiding**: Whenever healthy, low-risk, or resolved topics are folded, display a clickable, keyboard-focusable disclosure button (`▸ 5 settled assumptions · 4 verified, 1 user input`) with `aria-expanded` so users can playfully peek inside and fold back.
- **Avoid double-click-only drill-down**: Pair double-click zoom with a visible action button (`Inspect` / `Focus subtree`) and keyboard shortcut (`Enter` / `Right Arrow` / `Shift+Enter`) so single-pointer and assistive-tech users reach every level effortlessly (WCAG 2.2 SC 2.5.1, SC 2.1.1).

### Risks

- **Nested interactive controls inside cards**: In `EntityNode.tsx:166-200, 311-315`, placing a `<button>` (`CollapseToggle`) inside a `<div role="button">` node wrapper creates nested interactive elements that screen readers can flatten or misannounce, even when `stopPropagation()` prevents click bubbling. In the topic graph, use sibling elements inside a non-button container (`role="group"` or `article` wrapper containing separate primary activation button + expand button + rating control), matching React Flow's own warning against `ariaRole: 'button'` on nodes containing interactive elements (`https://reactflow.dev/learn/advanced-use/accessibility`).
- **Auto-refitting viewport on every collapse**: `TidyView.tsx:268-281` intentionally excludes collapse/selection from the `fitKey` so expanding a node does not jar the camera. Repeating that discipline prevents disorientation and vestibular discomfort (WCAG 2.3.3).

### Unknowns

- Whether users exploring *ideas* (not yet bound to Azure resources) prefer drilling down by **user flow** vs. by **assumption category** (e.g., *Thresholds*, *Dependencies*, *Missing Telemetry*).

---

## 3. Filters

### Facts

- Cytoscape.js separates **structural removal** from **visual filtering** via selectors (`[weight >= 50]`, `:visible`, `:hidden`) and stylesheets (`https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/selectors.md`, `.../collection/filter.md`).
- `ahm-model-demo` implements a two-part `HealthFilter` in `GraphToolbar.tsx:78-175`:
  1. Multi-select checkboxes for `Healthy`, `Degraded`, `Unhealthy`, `Unknown` with swatch + word label.
  2. A radio choice for excluded entities: `"Hide with their lines"` vs. `"Gray dot"` (preserving graph topology context as minimal dots while keeping focused/chain items visible in `visibleGraph`).
  3. Compact trigger feedback: dot swatches + `"2 of 4"` count so a filtered view never masquerades as the full model, plus live screen-reader announcements (`role="status"` in `GraphToolbar.tsx:66-75`).
- WCAG 2.2 SC 1.4.1 (*Use of Color*, `https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html`) forbids conveying filter state or matching category by color alone; SC 4.1.3 (*Status Messages*, `https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html`) requires programmatic announcements (e.g., `"Showing 6 of 18 assumptions matching Low confidence"`) via `role="status"` without moving focus.
- WCAG 2.2 SC 1.4.11 (*Non-text Contrast*, `https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html`) requires active UI components and meaningful graphical objects (including filter badges and muted/dimmed active nodes if still interactive) to maintain >= 3:1 contrast against adjacent colors.

### Inferences

- Investigating health-model ideas and rating assumptions adds three orthogonal filter facets beyond live `HealthState`:
  - **Evidence Basis**: `Inventory` | `Measurement` | `Assumption` | `User adjustment` (extending `PlanDecisions.tsx:5-10`).
  - **Confidence / Rating Status**: `Unrated` | `Needs check (Low)` | `Provisional (Medium)` | `Verified / High` | `Contested / Flagged`.
  - **Impact / Blast Radius**: `Standard` | `Limited` | `Suppressed` | `On critical path`.
- Simply hiding non-matching nodes breaks causal context ("Why does this unrated assumption matter if its parent is hidden?"). Extending `ahm-model-demo`'s **"Gray dot / ghost context"** mode—where non-matching nodes dim or shrink to labeled/focus-reachable ghost anchors while matching nodes and connecting paths stay prominent—preserves topology without overwhelming the user.

### Recommendations

- **Use additive "Quick Lens" filter chips + a structured Filter Popover**:
  - Top-level 1-click **lenses** for playful, fast triage (e.g., *All*, *Unrated assumptions*, *Low confidence*, *Unverified signals*), implemented as single-select/toggle chips with visible counts (`Unrated (5)`).
  - Detailed **Filter popover** combining *Health State*, *Evidence Basis*, and *Context Display* (`Dim non-matching` default vs. `Hide non-matching` for focused cleanup).
- **Never hide a currently selected or rated item silently**: Show a persistent, clear filter indicator pill (`Filtered: 6 of 19 · Reset`) right on the canvas bar, announce match counts in a polite `role="status"` region (`GraphToolbar.tsx:66-75`), and provide a single-click **Clear filters** button when zero items match.
- **Keep dimmed nodes legible or non-interactive**: If dimmed ("ghosted") nodes remain focusable or clickable, ensure borders/labels still satisfy WCAG 1.4.11 (3:1) or provide an explicit "Show dimmed details" toggle rather than making illegible faint shapes interactive.

### Risks

- **Filter-induced empty states & lost context**: Combining multiple strict filters (`Assumption` AND `Low confidence` AND `Unhealthy`) can yield zero nodes, confusing users unless an inline empty-state banner names the active filters and offers a 1-click *Reset filters* button.
- **WCAG 1.4.11 contrast traps on dimmed nodes**: Reducing opacity (e.g. `opacity: 0.35`) to de-emphasize filtered nodes frequently drops text below 4.5:1 and borders/icons below 3:1. Prefer explicit high-contrast muted tokens (`--unknown-fill` + dashed border or compact dot representation) over arbitrary CSS `opacity`.

### Unknowns

- Whether users want filter state persisted in the URL (`?filter=...`) for sharing a specific investigation view alongside `?view=` and `?at=` (`App.tsx:148-154`).

---

## 4. Path Tracing

### Facts

- Cytoscape.js exposes graph traversal algorithms (`predecessors()`, `successors()`, `dijkstra()`, `aStar()`, closed vs. open `neighborhood()`) returning collections that can be styled or fit to the viewport (`cy.fit(eles)`) (`https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/collection/dijkstra.md`, `.../predecessors.md`, `.../neighborhood.md`, `.../core/fit.md`).
- `ahm-model-demo` implements four complementary path-tracing mechanisms:
  1. **Algorithmic Cause Chain (`causePath.ts:127-160`, `CausePathView.tsx:150-185`)**: Walks `WorstOf` / `BestOf` rollup (accounting for `Limited` capping and `Suppressed` exclusion) and numbers every node on the chain `1, 2, 3…` with a `.is-chain::after` dashed ring (`ui.css:140-152`) and emphasized edges (`TidyView.tsx:241-249`).
  2. **Prose-to-Graph Inline Anchors (`ShowMe`, `showMe/index.ts:1-123`, `workspaceShowMe.ts:69-94`)**: Markers like `[[show:1]]` render native buttons inside explanations (`ExplainResult.tsx:100-125`). Clicking `connection/<relationship>` or `node/<entity>` switches views if the target was hidden/folded, expands collapsed ancestors (`revealGraphEntities`), frames both endpoints (`fitView` with `prefersReducedMotion()`), and attaches an accessible `aria-describedby` callout without unmounting the explanation.
  3. **Branching Guided Tours (`NextSteps`, `showMe/NextSteps.tsx:1-35`, `AssistantTour.tsx:1-125`)**: Presents 2–3 `"Where next?"` path choices with `Back` stack history (`route` array) so users explore chains step by step.
  4. **Animated 1-hop Pulse (`DiagramView.tsx:22-25`, `diagram.css:67-76`)**: Draws a directional dash animation (`.hm-diagram__trace`) along the active edge when `prefers-reduced-motion: no-preference`.
- WCAG 2.2 SC 1.4.1 (*Use of Color*) and SC 2.3.3 (*Animation from Interactions*) require path highlights to use non-color indicators (line thickness, dashes, numbered step pills) and disable motion animations when reduced motion is preferred.

### Inferences

- In an assumption-rating topic graph, users ask two directional path questions:
  - **Upstream ("What depends on this assumption?")**: *Blast-radius trace* — if my latency threshold assumption is wrong, which user flows and root objectives flip from `Healthy` to `Degraded` or `Unhealthy`?
  - **Downstream ("What evidence supports this topic?")**: *Evidence trace* — from a high-level health objective down through components to signals, observations, and unverified guesses.
- Numbered step badges (`1 → 2 → 3`) paired with `ShowMe` inline triggers turn path tracing from an intimidating graph-theory exercise into a guided, playful story ("Follow the chain").

### Recommendations

- **Provide explicit bidirectional trace toggles on any selected topic**: Offer **"Trace impact ↑"** (ancestors to root, respecting `Limited`/`Suppressed` caps) and **"Trace evidence ↓"** (descendants to signals/assumptions) buttons in the topic inspector and card action menu.
- **Combine four non-color cues for active paths**:
  1. Numbered step badges (`1`, `2`, `3`) on nodes along the trace (`CausePathView.tsx:154-157`).
  2. Thicker, solid directional strokes on active edges vs. subdued/dashed off-path edges (`TidyView.tsx:194-205`).
  3. Optional reduced-motion-aware directional pulse (`DiagramView.tsx:22-25`).
  4. A linear **ordered step list** in the side inspector (`<ol>` as in `ExplainResult.tsx:102-133`) where focusing or clicking any step centers that node/edge on the graph—giving screen-reader and mobile users the exact same step-by-step trace.
- **Offer "What-if flip" simulation during tracing**: Let users toggle an assumption's hypothetical state (*Suppose this is Unhealthy / Limited / Suppressed*) and preview the highlighted blast radius immediately without mutating saved data—making assumption exploration genuinely playful and memorable.

### Risks

- **Hidden targets in folded views**: When tracing a path in `CausePath` or `Tidy` views, an assumption node may be inside a folded chip. Following `workspaceShowMe.ts:81-87`, path tracing must automatically expand relevant chips/ancestors or switch cleanly to `Zoom` / `Outline` and announce the view transition via `aria-live`.
- **Overlapping rings**: Showing selection ring, search highlight, diff mark, and trace step simultaneously on small cards can obscure focus outlines. Keep `outline` strictly reserved for `:focus-visible` (`ui.css:128-131`) and place chain/trace markers (`::after` inset or top badge) outside the focus ring.

### Unknowns

- How path tracing should rank or split **diamond/multi-path DAGs** (e.g., two parallel assumptions supporting the same flow) when presenting a linear numbered chain in the inspector.

---

## 5. Rating Evidence & Uncertainty

### Facts

- **W3C COGA (*Making Content Usable*, `https://www.w3.org/TR/coga-usable/`)**:
  - Recommends clear, plain language, short blocks, avoiding reliance on memory, supporting alternatives for numbers (e.g., visual scales + plain labels), and making it easy to avoid and undo mistakes (Objectives 1, 3, 4, 6, 7).
- **WAI-ARIA APG Rating Controls**:
  - The **Rating Radio Group** pattern (`https://www.w3.org/WAI/ARIA/apg/patterns/radio/`, `.../examples/radio-rating/`) uses `role="radiogroup"` with `role="radio"`, `aria-checked`, roving `tabindex`, `Space`/`Arrow` selection, CSS `currentcolor` + `forced-color-adjust: auto` for high contrast, and clear accessible labels per option (not raw star counts without meaning). Note the APG toolbar exception: inside a `role="toolbar"`, arrow keys move focus *without* auto-checking radio items (`Space`/`Enter` selects).
  - The **Slider Pattern** (`https://www.w3.org/WAI/ARIA/apg/patterns/slider/`) warns explicitly that touch-based assistive technologies may struggle with custom ARIA sliders unless carefully tested, and requires `aria-valuetext` whenever numeric values alone are unintuitive.
- **WCAG 2.2 Contrast & Color on Ratings**:
  - SC 1.4.11 (*Non-text Contrast*, `https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html#relationship-with-use-of-color`) explicitly warns that a 1–5 rating control whose visual difference relies solely on yellow vs. white fill inside a black outline fails SC 1.4.1 (*Use of Color*) and/or SC 1.4.11 (1.2:1 yellow-on-white).
- **Existing `ahm-model-demo` Uncertainty & Evidence Patterns**:
  - `HowSure.tsx:11-25` and `wording.ts:130-139` avoid arbitrary 1–10 percentages for AI confidence, mapping `"high" | "medium" | "low"` to plain labels + action guidance (*"The assistant found some evidence, but not all of it. Check the steps before you rely on it."*).
  - `PlanDecisions.tsx:5-37` distinguishes **provenance/basis** (`inventory`, `measurement`, `assumption`, `userInput`) cleanly from **confidence**, and `WorkloadPlan.tsx:31-67` pairs numerical readings with a visual threshold bar, sample count (*"returned N five-minute readings in this 24-hour check"*), and explicit *"Thresholds are proposed operating assumptions"* framing.

### Inferences

- Conflating **evidence type** (*Where did this come from?*) with **epistemic confidence** (*How sure are we?*) creates confusion when rating health-model assumptions. For example, a threshold backed by a 24-hour metric check (`measurement`) can still have `Low` confidence if traffic was idle (`sample = 0` or missing dimension), while a `userInput` architectural constraint can have `High` confidence.
- Using a 3-to-4 level **semantic rating scale** implemented as an APG `radiogroup` (or segmented pill group) outperforms a continuous slider or 5-star widget on both accessibility (WCAG 1.4.11, touch AT support, COGA numerical alternatives) and analytical clarity.

### Recommendations

- **Separate two lightweight, playful rating dimensions per topic/assumption**:
  1. **Evidence Basis (Provenance tag — read-only or adjustable when refining)**: `Measured` (live metric/log reading), `Inventory` (resource/config fact), `Assumption` (unverified guess/threshold), `User decision` (explicitly confirmed). Each gets a distinct icon/glyph + text + tinted pill (`planDecisions.css:20-34`).
  2. **Confidence / Support Rating (Interactive 4-state `radiogroup`)**:
     - **Solid** (*Strong evidence / verified*)
     - **Plausible** (*Partial evidence / watch*)
     - **Guess** (*Weak or untested assumption*)
     - **Challenged** (*Contradicted or risky — needs change*)
     - Plus an explicit **Unrated** starting state (all radios `aria-checked="false"` until rated, explicitly supported by APG Radio Group: *"Some implementations may initialize the set with all buttons in the unchecked state"*).
- **Design for "1-click rate + optional why" (playful, low friction)**:
  - Clicking a rating pill gives crisp visual + shape + border-weight feedback (never hue-only fill, satisfying SC 1.4.1 and SC 1.4.11 >= 3:1 contrast) and immediately updates the parent topic's **Assumption Thermometer / Confidence Tally** (`3 Solid · 2 Guess · 1 Challenged`).
  - After picking `Guess` or `Challenged`, gracefully disclose an optional quick-note / "What would verify this?" prompt (never blocking the click with a forced modal!).
  - Include a **What-if stress-test toggle** (*"Highlight all Guesses"* or *"Simulate if Guesses fail"*) so rating assumptions immediately pays off visually on the graph.

### Risks

- **False precision / rating fatigue**: Using 0–100% sliders or 5-star scales invites arbitrary numbers (`"73%"`) and triggers touch-AT slider pitfalls (`https://www.w3.org/WAI/ARIA/apg/patterns/slider/`).
- **Star-rating contrast failure**: Hollow vs. yellow-filled stars fail WCAG 1.4.1 / 1.4.11 (`non-text-contrast.html`, Figure 6–7). Always combine solid shape/fill contrast (>= 3:1), border thickness, icon glyph, and visible text label.
- **Toolbar arrow-key collision**: If a `radiogroup` sits inside a `role="toolbar"`, arrow keys must move without auto-selecting (`https://www.w3.org/WAI/ARIA/apg/patterns/radio/`). Keeping the rating `radiogroup` in the topic card/inspector (outside the toolbar) allows intuitive arrow-key selection with instant feedback.

### Unknowns

- Whether users need **per-user vs. consensus/team ratings** (e.g., showing disagreements between two reviewers on the same assumption) and whether `Unrated` vs. `Guess` needs separate filtering during workshops.

---

## 6. Keyboard Navigation

### Facts

- **WAI-ARIA APG Keyboard Interface** (`https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/`):
  - `Tab` / `Shift+Tab` moves between discrete UI components; **arrow keys** navigate inside composite widgets (`tree`, `treegrid`, `grid`, `tablist`, `toolbar`, `radiogroup`) so the page has **one Tab stop per composite** rather than hundreds of Tab stops for every node.
  - **Roving `tabindex`** (`tabindex="0"` on active item, `-1` on others) automatically scrolls the focused DOM element into view, whereas **`aria-activedescendant`** keeps DOM focus on a container/input (such as an APG `combobox` search box) and requires explicit scroll-into-view (`https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/`).
  - **Selection vs. Focus**: Avoid *"selection follows focus"* whenever changing selection triggers heavy re-layout, network fetches, or disruptive panel shifts; require `Enter`/`Space` to activate/select instead (`keyboard-interface/`).
  - **Disabled controls**: Use `aria-disabled="true"` (keeping focusable) inside composite widgets or toolbars where discoverability matters; use native `disabled` when absence is obvious from adjacent controls (`keyboard-interface/`).
- **WCAG 2.2 Keyboard Criteria**:
  - SC 2.1.2 (*No Keyboard Trap*, `https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html`): Users must always be able to exit a canvas/widget using standard keys (`Tab`, arrows, or `Escape` with visible exit instructions if non-standard).
  - SC 2.1.4 (*Character Key Shortcuts*, `https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html`): Single printable character shortcuts (e.g., `M`, `Z`, `/`, `?`) **fail Level A** unless they can be turned off, remapped to include a modifier (`Ctrl`/`Alt`), OR are **active only when the target component has focus**. Screen readers in browse mode (JAWS/NVDA) intercept single character keys unless inside `role="application"` or focus mode; voice tools like Talon Voice can also mis-fire global single-key shortcuts.
  - SC 2.5.7 (*Dragging Movements*, `https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html`) & SC 2.5.1 (*Pointer Gestures*, `https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures.html`): Every drag/pinch operation (panning, zooming, reordering nodes, connecting ideas) must have a **single-pointer, non-drag alternative** (click buttons like `+`, `-`, `Fit`, pan step buttons, or click-to-move menu)—keyboard support alone does **not** satisfy SC 2.5.7 or SC 2.5.1!
- **React Flow Built-in Keyboard Model & `ahm-model-demo` Reality**:
  - By default React Flow sets `tabIndex={0}` and `role="group"` on every node and edge (`Tab` walks every node/edge linearly), moves selected draggable nodes with arrow keys, and auto-pans on focus (`autoPanOnNodeFocus`, `https://reactflow.dev/learn/advanced-use/accessibility`).
  - `ahm-model-demo` overrides this selectively per view:
    - `Topology.tsx:735-736` and `TidyView.tsx:332` set `nodesFocusable={false}` and `elementsSelectable={false}` on `<ReactFlow>`, managing `tabIndex={0}` inside custom node wrappers (`EntityNode.tsx:274`, `CausePathView.tsx:157`). Note: this creates one `Tab` stop **per visible node** in React Flow views (`Zoom`, `Tidy`, `CausePath`, `Swimlanes`) rather than a single composite roving-`tabindex` stop!
    - By contrast, `OutlineView.tsx:173-183,439-549` (`FlatTree`) and `CoverageView.tsx:121,284-308` (`neighbour` 2D arrow navigation) implement true **single Tab-stop roving `tabindex`** with arrow-key navigation!
    - `useReorder.tsx:161-208` binds `M` only when a reorderable node inside the view has focus (`aria-keyshortcuts="M"`), satisfying SC 2.1.4's *"active only on focus"* clause.
    - `Topology.tsx:760-800` mounts `<MiniMap pannable zoomable />` **without** `<Controls />` (`zoomIn`/`zoomOut`/`fitView` buttons), whereas `PlanDiagram.tsx:125` includes `<Controls />` and `TidyView.tsx:348-368` includes `Fit`/`First problem` panel buttons.

### Inferences

- On a topic graph with 25–100+ nodes, **tabbing through every single card** (React Flow's default `tabIndex={0}` on all nodes) violates predictable ergonomics and exhausts keyboard users trying to reach the inspector or toolbar.
- Conversely, putting `role="application"` on the entire graph hides browse-mode headings/landmarks from screen-reader users and suppresses standard screen-reader shortcuts (`character-key-shortcuts.html`).
- A **hybrid composite navigation pattern** works best:
  - In **Grouped Map / Graph**: Use a **roving `tabindex="0"`** across visible topic nodes (1 Tab stop enters the graph on the selected or root topic; `ArrowUp/Down/Left/Right` or topological `Parent/Child/Sibling` stepping moves focus along visual/structural neighbors; `Tab` moves to the node's action/rating bar or out of the graph to the inspector!).
  - In **Outline (`FlatTree` / `treegrid`)**: Follow APG `Treegrid` (`https://www.w3.org/WAI/ARIA/apg/patterns/treegrid/`), where `Up/Down` walks topics, `Left/Right` collapses/expands or moves between topic title and inline **Assumption Rating** cell, and `Tab` exits immediately.
  - Always expose **visible `+` / `-` / `Fit` / directional pan buttons** (`<Controls />` or toolbar cluster) so mouse-only, head-pointer, and touch users never have to drag or pinch (WCAG 2.5.1 + 2.5.7).

### Recommendations

- **Adopt Roving `tabindex` + Topological/Spatial Arrow Keys on the Graph Canvas**:
  - Give the active/selected topic node `tabindex="0"` and all other canvas nodes `tabindex="-1"`, exposing a visible shortcut hint (e.g., *"Use arrow keys to move between topics, Enter to inspect, Tab to exit"* via `aria-describedby`).
  - Keep **selection separate from focus** during arrow traversal (`Enter` / `Space` selects and opens details; arrowing pans the node into view smoothly—or instantaneously under `prefers-reduced-motion`—like `TidyView.tsx:182-198`'s `onFocusNode` margin check).
- **Eliminate nested interactive controls inside nodes**: Place the card select button, expand/fold chip, and quick-rating controls as **siblings** inside a `role="group"` / `article` node card rather than buttons inside `role="button"`.
- **Add single-pointer viewport & reorder controls**:
  - Ensure every React Flow canvas includes `<Controls showZoom showFitView showInteractive={false} />` (or Fluent buttons calling `zoomIn()`, `zoomOut()`, `fitView()`, `panBy()`), each >= 24x24 CSS px (prefer >= 32x32 px) per WCAG 2.2 SC 2.5.8.
  - Add a click-based **"Move" menu / step buttons** alongside drag-and-drop and `M`+arrows in `useReorder` so single-pointer non-keyboard users satisfy WCAG 2.2 SC 2.5.7.
- **Keep global shortcuts modifier-gated (`Cmd/Ctrl+K` for search)** and scope single-letter shortcuts (`M` to move, `1–4` to rate) strictly to focused nodes/cards (SC 2.1.4).

### Risks

- **React Flow auto-pan fighting custom focus scroll**: React Flow's `autoPanOnNodeFocus` pans automatically on focus when `nodesFocusable={true}`, while browsers try to `scrollIntoView` overflow containers (`TidyView.tsx:182-198` explicitly zeroes `scrollTop`/`scrollLeft` on clipped ancestors before calling `rf.setCenter`). Test focus-panning in all layouts so focus neither jumps erratically nor drifts off-screen.
- **Touch screen reader conflicts on canvas**: Screen readers on iOS/Android swipe linearly through DOM order; if grouped map DOM order mismatches visual top-to-bottom/left-to-right reading order, assistive-tech navigation feels scrambled (`keyboard-interface/`). Sort rendered DOM node arrays in logical reading order (group -> topic -> sub-item), independent of SVG edge z-index.

### Unknowns

- Exact interaction preference between **spatial arrow navigation** (nearest node in screen direction, like `CoverageView`'s `neighbour()`) vs. **topological arrow navigation** (`Up` = parent, `Down` = first child, `Left/Right` = sibling) on non-tree DAGs.

---

## 7. Focus Management

### Facts

- **WCAG 2.2 Focus Criteria**:
  - SC 2.4.7 (*Focus Visible*, `https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html`) + SC 1.4.11 (*Non-text Contrast*): Focus indicator must always be visible and achieve >= 3:1 contrast against adjacent colors.
  - SC 2.4.11 (*Focus Not Obscured (Minimum)*, `https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html`): When a component receives keyboard focus, it must not be entirely hidden by sticky headers, floating toolbars, drawers, or non-modal chat/assistant panes. Authors pass by either reflowing adjacent panes, using `scroll-padding`, letting `Escape` dismiss persistent overlays, or constraining tab rings in modal dialogs.
  - SC 2.4.13 (*Focus Appearance*, AAA target, `https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html`): Recommends >= 2 CSS px perimeter outline (`outline` + `outline-offset`) with >= 3:1 change of contrast between focused and unfocused pixels.
- **HTML `inert` & Modal Dialogs**:
  - WHATWG HTML Living Standard (`https://html.spec.whatwg.org/multipage/interaction.html#the-inert-attribute`) defines `inert` to suppress hit-testing, text selection, focusability, find-in-page, and accessibility tree exposure across entire subtrees—explicitly warning authors not to use `inert` unless obscured or unavailable to all users.
  - WAI-ARIA APG Modal Dialog (`https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/`) mandates moving focus inside the dialog on open (to the heading/static top element with `tabindex="-1"` when content is long or structured, rather than deep buttons that scroll headings out of view) and returning focus to the invoking trigger on close unless that trigger disappeared.
- **`ahm-model-demo` Proven Focus Mechanics**:
  - **Ring vs. Outline Isolation (`src/web/ui/src/ui.css:128-152`)**: Uses `box-shadow` for `.is-selected` / `.is-highlighted` / `.is-marked`, `::after` inset `-9px` dashed border for `.is-chain`, and reserves `outline: 2px solid var(--colorStrokeFocus2); outline-offset: 2px;` strictly for `:focus-visible`—so selection/chain state never hides keyboard focus, and Windows Forced Colors preserves the outline. (Exception observed: `src/web/ui/src/showMe/highlight.css:15-19, 49` applies `outline: 3px solid ... !important` on `[data-show-me-highlight]`, which shares the `outline` channel with `:focus-visible`).
  - **Background Completion Guard (`src/web/ui/src/components/focus.ts:1-17`)**: `focusIsFree()` allows auto-focusing a newly completed Answer *only* when `activeElement` is empty, `body`, or already inside `#session-workspace` / `[data-task-launcher]`—never stealing focus while the user is typing in search, filters, or rating fields.
  - **Layered `Escape` (`src/web/ui/src/components/escapeFree.ts:1-10`)**: `escapeIsFree()` checks `!event.defaultPrevented && !doc.querySelector(".is-reordering")`, ensuring `Escape` pops one layer at a time (tooltip/popover -> reorder -> inspector -> fullscreen -> sheet).
  - **Scoped `inert` (`src/web/ui/src/timeline/useInertElsewhere.ts:1-27`)**: Sets `inert = true` on covered siblings up to the host shell while skipping `[data-over-timeline]` and Fluent's portal `AriaLiveAnnouncer` / `Toaster`.
  - **Opener Restoration**: `SearchOverlay.tsx:96-123` snapshots `document.activeElement` via Zustand store subscription *before* React renders the dialog, restoring focus cleanly on `dismiss()`; `BuilderAnswer.tsx:100-115` and `SessionWorkspace.tsx:129-149` track an `opener` ref with fallback if the opener unmounted (e.g., a faded toast).

### Inferences

- In a playful dashboard where users bounce between **Graph/Grouped Map -> Inspector Drawer -> Evidence Callout (`ShowMe`) -> Assumption Rating -> Search**, focus breaks in three predictable places unless explicitly designed out:
  1. Clicking a `ShowMe` button inside prose highlights a node on the canvas: if the inspector closes or loses the user's reading position, investigation feels jumpy; if focus doesn't know how to jump to the target and return (`Back to answer`), keyboard users get stranded.
  2. Opening a non-modal inspector or floating filter bar over the graph can obscure the focused node (failing WCAG 2.2 SC 2.4.11).
  3. Filtering out or folding the currently focused node leaves `document.activeElement` on `<body>`.

### Recommendations

- **Reflow layout by default on desktop; reserve modal `inert` sheets for narrow/fullscreen overlays**: Keep the **Topic/Assumption Inspector** as an adjacent reflowing flex pane (like `#session-workspace` on desktop) so opening details shrinks the graph container instead of covering focused nodes (satisfying SC 2.4.11 automatically, `focus-not-obscured-minimum.html`).
- **Keep `ShowMe` non-destructive & offer deterministic "Jump / Return" focus**:
  - Follow `BuilderAnswer.tsx:83-105`: clicking an inline evidence link keeps the reading pane mounted, scrolls/pans the destination into view with padding (`scroll-padding` / `FOCUS_MARGIN`), and provides an explicit `Escape` or `Close details` return to the `opener` button.
  - Change `[data-show-me-highlight]` from `outline` (`highlight.css:16`) to an inner/outer `box-shadow` or `::after` ring (preserving `Forced Colors` border fallback) so `:focus-visible` `outline` always wins on focused elements.
- **Handle focus survival when nodes fold or filter out**: If the focused topic node disappears due to a filter or collapse toggle, deterministically move focus to (1) the parent fold chip (for collapse), (2) the nearest remaining sibling or group header, or (3) the filter status pill / toolbar trigger—never `document.body` (`keyboard-interface/`).
- **Preserve `focusIsFree()` for any AI/background assumption suggestions**: Announce arriving suggestions politely via `AriaLiveAnnouncer` (`TimelineAnnouncer.tsx:1-64`) with a "View suggestion" toast/action rather than yanking focus mid-edit.

### Risks

- **Virtualization dropping the focused node**: In `OutlineView` or large virtualized ledgers, scrolling away from the focused `treeitem` can unmount it unless the active row stays rendered or focus is restored upon scroll back.
- **Toast opener disappearance**: As `SessionWorkspace.tsx:135-145` notes, clicking a fading toast leaves `opener` disconnected; always compute a stable fallback target (e.g., the canvas's active topic or workspace header).

### Unknowns

- How CSS Anchor Positioning (`position-anchor` / `position-area` used in `highlight.css:35-48`) behaves across screen magnifiers at 200–400% zoom when annotations anchor to panned React Flow nodes.

---

## 8. Responsive Alternatives

### Facts

- **WCAG 2.2 SC 1.4.10 (*Reflow*, `https://www.w3.org/WAI/WCAG22/Understanding/reflow.html`)**:
  - Content must reflow at **320 CSS px width** (equivalent to 1280px at 400% browser zoom) without horizontal page scrolling or loss of information/functionality.
  - 2D diagrams and data tables meet a 2D-layout exception **only for their own self-contained scrollable/pannable region**—surrounding toolbars, headings, filters, and assumption forms must still reflow to 1 column (`exception-does-not-extend.jpg`, `table-exception.jpg`), and text inside cards/cells must not require horizontal scrolling line by line.
- **`ahm-model-demo` Responsive Patterns**:
  - **Container Queries over Viewport Queries for Graph Chrome**: `App.tsx:175` + `ui.css:34-36` define `container: graph / inline-size` on `<main>`, because the side workspace shrinks the graph even on a wide desktop monitor. `ViewSwitch.tsx:12-17` switches `TabList` -> native `<select>` at `@container graph (max-width: 960px)`, and `GraphToolbar.tsx:46-47` / `OrderControls.tsx:11-12` collapse labels to `visuallyHidden` icon buttons at `@container graph (max-width: 720px)`.
  - **Phone Full-Screen Sheet + 50/50 Split Target Reveal (`SessionWorkspace.tsx:46-55`, `ui.css:38-84`)**: At `<= 720px`, the workspace becomes a fixed sheet (`overscroll-behavior: contain` + `useInertElsewhere`); when a `ShowMe` target is opened (`[data-showing-target="graph" | "timeline"]`), CSS splits the screen vertically (`flex: 0 0 50%` answer on top, opened graph or timeline below, hiding the non-targeted panel) so the user sees both explanation and evidence simultaneously!
  - **Compare Stack (`CompareView.tsx:26-41`)**: Split comparisons switch from side-by-side (`row`) to vertical (`column`) at `@container graph (max-width: 720px)`, while merged views (`Cause path`, `Outline`, `Coverage`) stay full-height.
  - **1-Hop Mobile-Native Map (`DiagramView.tsx`, `diagram.css:34-43`)**: Uses a CSS grid of 2 cards per row (1 single card at 64% width for focus), SVG connecting curves with `vectorEffect="non-scaling-stroke"`, and pagination (`1–2 of N`)—fitting cleanly inside narrow drawers and 320px viewports with zero pan/zoom required.

### Inferences

- Asking users on a phone (or at 400% browser zoom on desktop) to pan a 2D node-link graph while simultaneously rating assumptions and reading prose fails practical usability even if 2D panning is technically excepted under SC 1.4.10.
- The codebase already has the ideal responsive ladder: **2D Grouped Map on wide containers -> 1-Hop Interactive Card + Segmented Outline Ledger on narrow containers (`<= 720px` container or `<= 480px`)**.

### Recommendations

- **Implement a 3-tier responsive layout keyed to `@container graph` + viewport width**:
  1. **Wide (`>= 960px` container)**: Side-by-side **Grouped Map / Graph** + **Inspector/Question Ledger** + full `TabList` view switcher and inline ratings.
  2. **Medium (`600px–959px` container, e.g., tablet or split desktop)**: Compact `Select` view picker (`ViewSwitch.tsx`), icon-with-tooltip toolbar controls, collapsible Inspector drawer, or stacked `Compare` panes.
  3. **Compact / 400% Zoom (`<= 599px` / 320 CSS px)**: Default or offer a 1-click **"Focused Card & Outline"** view combining `DiagramView`'s 1-hop neighborhood navigator (top) with the `OutlineView` worst/unrated-first list and full-width touch-friendly `radiogroup` rating controls (bottom, >= 44px touch targets where space permits, minimum 24x24 CSS px per SC 2.5.8). Keep the full 2D graph reachable inside its own bounded container (`min-height: 320px`) with explicit `+`/`-`/`Fit` buttons.
- **Maintain the 50/50 split on evidence reveal (`[data-showing-target]`)**: When a phone user taps an inline evidence link (`ShowMe`), keep the assumption claim anchored in the top half while revealing the target node, 1-hop card, or signal plot in the bottom half, with a clear *Done / Expand* toggle.
- **Eliminate fixed horizontal widths in tables**: `AnalysisStep.tsx:58-107` uses `.mobile-label` inside table cells; verify at 320 CSS px that tables either reflow to stacked cards or sit inside an isolated `overflow-x: auto` wrapper (per SC 1.4.10 `table-exception.jpg`).

### Risks

- **Hidden legends on compact viewports**: `Legend.tsx:31-42` hides *"How to read this"* lessons below `720px` container width to preserve canvas height. If the topic graph introduces new glyphs for *Confidence* (`Solid`/`Plausible`/`Guess`/`Challenged`) and *Basis*, compact users still need a lightweight "?" info button/popover so they aren't left guessing what symbols mean.
- **Tooltip-only explanations on touch**: Hover tooltips (`title` or Fluent `Tooltip`) fail on touchscreens and voice-control overlays; never bury assumption definitions or rating criteria solely inside hover tooltips.

### Unknowns

- Whether users investigate topic graphs primarily on desktop/laptop monitors during architecture reviews or also triage/rate assumptions asynchronously on phones/tablets.

---

## 9. Provenance & Export

### Facts

- **Provenance & Attribution in `ahm-model-demo`**:
  - `PlanDecisions.tsx:5-37` + `builder/types.ts:39`: Every design decision carries a typed `basis` (`inventory` | `measurement` | `assumption` | `userInput`) and `resourceIds`, rendered with distinct non-color-only badges and clickable `BuilderSource` buttons linking to exact observed metric timestamps and values (`WorkloadPlan.tsx:34-43`).
  - `PlanRevision.tsx:32-52`: Computes a field-by-field before/after diff table (*What changed*) against the user's prompt so iterative idea revisions retain an audit trail.
  - `DiffResult.tsx:160-179` (`EarlierApplies`): Records historical apply outcomes and timestamps; `App.tsx:148-154` encodes active model, view, timeline bounds, selected moment (`at=`), session, and task in URL query parameters for reproducible deep links.
- **Export & Accessible Format Standards**:
  - `ModelPreview.tsx:75-96` lets users inspect and download **`plan.md`** (containing an entity/dependency table for readers outside the app, per `docs/redesign/plan.md:122`) and **`modelspec.md`** before committing any live changes.
  - **React Flow Image Export** (`https://reactflow.dev/examples/misc/download-image`) uses `html-to-image` (explicitly noting version `1.11.11` due to open upstream export bugs in newer releases, `bubkoo/html-to-image#516`).
  - **Cytoscape.js Export** provides `cy.png({ output: 'blob-promise' })` (warning synchronous PNG export freezes the browser on large graphs) and full round-trip state serialization via `cy.json()` (`https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/core/png.md`, `.../json.md`).
  - **SVG & Accessible Chart Export Standards**:
    - WAI-ARIA Graphics Module (`https://www.w3.org/TR/graphics-aria-1.0/`) defines `graphics-document`, `graphics-object`, and `graphics-symbol` for structured diagrams (with `role="graphics-document document"` / `role="graphics-object group"` fallback patterns), while **SVG-AAM 1.0** (`https://www.w3.org/TR/svg-aam-1.0/`) is currently a W3C Working Draft (`21 October 2026`) explicitly carrying a note: *"This is an early draft that contains outdated information and errors. Please do not implement based on this draft."*
    - **Mermaid Accessibility** (`https://mermaid.js.org/config/accessibility.html`) inserts `aria-roledescription`, `<title>`, and `<desc>` wired via `aria-labelledby` and `aria-describedby` inside exported SVG elements.
    - **Highcharts Accessibility** (`https://www.highcharts.com/docs/accessibility/accessibility-module`, `.../configure-the-accessibility-module`) highlights pairing visual exports with a **data-table view/export** and tactile/accessible SVG descriptions so non-sighted users and downstream tools receive full data parity, and warns against putting `<figcaption>` inside `<figure>` in ways that collide with AT announcement unless carefully linked.
    - **WCAG 2.2 SC 1.3.1** (*Info and Relationships*, `https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html`) requires exported tables and documents to preserve headings, `<th>` scopes, lists, and semantic relationships rather than relying on visual layout alone.

### Inferences

- Exporting *only* a PNG screenshot of a topic graph destroys provenance, ratings, uncertainty notes, and accessibility—turning a living investigation into an unreadable raster image.
- `ahm-model-demo`'s pattern of pairing visual previews (`PlanDiagram`) with an inspectable `<details>` hierarchy table (`PlanDiagram.tsx:141-147`) and structured Markdown downloads (`plan.md`, `modelspec.md`) provides a stronger foundation for provenance-preserving export than raster-first graph tools.

### Recommendations

- **Maintain First-Class Provenance Chips on Every Topic & Assumption**:
  - Display **Source Basis** (`Measured`, `Inventory`, `Assumption`, `User decision`), **Last Checked Timestamp** (and `asOf` moment when historical), **Sample / Evidence Excerpt** (e.g., *"12 readings, last 12% CPU"*), and **Revision History** (*Who/what changed this rating or hypothesis*).
  - Keep every provenance chip interactive (`ShowMe` / inspect source) without erasing the active question or topic selection.
- **Support Four Layered Exports (Human + Machine + Accessible)**:
  1. **Markdown Investigation Brief (`topic-brief.md` / extending `plan.md`)**: Summary, rated assumptions table (Basis, Confidence, Evidence, Owner/Note, Impact if wrong), unresolved questions, and Mermaid diagram block with `accTitle` / `accDescr` (`mermaid.js.org/config/accessibility.html`).
  2. **Structured JSON Snapshot (`question-graph.json`)**: Round-trip topic nodes, relationships, basis, confidence ratings, timestamps, filter/lens state, and view layout metadata (paralleling `cy.json()` / React Flow `toObject()`).
  3. **Accessible SVG / HTML Report**: Clean SVG with `<title>`, `<desc>`, `aria-labelledby`, `aria-describedby`, plus an embedded or companion semantic HTML table (`<th scope="col|row">`) and non-color state/rating legend (complying with WCAG 1.3.1 and 1.4.1).
  4. **Raster PNG (Optional, secondary)**: Non-blocking client export (guarding against `html-to-image` regressions noted by React Flow) stamped with model name, timestamp/`asOf`, active filter badge, and legend so exported screenshots never lose filter context!
- **Copyable Reproducible Deep Links**: Include active `?view=`, `?filter=`, `?focus=<topicId>`, and `?at=<timestamp>` parameters (extending `App.tsx:148-154`) with a 1-click **"Copy view link"** button and `role="status"` confirmation (*"Link copied — includes active filters and selected topic"*).

### Risks

- **Silent filter/time distortion in screenshots**: Exporting a filtered or historical graph without stamping the active filter and `asOf` moment inside the exported image/title causes readers to mistake a partial or past slice for live ground truth.
- **Unreliable third-party DOM-to-PNG capture**: Relying on `html-to-image` inside React Flow risks cross-origin CSS/font/SVG rendering bugs (`bubkoo/html-to-image#516`) or frozen tabs on large graphs (`cytoscape/png.md`). Prefer server-independent Markdown/JSON/clean-SVG generation as primary exports and test PNG capture explicitly against Playwright snapshots.
- **Relying on SVG-AAM draft semantics alone**: Because W3C `svg-aam-1.0` (`21 Oct 2026`) is an unstable Working Draft and screen-reader traversal of deep SVG subtrees varies across ATs, never rely purely on SVG Graphics-ARIA attributes as the sole accessible path—always pair with HTML controls (`Outline` / semantic table).

### Unknowns

- Whether exported assumption-rating briefs need to round-trip back into the web app (re-importing a shared `question-graph.json` or PR review diff) or serve primarily as static decision records (`ADR` / `plan.md` / `modelspec.md`).

---

## Cross-Cutting Summary: Facts vs. Inferences vs. Recommendations vs. Risks vs. Unknowns

| Category | Key Items Grounded in This Research |
|---|---|
| **Facts** | WCAG 2.2 AA requires non-color redundancy (1.4.1), 3:1 non-text contrast (1.4.11), 320px single-dimension text reflow (1.4.10), visible non-obscured focus (2.4.7, 2.4.11), single-pointer alternatives to dragging and multipoint gestures (2.5.7, 2.5.1), 24x24px minimum targets (2.5.8), safe character shortcuts (2.1.4), and status announcements (4.1.3). WAI-ARIA APG distinguishes roving `tabindex` vs. `aria-activedescendant`, warns against selection-follows-focus on slow views, and favors `radiogroup` over `slider` for touch AT rating reliability. React Flow warns against Dagre sub-flow cross-links and `role="button"` wrappers around interactive children; ELK requires `INCLUDE_CHILDREN` for cross-hierarchy compound layouts; Cytoscape compound nodes do not auto-inherit descendant traversal in `dijkstra()`/`neighborhood()`. `ahm-model-demo` already implements 6 interchangeable views (`CausePath`, `Tidy`, `Swimlanes`, `Zoom`, `Outline`, `Coverage`), `StateGlyph`, `HealthFilter`, `SearchOverlay` combobox, `ShowMe` + `NextSteps`, `HowSure`, `PlanDecisions` (`inventory`/`measurement`/`assumption`/`userInput`), `DiagramView` 1-hop map, `focusIsFree`, `escapeIsFree`, `useInertElsewhere`, and `@container graph` responsive breakpoints—while currently omitting `<Controls />` on `Topology.tsx`, nesting `<button>` inside `role="button"` in `EntityNode.tsx`, lacking click-only reorder buttons in `useReorder`, and using `outline` in `highlight.css`. |
| **Inferences** | Combining a **Grouped Map** (topic clusters by flow/layer) with a synchronized **Cause/Impact Path Trace** and **Treegrid/Outline Ledger** best balances playful exploration, causal debugging, and universal accessibility. Separating **Evidence Basis** from **Confidence Rating** (`Solid` / `Plausible` / `Guess` / `Challenged`) via a 4-state `radiogroup` avoids slider AT issues, contrast traps, and false numeric precision while enabling instant "what-if" exploration. Extending `ahm-model-demo`'s `ShowMe`, `HowSure`, `PlanDecisions`, and `DiagramView` patterns fits seamlessly into the *Health Pulse* design grammar. |
| **Recommendations** | 1. **Layout**: Grouped map (`ELK` `INCLUDE_CHILDREN` / `Swimlanes`) as exploratory hub + `Cause Path` / `Coverage` / `Outline` peer views.<br>2. **Drill-down**: 3 tiers (Cluster summary -> 1-hop + assumptions -> Signal/threshold evidence) with breadcrumbs and counted fold chips.<br>3. **Filters**: Quick lenses + popover with high-contrast "dimmed ghost context" mode and `role="status"` counts.<br>4. **Path Tracing**: Bidirectional *Impact ↑* / *Evidence ↓* toggles, numbered badges, reduced-motion pulses, and synchronized `<ol>` step list.<br>5. **Rating**: Two-part (`Basis` badge + 4-option `radiogroup` confidence) with 1-click rating, non-blocking optional notes, and "What-if Guesses fail" preview.<br>6. **Keyboard**: Roving `tabindex` across graph nodes, sibling (non-nested) card controls, `<Controls />` zoom/fit/pan buttons, click-move alternative for reorder.<br>7. **Focus**: Adjacent reflowing inspector on desktop, `box-shadow` for `ShowMe` so `:focus-visible` `outline` stays clear, deterministic focus fallback on filter/collapse, `focusIsFree` for async updates.<br>8. **Responsive**: `@container graph` breakpoints degrading to `DiagramView` 1-hop navigator + `Outline` + 50/50 split evidence reveal on phones.<br>9. **Provenance & Export**: Basis + timestamp + revision receipt + deep link + Markdown/JSON/accessible-SVG-with-table exports (and timestamp/filter-stamped PNG). |
| **Risks** | Decorative card-grid grouping violating `.impeccable/design.json`'s *Diagram Plane Rule*; nested interactive buttons inside `EntityNode` `role="button"` breaking AT semantics; CSS `opacity` or yellow-on-white rating fills failing WCAG 1.4.11; `ShowMe` `outline` colliding with `:focus-visible`; `html-to-image` capture bugs or contextless screenshot exports; SVG-AAM draft reliance without an HTML fallback; focus loss when filters/virtualization remove the active node. |
| **Unknowns** | Expected topic/assumption counts per session (15–40 vs. 1,000+); whether multi-user/team disagreement ratings are needed; preferred arrow-key heuristic on DAGs (spatial 2D vs. topological parent/child); whether `question-graph.json` needs round-trip re-import; screen-reader + magnifier behavior of CSS Anchor Positioning (`position-area`) inside panned/zoomed canvases. |

---

## Primary Sources Cited

### Standards & Accessibility Specifications
1. W3C **Web Content Accessibility Guidelines (WCAG) 2.2**, W3C Recommendation, 12 December 2024: https://www.w3.org/TR/WCAG22/
   - Understanding SC 1.3.1 *Info and Relationships*: https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html
   - Understanding SC 1.4.1 *Use of Color*: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
   - Understanding SC 1.4.10 *Reflow*: https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
   - Understanding SC 1.4.11 *Non-text Contrast*: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
   - Understanding SC 2.1.2 *No Keyboard Trap*: https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html
   - Understanding SC 2.1.4 *Character Key Shortcuts*: https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html
   - Understanding SC 2.3.3 *Animation from Interactions*: https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html
   - Understanding SC 2.4.7 *Focus Visible*: https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html
   - Understanding SC 2.4.11 *Focus Not Obscured (Minimum)*: https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
   - Understanding SC 2.4.13 *Focus Appearance*: https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
   - Understanding SC 2.5.1 *Pointer Gestures*: https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures.html
   - Understanding SC 2.5.7 *Dragging Movements*: https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html
   - Understanding SC 2.5.8 *Target Size (Minimum)*: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
   - Understanding SC 4.1.2 *Name, Role, Value*: https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html
   - Understanding SC 4.1.3 *Status Messages*: https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html
2. W3C **WAI-ARIA 1.2**, W3C Recommendation, 06 June 2023: https://www.w3.org/TR/wai-aria-1.2/
3. W3C **WAI-ARIA Authoring Practices Guide (APG)**:
   - *Developing a Keyboard Interface*: https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/
   - *Tree View Pattern*: https://www.w3.org/WAI/ARIA/apg/patterns/treeview/
   - *Treegrid Pattern*: https://www.w3.org/WAI/ARIA/apg/patterns/treegrid/
   - *Combobox Pattern*: https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
   - *Disclosure Pattern*: https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/
   - *Dialog (Modal) Pattern*: https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/
   - *Toolbar Pattern*: https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/
   - *Tabs Pattern*: https://www.w3.org/WAI/ARIA/apg/patterns/tabs/
   - *Radio Group Pattern* & *Rating Radio Group Example*: https://www.w3.org/WAI/ARIA/apg/patterns/radio/ and https://www.w3.org/WAI/ARIA/apg/patterns/radio/examples/radio-rating/
   - *Slider Pattern*: https://www.w3.org/WAI/ARIA/apg/patterns/slider/
4. W3C **WAI-ARIA Graphics Module 1.0**, W3C Recommendation, 02 October 2018: https://www.w3.org/TR/graphics-aria-1.0/
5. W3C **SVG Accessibility API Mappings (SVG-AAM) 1.0**, W3C Working Draft, 21 October 2026 (draft; not for normative implementation): https://www.w3.org/TR/svg-aam-1.0/
6. W3C **Making Content Usable for People with Cognitive and Learning Disabilities (COGA)**, W3C Working Group Note, 29 April 2021: https://www.w3.org/TR/coga-usable/
7. WHATWG **HTML Living Standard**, *Inert subtrees* & *The `inert` attribute*: https://html.spec.whatwg.org/multipage/interaction.html#the-inert-attribute

### Established Graph & Visualization Library Documentation
8. **React Flow / XYFlow** (`@xyflow/react`):
   - Accessibility: https://reactflow.dev/learn/advanced-use/accessibility
   - Sub Flows: https://reactflow.dev/learn/layouting/sub-flows
   - Layouting Overview: https://reactflow.dev/learn/layouting/layouting
   - Performance: https://reactflow.dev/learn/advanced-use/performance
   - Panning and Zooming: https://reactflow.dev/learn/concepts/the-viewport
   - Custom Nodes: https://reactflow.dev/learn/customization/custom-nodes
   - `<ReactFlow />` API, `<Controls />` API, `Node` type, `ReactFlowInstance`, Download Image example: https://reactflow.dev/api-reference/react-flow, https://reactflow.dev/api-reference/components/controls, https://reactflow.dev/api-reference/types/node, https://reactflow.dev/api-reference/types/react-flow-instance, https://reactflow.dev/examples/misc/download-image
9. **Cytoscape.js**:
   - Notation (Compound Nodes & Gestures): https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/notation.md
   - Performance: https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/performance.md
   - Selectors & Filtering: https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/selectors.md, https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/collection/filter.md
   - Traversal (`dijkstra`, `predecessors`, `neighborhood`) & Core (`fit`, `png`, `json`): https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/collection/dijkstra.md, .../predecessors.md, .../neighborhood.md, https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/md/core/fit.md, .../png.md, .../json.md
10. **Eclipse Layout Kernel (ELK)**:
    - ELK Layered, Hierarchy Handling, Radial, Rectangle Packing, Coordinate System: https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html, https://eclipse.dev/elk/reference/options/org-eclipse-elk-hierarchyHandling.html, https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-radial.html, https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-rectpacking.html, https://eclipse.dev/elk/documentation/tooldevelopers/graphdatastructure/coordinatesystem.html
11. **D3 Hierarchy (`d3.partition`)**: https://d3js.org/d3-hierarchy/partition
12. **Highcharts Accessibility Module**: https://www.highcharts.com/docs/accessibility/accessibility-module, https://www.highcharts.com/docs/accessibility/configure-the-accessibility-module
13. **Mermaid Accessibility Options**: https://mermaid.js.org/config/accessibility.html

### Inspected `ahm-model-demo` Repository Files
- Design system & terminology: `.impeccable/design.json:1-92`, `GLOSSARY.md:1-106`, `docs/redesign/plan.md:1-195`, `src/web/ui/package.json:1-39`, `src/web/ui/src/model/wording.ts:1-162`, `src/web/ui/src/model/palette.ts:1-208`, `src/web/ui/src/ui.css:35-175`
- Views & pure graph models: `src/web/ui/src/views/README.md:1-21`, `src/web/ui/src/model/views.ts:1-62`, `src/web/ui/src/views/registry.ts:44-63`, `src/web/ui/src/views/CausePathView.tsx:79-250`, `src/web/ui/src/model/causePath.ts:1-155`, `src/web/ui/src/views/TidyView.tsx:130-368`, `src/web/ui/src/views/SwimlanesView.tsx:89-108,301-570`, `src/web/ui/src/views/ZoomView.tsx:1-26`, `src/web/ui/src/model/zoomLevels.ts:1-34`, `src/web/ui/src/views/OutlineView.tsx:164-285,439-555`, `src/web/ui/src/model/outline.ts:1-155`, `src/web/ui/src/views/CoverageView.tsx:96-195,259-390`, `src/web/ui/src/model/coverage.ts:1-150`, `src/web/ui/src/views/useReorder.tsx:1-215`, `src/web/ui/src/views/OrderControls.tsx:1-74`, `src/web/ui/src/views/OutlineControls.tsx:1-30`, `src/web/ui/src/views/ZoomControls.tsx:1-66`
- Workspace shell, focus, search, & timeline: `src/web/ui/src/components/App.tsx:1-185`, `src/web/ui/src/components/Topology.tsx:1-260,380-805`, `src/web/ui/src/components/EntityNode.tsx:1-355`, `src/web/ui/src/components/GraphView.tsx:1-78`, `src/web/ui/src/components/GraphToolbar.tsx:1-236`, `src/web/ui/src/components/ViewSwitch.tsx:1-63`, `src/web/ui/src/components/Legend.tsx:1-125`, `src/web/ui/src/components/SearchOverlay.tsx:1-240`, `src/web/ui/src/components/SessionWorkspace.tsx:1-179`, `src/web/ui/src/components/ExplainResult.tsx:1-145`, `src/web/ui/src/components/DiffResult.tsx:1-255`, `src/web/ui/src/components/CompareView.tsx:1-92`, `src/web/ui/src/components/HowSure.tsx:1-26`, `src/web/ui/src/components/StateGlyph.tsx:1-58`, `src/web/ui/src/components/focus.ts:1-17`, `src/web/ui/src/components/escapeFree.ts:1-10`, `src/web/ui/src/components/TimelineAnnouncer.tsx:1-64`, `src/web/ui/src/timeline/TimelinePanel.tsx:1-175`, `src/web/ui/src/timeline/useInertElsewhere.ts:1-27`, `src/web/ui/tests/graph-ux.spec.ts:1-180`
- ShowMe, Diagram, & Builder provenance/export: `src/web/ui/src/showMe/README.md:1-85`, `src/web/ui/src/showMe/index.ts:1-123`, `src/web/ui/src/showMe/ShowMeText.tsx:1-49`, `src/web/ui/src/showMe/NextSteps.tsx:1-35`, `src/web/ui/src/showMe/highlight.css:1-50`, `src/web/ui/src/store/workspaceShowMe.ts:1-140`, `src/web/ui/src/tour/AssistantTour.tsx:1-140`, `src/web/ui/src/diagram/data.ts:1-40`, `src/web/ui/src/diagram/DiagramView.tsx:1-118`, `src/web/ui/src/diagram/diagram.css:1-113`, `src/web/ui/src/builder/types.ts:1-127`, `src/web/ui/src/builder/Builder.tsx:1-215`, `src/web/ui/src/builder/AnalysisStep.tsx:1-157`, `src/web/ui/src/builder/WorkloadPlan.tsx:1-69`, `src/web/ui/src/builder/PlanDecisions.tsx:1-37`, `src/web/ui/src/builder/planDecisions.css:1-34`, `src/web/ui/src/builder/PlanRevision.tsx:1-54`, `src/web/ui/src/builder/PlanDiagram.tsx:1-150`, `src/web/ui/src/builder/ModelPreview.tsx:1-130`, `src/web/ui/src/builder/BuilderAnswer.tsx:1-135`
