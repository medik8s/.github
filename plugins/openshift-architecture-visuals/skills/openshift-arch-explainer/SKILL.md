---
name: openshift-arch-explainer
description: >
  Generates static, publication-grade HTML technical explainers for OpenShift operators, medik8s
  remediators, controllers, agents, and KubeVirt architectures across four cohesive formats:
  (1) Full-Viewport Architectural Slide Deck, (2) Vertical State-Badge Workflow Timeline,
  (3) Single-Column Deep-Dive Guide with custom SVGs and responsibility/config tables, and
  (4) Failure & Edge-Case Scenario Matrix. Use alongside openshift-flow-animator to build a
  complete, cross-linked engineering documentation suite.
---

# OpenShift Architecture Explainer

## Overview

Interactive simulators (`openshift-flow-animator`) excel at step-by-step runtime
scenarios. Engineers and architects also need static, printable, linkable
reference pages that explain **why** a system is designed a certain way, **who
owns what**, **what it deliberately never does**, and **how state cleans up**.

Select the appropriate format, or generate multiple cross-linked pages, based on
the user's goal:

| Format | Best for | Structural signature |
| :--- | :--- | :--- |
| **1. Executive slide deck** | High-level system overview, mental model, safe vs. dangerous comparison, architectural layers | Full-viewport `92vh–100vh` numbered slides, custom inline SVG icons, Safe/Dangerous split panels, "What X Does Not Do" 4-card grid |
| **2. State-badge workflow timeline** | Multi-actor cleanup, uncordon/release, finalizer handoffs, migration lifecycle | Left-rail timestamped timeline, actor color chips, branching alert boxes, cumulative active vs. struck-through (`b-off`) state pills, Safety Rails box |
| **3. Deep-dive mechanism guide** | Internal state machines (ledgers, watch loops, boot units), tunable knobs, code locations | `840px` single-column editorial layout, accent `.rulebox`, inline SVG state loops/timelines, "Job vs. Never Does" table, Configuration table |
| **4. Scenario & edge-case matrix** | Exhaustive failure coverage (10–20 edge cases), operational limits, design contract summary | 3-column contract summary cards, 6-step normal-flow ribbon, numbered 2-column scenario grid with `.limit` footers, cross-suite link bar |

Every format is one self-contained `.html` file: inline CSS, inline SVG, inline
vanilla JavaScript only. No build step, CDN, external fonts, or network
requests.

---

## Inputs and Output

**Required input:** a Canonical Architecture Brief from
`openshift-arch-modeler`, or verified source material sufficient to build one.
Do not invent conditions, timers, or ownership rules to fill a layout.

**Output:** one file per page, written where the user asks. If no location is
given, use `docs/architecture/` with these names:

* `overview.html` — executive slide deck
* `<lifecycle>_workflow.html` — state-badge timeline
* `<mechanism>_guide.html` — deep-dive guide
* `scenarios.html` — scenario matrix and suite hub

Cross-link all pages from `scenarios.html` or `index.html` with relative links.
Every page should carry a short footer naming the source revision or date the
content was verified against, so stale pages are visible.

---

## Shared Design System Tokens

Every format MUST use this unified token palette so all pages look like parts of
one cohesive documentation suite. Define these on `:root`; never use literal
colors in component rules.

```css
:root {
  color-scheme: light dark;
  --bg: light-dark(#f3f5f9, #0e131d);
  --surface: light-dark(#ffffff, #171f2d);
  --surface-alt: light-dark(#f8fafd, #1c2637);
  --fg: light-dark(#152235, #e7eef9);
  --muted: light-dark(#526278, #9eb0c8);
  --line: light-dark(#d4dde9, #2f3e54);
  --line-strong: light-dark(#b7c4d7, #445773);
  --primary: light-dark(#2447b2, #9db4ff);
  --on-primary: light-dark(#ffffff, #101a32);
  --confirmed: light-dark(#0e7752, #6ee0b5);
  --confirmed-soft: light-dark(#e7f5ef, #17352c);
  --active: light-dark(#2554c7, #9fb8ff);
  --active-soft: light-dark(#e9effd, #1b2740);
  --blocked: light-dark(#b82c47, #ff99ab);
  --blocked-soft: light-dark(#fbecef, #3a1d25);
  --unknown: light-dark(#9a6300, #f3c669);
  --unknown-soft: light-dark(#fef6e6, #332714);
  --host: light-dark(#3f62c4, #96b3ff);
  --controller: light-dark(#50658c, #a7b9dc);
  --api: light-dark(#1d8494, #7bd4df);
  --device: light-dark(#47607c, #9eb6d5);
  --workload: light-dark(#6d4aff, #b8a3ff);
}
body { background: var(--bg); color: var(--fg); }
```

For browsers without `light-dark()` support, repeat the light values in a
fallback block after the palette, then re-apply the palette inside
`@supports`. Unsupported browsers ignore the `light-dark()` values and keep
the fallback; supported browsers take the `@supports` block.

```css
:root {
  --bg: #f3f5f9; --surface: #ffffff; --surface-alt: #f8fafd;
  --fg: #152235; --muted: #526278; --line: #d4dde9; --line-strong: #b7c4d7;
  --primary: #2447b2; --on-primary: #ffffff;
  --confirmed: #0e7752; --confirmed-soft: #e7f5ef;
  --active: #2554c7; --active-soft: #e9effd;
  --unknown: #9a6300; --unknown-soft: #fef6e6;
  --blocked: #b82c47; --blocked-soft: #fbecef;
  --host: #3f62c4; --controller: #50658c; --api: #1d8494;
  --device: #47607c; --workload: #6d4aff;
}
@supports (color: light-dark(#000, #fff)) {
  :root { /* the full light-dark() palette above */ }
}
```

Typography: use a system font stack or an embedded font; never fetch one.
Keep running text near 65 characters wide, set headings with
`text-wrap: balance`, and use a small number of type sizes.

Layout: a minimum `16px` side gutter at every width, with
`padding-left: max(16px, env(safe-area-inset-left, 0px))` and the matching
right padding on the outer wrapper. The page body must not scroll horizontally
at phone width. Tables, code blocks, and diagrams may scroll inside their own
`overflow-x: auto` container.

---

## Format-Specific Blueprints

### Format 1: Executive Architecture Slide Deck

* **Slide 1 (Hero, `100vh`):** eyebrow, bold problem-statement H1
  (`max-width: 20ch`), one-sentence thesis, and an inline SVG diagram showing
  the core domain primitive (for example Node → `virt-launcher` Pod → VM →
  Shared Disk).
* **Slide 2 (The core hazard — safe vs. dangerous):** side-by-side comparison
  panels (`--confirmed-soft` vs. `--blocked-soft`) illustrating the exact race
  condition or split-brain hazard the architecture prevents (for example *One
  writer at a time* vs. *Two concurrent writers*).
* **Slide 3 (Component inventory):** grouped `.tiles` grid separating
  **cluster/platform components** (dashed border) from **operator-installed
  components** (solid `--primary` border), each with a crisp `40x40` stroke SVG
  icon, component name, and five-word job description.
* **Slides 4–7 (Topology, data path, sequence and timing):** inline SVGs with
  `viewBox="0 0 1160 H"` and explicit `<defs>` arrowheads (`#a-dev`, `#a-mut`,
  `#a-good`, `#a-bad`, `#a-api`, `#a-host`). Include `.duo` ("What it prevents"
  vs. "What it cannot do") and `.who` ownership callouts where appropriate.
* **Final slide (negative scope — "What X Does Not Do"):** 4-column `.nope`
  cards with red top borders (`✕ Move or start VMs`, `✕ Delete data or
  volumes`, and so on) paired with a three-box responsibility split showing how
  Kubernetes/KubeVirt, the policy engine (NHC), and the operator divide labor.

Slides should be real sections, not a scroll-jacked animation. Provide
previous/next controls, visible slide numbers, and keyboard navigation. At
phone width, stack split panels and let slides grow past `100vh` rather than
clipping content.

### Format 2: State-Badge Workflow Timeline

* **Principle banner (`.principle`):** left-accented box stating the core
  symmetry/ownership rule (for example *"Whoever applied a restriction releases
  it — or whoever is recorded as its owner — once the opposite of the entry
  evidence holds"*).
* **Actor legend (`.legend`):** color-coded `.chip` pills for every
  participating actor (`boot unit`, `local agent`, `watcher`, `control-plane
  operator`, `peer reconciler`, `Kubernetes scheduler`). Each chip carries its
  label as text, not color alone.
* **Multi-case timelines (`.timeline`):**
  * Each `.step` sits on a `3px` vertical spine with a colored circular node
    (`--step-color`) and a left-margin timestamp (`at boot`, `T+0`,
    `T+~1 min`, `T+~3 min`).
  * Inside `.card`: actor `.chip`, concise explanation, optional `.note`, and a
    `.state` strip of state pill badges:
    * Active restrictions/conditions: `.badge.b-on` (for example `CORDON`,
      `OOS TAINT`, `SBRRejoinPending`).
    * Cleared restrictions/conditions: `.badge.b-off`
      (`opacity: .38; text-decoration: line-through`).
    * Positive end states: `.badge.b-ok.b-on` (`SCHEDULABLE`,
      `WORKLOADS RETURN`).
  * Include `.branch` callout boxes where ownership can transfer mid-flight
    (for example if a CR arrives while an autonomous recovery timer is
    running).
* **Safety Rails box (`.rails`):** green-accented summary of non-negotiable
  invariants (atomic updates, slower-out-than-in timers, fail-closed retry
  semantics, manual break-glass).

Timestamps must state their clock: wall-clock, `lastTransitionTime + delay`, or
"after reboot" is not interchangeable. Show both the actor and the evidence
that allows the next transition.

### Format 3: Deep-Dive Mechanism Guide

Structure (`max-width: 840px`):

1. Eyebrow, H1, and `.lede` summary.
2. **The problem it solves:** a concrete failure loop or blind spot,
   illustrated with an inline SVG (`viewBox="0 0 780 H"`) contrasting *Without
   mechanism* (dashed red loop) vs. *With mechanism* (bounded wait and
   recovery).
3. **Rulebox (`.rulebox`):** the operational rule in one plain-language
   sentence.
4. **Who takes part:** architectural boundary SVG plus a three-column table
   (`Component` | `Its job` | `It never does`, with muted `.no` cells).
5. **Step-by-step walk-through and state-cycle SVG:** numbered `<ol>` inside
   `.card`, paired with a closed-loop state machine diagram.
6. **Configuration and non-configurable rules:** table
   (`Setting` | `Default` | `What it controls` | `When it matters`) followed by
   a subsection explaining hardcoded safety constants and source package
   locations (`internal/...`, `cmd/...`).
7. **Verification footer:** source revision, date, and the design section or
   code paths the page was checked against.

### Format 4: Scenario & Edge-Case Matrix

Structure (`max-width: 1280px`):

1. **Contract summary (`.contract`):** three-column top cards summarizing the
   core protocol pillars.
2. **Normal sequence ribbon (`.flow`):** six-column horizontal step strip
   (`1 · trigger` → `6 · completion`); at phone width it becomes a vertical
   list, not a squeezed row.
3. **Numbered use-case grid (`.grid`):** two-column cards
   (`<span class="n">1</span><h3>Scenario Title</h3>`), a concise behavior
   description, and a muted `.limit` footer documenting edge-case boundaries or
   accepted risks. Each card names its expected terminal state.
4. **Cross-suite navigation bar (`.links`):** links connecting the overview
   deck, interactive story simulators, and workflow timelines into one
   documentation set.

---

## Inline SVG Engineering Rules

To guarantee crisp, zero-clipping inline SVGs across all static explainers:

1. Always set `viewBox="0 0 W H"` explicitly on every `<svg>`, with
   `width: 100%; height: auto;` in CSS, and wrap it in
   `.diagram { overflow-x: auto; }` for narrow viewports.
2. Keep at least `16px–24px` padding between the outermost `<rect>`/`<text>`
   elements and the `viewBox` edges (`0..W`, `0..H`).
3. For bidirectional or loop arrows (`<path d="M ... C ...">`), place an opaque
   background `<rect fill="var(--surface)">` behind any text label that crosses
   a line.
4. Use shared cylinder primitives (`<ellipse>` top cap plus `<path>` body arc)
   for shared storage volumes/disks and rounded `rx="10"`–`rx="14"` containers
   for nodes, pods, and control-plane bands.
5. Give every `<svg>` a `<title>` and, when it carries state, a short
   `<desc>`; mark decorative icons `aria-hidden="true"`.
6. Draw arrows in a color token and label their meaning in text; never rely on
   red/green alone.

---

## Quality Checklist

* [ ] Every condition, taint, annotation, timer, and ownership rule matches the
      brief and the cited source.
* [ ] The page states what each component **never does**, not only what it does.
* [ ] Ownership and release rules are explicit: who applies a restriction, who
      may remove it, and on what evidence.
* [ ] Timers name their clock and anchor event.
* [ ] The page is self-contained: no external scripts, styles, fonts, or
      images; it opens correctly from `file://`.
* [ ] Both light and dark themes are legible; no literal color bypasses the
      token set.
* [ ] Keyboard navigation works and focus is visible.
* [ ] The body does not scroll horizontally at about 400px width; tables and
      diagrams scroll inside their own wrappers.
* [ ] SVGs have viewBoxes, padding, labels, and text alternatives.
* [ ] Cross-suite links resolve to real relative files.
* [ ] The verification footer names the source revision and date.
