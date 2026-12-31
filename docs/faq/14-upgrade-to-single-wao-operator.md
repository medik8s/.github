# FAQ: How Do I Upgrade From the medik8s Operators to the Single Workload Availability Operator?

## Question

I run the individual medik8s operators (NHC, SNR, SBR, FAR, MDR, NMO) installed from separate OLM packages. How do I move to the single [Workload Availability Operator (WAO)](https://github.com/medik8s/workload-availability-operator) that consolidates them, without losing my configuration or disrupting an in-flight remediation?

## Answer

Today, workload-availability features are provided by **six separate OLM operators**, each with its own `Subscription`, `ClusterServiceVersion` (CSV), `OperatorGroup`, and CRDs. **WAO** consolidates all six into a single operator that manages them as *operands* under one cluster-scoped `WorkloadAvailabilityConfig` CR.

The upgrade is not an in-place OLM channel bump. You should back up and re-apply your custom resources, remove the old operators, install WAO, and restore configuration, all without disrupting active remediation.

The six source operators map to WAO components as follows:

| Operator | API group | OLM package | WAO component key |
| --- | --- | --- | --- |
| Node Health Check (NHC) | `remediation.medik8s.io` | `node-healthcheck-operator` | `nodeHealthCheck` |
| Self Node Remediation (SNR) | `self-node-remediation.medik8s.io` | `self-node-remediation` | `selfNodeRemediation` |
| Storage Based Remediation (SBR) | `storage-based-remediation.medik8s.io` | `storage-based-remediation` | `storageBasedRemediation` |
| Fence Agents Remediation (FAR) | `fence-agents-remediation.medik8s.io` | `fence-agents-remediation` | `fenceAgentsRemediation` |
| Machine Deletion Remediation (MDR) | `machine-deletion-remediation.medik8s.io` | `machine-deletion-remediation` | `machineDeletionRemediation` |
| Node Maintenance (NMO) | `nodemaintenance.medik8s.io` | `node-maintenance-operator` | `nodeMaintenance` |

Because WAO ships the **same** component CRDs as the source operators, the component CR specs can be re-applied.

> **Warning:** This is a destructive, one-way procedure that deletes operators and CRs.

### Before you begin

- Logged in to the cluster with cluster-admin.
- An OLM-enabled cluster with the medik8s operators installed.
- `tar` and `awk` for the backup step.

### Step 1: Confirm a working baseline

Before you change anything, confirm that remediation works today, so you have something concrete to compare against after the upgrade. A typical smoke test is to apply a `NodeHealthCheck` (or trigger a controlled remediation on a disposable worker) and confirm the node is remediated as expected.

Record the current state:

```bash
# Which source operators are installed
oc get subscriptions.operators.coreos.com -A

# The CRs you currently have, per API group
for g in remediation.medik8s.io self-node-remediation.medik8s.io \
         storage-based-remediation.medik8s.io fence-agents-remediation.medik8s.io \
         machine-deletion-remediation.medik8s.io nodemaintenance.medik8s.io; do
  echo "== $g =="
  oc get "$(oc get crd -o jsonpath="{range .items[?(@.spec.group=='$g')]}{.metadata.name}{' '}{end}")" -A 2>/dev/null
done
```

### Step 2: Quiesce remediation before the upgrade

The upgrade must not run while a remediation or node maintenance is active, and NHC must not start a **new** one mid-upgrade. Do this during a quiet maintenance window, in order:

A remediation is considered active if any instance of these "request" kinds exists:

- `SelfNodeRemediation` (`self-node-remediation.medik8s.io`)
- `FenceAgentsRemediation` (`fence-agents-remediation.medik8s.io`)
- `MachineDeletionRemediation` (`machine-deletion-remediation.medik8s.io`)
- `StorageBasedRemediation` (`storage-based-remediation.medik8s.io`)
- `NodeMaintenance` (`nodemaintenance.medik8s.io`)

1. **Wait for in-flight requests to clear, with NHC still active.** Keep NHC running so it finishes and cleans up its own remediations — a paused NHC returns early and cannot complete an in-progress remediation. Wait until this list is empty:

    ```bash
    oc get selfnoderemediation,fenceagentsremediation,machinedeletionremediation,\
    storagebasedremediation,nodemaintenance -A
    ```

2. **Pause NHC.** Add a pause entry to `spec.pauseRequests` on **every** `NodeHealthCheck`, preserving any existing entries. This stops NHC from creating new remediations:

    ```bash
    oc patch nodehealthcheck <name> --type=json \
      -p '[{"op":"add","path":"/spec/pauseRequests/-","value":"wao-upgrade"}]'
    ```

3. **Re-check.** Re-run the list from step 1. If a new request appeared between steps 1 and 2, remove your pause entry, let it finish, and start over from step 1.

Pausing NHC does **not** stop remediations triggered by a `MachineHealthCheck` or by a manually created `NodeMaintenance`. Ensure no such source acts during the window.

Do **not** delete these to force the gate open — a remediation deleted mid-flight can leave a node cordoned, tainted, or only partially recovered.

### Step 3: Back up your CRs and operator subscriptions

Capture everything needed to restore configuration. Two things matter: the **component CR specs** and the **set of installed operators**.

Capture the CR specs one of two ways:

#### Option 1: Collect CRs with medik8s must-gather

Run [medik8s must-gather](https://github.com/medik8s/must-gather). It inspects all six operators' namespaces and every medik8s CRD/CR across all namespaces, writing them to a local directory:

```bash
mkdir -p medik8s-backup
oc adm must-gather --image=quay.io/medik8s/must-gather --dest-dir=medik8s-backup/must-gather
```

Inside `medik8s-backup/must-gather/` is a single image-named subdirectory (for example `quay-io-medik8s-must-gather-sha256-<digest>/`) containing the standard `oc adm inspect` tree. Your CRs are organized by scope, API group, and resource:

| Resource | Where it lands in the must-gather tree |
| --- | --- |
| Cluster-scoped CRs (e.g. `NodeHealthCheck`, `NodeMaintenance`) | `cluster-scoped-resources/<api-group>/<plural>/<name>.yaml` |
| Namespaced CRs (the `*Template` and `*Config` CRs) | `namespaces/<namespace>/<api-group>/<plural>/<name>.yaml` |
| The medik8s CRDs | `cluster-scoped-resources/apiextensions.k8s.io/customresourcedefinitions/<name>.yaml` |

For example, `NodeHealthCheck` CRs are under `cluster-scoped-resources/remediation.medik8s.io/nodehealthchecks/`, and `SelfNodeRemediationConfig`/`SelfNodeRemediationTemplate` CRs are under `namespaces/<ns>/self-node-remediation.medik8s.io/`. List every captured medik8s CR with:

```bash
find medik8s-backup/must-gather -type f -name '*.yaml' \
  \( -path '*/cluster-scoped-resources/*medik8s.io/*' -o -path '*/namespaces/*medik8s.io/*' \)
```

The must-gather YAML is a live snapshot — it still contains `status` and runtime metadata (`ownerReferences`, `uid`, `resourceVersion`, `creationTimestamp`, `managedFields`). Before re-applying in Step 7, strip those fields; a stale `ownerReferences` UID in particular would let the garbage collector delete the restored object.

#### Option 2: Export CRs manually with `oc`

Export each source operator's CRs to YAML, stripping the same server-populated and runtime fields:

```bash
mkdir -p medik8s-backup

# Example for one API group; repeat for all six groups in the table above.
oc get nodehealthcheck -A -o yaml > medik8s-backup/nhc.yaml
```

#### Record which operators were installed

Regardless of how you captured the CRs, record the installed-operator set. Some operators may have no persistent CRs, so the `Subscription` list — not CR presence — is the source of truth for which WAO components to enable in Step 6 and for rollback:

```bash
oc get subscriptions.operators.coreos.com -A \
  -o jsonpath='{range .items[*]}{.spec.name}{"\t"}{.metadata.namespace}{"\t"}{.metadata.name}{"\n"}{end}' \
  > medik8s-backup/installed-operators.txt
```

### Step 4: Uninstall the existing operators

Remove the source operators in a **safe order**, waiting for each phase to complete before starting the next. The ordering matters: deleting the CRs while the operators are still running lets the operators clear their own finalizers.

1. **Delete the custom resources.** Delete every instance of the six operators' CRs.

    ```bash
    oc delete nodehealthcheck --all -A
    # ...repeat for each kind in the six API groups, then wait until none remain.
    ```

2. **Wait for operands to clear.** Workloads the operators created from those CRs (for example SNR's per-node agent `DaemonSet`) are removed automatically by owner-reference garbage collection once the CRs are gone. Wait for them, and force-delete only leftovers owned by the deleted CRs.

3. **Delete the OLM installs.** Remove each operator's `Subscription` and its `ClusterServiceVersion`, which removes the controller-manager deployments. Wait for the CSVs to disappear.

    ```bash
    oc delete subscriptions.operators.coreos.com <subscription-name> -n <namespace>
    oc delete csv <installed-csv-name> -n <namespace>
    ```

Leave the CRDs, `OperatorGroup`s, and namespaces in place.

#### Verify CRD ownership and version compatibility

Because the source operators and WAO declare the **same** CRDs (same name and API group), the CRDs must survive the uninstall and then be adopted by WAO. OLM normally leaves owned CRDs in place when a CSV is deleted, but verify this rather than assuming it. Check the three things below.

**1. Confirm a source CSV will not cascade-delete the shared CRD.** A CRD is cascade-deleted only if it carries an `ownerReference` back to the CSV (with a controller/`blockOwnerDeletion` link). For each shared CRD, the owner list should be empty:

```bash
oc get crd selfnoderemediations.self-node-remediation.medik8s.io \
  -o jsonpath='{.metadata.ownerReferences}{"\n"}'
```

Empty output means deleting the CSV leaves the CRD intact. If it lists an owner of kind `ClusterServiceVersion`, remove that `ownerReference` before deleting the CSV so garbage collection cannot take the CRD with it:

```bash
oc patch crd <crd-name> --type=json \
  -p '[{"op":"remove","path":"/metadata/ownerReferences"}]'
```

**2. Confirm the CRD is free for WAO to adopt.** OLM refuses to install a CSV that would own a CRD still owned by a conflicting CSV. After Step 4 removes the source CSVs, check that no CSV still claims the shared CRDs:

```bash
oc get csv -A -o json \
  | jq -r '.items[] | .metadata.namespace as $ns | .metadata.name as $csv
           | (.spec.customresourcedefinitions.owned // [])[]
           | "\($ns)/\($csv) owns \(.name)"' \
  | grep medik8s.io || echo "no CSV currently owns the shared CRDs — clear to adopt"
```

**3. Confirm WAO's CRD versions are compatible with your stored CRs.** The CRD update that adoption performs is rejected by the API server if the new CRD drops any version listed in the existing CRD's `status.storedVersions`, and your restore (Step 7) fails if the `apiVersion` in your backed-up CRs is no longer served. Compare all three:

```bash
# (a) Versions currently persisted in etcd — the new CRD must still serve every one of these
oc get crd selfnoderemediations.self-node-remediation.medik8s.io \
  -o jsonpath='{.status.storedVersions}{"\n"}'

# (b) The apiVersion your backed-up CRs use
grep -h '^apiVersion:' medik8s-backup/*.yaml | sort -u

# (c) After WAO installs, the versions its CRD actually serves
oc get crd selfnoderemediations.self-node-remediation.medik8s.io \
  -o jsonpath='{range .spec.versions[*]}{.name}{" served="}{.served}{" storage="}{.storage}{"\n"}{end}'
```

Every version from (a) and the `apiVersion` from (b) must appear in (c) with `served=true`. If the storage version changed, also check the CRD declares a conversion strategy (`oc get crd <name> -o jsonpath='{.spec.conversion.strategy}{"\n"}'`).

Finally, once WAO is installed (Step 5), validate your backed-up CRs against the live CRD schema with a server-side dry run before the real restore — this surfaces any dropped or changed field without persisting anything:

```bash
oc apply --dry-run=server -f medik8s-backup/nhc.yaml
```

### Step 5: Install the single WAO operator

Install WAO from OperatorHub.

1. In the console, go to **Operators → OperatorHub**.
2. Search for **Workload Availability Operator**.
3. Click **Install**.
4. On the install form, set **Installed Namespace** to `openshift-workload-availability` (create it if offered), keep the update channel and approval strategy you want, and click **Install**.
5. Wait until **Operators → Installed Operators** shows WAO with status **Succeeded**.

Confirm the WAO CSV reached `Succeeded` and the `WorkloadAvailabilityConfig` CRD is `Established` before continuing:

```bash
oc get csv -n openshift-workload-availability
oc wait --for=condition=Established \
  crd/workloadavailabilityconfigs.workloadavailability.medik8s.io --timeout=120s
```

### Step 6: Enable the components that were enabled before

**Every WAO component defaults to `enabled: false`** and must be turned on explicitly. Decide what to enable from your backup: enable the component for each source operator that was **installed**.

Create the `WorkloadAvailabilityConfig`, enabling the components you recorded:

```yaml
apiVersion: workloadavailability.medik8s.io/v1alpha1
kind: WorkloadAvailabilityConfig
metadata:
  name: cluster
spec:
  components:
    nodeHealthCheck:
      enabled: true
    selfNodeRemediation:
      enabled: true
    storageBasedRemediation:
      enabled: false
    fenceAgentsRemediation:
      enabled: false
    machineDeletionRemediation:
      enabled: false
    nodeMaintenance:
      enabled: true
```

```bash
oc apply -f workloadavailabilityconfig.yaml
```

### Step 7: Restore your configurations

Re-apply the backed-up component CR specs (templates and configs such as `NodeHealthCheck`, the `*Template`, and `*Config` CRs). Apply templates/configs **before** `NodeHealthCheck` so its references resolve. Note:

- **Skip transient instances.** Do not restore remediation/maintenance request CRs (`SelfNodeRemediation`, `FenceAgentsRemediation`, `MachineDeletionRemediation`, `StorageBasedRemediation`, `NodeMaintenance`) — they are transient and must not be recreated.

```bash
# Apply templates/configs first, then NodeHealthCheck, into the WAO namespace.
oc apply -n openshift-workload-availability -f medik8s-backup/<template-or-config>.yaml
oc apply -f medik8s-backup/nhc.yaml
```

Your backed-up `NodeHealthCheck` still carries the `wao-upgrade` pause entry from Step 2, so it comes back paused. Remove that entry from every `NodeHealthCheck`, then confirm each leaves the `Paused` phase:

```bash
oc patch nodehealthcheck <name> --type=json \
  -p '[{"op":"remove","path":"/spec/pauseRequests/<index-of-wao-upgrade>"}]'
```

### Step 8: Re-run the test to confirm

Run the same functional test from Step 1:

```bash
oc get workloadavailabilityconfig cluster -o yaml
oc get pods -n openshift-workload-availability
```

Confirm the WAO CSV is `Succeeded`, the `WorkloadAvailabilityConfig` shows the expected enabled set, each non-transient CR you backed up is present, and no source `Subscription`/CSV remains. Then trigger the same controlled remediation you used in Step 1 and confirm the node is remediated as before.

### Rollback

Keep your backup until you have verified WAO. Rollback is phase-aware: **before** WAO reconciles the restored CRs, you can deterministically remove WAO and reinstall the original operators with their CRs from the backup. **After** WAO has reconciled those CRs or created remediation resources, automatic rollback is no longer safe and needs manual review.

## Related Resources

- [Workload Availability Operator (WAO) repository](https://github.com/medik8s/workload-availability-operator)
- [medik8s must-gather](https://github.com/medik8s/must-gather)
- [medik8s documentation](https://www.medik8s.io/)
