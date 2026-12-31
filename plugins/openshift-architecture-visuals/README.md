# OpenShift Architecture Visuals

A Claude Code plugin that turns OpenShift, medik8s and KubeVirt source code
into **source-verified** architecture documentation: an interactive
step-by-step HTML flow simulator and a static HTML reference suite (overview
deck, workflow timeline, mechanism guide and scenario matrix).

It is designed to be reused across many operator repositories and by other
organizations, not just by medik8s.

## Why a plugin?

Files in `medik8s/.github` are not loaded into Claude sessions in other
repositories. A root `CLAUDE.md` here would only affect work inside this
repository, and a `CLAUDE.md` inside the plugin is explicitly not loaded as
context. Claude Code plugins are the supported way to ship skills that work in
any repository after a one-time install.

The plugin therefore contains:

| Path | Purpose |
| :--- | :--- |
| `.claude-plugin/marketplace.json` (repo root) | Marketplace catalog |
| `plugins/openshift-architecture-visuals/.claude-plugin/plugin.json` | Plugin manifest |
| `plugins/openshift-architecture-visuals/skills/` | The four skills |
| `plugins/openshift-architecture-visuals/templates/CLAUDE.md.example` | Optional repo-local instructions |

## Install

Add the marketplace once:

```text
/plugin marketplace add medik8s/.github
```

Install the plugin (pick the `user` or `project` scope when prompted):

```text
/plugin install openshift-architecture-visuals@medik8s
```

Non-interactive equivalent:

```bash
claude plugin install openshift-architecture-visuals@medik8s --scope project
```

The marketplace name is `medik8s` from `.claude-plugin/marketplace.json`, not
the repository name. Plugin skills are namespaced, so they appear as
`/openshift-architecture-visuals:openshift-arch-modeler` and so on; Claude also
invokes them automatically from their descriptions.

Update later with:

```bash
claude plugin update openshift-architecture-visuals@medik8s
```

## Skills

| Skill | Use it for |
| :--- | :--- |
| `openshift-architecture-suite` | The orchestrator: run the three-stage pipeline end to end and produce a linked documentation suite |
| `openshift-arch-modeler` | Extract a Canonical Architecture Brief from Go code, CRDs, RBAC markers, systemd units, KubeVirt manifests or design docs. Always run first |
| `openshift-flow-animator` | Interactive, self-contained HTML/SVG/JS scenario simulators with keyboard controls, `#step=N` links and hover isolation |
| `openshift-arch-explainer` | Static slide deck, state-badge workflow timeline, deep-dive mechanism guide and scenario/edge-case matrix |

A typical request:

> "Document how our operator remediates a node whose storage is unreachable.
> Start with the modeler and show me the brief before generating pages."

The skills will:

1. Read the real code and design material and list what is verified versus
   still an open question.
2. Pause for review of the brief.
3. Generate self-contained HTML pages under `docs/architecture/`, using one
   shared token palette, light and dark themes, keyboard navigation and
   reduced-motion support.

## Optional repository instructions

The skills trigger from their descriptions, so no repository changes are
required. Teams that want every session in their repository to default to this
workflow can copy `templates/CLAUDE.md.example` to their repository root as
`CLAUDE.md`, or import it from an existing `CLAUDE.md`:

```markdown
@docs/claude/architecture-documentation.md
```

Do **not** place a `CLAUDE.md` at the plugin root; it is not loaded as context
and `claude plugin validate` warns about it.

## Reuse in another organization or repository

There are two supported options.

**1. Fork or copy the plugin (recommended for an organization-wide rollout).**

Copy `plugins/openshift-architecture-visuals/` into the other organization's
`.github` repository, add a marketplace entry pointing at it, and change the
marketplace name in `.claude-plugin/marketplace.json` (for example to
`acme-plugins`). Update `plugin.json` `author` and `homepage` if desired. The
skills contain no medik8s-specific policy, so they apply unchanged to any
Kubernetes operator.

**2. Vendor the skills into one repository.**

Copy the four directories under `skills/` into the target repository's
`.claude/skills/`. They then load as project skills with bare names and no
plugin install is needed. This is simpler for a single repository but does not
share updates across projects.

Either way, generated pages belong in the repository being documented, never
in this plugin.

## Maintaining the plugin

- Keep the skills generic: no project names, ticket numbers or cluster-specific
  values in the instructions. Project facts belong in the Canonical
  Architecture Brief produced at runtime.
- Keep every page self-contained. No CDN, external fonts or network calls.
- Validate the structure after edits:

  ```bash
  claude plugin validate . --strict
  claude plugin validate plugins/openshift-architecture-visuals --strict
  ```

- Test a local checkout before merging:

  ```text
  /plugin marketplace add ./path/to/checkout
  /plugin install openshift-architecture-visuals@medik8s
  /reload-plugins
  ```

- Bump `version` in `plugin.json` when behavior changes. Auto-update is off by
  default for third-party marketplaces, so tell users to run
  `claude plugin update`.
