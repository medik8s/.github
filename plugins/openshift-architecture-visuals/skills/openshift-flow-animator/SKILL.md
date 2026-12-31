---
name: openshift-flow-animator
description: >
  Generates a self-contained, interactive step-by-step HTML/SVG/JS flow simulator for OpenShift
  operators, medik8s remediators, controllers, DaemonSet agents, and KubeVirt VM/storage lifecycles.
  Features a generic zone-and-port layout engine (zero hardcoded entity IDs), orthogonal edge
  routing with animated flow particles, hover connection isolation, URL deep-linking (#step=N),
  and light/dark theme support. Use after openshift-arch-modeler or whenever visualizing
  multi-actor distributed flows over time.
---

# OpenShift Flow Animator

## Overview

This skill builds a single-file, zero-dependency interactive HTML application
that steps through a distributed OpenShift/KubeVirt scenario. Engineers can
play/pause, step forward and backward with arrow keys, share deep links
(`#step=5`), hover any component to isolate its connections, and inspect
step-by-step state mutations across control-plane, worker-node, workload, and
storage/network zones.

Use this skill for **behavior over time**: reconciliation loops, failure and
recovery sequences, fencing, failover, evacuation, and multi-actor races. For
static reference pages use `openshift-arch-explainer`; this skill assumes a
Canonical Architecture Brief from `openshift-arch-modeler`.

---

## Inputs and Output

**Required input:** a Canonical Architecture Brief, or enough verified source
material to build one. If the brief is missing, run
`openshift-arch-modeler` first rather than inventing entity names or timings.

**Output:** one self-contained `.html` file per scenario, written to the
location the user names. If none is named, use
`docs/architecture/<scenario>_story.html`. Every scenario page should link back
to the suite's `index.html` or `scenarios.html` when such a page exists.

**Constraints:**

* No build step, no CDN, no external fonts, no network requests. Inline all
  CSS, SVG, and vanilla JavaScript so the file opens from `file://`.
* No framework and no bundled library. If a library would do substantial work,
  ask first; the default is plain DOM APIs.
* The page must remain readable at phone width. The diagram may scroll
  horizontally **inside its own wrapper**; the page body must not.

---

## Core Design & Architectural Principles

1. **Zero Hardcoded Entity IDs in Layout or Routing:**
   Never hardcode entity names (like `watcher` or `nhc`) in the layout or
   arrow-routing functions. Every entity declares its `zone`, `col` (optional
   hint), and `kind`, and the generic layout engine computes positions and
   orthogonal edge paths dynamically.
2. **State-Diff Snapshot Engine:**
   Define baseline `fields` once on each entity in `model.entities`. In
   `model.steps`, specify only
   `changes: { entityId: { "Field Name": { value, tone } } }`. The runtime
   reconstructs the cumulative state at any step `0..N` and highlights fields
   mutated in the *current* step.
3. **Verified Content Only:**
   Entity titles, field names, conditions, taints, timers, and ownership rules
   come from the brief. Do not add decorative actors or invented arrows.
4. **Accessible by Default:**
   Keyboard controls, visible focus, sufficient contrast in both themes,
   `prefers-reduced-motion` support, and text alternatives for the diagram
   state. Color is never the only carrier of meaning: pair every tone with a
   label or icon.

---

## Semantic Color Tokens (`light-dark()`)

Use this complete palette in every generated page so all suite pages match.
Define it once on `:root`; do not use literal colors in component rules.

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
  --unknown: light-dark(#9a6300, #f3c669);
  --unknown-soft: light-dark(#fef6e6, #332714);
  --blocked: light-dark(#b82c47, #ff99ab);
  --blocked-soft: light-dark(#fbecef, #3a1d25);
  --host: light-dark(#3f62c4, #96b3ff);
  --controller: light-dark(#50658c, #a7b9dc);
  --api: light-dark(#1d8494, #7bd4df);
  --device: light-dark(#47607c, #9eb6d5);
  --workload: light-dark(#6d4aff, #b8a3ff);
}
body { background: var(--bg); color: var(--fg); }
```

Entity kinds map to `--api`, `--controller`, `--host`, `--workload`, and
`--device`. State tones map to `--confirmed`, `--active`, `--unknown`, and
`--blocked`; `--muted` is for reference or background flows. Add a text label
or glyph alongside every colored state.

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

---

## Generic Layout & Orthogonal Routing Specification

When generating the `<script>` inside the HTML file, use this data model and
generic routing architecture. Adapt names and steps to the subject; keep the
engine generic.

### 1. Data Model Schema (`const model = { ... }`)

```javascript
const model = {
  meta: {
    eyebrow: "Subsystem · Scenario Category",
    title: "Scenario Title",
    summary: "One-paragraph architectural summary with <code>identifiers</code>.",
    footnote: "Optional technical prerequisite note (for example CSI RWX requirements)."
  },
  zones: [
    { id: "control", label: "Control Plane · Cluster State", style: "control" },
    { id: "nodes",   label: "Worker Nodes · Agents & Workloads", style: "nodes" },
    { id: "storage", label: "Shared Storage & Fabric", style: "storage" }
  ],
  entities: [
    {
      id: "unique_id",
      zone: "control",        // must match a zone id
      title: "Component Name",
      role: "Concise architectural role",
      kind: "controller",     // api | controller | host | workload | device
      reference: false,       // true for dashed reference/background nodes
      fields: {
        "Field Label": { value: "Initial State", tone: "neutral" }
      }
    }
  ],
  steps: [
    {
      title: "1. Step Title",
      text: "Detailed explanation of what happens in this step and why.",
      tone: "active",         // active | confirmed | unknown | blocked
      badgeText: "Short Status Pill",
      downEntities: [],       // entity IDs rendered with an .is-down alert border
      changes: {
        unique_id: {
          "Field Label": { value: "Updated State", tone: "blocked" }
        }
      },
      arrows: [
        {
          from: "source_id",
          to: "target_id",
          label: "Action / Protocol",
          tone: "confirmed",  // confirmed | active | unknown | blocked | muted
          dashed: false,      // true for broken paths or read-only/reference links
          static: false       // true disables the animated flow particle
        }
      ]
    }
  ]
};
```

### 2. Generic Orthogonal Routing Rules

Implement `routeArrow(fromId, toId, arrowIndex, allArrows)` using **geometric
port selection** rather than entity IDs:

1. **Bidirectional pair:** if `allArrows` contains a reverse edge
   `(toId -> fromId)`, apply a perpendicular lane offset (`±24px` horizontally
   for vertical edges, `±22px` vertically for horizontal edges) so the two
   arrows never overlap.
2. **Same-row (horizontal) routing:** when
   `Math.abs(from.cy - to.cy) < 40`:
   * Adjacent cards: straight horizontal line between `from.right` and
     `to.left` (or vice versa) with lane offset `dy`.
   * Non-adjacent cards (skipping a column): route an orthogonal arch above
     (`min(from.top, to.top) - 38`) or below
     (`max(from.bottom, to.bottom) + 38`) the row so the line never crosses an
     intermediate card.
3. **Different-row (vertical / orthogonal dogleg) routing:**
   * Aligned columns (`Math.abs(from.cx - to.cx) < 30`): straight vertical line
     between `from.bottom`/`top` and `to.top`/`bottom` with lane offset `dx`.
   * Cross-column transitions: a clean three-segment dogleg
     (`M x1,y1 L x1,midY L x2,midY L x2,y2`) through the inter-zone corridor
     (`midY`), with the label centered on the horizontal segment.
4. **Label collision avoidance:** after computing `(mx, my)` for all active
   arrows, run a lightweight iterative nudge pass (8 iterations) that pushes
   overlapping label bounding boxes apart vertically (`±18px`) within the
   corridor.

### 3. Layout Rules

* Compute card positions from zone order, entity order, and optional `col`
  hints. Measure rendered cards with `getBoundingClientRect()` and re-route
  after layout, on resize, and when the step changes.
* Keep every card inside its zone; grow the stage rather than overlapping.
* Give the stage a minimum width (about `960px`) and wrap it in
  `.diagram { overflow-x: auto; }`. Never let it widen the page body.
* At viewport widths under `900px`, stack the timeline above the stage and
  keep the controls visible without horizontal page scrolling.

---

## Canonical HTML/CSS/JS Output Structure

Generate a single `.html` file containing:

1. **Header and controls bar:** eyebrow, H1, summary paragraph, transport
   buttons (`← Previous`, `Play`/`Pause`, `Next →`, `Reset`), keyboard shortcut
   hints (`←`, `→`, `Space`), and URL hash sync
   (`window.location.hash = 'step=' + (index + 1)`). On load, read `#step=N`,
   clamp it, and render that step.
2. **Two-column workspace (`320px` sidebar plus fluid stage):**
   * Left sidebar: ordered `<ol id="timeline">` with numbered step pills and
     `aria-current="step"` on the active item; each item is a button or link
     that jumps to its step.
   * Right main column: active step narrative card (`step-counter`, `badge`,
     `h2`, `p`) above `<div id="board" class="diagram-board">`.
   * Under `900px`, the workspace becomes one column with the timeline first.
3. **Layered diagram stage:**
   * Layer 1 (`z-index: 2`): `.zone-box` backdrops with uppercase `.zone-pill`
     badges.
   * Layer 2 (`z-index: 10`): `.entity` cards with status dots, role subtitles,
     and `.summary-field` rows; add `.is-changed` to fields mutated in the
     active step.
   * Layer 3 (`z-index: 50`): `<svg class="diagram-edges">` with
     surface-colored `.edge-halo` underlays, colored `.edge-line` paths,
     `<animateMotion>` particles, and high-contrast rounded `.edge-label`
     pills.
4. **Interaction:**
   * Previous/Next/Play/Pause/Reset; `←`/`→` step, `Space` toggles play.
   * Hover or focus an entity to isolate its incoming and outgoing edges and
     dim the rest.
   * Deep-link every step through the hash; do not use query strings.
   * Respect `prefers-reduced-motion`: disable particles and transitions while
     keeping every state change visible.
5. **Static fallback:** without JavaScript, show the first step narrative and
   all entity cards; the page must not appear blank.

---

## Quality Checklist

* [ ] Every entity, field, condition, taint, timer, and arrow is traceable to
      the Canonical Architecture Brief or a cited source.
* [ ] No entity ID is hardcoded in layout or routing code.
* [ ] The cumulative state at step `N` is correct, and only fields changed in
      that step are highlighted.
* [ ] Bidirectional edges are separated; no edge crosses through a card.
* [ ] Labels do not collide at any step, including the longest labels.
* [ ] `#step=N` loads the right step; invalid or out-of-range hashes clamp.
* [ ] Keyboard-only operation works, focus is visible, and the active step is
      announced (`aria-current`).
* [ ] Both light and dark themes are legible; color is not the only signal.
* [ ] Reduced-motion mode is usable.
* [ ] The page body has no horizontal scroll at about 400px width.
* [ ] The file has no external requests and opens correctly from `file://`.
* [ ] The final step shows cleanup, release, or the explicit terminal state.
