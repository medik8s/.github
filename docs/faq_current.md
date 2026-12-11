## Table of Contents {#table-of-contents}

- [What is RHWA?](#what-is-rhwa)
- [Does RHWA have an upstream project?](#does-rhwa-have-an-upstream-project)
- [Choosing and Understanding the Operators](#choosing-and-understanding-the-operators)
    - [Key distinctions](#key-distinctions)
- [RHWA Operators and RHSB-2026-022 OLMv0 role aggregation privilege escalation](#rhwa-operators-and-rhsb-2026-022-olmv0-role-aggregation-privilege-escalation)

## What is RHWA? {#what-is-rhwa}

 It is not always practical to depend on administrator intervention to confirm the true status of the nodes and workloads in OpenShift. To facilitate such intervention, RHWA (Red Hat Workload Availability) provides multiple components for the automation of failure detection, fencing and remediation.

RHWA provides several operators to assist OpenShift Administrators with node failure detection, fencing and remediation.  The official documentation can be found in the following links:

[Latest Documentation](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/latest)

[Latest User Guide](https://docs.redhat.com/en/documentation/workload_availability_for_red_hat_openshift/latest/html/remediation_fencing_and_maintenance/index)


## Does RHWA have an upstream project? {#does-rhwa-have-an-upstream-project}

Yes! [Medik8s.io](http://Medik8s.io) is the official upstream project for RHWA


## Choosing and Understanding the Operators {#choosing-and-understanding-the-operators}

Which remediation operator should I use?
The right operator depends on your infrastructure and recovery requirements:


| Environment | Recommended Operator(s) | How It Works |
|--------------|------------------------|------------------|
|Bare metal | FAR (Fence Agents Remediation) | Communicates with the BMC (iDRAC, iLO, Redfish, IPMI) to power-cycle or isolate the node. Provides immediate feedback upon successful fencing, enabling fast workload rescheduling.|
|Cloud (AWS, Azure, GCP)|MDR (Machine Deletion Remediation)|Deletes the Machine object, triggering the cloud provider to automatically provision a replacement node. Also supports cloud-specific fence agents via FAR (e.g., fence_aws, fence_azure_arm, fence_gce).|
|Virtualized (KubeVirt, VMware) | MDR or FAR | MDR can delete/recreate VM-backed machines. FAR supports fence_kubevirt and fence_vmware_rest for VM power management.|
|Any environment (simple reboot) | SNR (Self Node Remediation) | Uses a kernel watchdog timer to reboot unhealthy nodes. Also operates independently — each node's SNR agent monitors connectivity to the API server and peers, and can trigger a self-reboot without NHC involvement. |
|Shared-storage environments (no IPMI/iDRAC) | SBR (Storage-Based Remediation) | Designed for environments without out-of-band management (no IPMI, iDRAC, or BMC access) but with shared storage (CephFS, NFS, AWS EFS, or other RWX-capable backends). Uses shared storage as a fencing medium — agents write heartbeat and fence files to a shared mount path to coordinate node isolation and prevent split-brain scenarios. Employs a dual watchdog system (shared storage watchdog + local kernel watchdog) for robust failure detection. The fenced node reboots and returns (same node, not replaced). |

### Key distinctions {#key-distinctions}

- **FAR** is generally faster than SNR because it gets immediate confirmation from the BMC that fencing succeeded, allowing NHC to reschedule workloads immediately.

- **SNR** must wait for safeTimeToAssumeNodeRebootedSeconds to elapse before declaring a node fenced, since it has no out-of-band confirmation. However, SNR has a unique dual-trigger model — it responds to NHC CRs and can self-remediate by independently detecting peer failures (no NHC required).

- **MDR** is the most thorough — it replaces the entire node — but also the slowest (new machine provisioning can take minutes).

- **SBR** fills the gap where neither out-of-band management (FAR) nor self-reboot (SNR) is sufficient on its own. It is purpose-built for **stateful workloads with shared storage** (Ceph, SANs, OpenShift Virtualization) where storage-level fencing is required to ensure data consistency and prevent split-brain. Unlike SNR, SBR does not self-remediate — its remediation is triggered by NHC CRs or standalone invocation, making it more centrally controlled. SBR currently requires **RWX Filesystem volumes** (not block); the API is at v1alpha1 maturity.
All remediators handle both **fencing** (node isolation) and **workload rescheduling**; these are not split responsibilities.

**Tip**: NHC supports **escalation workflows** — you can chain multiple remediators (e.g., try SNR first, then escalate to MDR if the node doesn't recover within the timeout). This lets you start fast and escalate to more decisive action if needed.


## RHWA Operators and RHSB-2026-022 OLMv0 role aggregation privilege escalation {#rhwa-operators-and-rhsb-2026-022-olmv0-role-aggregation-privilege-escalation}

- [SNR Mitigation](https://dxp-kbase-prod.apps.ext-waf.spoke.prod.us-west-2.aws.paas.redhat.com/solutions/7151060)
- [FAR Mitigation](https://dxp-kbase-prod.apps.ext-waf.spoke.prod.us-west-2.aws.paas.redhat.com/solutions/7151091)
- [MDR Mitigation](https://dxp-kbase-prod.apps.ext-waf.spoke.prod.us-west-2.aws.paas.redhat.com/solutions/7151092)
- [SBR Mitigation](https://dxp-kbase-prod.apps.ext-waf.spoke.prod.us-west-2.aws.paas.redhat.com/solutions/7151093)

