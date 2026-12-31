---
name: openshift-arch-modeler
description: >
  Extracts a rigorous, source-verified architectural specification (actors, containment hierarchy,
  ownership contracts, negative-scope invariants, timers, and step-by-step state transitions) from
  OpenShift/Kubernetes operator Go code, CRD types, RBAC markers, systemd units, KubeVirt manifests,
  or design markdown/KEPs. Use this skill first whenever analyzing an operator, medik8s remediator,
  controller, agent, or KubeVirt VM workload before generating interactive flow animations or static
  architecture explainers.
---

# OpenShift Architecture Modeler

## Overview

This skill transforms raw engineering inputs (Go reconciler code, CRD structs, YAML
manifests, systemd units, KEPs, or design docs) into a deterministic,
source-verified **Canonical Architecture Specification**. Separating technical
fact extraction from HTML/SVG rendering guarantees that every node, arrow,
timer, taint, and invariant in downstream diagrams is grounded in actual system
behavior.

The output of this skill is a reviewable brief, not HTML. Stop after the brief
and wait for confirmation before starting `openshift-flow-animator` or
`openshift-arch-explainer`. If the user explicitly asks for the full suite in one
go, still present the brief first so wrong assumptions are caught before they
are drawn.

---

## Phase 1: Source Ingestion Protocol

Inspect the available material systematically in this order. Read the actual
files; do not infer behavior from names alone.

1. **API & Data Contract (`api/v1*/*_types.go`, CRDs, OpenAPI schemas):**
   * Extract `Spec` fields: tunable knobs, timeouts, delays, feature flags,
     defaults and validation markers.
   * Extract `Status` conditions (`Ready`, `Accepted`, `Degraded`, custom
     conditions), phase fields, and timestamps (`lastTransitionTime`,
     `oosConfirmedAt`).
   * Extract well-known annotations, labels, taints
     (`node.kubernetes.io/out-of-service`), and finalizers.
   * Record whether each field is optional, defaulted, immutable, or
     deliberately non-configurable.
2. **Controllers & Reconcilers (`internal/controller/*.go`, `controllers/*.go`):**
   * Map `SetupWithManager` watches (`For`, `Owns`, `Watches`) to exact event
     triggers.
   * Trace `Reconcile(ctx, req)` branches: normal path, degraded/fallback path,
     requeue timers (`ctrl.Result{RequeueAfter: ...}`), and deletion/finalizer
     cleanup path.
   * Extract RBAC markers (`+kubebuilder:rbac`) to verify what each controller
     can actually mutate versus only read.
   * Note optimistic-concurrency checks (`ResourceVersion`, UID comparisons)
     and conflict handling.
3. **Node Agents, Daemons & Host Units (`cmd/*-agent/`, DaemonSets, `*.service`):**
   * Identify host-level capabilities: hardware watchdogs, host disk journals
     or ledgers, pre-kubelet `systemd` units (`Before=kubelet.service`), and
     failure behavior when the Kubernetes API server is unreachable.
   * Note what state survives a reboot, a container restart, and a full power
     loss.
4. **KubeVirt & Storage Primitives (when applicable):**
   * Map `VirtualMachine` (VM) → `VirtualMachineInstance` (VMI) →
     `virt-launcher` Pod → QEMU/KVM process.
   * Map `virt-controller` (cluster-level) versus `virt-handler`
     (node-level DaemonSet).
   * Map storage access modes (`ReadWriteMany` block PVCs, CSI drivers, volume
     attachments) and network paths (`ovn-kubernetes`, Multus secondary
     networks).
5. **Design Docs / KEPs / Problem Statements:**
   * Extract explicit **accepted risks**, **non-goals**, and **safety rails**
     (for example "single-writer guarantee", "slower out than in", "journal
     failure never triggers a reboot").
   * When code and design disagree, report both and mark the discrepancy
     explicitly instead of silently choosing one.

---

## Phase 2: Canonical Architecture Specification Schema

Produce a structured **Canonical Architecture Brief** containing all five
sections below. Every technical claim must include a `[ref: file/section]`
citation when source materials were provided. Claims that could not be verified
belong in an explicit "Unverified / open questions" list, not in the main body.

### 1. Topology & Containment Hierarchy

Classify every actor into one of four architectural zones and assign a semantic
`kind`:

* **`control-plane` (`kind: "controller"` or `"api"`):** `kube-apiserver`
  (central state store), Kubernetes Scheduler, NodeHealthCheck (NHC), operator
  manager deployments, `virt-controller`, CDI.
* **`worker-node` (`kind: "host"`):** target worker nodes, healthy peer worker
  nodes, DaemonSet pods (`sbr-agent`, `virt-handler`, `ovn-k`), host-level
  `systemd` units, local host journals and files.
* **`workload` (`kind: "workload"`):** `virt-launcher` pods, KubeVirt VMIs,
  QEMU guests, application pods.
* **`infrastructure` (`kind: "device"`):** shared storage volumes (RWX block
  PVCs, LUNs, Ceph RBD), hardware watchdogs, top-of-rack switches, SAN fabric.

For each actor record: display name, role, zone, `kind`, whether it is a
reference-only actor, and the durable state it holds.

### 2. Ownership & Negative-Scope Contract ("Job vs. Never Does")

For every entity, define:

* **Primary responsibility:** what state it observes, computes, or mutates.
* **Ownership and locking mechanism:** how concurrent writers are prevented
  (for example `cordonOwnerUID`, `oosOwnerUID`, `ResourceVersion` optimistic
  locking, assignment generations, host file locks).
* **Explicit negative scope ("It never does"):** critical boundaries that
  prevent split-brain or overreach (for example *"Watchers read probes
  read-only; they never create CRs, reboot nodes, or apply taints"*).
* **Release rule:** what evidence allows the owner to undo the restriction it
  applied, and who releases it if the owner is gone.

### 3. Configuration Knobs & Hardcoded Invariants

* **Tunable parameters:** table of `spec` fields or CLI flags, defaults,
  controlled behavior, and operational trade-offs.
* **Deliberately non-configurable rules:** hardcoded safety limits (for example
  "one autonomous reboot per outage spell") and *why* making them configurable
  would break safety.
* **Source locations:** package and file paths for each default and check, so
  a later code change can be traced back to the diagram.

### 4. Chronological State Machine (Steps & Deltas)

Define a numbered sequence of states (typically 6–10 steps for interactive
flows, or grouped phases for timelines):

* **Step title and narrative:** concise, precise engineering explanation
  (2–4 sentences) naming exact conditions, delays, and actors.
* **Step outcome tone:** `active` (in progress or normal), `confirmed`
  (healthy or completed), `unknown` (policy-gated, degraded, waiting), or
  `blocked` (fault, isolated, fenced).
* **Entity state mutations:** only the key-value fields on each entity that
  *change* in this step, each tagged by tone (`neutral`, `confirmed`, `active`,
  `unknown`, `blocked`).
* **Directed interactions (`arrows`):**
  `{ from, to, label, tone, dashed, static }`, representing active RPCs, API
  watches, I/O streams, or severed paths (`dashed: true, static: true`).
* **Timing:** show configured delays and the clock the delay is measured
  against (for example `Accepted.lastTransitionTime + peerOOSDelay`), not just
  a relative "after a while".

### 5. Failure & Edge-Case Matrix

Enumerate key operational scenarios (healthy baseline, API-only loss,
storage-only loss, combined power or top-of-rack loss, agent restart or
upgrade, stuck pod finalizers, journal corruption, repeated failure waves),
noting for each:

* **Expected behavior** end to end.
* **Operational limits / accepted risks.**
* **What the system deliberately does not attempt.**

---

## Output Format

Return the brief as Markdown with one heading per section above. Include a
short **"Sources inspected"** list at the end. If the repository or documents
are incomplete, state exactly which claims remain unverified.

---

## Quality Checklist Before Handoff

* [ ] Are all API conditions, taints, annotations, and defaults named
      accurately (never invented)?
* [ ] Is the separation between **decision-makers** (NHC/policy),
      **reporters** (agents/watchers), **executors** (peers/watchdogs), and
      **workload movers** (Kubernetes scheduler/KubeVirt) crystal clear?
* [ ] Does every failure flow end with a clear **recovery, cleanup, and
      ownership-verified release** step?
* [ ] Is every timer tied to a concrete timestamp or event, rather than an
      approximate phase?
* [ ] If KubeVirt VMs are involved, is the **single-writer storage invariant**
      explicitly modeled?
* [ ] Is every "never does" claim backed by a code path or design statement,
      not just by absence of evidence?
* [ ] Are unverified assumptions listed separately so they cannot leak into
      the diagrams as facts?
