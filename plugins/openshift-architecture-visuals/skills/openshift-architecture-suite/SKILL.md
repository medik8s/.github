---
name: openshift-architecture-suite
description: >
  Orchestrates an end-to-end architecture documentation suite for OpenShift/Kubernetes operators,
  medik8s remediators, controllers, DaemonSet agents, and KubeVirt workloads. Runs a three-stage
  pipeline: source-verified fact extraction with openshift-arch-modeler, then interactive scenario
  simulations with openshift-flow-animator and static explainers with openshift-arch-explainer.
  Use when asked to document, explain, visualize, or refresh an operator's architecture, produce
  architecture diagrams or slide decks, or create a docs/architecture/ suite.
---

# OpenShift Architecture Suite

## Overview

This skill orchestrates the end-to-end pipeline that turns OpenShift operator
code, medik8s remediators, DaemonSet agents, and KubeVirt workloads into a
cohesive HTML/SVG documentation suite. It uses three focused skills:

| Stage | Skill | Produces |
| :--- | :--- | :--- |
| 1. Fact extraction | `openshift-arch-modeler` | Canonical Architecture Brief (verified spec) |
| 2. Interactive synthesis | `openshift-flow-animator` | `<scenario>_story.html` simulators |
| 3. Static synthesis | `openshift-arch-explainer` | Overview deck, workflow timeline, mechanism guide, scenario matrix |

Never jump directly from raw source code to HTML generation. Wrong assumptions
that reach a diagram are expensive to find later.

---

## Pipeline

```text
[Source code / CRDs / design docs]
               │
               ▼  Stage 1: fact extraction
   ┌────────────────────────┐
   │ openshift-arch-modeler │ ──► Canonical Architecture Brief
   └────────────────────────┘
               │
       ┌───────┴────────┐
       ▼                ▼  Stages 2 & 3: visual synthesis
┌──────────────────┐ ┌────────────────────────┐
│ openshift-flow   │ │ openshift-arch         │
│ -animator        │ │ -explainer             │
└──────────────────┘ └────────────────────────┘
       │                │
       ▼                ▼
 Interactive      Static suite:
 story HTMLs      overview / timeline /
                  guide / scenarios
```

### Stage 1: Architectural fact extraction

Run `openshift-arch-modeler` first when given Go repositories, CRD YAML or Go
types, systemd units, KubeVirt manifests, or design docs/KEPs.

Inspect at minimum:

* `+kubebuilder:rbac` markers, `Reconcile()` loops, `SetupWithManager()` watches
* `Spec`/`Status` structs, conditions, defaults, validation
* `systemd` unit ordering (`Before=kubelet.service`) and host-level state
* KubeVirt `VM` → `VMI` → `virt-launcher` → RWX PVC bindings
* Design statements of accepted risk, non-goals, and safety rails

Deliverable: the structured **Canonical Architecture Brief** with topology,
ownership and negative scope, configuration knobs versus invariants, the
step-by-step state machine with field deltas, and the edge-case matrix.

**Checkpoint:** present the brief and pause for the user's review. Verify every
condition, taint, annotation, timer, and field name against the source before
generating HTML. If the user has already approved a brief from an earlier
session, re-verify only what changed.

### Stage 2: Interactive scenario simulation

Run `openshift-flow-animator` for dynamic failure scenarios, reconciliation
loops, failover or evacuation sequences, and multi-actor race conditions.

Deliverable: one or more self-contained interactive HTML files, for example
`docs/architecture/<scenario>_story.html`, built on the generic zone-and-port
orthogonal routing engine (zero hardcoded entity IDs, `#step=N` deep links,
light/dark `light-dark()` tokens, reduced-motion support).

### Stage 3: Static architecture documentation suite

Run `openshift-arch-explainer` for permanent reference pages that complement
the interactive stories:

1. `overview.html` — executive slide deck (core hazard, safe vs. dangerous,
   component inventory, negative-scope cards).
2. `workflow_<lifecycle>.html` — state-badge workflow timeline (actor chips,
   timestamped spine, active vs. struck-through conditions and taints, Safety
   Rails box).
3. `guide_<mechanism>.html` — deep-dive mechanism guide (inline state-loop SVG,
   "Job vs. Never Does" table, tunable configuration table).
4. `scenarios.html` — scenario and edge-case matrix (contract summary, normal
   sequence ribbon, numbered edge-case grid, cross-suite navigation), which also
   serves as the suite hub.

Link all pages with relative links and give each a verification footer with the
source revision and date.

---

## Suggested repository layout

Generated documentation belongs in the repository being documented, not in this
plugin:

```text
<target-repo>/
├── docs/
│   └── architecture/
│       ├── index.html              # redirect or suite hub
│       ├── overview.html
│       ├── scenarios.html
│       ├── <mechanism>_guide.html
│       ├── <lifecycle>_workflow.html
│       └── <scenario>_story.html
└── CLAUDE.md                       # optional: copy the snippet below
```

### Optional repo-local instructions

Always-on repository instructions are optional: the skills trigger from their
descriptions. If a team wants every contributor's Claude session to default to
this workflow, copy the snippet shipped with this plugin:

```text
${CLAUDE_PLUGIN_ROOT}/templates/CLAUDE.md.example
```

Read that file with the Read tool and show the user its contents so they can
decide whether to add it to their repository's `CLAUDE.md`. Do not write it
into a repository unless the user asks. Never place a `CLAUDE.md` at this
plugin's root: Claude Code does not load it as context, and validation warns
about it.

---

## Prompt recipes

### Recipe A: Generate a complete architecture suite from an operator repo

> "Read `api/`, `internal/controller/`, `cmd/`, and `docs/design/`. First run
> `openshift-arch-modeler` to produce the Canonical Architecture Brief and
> pause for my review. Once I confirm the brief, generate `overview.html`,
> `scenarios.html`, and an interactive `<failure>_story.html` in
> `docs/architecture/`."

### Recipe B: Add a failure scenario to an existing suite

> "Using our existing Canonical Architecture Brief and the reconciler logic in
> `internal/controller/remediation_controller.go`, use
> `openshift-flow-animator` to create
> `docs/architecture/api_partition_story.html` showing what happens when a
> KubeVirt worker loses API connectivity while storage remains healthy. Link it
> from `scenarios.html`."

### Recipe C: Document a KubeVirt live migration or storage failover flow

> "Analyze how `virt-controller`, `virt-handler`, `virt-launcher` pods, and our
> RWX block PVCs interact during node eviction. Run `openshift-arch-modeler`
> first, then generate a state-badge workflow timeline
> (`docs/architecture/vm_evacuation_workflow.html`) using
> `openshift-arch-explainer`."

### Recipe D: Refresh a suite after behavior changes

> "The timeout defaults and release conditions changed in this PR. Re-run
> `openshift-arch-modeler` against the diff, list the brief items that changed,
> then update only the affected slides, steps, and tables in
> `docs/architecture/`. Keep unrelated pages untouched."

---

## Non-negotiable engineering standards

1. **Cross-suite cohesion:** all generated HTML uses the same CSS custom
   property tokens (`--api`, `--controller`, `--host`, `--workload`,
   `--device`, `--confirmed`, `--active`, `--unknown`, `--blocked`, plus the
   surface and text tokens) and the same `light-dark()` scheme.
2. **Negative scope is mandatory:** every overview or deep-dive states what
   each component **never does** (for example observers never fence; boot units
   never uncordon; operators never delete VMs directly).
3. **Zero external runtime dependencies:** every HTML file is fully
   self-contained (inline CSS, inline SVG, inline vanilla JavaScript) so it
   opens from `file://`, GitHub Pages, or a PR artifact without a build step or
   network access.
4. **Update synchronization:** when reconciler logic, CRD defaults, timers, or
   ownership rules change, re-run `openshift-arch-modeler` against the diff
   first, then update only the affected deltas and tables.
5. **Source fidelity:** no invented actors, fields, conditions, or timers. Mark
   unverified claims as open questions instead of drawing them.
6. **Accessibility:** keyboard operation, visible focus, text labels for color
   states, reduced-motion support, and both light and dark themes.
7. **No horizontal page scroll at phone width:** tables and diagrams scroll
   inside their own wrappers.

---

## Quality gate before handoff

* [ ] The brief was presented and the user confirmed it (or explicitly waived
      the checkpoint).
* [ ] Every generated page traces its facts to the brief or a cited source.
* [ ] Each page opens standalone and makes no network requests.
* [ ] Suite pages use shared tokens and relative cross-links.
* [ ] Both themes, reduced motion, and 400px width were considered.
* [ ] The verification footer names the source revision and date.
* [ ] The user was told which files were created or changed.
