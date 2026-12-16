# Contributing to Medik8s

Thank you for your interest in contributing to medik8s! We welcome contributions from everyone — whether you're fixing a typo, reporting a bug, or implementing a new feature.

This guide applies to all repositories under the [medik8s](https://github.com/medik8s) GitHub organization.

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Getting Started](#getting-started)
- [Finding Something to Work On](#finding-something-to-work-on)
- [Development Workflow](#development-workflow)
- [Pull Request Process](#pull-request-process)
- [Code Style](#code-style)
- [Testing](#testing)
- [Commit Guidelines](#commit-guidelines)
- [Review and Approval](#review-and-approval)
- [Security](#security)
- [Getting Help](#getting-help)
- [License](#license)

## Code of Conduct

We have adopted the [Contributor Covenant Code of Conduct](https://www.contributor-covenant.org/version/2/1/code_of_conduct/). Please be respectful and constructive in all interactions.

## Getting Started

### Prerequisites

- **Go** (check the specific repo's `go.mod` for the exact version required)
- **Docker** or **Podman** for container builds
- **kubectl** (or **oc** for OpenShift users)
- **operator-sdk** (check the repo's `Makefile` or documentation for the exact version)
- A Kubernetes or OpenShift cluster for E2E testing

### Repository Structure

All operator repos follow a typical layout:

```
├── api/                # CRD types, webhooks, deepcopy (v1alpha1 or v1beta1)
├── cmd/                # Entrypoint (main.go)
├── internal/           # Reconciler and internal logic
├── e2e/ or test/e2e/   # End-to-end tests
├── config/             # Kustomize manifests
├── bundle/             # OLM bundle (generated)
├── hack/               # Build scripts
├── vendor/             # Vendored Go dependencies
├── Makefile            # Build targets
├── Dockerfile          # Multi-stage container build
├── OWNERS              # Reviewers and approvers
└── .github/workflows/  # CI pipelines
```

### Fork and Clone

```bash
# Fork the repo on GitHub, then:
git clone https://github.com/<your-username>/<repo>.git
cd <repo>
git remote add upstream https://github.com/medik8s/<repo>.git
```

### Build and Test Locally

```bash
make help        # List all available Make targets
make build       # Build the operator binary
make test        # Run unit tests (uses envtest)
make manifests   # Regenerate CRDs, RBAC, webhooks
make generate    # Regenerate DeepCopy methods
make bundle      # Regenerate OLM bundle
```

If the repository provides `bundle-reset`, run `make bundle-reset` before committing bundle changes.
Check and commit the generated files.
This target uses the repository's default version and clears build metadata.
The `test-linux` target can omit bundle generation and checks for uncommitted changes.

### Deploying operator to a cluster

Different make targets are available to deploy the operator from source to an existing cluster.

#### OpenShift cluster via OLM:

Ensure you're logged into the cluster:

```bash
export KUBECONFIG=<path_to_kubeconfig>
```

To deploy:

```bash
make dev-olm-deploy
```

To uninstall:

```bash
make dev-olm-undeploy
```

### OpenShift cluster without OLM:

Ensure you're logged into the cluster and run:

```bash
export SKIP_KIND=true # Use an existing cluster, images are pushed to ttl.sh
make dev-setup        # Configure the cluster (namespaces, cert-manager, deps)
make dev-deploy       # Build image, install CRDs, deploy the operator
```

To redeploy the same operator after making changes:

```bash
make dev-redeploy    # Rebuild and restart pods (fast iteration)
```

To uninstall

```bash
make dev-undeploy    # Remove the operator
```

To gather debug information about deployment:

```bash
make dev-describe    # Summarize nodes, pods, CRs, leases, and events
make dev-logs        # Tail the operator controller-manager logs
```

OLM/bundle, failure-simulation, and multi-operator targets (`dev-bundle-run`, `dev-simulate-failure`, `dev-recover`, `dev-wait`, …) are also
provided — run `make dev-help` or see
[`dev/README.md`](https://github.com/medik8s/tools/blob/main/dev/README.md).

### Kind cluster (CI only)

The operator can run on a [Kind](https://kind.sigs.k8s.io/) cluster, but Kind is
intended for GitHub Actions CI — not local development or testing. Use it locally
*only* to reproduce a CI failure. Note that real node reboots are disabled on Kind;
a reboot-watcher helper simulates them by restarting the node containers.

To reproduce the CI e2e run locally, exactly as GitHub Actions does it, run:

```bash
hack/local-run.sh   # Sets up the Kind cluster, starts the reboot watcher, runs e2e tests
```

Requires a Linux host with rootful containers. On Mac, a rootful Podman machine can be used.

To set up a Kind cluster and deploy the operator manually:

```bash
unset SKIP_KIND   # Kind targets require SKIP_KIND to be unset
make dev-setup    # Create Kind cluster, local image registry, webhook certs, etc.
make dev-deploy   # Build and deploy the operator from source (no OLM)
make dev-undeploy # Remove the operator from the cluster
make dev-teardown # Destroy the Kind cluster
```

## Finding Something to Work On

- Look for issues labeled **`good first issue`** or **`help wanted`** across medik8s repos
- Check individual repo issue trackers at `https://github.com/medik8s/<repo>/issues`
- Browse the [medik8s.io](https://www.medik8s.io/) website for project background
- Not looking to write code? We highly value non-code contributions! Improving documentation, expanding test coverage, and writing detailed bug reports are fantastic ways to get involved.

If you want to work on something, comment on the issue to let others know. For larger changes — especially new features or API modifications — please open an issue to discuss the approach before submitting a PR. Consider writing a design document first: cross-project and project-specific proposals live in the org-wide [design proposals](https://github.com/medik8s/.github/blob/main/designs/AGENTS.md) guide in the `.github` repository.

## Development Workflow

1. **Create a branch** from your fork's `main`:
   ```bash
   git checkout -b my-feature
   ```

2. **Make your changes** — keep commits focused and logical.

3. **Run tests locally** before pushing. In most repos, `make test` handles formatting, linting, code generation, and unit tests in one step:
   ```bash
   make test
   ```

4. **Push to your fork** and open a PR against the upstream `main` branch.

## Pull Request Process

1. **Always submit PRs from your personal fork**, not from branches on the main repository.
2. **One concern per PR** — don't mix unrelated changes.
3. **Fill in the PR description** using the provided template — explain *what* changed and *why*.
4. **All CI checks must pass** before merge. The pre-submit pipeline runs `make test` (which includes formatting, linting, code generation, and unit tests) and a container build.
5. **Respond to review feedback** promptly.
6. **Keep your branch up to date** with upstream `main` by rebasing (not merging).

## Code Style

- **Formatting and imports**: Run `make fix-imports` before committing. This ensures imports are correctly grouped (standard library, then external packages, then internal `medik8s/` packages) using the [`sort-imports`](https://github.com/slintes/sort-imports) tool.
- **Linting**: Some repos use `golangci-lint` with a `.golangci.yml` config. Check if the repo you're contributing to has one.
- **License headers**: All `.go` files must include the Apache 2.0 header from `hack/boilerplate.go.txt`.

## Testing

### Unit Tests

Written with [Ginkgo v2](https://onsi.github.io/ginkgo/) and [Gomega](https://onsi.github.io/gomega/), using `envtest` for a lightweight Kubernetes API server:

```bash
make test
```

### End-to-End Tests

Require a live Kubernetes/OpenShift cluster with the operator deployed:

```bash
make test-e2e    # or: make e2e-test (varies by repo)
```

### Deploying the current source to OpenShift

For PR or branch testing, build the operator with the pinned source-deployment
toolchain, push temporary images to `ttl.sh`, and install the generated OLM
bundle with operator-sdk:

```bash
make dev-olm-deploy
```

The temporary images expire after two hours by default. Override the duration
and deployment namespace when needed, for example:

```bash
TTL_SH_TTL=4h DEV_OLM_OPERATOR_NAMESPACE=openshift-workload-availability make dev-olm-deploy
make dev-olm-undeploy
```

### Writing Tests

- Place unit tests alongside the code they test (`*_test.go`)
- Place E2E tests in `e2e/` or `test/e2e/`
- Use `Describe`/`Context`/`It` blocks (Ginkgo style)
- Use `Expect()` matchers (Gomega style)
- Test failure paths, not just the happy path

### Writing Integration and E2E Test Cases

For integration and E2E work, follow the structured test-case approach of
[`rhwa-system-tests`](https://github.com/openshift/rhwa-system-tests/blob/main/docs/TESTCASES/AGENTS.md).
Its conventions — summarized below — adapt well to medik8s operators; read the full
guide when adding a new test case, and use its review checklist before requesting review.

**Document the test case alongside the spec.** A test case is two artifacts in the
same PR: the Ginkgo spec *and* a short markdown document (linked from the test suite
README) recording scope, environment, preconditions, steps, and pass criteria, so
reviewers don't have to reverse-engineer intent from code.

- **Scope**: state what the test proves *and* what adjacent behavior it deliberately
  does not — underspecified scope is the most common review comment.
- **Steps**: one step per `By("...")` block, matching the document word-for-word and
  in order.
- **Pass criteria**: observable and specific ("exactly one `MachineHealthCheck`
  remediation event within 5 minutes"), not "operator works correctly".
- **Environment**: list every environment variable the spec reads, with its default
  and behavior when unset. Prefer `Skip` with an actionable message over failing.
- **Destructive tests** (node reboot, power-off, fencing): declare them up front and
  label them so they can be excluded from default CI runs.

**Spec quality rules** — these are the difference between a stable suite and a flaky one:

- Wait with `Eventually`/`Consistently` and explicit timeouts — never `time.Sleep`.
- Preconditions must delete stale resources *and wait for full removal* before
  creating new ones; leftover state is the main source of flakes.
- Cleanup must be idempotent: tolerate `IsNotFound`, log instead of fail, and run
  even after a mid-test failure.
- Gate specs exercising unfixed bugs behind an environment variable with a `Skip`
  message.
- Use label constants rather than string literals, so CI can select specs.

### Discovering and Running CI Tests on a PR

Pre-submit E2E jobs are triggered by commenting on the PR:

```
/test <job-name>
```

for example `/test 4.15-openshift-e2e`. To find out which jobs are available:

- Browse the PR's **Checks** section — every presubmit job listed there can be
  triggered with `/test <job-name>`.
- Install the [GitHub Bot Command
  Palette](https://github.com/kaovilai/github-bot-command-palette) browser
  extension (Chrome, load unpacked). It adds a searchable **Test** picker to PR
  pages that lists the available jobs and fires `/test` (or `/override`) commands
  with one click, plus buttons for the common Prow commands (`/lgtm`, `/approve`,
  `/hold`, `/retest`, `/cherry-pick`).

## Commit Guidelines

### Developer Certificate of Origin (DCO)

We require all commits to be signed off, certifying you have the right to submit the code under the project's Apache 2.0 license. Add a `Signed-off-by` line to your commits:

```bash
git commit -s -m "Fix node health check timeout handling"
```

This adds a line like:
```
Signed-off-by: Your Name <your.email@example.com>
```

If you forget, you can amend:
```bash
git commit --amend -s
```

### Cryptographic Signing (Optional but Encouraged)

While the lightweight DCO (`Signed-off-by`) is required, cryptographic commit signing using GPG or SSH is optional but highly encouraged.

We deliberately do not enforce cryptographic signatures for community contributors to keep the barrier to entry low, and to maintain compatibility with our automated bot workflows. However, configuring it is an excellent open-source security practice. If you'd like to set it up, see the [GitHub Docs on signing commits](https://docs.github.com/en/authentication/managing-commit-signature-verification/signing-commits).

### Commit Messages

Write clear, concise commit messages:

```
Short summary of the change (max 70 characters)

Longer explanation if needed. Describe *why* the change was made,
not just what changed. Wrap at 72 characters.

Signed-off-by: Your Name <your.email@example.com>
```

- Use imperative mood: "Fix bug" not "Fixed bug"
- Reference related issues in the PR description (not the commit message), e.g. "Fixes #123" — this avoids unintended issue closures during cherry-picks
- Keep the subject line under 70 characters

### Commit Organization

Before merge, organize your commit history so it tells a clear story:

- **Squash fixup commits** — incremental corrections from review feedback (typo fixes, test tweaks, "address review comment") should be folded into the commit they fix. The final history should not contain the review back-and-forth.
- **Keep independent logical changes as separate commits** — if a PR contains genuinely distinct steps (e.g. a refactor, then a new feature that builds on it), keep them as separate commits so each can be reviewed independently.
- Each commit in the final PR should build and pass tests when applied on top of its parent commits.

A good rule of thumb from [Kubernetes contributor guidelines](https://github.com/kubernetes/community/blob/main/contributors/guide/pull-requests.md#squashing): squash "sausage" PRs (incremental fixups), keep "layers" PRs (independent logical changes).

Interactive rebase makes this straightforward:

```bash
git fetch upstream
git rebase -i upstream/main
git push --force-with-lease origin <your-branch>
```

## Review and Approval

Each repository has an `OWNERS` file listing approvers and reviewers. PRs require both `/lgtm` and `/approve` from two different OWNERS members before they can be merged.

We use [Prow](https://docs.prow.k8s.io/) to manage CI and merging. You might see maintainers leave comments like:

- `/ok-to-test` — Allows CI pipelines to run for first-time contributors. Your CI will stay pending until a maintainer comments this.
- `/lgtm` — "Looks Good To Me" — approves the code changes. A GitHub "Approve" review also counts as `/lgtm`.
- `/approve` — Approves the PR for merging.
- `/hold` — Blocks the PR from merging. Use `/hold cancel` or `/unhold` to remove.
- `/retest` — Re-runs failed CI jobs.
- `/cherry-pick <branch>` — Creates a backport PR to the specified branch.

See also [Discovering and Running CI Tests on a PR](#discovering-and-running-ci-tests-on-a-pr)
for how to list and trigger `/test` jobs, including a browser extension that adds
one-click buttons for these commands.

> **Note**: Self-approval is not allowed — PRs require `/lgtm` and `/approve` from two different OWNERS members.

Reviews can sometimes take a few days. If your PR hasn't received feedback, please don't hesitate to ping the reviewers in the comments or reach out through our [Google Group](#getting-help)!

If you become a regular contributor, you may be added as a reviewer or approver.

## Security

If you discover a security vulnerability, **do not** open a public issue.

Please report vulnerabilities confidentially by contacting any of the maintainers listed in the repository's OWNERS file, or use the "Security and quality" tab on the repository to submit a private GitHub Security Advisory.

## Getting Help

If you have questions, get stuck, or just want to discuss a new idea, we'd love to hear from you!

- **Google Group**: [medik8s@googlegroups.com](https://groups.google.com/g/medik8s) — project announcements, roadmap updates, and design discussions
- **Website**: [medik8s.io](https://www.medik8s.io/) — documentation and project overview
- **GitHub Issues**: Open an issue on the relevant repo for bugs or feature requests

## License

All medik8s projects are licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). By contributing, you agree that your contributions will be licensed under the same terms.
