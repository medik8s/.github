# FAQ: Safely disarming watchdogs and remediations before an OpenShift cluster upgrade

During an OpenShift cluster upgrade, nodes are expected to be temporarily
`NotReady`, agents get restarted, and API-server connectivity can blip —
conditions that **Self Node Remediation (SNR)** and **Storage-Based
Remediation (SBR)** normally interpret as node failures. Both operators can
act **autonomously**, without any remediation CR ever being created, which
makes them the primary watchdog-related risk during an upgrade:

- **SNR** — each agent arms a kernel watchdog and can decide *on its own* that
  its node (or the cluster) is unhealthy and stop feeding the watchdog, which
  hard-resets the node. This "self-diagnosis" path runs independently of any
  remediation CR.
- **SBR** — agents watch peer heartbeats on shared storage and self-fence by
  letting their watchdog (or a forced reboot) fire.

This FAQ explains what state SNR and SBR need to be in before you start an
upgrade, how to disarm their watchdogs safely, and how to re-arm them
afterwards.

## How to check agent status and watchdog state

Use these commands at any point — before disarming, while waiting for agents
to leave a node, and after re-arming — to confirm what's actually running.
A CR's `status` only tells you what the controller believes; these commands
check the agent pods and the watchdog device itself.

### SNR: is the agent running, and is the watchdog armed?

**1. Is there an agent pod on every node, and is the DaemonSet settled?**

```bash
oc get ds self-node-remediation-ds -n <snr-namespace>
# DESIRED/CURRENT/READY/UP-TO-DATE should all match the node count

oc get pods -n <snr-namespace> -l k8s-app=self-node-remediation -o wide
# one Running pod per included node; a node with the exclude-from-remediation
# label, or during Option B disarm, should have NO pod
```

**2. What does the agent's own log say about the watchdog?**

```bash
oc logs -n <snr-namespace> -l k8s-app=self-node-remediation --prefix --tail=200 \
  | grep -iE 'watchdog started|disarmed watchdog|failed to disarm|auto detected softdog|failed to get timeout'
```

- `"watchdog started"` — the agent opened and armed the device at startup.
- `"disarmed watchdog"` — graceful shutdown succeeded; the watchdog will not fire.
- `"failed to disarm watchdog!"` — shutdown could not write the magic close; treat the node as still armed until confirmed otherwise (see step 3).
- `"failed to get timeout of watchdog, disarmed"` — the agent could not read the hardware timeout at startup and disarmed itself immediately; this node was never actually protected.

**3. Confirm the physical device state on the node itself** (don't rely on pod
logs alone — a SIGKILLed pod writes no log line at all):

```bash
oc debug node/<node-name> -- chroot /host sh -c '
  for w in /dev/watchdog*; do
    echo "== $w =="
    wdctl "$w" 2>/dev/null || cat "/sys/class/watchdog/$(basename "$w")/state" 2>/dev/null
  done
  lsmod | grep -i softdog
'
```

`wdctl` (util-linux) prints `Status` flags including whether the device is
currently keeping itself alive; on kernels without `wdctl`, the sysfs
`state` file under `/sys/class/watchdog/watchdogN/` reports `active` or
`inactive`. The `lsmod` line tells you whether the fallback `softdog` kernel
module is loaded — if it is, a watchdog is armed even though you may have
expected only a hardware device to be used.

**4. Cross-check against the node annotations the agent maintains:**

```bash
oc get node <node-name> -o jsonpath='{.metadata.annotations.is-reboot-capable\.self-node-remediation\.medik8s\.io}{"\n"}{.metadata.annotations.self-node-remediation\.medik8s\.io/watchdog-timeout}{"\n"}'
```

`is-reboot-capable...=true` plus a non-zero watchdog-timeout means the agent
last reported a working, armed watchdog on that node. These annotations go
stale once the agent is gone (step 3/4 of the procedure below) — that's
expected, not a bug.

### SBR: is the agent running, and is the watchdog armed?

**1. Is there an agent pod on every node, and is the DaemonSet settled?**

```bash
oc get ds -n <sbr-namespace> -l app=sbr-agent
oc get pods -n <sbr-namespace> -l app=sbr-agent -o wide
```

**2. What does the agent's own log say about the watchdog?**

```bash
oc logs -n <sbr-namespace> -l app=sbr-agent --prefix --tail=200 \
  | grep -iE 'using no-op watchdog|closing watchdog device|starting watchdog loop|watchdog loop stopping|stopping watchdog petting|successfully opened hardware watchdog|successfully loaded and opened softdog'
```

- `"Detect-only mode: using no-op watchdog (watchdog disarmed, no remediation)"` — confirms `detectOnlyMode: Enabled` took effect; no real device was ever opened.
- `"Successfully opened hardware watchdog device"` / `"...loaded and opened softdog..."` — the real watchdog is armed.
- `"Self-fence detected - STOPPING watchdog petting to allow system reboot"` — the agent has stopped feeding the watchdog and the node will reboot once the timeout elapses.
- `"Closing watchdog device"` — graceful shutdown in progress.

**3. Confirm the physical device state and metrics directly:**

```bash
oc debug node/<node-name> -- chroot /host sh -c '
  for w in /dev/watchdog*; do echo "== $w =="; wdctl "$w" 2>/dev/null; done
'

# agent metrics (port 8082) from inside the pod:
oc exec -n <sbr-namespace> ds/sbr-agent-<config-name> -- \
  curl -s localhost:8082/metrics | grep -E 'sbr_agent_status_healthy|sbr_watchdog_pets_total|sbr_self_fenced_total'
```

`sbr_agent_status_healthy 1` with `sbr_watchdog_pets_total` increasing over
repeated checks means the agent is alive and actively petting a real watchdog
(or faking it, harmlessly, in detect-only mode). `sbr_self_fenced_total`
incrementing means that agent has triggered a self-fence.

**4. Check the node condition the agents maintain** (detection keeps working
even in detect-only mode, so this reflects storage health, not fencing state):

```bash
oc get node <node-name> -o jsonpath='{range .status.conditions[*]}{.type}{"\t"}{.status}{"\t"}{.reason}{"\n"}{end}' \
  | grep SBRStorageUnhealthy
```

## Why this matters: known failure modes

- **SNR agent DaemonSet rollouts can hard-reset control-plane nodes**
  (RHWA-1942, fixed in rhwa-5.8-0 / [SNR PR #375](
  https://github.com/medik8s/self-node-remediation/pull/375)). When the SNR
  DaemonSet rolls, all agents restart at once. A control-plane agent that comes
  up while its peers' agents are also restarting finds no peers, concludes it
  is isolated, and reboots its node via the watchdog. If you are on an SNR
  release earlier than 5.8, do **not** change `SelfNodeRemediationConfig`
  fields (which re-renders the DaemonSet pod template and triggers a rolling
  restart) shortly before or during an upgrade. **The `rhwa-5.8-0` label
  tracks the downstream/OLM release train; it does not map cleanly onto
  upstream branch names.** Confirmed directly: `self-node-remediation`'s
  upstream `release-0.13` branch does **not** contain this fix (upstream PR
  #375 is not an ancestor of that branch) — if you build or deploy from
  `release-0.13`, treat the warning above as applicable and avoid any
  `SelfNodeRemediationConfig` edit around upgrade time. Don't rely on a
  version number; check whether your build includes PR #375 directly.
- **A node cordoned by an in-flight SBR remediation blocks the MCO**, stalling
  the upgrade on that node, until the `StorageBasedRemediation` CR is deleted
  and its finalizer uncordons the node.
- **The `node.kubernetes.io/out-of-service=nodeshutdown:NoExecute` taint**
  (applied by SBR, and by SNR's `OutOfServiceTaint` remediation strategy)
  forces volume detach and pod eviction. A leftover taint during an upgrade
  disrupts workloads that should have stayed put.
- **SNR's self-diagnosis reboot decision cannot be disabled at runtime.** The
  team explicitly rejected a config field for it (RHWA-1597): the watchdog
  *is* the fencing mechanism. The only safe disarm is to remove the agent from
  the node so it closes the watchdog device gracefully.

## What state does each operator need to be in?

| Component | Pre-upgrade state | How to get there | Autonomous risk during upgrade? |
| --- | --- | --- | --- |
| SNR | No agent pods on nodes (watchdogs disarmed), no in-flight CRs | `remediation.medik8s.io/exclude-from-remediation=true` node labels, or delete the config CR | **Yes** — watchdog self-reboot |
| SBR | `detectOnlyMode: Enabled`, no in-flight CRs | patch `StorageBasedRemediationConfig` | **Yes** — watchdog self-fence |

If `NodeHealthCheck` (NHC) is installed and configured to create
`SelfNodeRemediation` or `StorageBasedRemediation` CRs, pause it too (step 2
below) — otherwise it can create a new CR for either operator to act on while
you're mid-upgrade.

## Step-by-step pre-upgrade procedure

### 0. Preflight: find your namespaces and versions

SNR and SBR are typically installed in per-operator namespaces
(`self-node-remediation`, `storage-based-remediation`/`sbr-operator-system`)
or, under an OLM/RHWA bundle install, a shared namespace such as
`openshift-workload-availability`. Find yours:

```bash
oc get csv -A | grep -Ei 'self-node|storage-based'
```

Check the SNR version against the RHWA-1942 fix (rhwa-5.8-0 downstream, or
upstream commit containing [PR #375](
https://github.com/medik8s/self-node-remediation/pull/375)):

```bash
oc get csv -A | grep -i self-node
```

If you are running from an upstream release branch (e.g. `release-0.13`)
rather than an OLM downstream build, the CSV version string won't tell you
whether the fix is present — check your build's commit log for PR #375 instead.

### 1. Verify nothing is in flight

Remediations must be **finished or cancelled** before you disarm anything.

```bash
oc get selfnoderemediations -A              # none, or Succeeded with no finalizer
oc get storagebasedremediations -A          # none, or Succeeded=True
```

Leftover taints and cordons from interrupted remediations:

```bash
oc get nodes -o custom-columns=NAME:.metadata.name,TAINTS:.spec.taints \
  | grep -E 'remediation\.medik8s\.io|out-of-service'
oc get nodes --no-headers | awk '$5=="SchedulingDisabled"'
```

To cancel an SBR remediation, delete its CR — the finalizer
(`medik8s.io/sbr-remediation-finalizer`) uncordons the node and removes the
out-of-service taint first:

```bash
oc delete storagebasedremediation <node-name> -n <sbr-namespace>
```

For SNR CRs created by NHC, the timeout annotation
`remediation.medik8s.io/nhc-timed-out` tells SNR to stop; a CR whose node has
actually recovered can be deleted once the finalizer is gone. Never widen this
cleanup into deleting healthy CRs you don't understand — check `oc describe`
on the CR first.

### 2. Pause NHC, if it drives SNR/SBR remediations

Skip this step if you don't run NHC, or if it isn't configured with an SNR or
SBR remediation template. Otherwise, NHC's built-in upgrade detector already
postpones *new* remediations while `ClusterVersion` reports
`Progressing=True` or while a node's
`machineconfiguration.openshift.io/currentConfig` differs from its
`desiredConfig`. But it re-checks only every ~1 minute, it proceeds as if
"not upgrading" if the check itself errors, and it does nothing about
in-flight remediations. Add an explicit pause:

```bash
oc patch nhc/<name> --type=merge \
  -p '{"spec":{"pauseRequests":["paused for cluster upgrade by <you>"]}}'

# verify
oc get nhc/<name> -o jsonpath='{.status.phase}{"\n"}'   # -> Paused
```

Each entry in `pauseRequests` is free-form; NHC blocks all new remediations
while the list is non-empty and lists the reasons in `status.phase`.

Per-node alternative: NHC also skips any node labeled
`remediation.medik8s.io/exclude-from-remediation=true` (see the SNR step
below, which uses the same label).

### 3. SBR: enable detect-only mode

`detectOnlyMode: Enabled` makes SBR agents use a no-op mock watchdog (the real
`/dev/watchdog` device is never armed), skip self-fencing, and makes the
remediation controller withhold cordon/fence/taint. Detection (the
`SBRStorageUnhealthy` node condition) keeps working, so you retain visibility:

```bash
oc get storagebasedremediationconfig -A    # note the name/namespace
oc patch storagebasedremediationconfig <name> -n <namespace> --type=merge \
  -p '{"spec":{"detectOnlyMode":"Enabled"}}'
```

This rolls the `sbr-agent` DaemonSet; wait for the rollout to finish and
confirm no agent is holding the watchdog anymore:

```bash
oc rollout status daemonset/sbr-agent-<config-name> -n <namespace>
```

Caveats:

- While detect-only, **also pause NHC** (step 2) if it's configured with an
  SBR remediation template. NHC can still create `StorageBasedRemediation`
  CRs from unrelated unhealthy conditions (`Ready=False/Unknown`), so the two
  safeguards go together.
- On SBR releases before rhwa-4.22-1 (RHWA-1068), detect-only mode crashed the
  agent if another process such as SNR held `/dev/watchdog` (the preflight
  watchdog-device check ran even in detect-only mode). This is already fixed
  on the upstream `release-0.3` branch (confirmed: the preflight check is
  skipped when `detectOnlyMode` is enabled) — if you're on `release-0.3` or
  later this specific crash shouldn't recur, but the underlying rule still
  applies: do not run SNR and SBR agents on the same node — they must not
  both own the watchdog.
- You can also check for lingering unhealthy conditions (they clear
  themselves when heartbeats resume):

```bash
oc get node <name> -o jsonpath='{range .status.conditions[*]}{.type}{"\t"}{.status}{"\t"}{.reason}{"\n"}{end}' \
  | grep SBRStorageUnhealthy
```

### 4. SNR: disarm the watchdogs

There is **no CR field or annotation that disarms a running watchdog** —
deliberately (RHWA-1597). The watchdog is disarmed when the agent process
shuts down gracefully: it writes the magic `V` character to the device and
closes it, which disarms watchdog drivers that support magic-close.

Two supported ways to remove the agents:

**Option A (recommended, reversible): exclude every node from remediation.**
The SNR DaemonSet has a node affinity that excludes nodes carrying this label;
labeling a node evicts its agent pod, which disarms that node's watchdog:

```bash
for node in $(oc get nodes -o name); do
  oc label $node remediation.medik8s.io/exclude-from-remediation=true
done

# verify all agents are gone before proceeding
oc get pods -A -l k8s-app=self-node-remediation -o wide   # expect no pods
```

**Option B (full disable): delete the configuration singleton.**
The agent DaemonSet is owned by the config CR, so deleting it garbage-collects
the DaemonSet and disarms all watchdogs via graceful shutdown. The webhook
only warns ("Self Node Remediation is now disabled"):

```bash
oc delete snrconfig self-node-remediation-config -n <snr-namespace>
```

Caveats for either option:

- **Eviction is graceful only if the pods terminate within their grace
  period** (10s). If an agent is SIGKILLed, no `V` is written — and on
  hardware watchdogs loaded with `nowayout`, the board will reboot once the
  timeout expires even though the process is gone. Watch the pods leave every
  node; don't rush this step.
- **Keep the API server healthy while agents terminate.** An agent that loses
  API/peer connectivity mid-shutdown can still self-fence — there is a short
  race window during eviction before the pod exits.
- Re-verify no `SelfNodeRemediation` CRs exist (step 1) — the controller also
  skips labeled nodes, but removing the agents is what actually disarms the
  hardware.
- After the agents are gone, the node annotation
  `self-node-remediation.medik8s.io/watchdog-timeout` and
  `is-reboot-capable.self-node-remediation.medik8s.io` will go stale; that is
  expected and they are rewritten when agents return.

### 5. Final verification

```bash
oc get pods -A -l k8s-app=self-node-remediation                                            # no pods
oc get storagebasedremediationconfig -A -o custom-columns=NAME:.metadata.name,DETECTONLY:.spec.detectOnlyMode  # Enabled
oc get selfnoderemediations,storagebasedremediations -A                                     # nothing in flight
oc get nodes --no-headers | awk '$5=="SchedulingDisabled"'                                  # none
```

If NHC was paused in step 2:

```bash
oc get nhc -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.status.phase}{"\n"}{end}'  # Paused
```

Now start the cluster upgrade.

## Post-upgrade: re-arm everything

Reverse the steps in reverse order, then verify each one:

```bash
# 1. Re-include nodes / re-arm SNR watchdogs
for node in $(oc get nodes -o name); do
  oc label $node remediation.medik8s.io/exclude-from-remediation-
done
# (Option B users: recreate the SelfNodeRemediationConfig singleton instead,
#  e.g. by re-applying the original CR or reinstalling the operator.)
oc get pods -A -l k8s-app=self-node-remediation -o wide    # one agent per node
oc get ds self-node-remediation-ds -n <snr-namespace>      # Desired=Ready=Up-to-date

# 2. SBR back to enforcing mode
oc patch storagebasedremediationconfig <name> -n <namespace> --type=merge \
  -p '{"spec":{"detectOnlyMode":"Disabled"}}'

# 3. Unpause NHC, if you paused it in step 2 above
oc patch nhc/<name> --type=merge -p '{"spec":{"pauseRequests":[]}}'
oc get nhc/<name> -o jsonpath='{.status.phase}{"\n"}'      # -> Enabled
```

## FAQ

**Is NHC's automatic upgrade detection enough on its own, if NHC drives SNR or
SBR remediation?**

It helps — NHC postpones new remediations while `ClusterVersion` is
`Progressing=True` or while a target node's MCO `currentConfig`/`desiredConfig`
annotations differ. But it only postpones *new* remediations, it re-checks
roughly once a minute, and on a checker error NHC proceeds as if the cluster
were *not* upgrading. Treat it as a safety net, and add `pauseRequests` for a
deliberate upgrade. It also does nothing about SNR's autonomous
self-diagnosis path, which doesn't go through NHC at all.

**Does pausing NHC cancel a remediation that already started?**

No. `pauseRequests` only blocks new remediations; in-flight CRs keep running
(and that is intentional — cancelling a half-finished fence can be worse than
letting it finish). Finish or clean up in-flight remediations *before* pausing.

**Can I just patch a field on the SNR config to turn the watchdog off?**

No such field exists. `watchdogFilePath` cannot be used to disable it either —
if the path doesn't exist, the agent loads `softdog` and arms that instead.
The only disarm is removing the agent (exclude label or config deletion) so it
performs the magic-close on shutdown.

**Why does a node keep rebooting even though the SNR agent is gone?**

Most likely a hardware watchdog driver loaded with `nowayout`: closing the
device without the magic `V` (e.g. after a SIGKILL) leaves the timer running
and the board resets when it expires. Disarm it from the node
(`echo V > /dev/watchdog` and keep the fd open per your driver's semantics,
or check for `nowayout` in the kernel log), then re-check how the agent pods
are being evicted.

**Which remediation taints/labels should be clean before an upgrade?**

No `remediation.medik8s.io/self-node-remediation` NoSchedule taint, no
`node.kubernetes.io/out-of-service=nodeshutdown:NoExecute`, and no node
cordoned by a lingering `StorageBasedRemediation` CR. Any of these can block
the MCO or force unnecessary pod evictions.
