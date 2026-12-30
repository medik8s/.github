// @ts-check

/**
 * Discover Prow jobs from openshift/release and update the medik8s/.github wiki.
 *
 * Usage:
 *   node scripts/wiki-ci-status.cjs --release-dir DIR --wiki-dir DIR [--dry-run]
 */

const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");

/** @typedef {'periodic' | 'presubmit'} JobType */
/** @typedef {'daily' | 'weekly' | 'other'} ScheduleClass */

/**
 * @typedef {Object} DiscoveredJob
 * @property {string} name
 * @property {JobType} type
 * @property {string} org
 * @property {string} repo
 * @property {string} component
 * @property {string} variant
 * @property {string} [branch]
 * @property {string} [target]
 * @property {string} [cron]
 * @property {ScheduleClass} [scheduleClass]
 * @property {boolean} [optional]
 * @property {boolean} [alwaysRun]
 * @property {string} sourceFile
 */

const DAILY_START = "<!-- AUTO-GENERATED:DAILY-START -->";
const DAILY_END = "<!-- AUTO-GENERATED:DAILY-END -->";
const HISTORY_BASE =
  "https://prow.ci.openshift.org/job-history/gs/test-platform-results-public/logs";
const BADGE_BASE = "https://prow.ci.openshift.org/badge.svg?jobs=";
const VARIANT_LABEL = "ci-operator.openshift.io/variant";

/** prowgen-generated build presubmits: `*-images`, `*-ci-bundle-*`, `*-ci-index`. */
const BUILD_JOB_PATTERN = /-images$|-ci-bundle-|-ci-index$/;

/** @type {Record<string, string>} */
const COMPONENT_TITLES = {
  "fence-agents-remediation": "FAR — Fence Agents Remediation",
  "machine-deletion-remediation": "MDR — Machine Deletion Remediation",
  "node-healthcheck-operator": "NHC — Node Health Check",
  "node-maintenance-operator": "NMO — Node Maintenance Operator",
  "self-node-remediation": "SNR — Self Node Remediation",
  "storage-based-remediation": "SBR — Storage Based Remediation",
  "workload-availability-operator": "WAO — Workload Availability Operator",
  "customized-user-remediation": "CUR — Customized User Remediation",
  "must-gather": "Must Gather",
  common: "Common",
  "rhwa-system-tests": "RHWA System Tests",
};

/** Operator repos whose PR jobs go under "PRs by operator". */
const OPERATOR_COMPONENTS = new Set([
  "fence-agents-remediation",
  "machine-deletion-remediation",
  "node-healthcheck-operator",
  "node-maintenance-operator",
  "self-node-remediation",
  "storage-based-remediation",
  "workload-availability-operator",
  "customized-user-remediation",
]);

/** Shared / multi-operator repos whose PR jobs go under "PRs (general)". */
const GENERAL_PR_COMPONENTS = new Set([
  "rhwa-system-tests",
  "common",
  "must-gather",
]);

/** @typedef {'pr-general' | 'pr-operator' | 'periodics' | 'other'} AllJobsCategory */

/**
 * Classify a standard 5-field cron as daily, weekly, or other.
 * @param {string} cron
 * @returns {ScheduleClass}
 */
function classifyCron(cron) {
  const fields = String(cron).trim().split(/\s+/);
  if (fields.length < 5) {
    return "other";
  }

  const dayOfMonth = fields[2];
  const dayOfWeek = fields[4];
  const dowIsWildcard = dayOfWeek === "*";
  const domIsWildcard = dayOfMonth === "*";

  if (domIsWildcard && dowIsWildcard) {
    return "daily";
  }

  if (domIsWildcard && !dowIsWildcard) {
    return "weekly";
  }

  return "other";
}

/**
 * @param {string} releaseDir
 * @returns {string[]}
 */
function discoverJobFiles(releaseDir) {
  /** @type {string[]} */
  const files = [];
  const jobsRoot = path.join(releaseDir, "ci-operator", "jobs");

  const rhwaDir = path.join(jobsRoot, "openshift", "rhwa-system-tests");
  if (fs.existsSync(rhwaDir)) {
    for (const name of fs.readdirSync(rhwaDir)) {
      if (
        name.endsWith("-periodics.yaml") ||
        name.endsWith("-presubmits.yaml")
      ) {
        files.push(path.join(rhwaDir, name));
      }
    }
  }

  const medik8sRoot = path.join(jobsRoot, "medik8s");
  if (!fs.existsSync(medik8sRoot)) {
    return files.sort();
  }

  for (const component of fs.readdirSync(medik8sRoot, {
    withFileTypes: true,
  })) {
    if (!component.isDirectory()) {
      continue;
    }

    const componentDir = path.join(medik8sRoot, component.name);
    const yamlNames = fs
      .readdirSync(componentDir)
      .filter(
        (name) =>
          name.endsWith("-periodics.yaml") || name.endsWith("-presubmits.yaml"),
      );

    for (const name of yamlNames) {
      files.push(path.join(componentDir, name));
    }
  }

  return files.sort();
}

/**
 * @param {unknown} value
 * @returns {Record<string, string>}
 */
function asStringMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, raw] of Object.entries(value)) {
    if (raw === undefined || raw === null) {
      continue;
    }

    out[key] = String(raw);
  }

  return out;
}

/**
 * @param {any} job
 * @returns {string}
 */
function extractTarget(job) {
  const containers = job?.spec?.containers;
  if (!Array.isArray(containers)) {
    return "";
  }

  for (const container of containers) {
    const args = container?.args;
    if (!Array.isArray(args)) {
      continue;
    }

    for (const arg of args) {
      if (typeof arg === "string" && arg.startsWith("--target=")) {
        return arg.slice("--target=".length);
      }
    }
  }

  return "";
}

/**
 * @param {string} sourceFile
 * @returns {{org: string, repo: string, component: string}}
 */
function identityFromPath(sourceFile) {
  const parts = sourceFile.split(path.sep);
  const jobsIdx = parts.lastIndexOf("jobs");
  if (jobsIdx < 0 || parts.length < jobsIdx + 3) {
    return { org: "unknown", repo: "unknown", component: "unknown" };
  }

  const org = parts[jobsIdx + 1];
  const repo = parts[jobsIdx + 2];

  return { org, repo, component: repo };
}

/**
 * @param {string} filePath
 * @returns {DiscoveredJob[]}
 */
function parseJobFile(filePath) {
  const doc = yaml.load(fs.readFileSync(filePath, "utf8"));
  if (!doc || typeof doc !== "object") {
    return [];
  }

  const { org, repo, component } = identityFromPath(filePath);
  /** @type {DiscoveredJob[]} */
  const jobs = [];

  if (Array.isArray(/** @type {any} */ (doc).periodics)) {
    for (const periodic of /** @type {any} */ (doc).periodics) {
      if (!periodic?.name) {
        continue;
      }

      const labels = asStringMap(periodic.labels);
      const cron = periodic.cron ? String(periodic.cron) : "";
      const scheduleClass = cron ? classifyCron(cron) : "other";
      const branch =
        Array.isArray(periodic.extra_refs) && periodic.extra_refs[0]?.base_ref
          ? String(periodic.extra_refs[0].base_ref)
          : undefined;

      if (scheduleClass === "other" && cron) {
        console.warn(
          `warning: periodic ${periodic.name} cron "${cron}" is neither daily nor weekly`,
        );
      }

      jobs.push({
        name: String(periodic.name),
        type: "periodic",
        org,
        repo,
        component,
        variant: labels[VARIANT_LABEL] || "",
        branch,
        target: extractTarget(periodic) || undefined,
        cron,
        scheduleClass,
        sourceFile: filePath,
      });
    }
  }

  const presubmits = /** @type {any} */ (doc).presubmits;
  if (presubmits && typeof presubmits === "object") {
    for (const [repoKey, entries] of Object.entries(presubmits)) {
      if (!Array.isArray(entries)) {
        continue;
      }

      const [entryOrg, entryRepo] = String(repoKey).split("/");
      for (const presubmit of entries) {
        if (!presubmit?.name) {
          continue;
        }

        const labels = asStringMap(presubmit.labels);
        jobs.push({
          name: String(presubmit.name),
          type: "presubmit",
          org: entryOrg || org,
          repo: entryRepo || repo,
          component: entryRepo || component,
          variant: labels[VARIANT_LABEL] || "",
          target: extractTarget(presubmit) || undefined,
          optional: Boolean(presubmit.optional),
          alwaysRun: Boolean(presubmit.always_run),
          sourceFile: filePath,
        });
      }
    }
  }

  return jobs;
}

/**
 * @param {string} releaseDir
 * @returns {DiscoveredJob[]}
 */
function loadAllJobs(releaseDir) {
  /** @type {DiscoveredJob[]} */
  const jobs = [];
  for (const file of discoverJobFiles(releaseDir)) {
    jobs.push(...parseJobFile(file));
  }

  jobs.sort((a, b) => {
    const left = `${a.org}/${a.repo}\0${a.variant}\0${a.name}`;
    const right = `${b.org}/${b.repo}\0${b.variant}\0${b.name}`;

    return left.localeCompare(right);
  });

  return jobs;
}

/**
 * Build/image jobs prowgen derives from the `images:`/bundle sections of the
 * ci-operator configs. They are real Prow jobs, but they are not tests, so
 * the All-Jobs page omits them.
 * @param {DiscoveredJob} job
 * @returns {boolean}
 */
function isBuildJob(job) {
  return job.type === "presubmit" && BUILD_JOB_PATTERN.test(job.name);
}

/**
 * @param {DiscoveredJob} job
 * @returns {string}
 */
function jobHistoryUrl(job) {
  return `${HISTORY_BASE}/${job.name}`;
}

/**
 * @param {DiscoveredJob} job
 * @returns {string}
 */
function jobBadgeUrl(job) {
  return `${BADGE_BASE}${encodeURIComponent(job.name)}`;
}

/**
 * Prow status badge linked to job history (matches the current wiki style).
 * @param {DiscoveredJob} job
 * @returns {string}
 */
function jobStatusBadge(job) {
  const label = displayLabel(job);

  return `[![${label}](${jobBadgeUrl(job)})](${jobHistoryUrl(job)})`;
}

/**
 * @param {DiscoveredJob} job
 * @returns {string}
 */
function displayLabel(job) {
  if (job.target) {
    return job.target;
  }

  return job.name;
}

/**
 * @param {DiscoveredJob} job
 * @returns {string}
 */
function componentTitle(job) {
  return COMPONENT_TITLES[job.component] || job.component;
}

/** @typedef {'operators' | 'wao' | 'interop'} JobBucket */

/**
 * Extract the version prefix from a ci-operator variant (e.g. `5.0-upstream` → `5.0`).
 * @param {string} variant
 * @returns {string}
 */
function versionFromVariant(variant) {
  const match = String(variant || "").match(/^(\d+\.\d+)/);
  if (match) {
    return match[1];
  }

  return variant ? String(variant) : "(no version)";
}

/**
 * Short variant label under a version heading (`5.0-upstream` under `5.0` → `upstream`).
 * @param {string} version
 * @param {string} variant
 * @returns {string}
 */
function variantDisplayName(version, variant) {
  if (!variant || variant === "(no variant)") {
    return "default";
  }

  if (variant === version) {
    return "default";
  }

  const prefix = `${version}-`;
  if (variant.startsWith(prefix)) {
    return variant.slice(prefix.length);
  }

  return variant;
}

/**
 * Compare version strings like `5.0`, `4.22` (newest first).
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function compareVersionsDesc(left, right) {
  const leftParts = left.split(".").map((part) => Number(part));
  const rightParts = right.split(".").map((part) => Number(part));
  if (
    leftParts.length >= 2 &&
    rightParts.length >= 2 &&
    leftParts.every((part) => Number.isFinite(part)) &&
    rightParts.every((part) => Number.isFinite(part))
  ) {
    if (leftParts[0] !== rightParts[0]) {
      return rightParts[0] - leftParts[0];
    }

    return rightParts[1] - leftParts[1];
  }

  return left.localeCompare(right);
}

/**
 * Split WAO and interop jobs out of the default operators table.
 * @param {{name: string, component: string, target?: string}} job
 * @returns {JobBucket}
 */
function jobBucket(job) {
  if (job.component === "workload-availability-operator") {
    return "wao";
  }

  const haystack = `${job.name} ${job.target || ""}`;
  if (/\binterop\b/i.test(haystack)) {
    return "interop";
  }

  if (/\bwao\b/i.test(haystack)) {
    return "wao";
  }

  return "operators";
}

/**
 * Map a target/name fragment to a friendly operator title.
 * @param {string} text
 * @returns {string | null}
 */
function operatorTitleFromText(text) {
  /** @type {[RegExp, string][]} */
  const patterns = [
    [/\bfar\b/i, COMPONENT_TITLES["fence-agents-remediation"]],
    [/\bmdr\b/i, COMPONENT_TITLES["machine-deletion-remediation"]],
    [/\bnhc\b/i, COMPONENT_TITLES["node-healthcheck-operator"]],
    [/\bnmo\b/i, COMPONENT_TITLES["node-maintenance-operator"]],
    [/\bsnr\b/i, COMPONENT_TITLES["self-node-remediation"]],
    [/\bsbr\b/i, COMPONENT_TITLES["storage-based-remediation"]],
    [/\bcur\b/i, COMPONENT_TITLES["customized-user-remediation"]],
  ];

  for (const [pattern, title] of patterns) {
    if (pattern.test(text)) {
      return title;
    }
  }

  return null;
}

/**
 * Operator label for a table row.
 * @param {DiscoveredJob} job
 * @returns {string}
 */
function rowTitle(job) {
  const target = job.target || "";

  if (job.component === "rhwa-system-tests") {
    if (/\bsbr\b/i.test(target) && /\bodf\b/i.test(target)) {
      return "SBR — Storage Based Remediation + ODF";
    }

    return (
      operatorTitleFromText(target) || COMPONENT_TITLES["rhwa-system-tests"]
    );
  }

  if (job.component === "workload-availability-operator") {
    /** @type {Record<string, string>} */
    const waoOperands = {
      far: "FAR — Fence Agent Remediation Operand",
      mdr: "MDR — Machine Deletion Operand",
      nhc: "NHC — Node HealthCheck Operand",
      nmo: "NMO — Node Maintenance Operand",
      snr: "SNR — Self Node Remediation Operand",
      sbr: "SBR — Storage Based Remediation Operand",
    };

    for (const [key, title] of Object.entries(waoOperands)) {
      if (new RegExp(`\\b${key}\\b`, "i").test(target)) {
        return title;
      }
    }

    return COMPONENT_TITLES["workload-availability-operator"];
  }

  return componentTitle(job);
}

/**
 * @param {DiscoveredJob[]} jobs
 */
function sortJobs(jobs) {
  jobs.sort((left, right) => {
    const byOperator = rowTitle(left).localeCompare(rowTitle(right));
    if (byOperator !== 0) {
      return byOperator;
    }

    return left.name.localeCompare(right.name);
  });
}

/**
 * Group jobs as version → variant → jobs.
 * @param {DiscoveredJob[]} jobs
 * @param {(job: DiscoveredJob) => boolean} [predicate]
 * @returns {Map<string, Map<string, DiscoveredJob[]>>}
 */
function groupByVersionVariant(jobs, predicate = () => true) {
  /** @type {Map<string, Map<string, DiscoveredJob[]>>} */
  const grouped = new Map();

  for (const job of jobs) {
    if (!predicate(job)) {
      continue;
    }

    const variantKey = job.variant || "(no variant)";
    const versionKey = versionFromVariant(variantKey);
    if (!grouped.has(versionKey)) {
      grouped.set(versionKey, new Map());
    }

    const variants = /** @type {Map<string, DiscoveredJob[]>} */ (
      grouped.get(versionKey)
    );
    if (!variants.has(variantKey)) {
      variants.set(variantKey, []);
    }

    /** @type {DiscoveredJob[]} */ (variants.get(variantKey)).push(job);
  }

  /** @type {Map<string, Map<string, DiscoveredJob[]>>} */
  const ordered = new Map();
  const versions = [...grouped.keys()].sort(compareVersionsDesc);
  for (const version of versions) {
    const variants = /** @type {Map<string, DiscoveredJob[]>} */ (
      grouped.get(version)
    );
    /** @type {Map<string, DiscoveredJob[]>} */
    const orderedVariants = new Map();
    for (const variant of [...variants.keys()].sort()) {
      const variantJobs = /** @type {DiscoveredJob[]} */ (
        variants.get(variant)
      );
      sortJobs(variantJobs);
      orderedVariants.set(variant, variantJobs);
    }

    ordered.set(version, orderedVariants);
  }

  return ordered;
}

/**
 * @param {DiscoveredJob[]} jobs
 * @returns {{operators: DiscoveredJob[], wao: DiscoveredJob[], interop: DiscoveredJob[]}}
 */
function splitBuckets(jobs) {
  /** @type {{operators: DiscoveredJob[], wao: DiscoveredJob[], interop: DiscoveredJob[]}} */
  const buckets = { operators: [], wao: [], interop: [] };
  for (const job of jobs) {
    buckets[jobBucket(job)].push(job);
  }

  sortJobs(buckets.operators);
  sortJobs(buckets.wao);
  sortJobs(buckets.interop);

  return buckets;
}

/**
 * @param {DiscoveredJob[]} jobs
 * @param {{includeCron?: boolean, linkStatus?: boolean, detailed?: boolean}} options
 * @returns {string[]}
 */
function renderJobTable(jobs, options) {
  if (jobs.length === 0) {
    return [];
  }

  const includeCron = Boolean(options.includeCron);
  const linkStatus = options.linkStatus !== false;
  const detailed = Boolean(options.detailed);
  /** @type {string[]} */
  const lines = [];

  if (detailed) {
    if (includeCron) {
      lines.push("| Operator | Name | Type | Cron | Optional | Always run |");
      lines.push("| --- | --- | --- | --- | --- | --- |");
      for (const job of jobs) {
        const cron = job.type === "periodic" ? job.cron || "" : "";
        const optional =
          job.type === "presubmit" ? String(Boolean(job.optional)) : "";
        const alwaysRun =
          job.type === "presubmit" ? String(Boolean(job.alwaysRun)) : "";
        lines.push(
          `| ${rowTitle(job)} | \`${job.name}\` | ${job.type} | \`${cron}\` | ${optional} | ${alwaysRun} |`,
        );
      }
    } else {
      lines.push("| Operator | Name | Type | Optional | Always run |");
      lines.push("| --- | --- | --- | --- | --- |");
      for (const job of jobs) {
        const optional =
          job.type === "presubmit" ? String(Boolean(job.optional)) : "";
        const alwaysRun =
          job.type === "presubmit" ? String(Boolean(job.alwaysRun)) : "";
        lines.push(
          `| ${rowTitle(job)} | \`${job.name}\` | ${job.type} | ${optional} | ${alwaysRun} |`,
        );
      }
    }
  } else if (includeCron) {
    lines.push("| Operator | Cron | Status |");
    lines.push("| --- | --- | --- |");
    for (const job of jobs) {
      const status = linkStatus ? jobStatusBadge(job) : displayLabel(job);
      lines.push(`| ${rowTitle(job)} | \`${job.cron || ""}\` | ${status} |`);
    }
  } else {
    lines.push("| Operator | Status |");
    lines.push("| --- | --- |");
    for (const job of jobs) {
      const status = linkStatus ? jobStatusBadge(job) : displayLabel(job);
      lines.push(`| ${rowTitle(job)} | ${status} |`);
    }
  }

  return lines;
}

/**
 * @param {number} level
 * @param {string} text
 * @returns {string}
 */
function markdownHeading(level, text) {
  const safeLevel = Math.min(Math.max(level, 1), 6);

  return `${"#".repeat(safeLevel)} ${text}`;
}

/**
 * Render version → variant → Operators / WAO / Interop tables.
 * @param {Map<string, Map<string, DiscoveredJob[]>>} grouped
 * @param {{includeCron?: boolean, linkStatus?: boolean, detailed?: boolean, headingLevel?: number}} [options]
 * @returns {string}
 */
function renderGroupedTables(grouped, options = {}) {
  const headingLevel =
    typeof options.headingLevel === "number" ? options.headingLevel : 2;
  /** @type {string[]} */
  const parts = [];

  for (const [version, variants] of grouped) {
    parts.push(markdownHeading(headingLevel, `Version ${version}`));
    parts.push("");

    for (const [variant, jobs] of variants) {
      const label = variantDisplayName(version, variant);
      parts.push(markdownHeading(headingLevel + 1, label));
      parts.push("");
      parts.push(`\`${variant}\``);
      parts.push("");

      const buckets = splitBuckets(jobs);
      /** @type {[string, DiscoveredJob[]][]} */
      const sections = [
        ["Operators", buckets.operators],
        ["WAO", buckets.wao],
        ["Interop", buckets.interop],
      ];

      for (const [title, sectionJobs] of sections) {
        if (sectionJobs.length === 0) {
          continue;
        }

        parts.push(markdownHeading(headingLevel + 2, title));
        parts.push("");
        parts.push(...renderJobTable(sectionJobs, options));
        parts.push("");
      }
    }
  }

  return parts.join("\n").trim() + "\n";
}

/**
 * @param {DiscoveredJob} job
 * @returns {AllJobsCategory}
 */
function allJobsCategory(job) {
  if (job.type === "periodic") {
    return "periodics";
  }

  if (job.type === "presubmit") {
    if (OPERATOR_COMPONENTS.has(job.component)) {
      return "pr-operator";
    }

    if (GENERAL_PR_COMPONENTS.has(job.component)) {
      return "pr-general";
    }
  }

  return "other";
}

/**
 * Candidate jobs (e.g. `*-candidate-daily-*`) are tracked on a dedicated page.
 * @param {DiscoveredJob} job
 * @returns {boolean}
 */
function isCandidateJob(job) {
  const haystack = `${job.name} ${job.target || ""}`;

  return /\bcandidate\b/i.test(haystack);
}

/**
 * Home only lists explicit *-daily-* periodics (not every job with a daily cron),
 * excluding candidate jobs.
 * @param {DiscoveredJob} job
 * @returns {boolean}
 */
function isHomeDailyJob(job) {
  if (job.type !== "periodic" || job.scheduleClass !== "daily") {
    return false;
  }

  if (isCandidateJob(job)) {
    return false;
  }

  const haystack = `${job.name} ${job.target || ""}`;

  return /\bdaily\b/i.test(haystack);
}

/**
 * @param {DiscoveredJob} job
 * @returns {boolean}
 */
function isWeeklyJob(job) {
  return (
    job.type === "periodic" &&
    job.scheduleClass === "weekly" &&
    !isCandidateJob(job)
  );
}

/**
 * Candidate periodics (daily or otherwise) for the Candidates wiki page.
 * @param {DiscoveredJob} job
 * @returns {boolean}
 */
function isCandidatesPageJob(job) {
  return job.type === "periodic" && isCandidateJob(job);
}

/**
 * @param {DiscoveredJob[]} jobs
 * @returns {string}
 */
function renderDailySection(jobs) {
  const grouped = groupByVersionVariant(jobs, isHomeDailyJob);
  /** @type {string[]} */
  const parts = [
    "# Current CI Status",
    "",
    "Only explicit `*-daily-*` periodics from `openshift/release` (excluding `*-candidate-*`), grouped by **version → variant**. Default table is Operators; WAO and Interop are always separate. Updated automatically.",
    "",
  ];

  if (grouped.size === 0) {
    parts.push("_No daily periodics found._");
    parts.push("");
  } else {
    parts.push(renderGroupedTables(grouped, { linkStatus: true }).trimEnd());
    parts.push("");
  }

  return parts.join("\n");
}

/**
 * @param {DiscoveredJob[]} jobs
 * @returns {string}
 */
function renderWeeklyPage(jobs) {
  const grouped = groupByVersionVariant(jobs, isWeeklyJob);
  /** @type {string[]} */
  const parts = [
    "<!-- AUTO-GENERATED: Do not edit; overwritten by the wiki-ci-status workflow. -->",
    "# Weekly CI Status",
    "",
    "Weekly periodics from `openshift/release` (excluding `*-candidate-*`), grouped by **version → variant**. Default table is Operators; WAO and Interop are always separate. Updated automatically.",
    "",
  ];

  if (grouped.size === 0) {
    parts.push("_No weekly periodics found._");
    parts.push("");
  } else {
    parts.push(
      renderGroupedTables(grouped, {
        includeCron: true,
        linkStatus: true,
      }).trimEnd(),
    );
    parts.push("");
  }

  return parts.join("\n");
}

/**
 * @param {DiscoveredJob[]} jobs
 * @returns {string}
 */
function renderCandidatesPage(jobs) {
  const grouped = groupByVersionVariant(jobs, isCandidatesPageJob);
  /** @type {string[]} */
  const parts = [
    "<!-- AUTO-GENERATED: Do not edit; overwritten by the wiki-ci-status workflow. -->",
    "# Candidates",
    "",
    "Periodics with `candidate` in the name/target (for example `*-candidate-daily-*`). Tracked separately from Home/Weekly for candidate-lane analysis. Grouped by **version → variant**. Updated automatically.",
    "",
  ];

  if (grouped.size === 0) {
    parts.push("_No candidate periodics found._");
    parts.push("");
  } else {
    parts.push(
      renderGroupedTables(grouped, {
        includeCron: true,
        linkStatus: true,
      }).trimEnd(),
    );
    parts.push("");
  }

  return parts.join("\n");
}

/**
 * @param {DiscoveredJob[]} jobs
 * @returns {Map<string, DiscoveredJob[]>}
 */
function groupPresubmitsByOperator(jobs) {
  /** @type {Map<string, DiscoveredJob[]>} */
  const grouped = new Map();
  for (const job of jobs) {
    const key = job.component;
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }

    /** @type {DiscoveredJob[]} */ (grouped.get(key)).push(job);
  }

  /** @type {Map<string, DiscoveredJob[]>} */
  const ordered = new Map();
  const components = [...grouped.keys()].sort((left, right) => {
    const leftTitle = COMPONENT_TITLES[left] || left;
    const rightTitle = COMPONENT_TITLES[right] || right;

    return leftTitle.localeCompare(rightTitle);
  });

  for (const component of components) {
    const componentJobs = /** @type {DiscoveredJob[]} */ (
      grouped.get(component)
    );
    sortJobs(componentJobs);
    ordered.set(component, componentJobs);
  }

  return ordered;
}

/**
 * @param {DiscoveredJob[]} jobs
 * @returns {string}
 */
function renderAllJobsPage(jobs) {
  /** @type {Record<AllJobsCategory, DiscoveredJob[]>} */
  const categories = {
    "pr-general": [],
    "pr-operator": [],
    periodics: [],
    other: [],
  };

  for (const job of jobs) {
    if (isBuildJob(job)) {
      continue;
    }

    categories[allJobsCategory(job)].push(job);
  }

  const tableOptions = {
    includeCron: true,
    linkStatus: false,
    detailed: true,
    headingLevel: 3,
  };

  /** @type {string[]} */
  const parts = [
    "<!-- AUTO-GENERATED: Do not edit; overwritten by the wiki-ci-status workflow. -->",
    "# All Jobs",
    "",
    "Every periodic and presubmit for `openshift/rhwa-system-tests` and `medik8s/*` job folders in `openshift/release`, excluding prowgen build jobs (`*-images`, `*-ci-bundle-*`, `*-ci-index`). No badges.",
    "",
    "1. [PRs (general)](#prs-general)",
    "2. [PRs (by operator)](#prs-by-operator)",
    "3. [Periodics](#periodics)",
    "4. [Other](#other)",
    "",
  ];

  parts.push("## PRs (general)");
  parts.push("");
  parts.push(
    "Presubmits for shared repos (`openshift/rhwa-system-tests`, `medik8s/common`, `medik8s/must-gather`).",
  );
  parts.push("");
  if (categories["pr-general"].length === 0) {
    parts.push("_None._");
    parts.push("");
  } else {
    parts.push(
      renderGroupedTables(
        groupByVersionVariant(categories["pr-general"]),
        tableOptions,
      ).trimEnd(),
    );
    parts.push("");
  }

  parts.push("## PRs (by operator)");
  parts.push("");
  parts.push("Presubmits defined under each operator repository.");
  parts.push("");
  if (categories["pr-operator"].length === 0) {
    parts.push("_None._");
    parts.push("");
  } else {
    for (const [component, componentJobs] of groupPresubmitsByOperator(
      categories["pr-operator"],
    )) {
      parts.push(`### ${COMPONENT_TITLES[component] || component}`);
      parts.push("");
      parts.push(`\`${componentJobs[0].org}/${componentJobs[0].repo}\``);
      parts.push("");
      parts.push(
        renderGroupedTables(groupByVersionVariant(componentJobs), {
          ...tableOptions,
          headingLevel: 4,
        }).trimEnd(),
      );
      parts.push("");
    }
  }

  parts.push("## Periodics");
  parts.push("");
  if (categories.periodics.length === 0) {
    parts.push("_None._");
    parts.push("");
  } else {
    parts.push(
      renderGroupedTables(
        groupByVersionVariant(categories.periodics),
        tableOptions,
      ).trimEnd(),
    );
    parts.push("");
  }

  parts.push("## Other");
  parts.push("");
  if (categories.other.length === 0) {
    parts.push("_None._");
    parts.push("");
  } else {
    parts.push(
      renderGroupedTables(
        groupByVersionVariant(categories.other),
        tableOptions,
      ).trimEnd(),
    );
    parts.push("");
  }

  return parts.join("\n");
}

/** Operators with e2e coverage rows on the E2E Coverage page. */
const E2E_OPERATOR_ABBR = /** @type {Record<string, string>} */ ({
  "node-healthcheck-operator": "NHC",
  "fence-agents-remediation": "FAR",
  "self-node-remediation": "SNR",
  "node-maintenance-operator": "NMO",
  "machine-deletion-remediation": "MDR",
  "storage-based-remediation": "SBR",
  "workload-availability-operator": "WAO",
  "customized-user-remediation": "CUR",
});

/** Operator column order on the E2E Coverage page. */
const E2E_OPERATOR_ORDER = [
  "node-healthcheck-operator",
  "fence-agents-remediation",
  "self-node-remediation",
  "node-maintenance-operator",
  "machine-deletion-remediation",
  "storage-based-remediation",
  "workload-availability-operator",
  "customized-user-remediation",
];

/**
 * Operators expected to cover six branches under CI: `main`, the two newest
 * `medik8s-*` branches, and the three newest `release-*` branches. SBR, WAO,
 * and CUR are exempt (shorter release history; tracked as-is).
 */
const E2E_CORE_OPERATORS = new Set([
  "node-healthcheck-operator",
  "fence-agents-remediation",
  "self-node-remediation",
  "node-maintenance-operator",
  "machine-deletion-remediation",
]);

/** Lane order used when listing lanes inside cadence cells. */
const E2E_LANE_ORDER = ["C", "K", "D", "U"];

/** Matrix labels for the rhwa-system-tests lanes. */
const E2E_LANE_LABELS = /** @type {Record<string, string>} */ ({
  K: "konflux",
  D: "disconnected",
  U: "upstream",
});

/** Human labels for rhwa-system-tests platform variants. */
const RHWA_PLATFORM_LABELS = /** @type {Record<string, string>} */ ({
  K: "konflux",
  D: "disconnected",
  U: "upstream",
  upgrade: "upgrade",
  other: "default (TLS checks)",
});

/** Matrix-row order for the lane labels. */
const RHWA_PLATFORM_LABEL_ORDER = /** @type {Record<string, number>} */ ({
  connected: 0,
  konflux: 1,
  disconnected: 2,
  upstream: 3,
  upgrade: 4,
  s390x: 5,
  "s390x-fresh-install": 6,
  "default (TLS checks)": 7,
  "konflux-disconnected": 9,
  "upstream-quay": 10,
});

/**
 * @typedef {Object} E2eLaneCadence
 * @property {boolean} daily
 * @property {boolean} weekly
 * @property {boolean} pr
 */

/**
 * @typedef {Object} E2eBranchCoverage
 * @property {Set<string>} versions
 * @property {Map<string, Map<string, E2eLaneCadence>>} laneCadenceByVersion
 */

/**
 * Repo branch data collected from GitHub: the branch list, plus the branches
 * that also run e2e on Kind via GitHub Actions. The plain array shape is
 * accepted for backwards compatibility.
 * @typedef {string[] | {branches: string[], kindE2e?: string[]}} E2eRepoBranchData
 */

/**
 * @typedef {Object} E2eMatrixEntry
 * @property {boolean} daily
 * @property {boolean} weekly
 * @property {boolean} pr
 * @property {Set<string>} operators
 * @property {boolean} planned
 */

/**
 * E2e/system-test jobs (including WAO operand installs and TLS checks).
 * @param {DiscoveredJob} job
 * @returns {boolean}
 */
function isE2eJob(job) {
  const haystack = `${job.target || ""} ${job.name}`;

  return (
    /e2e/.test(haystack) || /install-wao/.test(haystack) || /tls/.test(haystack)
  );
}

/**
 * Extract the branch segment from a job name such as
 * `pull-ci-medik8s-node-healthcheck-operator-medik8s-5.8-5.0-e2e-system-tests-nhc-daily-aws`.
 * @param {DiscoveredJob} job
 * @returns {string}
 */
function branchFromJobName(job) {
  const prefix = `-${job.org}-${job.repo}-`;
  const idx = job.name.indexOf(prefix);
  let rest = idx >= 0 ? job.name.slice(idx + prefix.length) : job.name;
  const target = job.target || "";

  if (target && rest.endsWith(`-${target}`)) {
    rest = rest.slice(0, -target.length - 1);
  }

  if (job.variant && rest.endsWith(`-${job.variant}`)) {
    rest = rest.slice(0, -job.variant.length - 1);
  }

  return rest;
}

/**
 * Lane for an e2e job defined in a `medik8s/*` operator config: `K` when the
 * variant installs Konflux-built images, `U` for upstream upgrade tests,
 * `C` (connected, source-built) otherwise.
 * @param {DiscoveredJob} job
 * @returns {"K" | "C" | "U"}
 */
function ownE2ePlatform(job) {
  if (job.variant.endsWith("-konflux")) {
    return "K";
  }

  if (/upstream/.test(`${job.target || ""} ${job.name}`)) {
    return "U";
  }

  return "C";
}

/**
 * Lane for an e2e job defined in `openshift/rhwa-system-tests`.
 * @param {string} variant
 * @returns {"K" | "D" | "U" | "upgrade" | "s390x" | "other"}
 */
function rhwaE2ePlatform(variant) {
  if (variant.endsWith("-konflux")) {
    return "K";
  }

  if (variant.endsWith("-disconnected")) {
    return "D";
  }

  if (variant.endsWith("-upstream")) {
    return "U";
  }

  if (variant.endsWith("-upgrade")) {
    return "upgrade";
  }

  if (variant.includes("s390x")) {
    return "s390x";
  }

  return "other";
}

/**
 * Operators covered by a rhwa-system-tests e2e job, derived from its target.
 * @param {DiscoveredJob} job
 * @returns {string[]}
 */
function rhwaE2eOperators(job) {
  const haystack = `${job.target || ""} ${job.name}`;

  if (/interop/i.test(haystack)) {
    return /\bfar\b/i.test(haystack) && /\bnhc\b/i.test(haystack)
      ? ["FAR-NHC-interop"]
      : ["interop"];
  }

  if (/tls/.test(haystack)) {
    return ["TLS"];
  }

  return ["far", "mdr", "nhc", "nmo", "snr", "sbr"]
    .filter((abbr) => new RegExp(`\\b${abbr}\\b`, "i").test(haystack))
    .map((abbr) => abbr.toUpperCase());
}

/**
 * Branch order on the E2E Coverage page: `main` first, then versioned
 * branches (`medik8s-X.Y` and `release-X.Y`) by version descending
 * (e.g. medik8s-5.9, medik8s-5.8, release-0.12, release-0.11, release-0.10),
 * then anything else ascending.
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function compareE2eBranches(left, right) {
  const versionOf = (/** @type {string} */ branch) =>
    branch.match(/^(?:medik8s|release)-(\d+)\.(\d+)$/);
  const leftMatch = versionOf(left);
  const rightMatch = versionOf(right);

  if (leftMatch && rightMatch) {
    return compareVersionsDesc(
      `${leftMatch[1]}.${leftMatch[2]}`,
      `${rightMatch[1]}.${rightMatch[2]}`,
    );
  }

  const rank = (/** @type {string} */ branch) => {
    if (branch === "main") {
      return 0;
    }

    return versionOf(branch) ? 1 : 2;
  };

  const leftRank = rank(left);
  const rightRank = rank(right);
  if (leftRank !== rightRank) {
    return leftRank - rightRank;
  }

  return left.localeCompare(right);
}

/**
 * Compare OCP version strings oldest first.
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
function compareVersionsAsc(left, right) {
  return compareVersionsDesc(right, left);
}

/**
 * Render the E2E Coverage wiki page. Each e2e test runs in exactly one lane
 * — connected (source-built), konflux, disconnected, or upstream — so the
 * per-branch cadence cells list the lanes that deliver each cadence, and the
 * lane matrix shows daily/weekly/PR coverage per lane and OCP version. When
 * `branchesByRepo` is provided, core operators also list expected branches
 * that have no CI jobs at all (all-❌ rows).
 * @param {DiscoveredJob[]} jobs
 * @param {{branchesByRepo?: Record<string, E2eRepoBranchData>}} [options]
 * @returns {string}
 */
function renderE2ECoveragePage(jobs, options = {}) {
  const branchesByRepo = options.branchesByRepo;
  /**
   * Repo branch data per operator: `branches` plus `kindE2e` (branches that
   * also run e2e on Kind via GitHub Actions). Accepts both the legacy array
   * shape and the object shape produced by the workflow.
   * @type {Map<string, {branches: string[], kindE2e: Set<string>}>}
   */
  const repoBranchData = new Map();
  if (branchesByRepo) {
    for (const component of E2E_OPERATOR_ORDER) {
      const data = branchesByRepo[component];
      if (Array.isArray(data)) {
        repoBranchData.set(component, { branches: data, kindE2e: new Set() });
        continue;
      }

      if (data && Array.isArray(data.branches)) {
        repoBranchData.set(component, {
          branches: data.branches,
          kindE2e: new Set(Array.isArray(data.kindE2e) ? data.kindE2e : []),
        });
      }
    }
  }
  /** @type {Map<string, Map<string, E2eBranchCoverage>>} */
  const own = new Map();
  /** version -> lane label -> matrix entry */
  const matrix = /** @type {Map<string, Map<string, E2eMatrixEntry>>} */ (
    new Map()
  );
  /** @type {Set<string>} */
  const allVersions = new Set();
  let ownConnectedWeekly = false;
  let autoE2ePresubmit = false;

  /**
   * @param {string} version
   * @param {string} label
   * @returns {E2eMatrixEntry}
   */
  const matrixEntry = (version, label) => {
    let byLabel = matrix.get(version);
    if (!byLabel) {
      byLabel = new Map();
      matrix.set(version, byLabel);
    }

    let entry = byLabel.get(label);
    if (!entry) {
      entry = {
        daily: false,
        weekly: false,
        pr: false,
        operators: new Set(),
        planned: false,
      };
      byLabel.set(label, entry);
    }

    return entry;
  };

  /**
   * @param {E2eMatrixEntry} entry
   * @param {DiscoveredJob} job
   */
  const recordCadence = (entry, job) => {
    if (job.type === "periodic") {
      if (job.scheduleClass === "daily") {
        entry.daily = true;
      } else if (job.scheduleClass === "weekly") {
        entry.weekly = true;
      }
    } else {
      entry.pr = true;
    }
  };

  for (const job of jobs) {
    if (!isE2eJob(job) || isBuildJob(job)) {
      continue;
    }

    if (job.repo === "rhwa-system-tests") {
      const version = versionFromVariant(job.variant);
      const platform = rhwaE2ePlatform(job.variant);
      const label =
        platform in RHWA_PLATFORM_LABELS
          ? RHWA_PLATFORM_LABELS[platform]
          : job.variant.slice(job.variant.indexOf("-") + 1);
      const entry = matrixEntry(version, label);
      recordCadence(entry, job);
      for (const operator of rhwaE2eOperators(job)) {
        entry.operators.add(operator);
      }

      continue;
    }

    const abbr = E2E_OPERATOR_ABBR[job.component];
    if (!abbr) {
      continue;
    }

    const branch = job.branch || branchFromJobName(job);
    if (!branch) {
      console.warn(`warning: cannot parse branch from ${job.name}`);
      continue;
    }

    const version = versionFromVariant(job.variant);
    allVersions.add(version);

    let byBranch = own.get(job.component);
    if (!byBranch) {
      byBranch = new Map();
      own.set(job.component, byBranch);
    }

    let coverage = byBranch.get(branch);
    if (!coverage) {
      coverage = { versions: new Set(), laneCadenceByVersion: new Map() };
      byBranch.set(branch, coverage);
    }

    coverage.versions.add(version);
    let laneCadence = coverage.laneCadenceByVersion.get(version);
    if (!laneCadence) {
      laneCadence = new Map();
      coverage.laneCadenceByVersion.set(version, laneCadence);
    }

    const lane = ownE2ePlatform(job);
    let cadence = laneCadence.get(lane);
    if (!cadence) {
      cadence = { daily: false, weekly: false, pr: false };
      laneCadence.set(lane, cadence);
    }

    if (job.type === "periodic") {
      if (job.scheduleClass === "weekly") {
        cadence.weekly = true;
        if (lane === "C") {
          ownConnectedWeekly = true;
        }
      } else if (job.scheduleClass === "daily") {
        cadence.daily = true;
      }
    } else {
      cadence.pr = true;
      if (job.alwaysRun) {
        autoE2ePresubmit = true;
      }
    }

    if (lane === "C") {
      const entry = matrixEntry(version, "connected");
      recordCadence(entry, job);
      entry.operators.add(abbr);
    }
  }

  /**
   * Matrix entry when a rhwa-system-tests lane covers an operator.
   * @param {string} version
   * @param {"K" | "D" | "U"} lane
   * @param {string} abbr
   * @returns {E2eMatrixEntry | null}
   */
  const rhwaLaneEntry = (version, lane, abbr) => {
    const entry = matrix.get(version)?.get(E2E_LANE_LABELS[lane]);
    if (!entry) {
      return null;
    }

    return entry.operators.has(abbr) ||
      (entry.operators.has("FAR-NHC-interop") &&
        (abbr === "FAR" || abbr === "NHC"))
      ? entry
      : null;
  };

  /**
   * Expected branches per core operator: `main`, the two newest `medik8s-*`,
   * and the three newest `release-*` branches that exist on GitHub. Branches
   * among them that lack CI jobs are rendered as all-❌ rows and warned.
   * @type {{abbr: string, branch: string}[]}
   */
  const ciMissingBranches = [];
  /** component -> its two oldest of the three newest `release-*` branches. */
  const legacyBranches = /** @type {Map<string, Set<string>>} */ (new Map());
  if (branchesByRepo) {
    for (const component of E2E_OPERATOR_ORDER) {
      if (!E2E_CORE_OPERATORS.has(component)) {
        continue;
      }

      const repoData = repoBranchData.get(component);
      if (!repoData || !repoData.branches.includes("main")) {
        continue;
      }

      const allBranches = repoData.branches;

      const versionOf = (/** @type {string} */ branch) =>
        branch.match(/^(?:medik8s|release)-(\d+)\.(\d+)$/);
      const versionedBranches = allBranches.filter((branch) =>
        Boolean(versionOf(branch)),
      );
      const medik8sBranches = versionedBranches
        .filter((branch) => branch.startsWith("medik8s-"))
        .sort((left, right) => {
          const leftMatch = /** @type {RegExpMatchArray} */ (versionOf(left));
          const rightMatch = /** @type {RegExpMatchArray} */ (versionOf(right));
          return compareVersionsDesc(
            `${leftMatch[1]}.${leftMatch[2]}`,
            `${rightMatch[1]}.${rightMatch[2]}`,
          );
        })
        .slice(0, 2);
      const releaseBranches = versionedBranches
        .filter((branch) => branch.startsWith("release-"))
        .sort((left, right) => {
          const leftMatch = /** @type {RegExpMatchArray} */ (versionOf(left));
          const rightMatch = /** @type {RegExpMatchArray} */ (versionOf(right));
          return compareVersionsDesc(
            `${leftMatch[1]}.${leftMatch[2]}`,
            `${rightMatch[1]}.${rightMatch[2]}`,
          );
        })
        .slice(0, 3);

      const expected = new Set([
        "main",
        ...medik8sBranches,
        ...releaseBranches,
      ]);
      legacyBranches.set(component, new Set(releaseBranches.slice(1)));

      let byBranch = own.get(component);
      if (!byBranch) {
        byBranch = new Map();
        own.set(component, byBranch);
      }

      for (const branch of expected) {
        if (byBranch.has(branch)) {
          continue;
        }

        byBranch.set(branch, {
          versions: new Set(),
          laneCadenceByVersion: new Map(),
        });
        ciMissingBranches.push({
          abbr: E2E_OPERATOR_ABBR[component],
          branch,
        });
      }
    }
  }

  const newestVersion = [...allVersions].sort(compareVersionsDesc)[0];
  /** @type {string[]} */
  const warnings = [];

  const hasRhwaLane = (/** @type {string} */ version) =>
    ["konflux", "disconnected", "upstream"].some((label) => {
      const entry = matrix.get(version)?.get(label);

      return Boolean(entry && !entry.planned);
    });

  /**
   * Missing rhwa-system-tests lanes at the newest OCP version under test are
   * rendered as planned rows carrying the updated lane names: new variants
   * adopt them from this version onward, existing variants keep their names
   * and job history.
   */
  if (newestVersion && !hasRhwaLane(newestVersion)) {
    const plannedLanes = /** @type {[string, string][]} */ ([
      ["konflux", "konflux"],
      ["disconnected", "konflux-disconnected"],
      ["upstream", "upstream-quay"],
    ]);
    let byLabel = matrix.get(newestVersion);
    if (!byLabel) {
      byLabel = new Map();
      matrix.set(newestVersion, byLabel);
    }

    for (const [existingLabel, updatedLabel] of plannedLanes) {
      if (byLabel.has(existingLabel)) {
        continue;
      }

      byLabel.set(updatedLabel, {
        daily: false,
        weekly: false,
        pr: false,
        operators: new Set(),
        planned: true,
      });
    }
  }

  if (newestVersion && !hasRhwaLane(newestVersion)) {
    const branchesAtNewest = new Set();
    for (const byBranch of own.values()) {
      for (const [branch, coverage] of byBranch) {
        if (coverage.versions.has(newestVersion)) {
          branchesAtNewest.add(branch);
        }
      }
    }

    warnings.push(
      `**OCP ${newestVersion} (\`${[...branchesAtNewest].sort().join("`, `")}\` branches) has connected coverage only** — no konflux, disconnected, or upstream e2e exists at ${newestVersion} yet (\`rhwa-system-tests\` has no ${newestVersion} variants). The planned ${newestVersion} lanes: \`konflux\`, \`konflux-disconnected\`, \`upstream-quay\`.`,
    );

    const konfluxAtNewest = matrix.get(newestVersion)?.get("konflux");
    if (!konfluxAtNewest || konfluxAtNewest.planned) {
      warnings.push(
        `**No Konflux builds are available for OCP ${newestVersion} and above yet** — no konflux lane (\`konflux\` or \`konflux-disconnected\`) can run there; the planned konflux variants are blocked until builds for ${newestVersion} exist.`,
      );
    }
  }

  if (!ownConnectedWeekly) {
    warnings.push(
      "**No connected (operator-repo) weekly e2e exists** — weekly cadence is only reached via konflux, disconnected, upgrade, or TLS periodics.",
    );
  }

  if (!autoE2ePresubmit) {
    warnings.push(
      "**No e2e PR job runs automatically** — every e2e presubmit in both trees has `always_run: false` (manual `/test` trigger only).",
    );
  }

  const noPrBranches = /** @type {Map<string, string[]>} */ (new Map());
  for (const [component, byBranch] of own) {
    for (const [branch, coverage] of byBranch) {
      const hasPr = [...coverage.laneCadenceByVersion.values()].some(
        (laneCadence) =>
          [...laneCadence.values()].some((cadence) => cadence.pr),
      );
      if (!hasPr && coverage.versions.size > 0) {
        const list = noPrBranches.get(branch) || [];
        list.push(E2E_OPERATOR_ABBR[component]);
        noPrBranches.set(branch, list);
      }
    }
  }

  if (noPrBranches.size > 0) {
    const rendered = [...noPrBranches.entries()]
      .sort(([left], [right]) => compareE2eBranches(left, right))
      .map(([branch, abbrs]) => `\`${branch}\` (${abbrs.sort().join(", ")})`);
    warnings.push(
      `**No PR e2e at all on**: ${rendered.join(", ")} — PR e2e on operator code exists on \`main\` (plus manual \`openshift-e2e\` on \`release-0.x\`) only.`,
    );
  }

  if (ciMissingBranches.length > 0) {
    const rendered = ciMissingBranches.map(
      (entry) => `${entry.abbr} \`${entry.branch}\``,
    );
    warnings.push(
      `**Branches without any Prow CI jobs**: ${rendered.join(", ")} — core operators are expected to cover \`main\`, the two newest \`medik8s-*\`, and the three newest \`release-*\` branches.`,
    );
  }

  const noKonflux = [...allVersions]
    .filter((version) => {
      const konfluxEntry = matrix.get(version)?.get("konflux");
      const disconnectedEntry = matrix.get(version)?.get("disconnected");
      if (
        (konfluxEntry && !konfluxEntry.planned) ||
        (disconnectedEntry && !disconnectedEntry.planned)
      ) {
        return false;
      }

      for (const byBranch of own.values()) {
        for (const coverage of byBranch.values()) {
          if (coverage.laneCadenceByVersion.get(version)?.has("K")) {
            return false;
          }
        }
      }

      return true;
    })
    .sort(compareVersionsAsc);
  if (noKonflux.length > 0) {
    warnings.push(
      `**OCP versions under test with no konflux e2e (connected or disconnected)**: ${noKonflux.join(", ")}.`,
    );
  }

  const disconnectedOperators = new Set();
  for (const byLabel of matrix.values()) {
    const entry = byLabel.get("disconnected");
    if (!entry) {
      continue;
    }

    for (const operator of entry.operators) {
      disconnectedOperators.add(operator);
      if (operator === "FAR-NHC-interop") {
        disconnectedOperators.add("FAR");
        disconnectedOperators.add("NHC");
      }
    }
  }

  const missingDisconnected = E2E_OPERATOR_ORDER.map(
    (component) => E2E_OPERATOR_ABBR[component],
  ).filter((abbr) => !disconnectedOperators.has(abbr));
  if (missingDisconnected.length > 0) {
    warnings.push(
      `**Operators absent from every disconnected e2e set**: ${missingDisconnected.join(", ")}.`,
    );
  }

  const connectedOnly = [];
  for (const component of E2E_OPERATOR_ORDER) {
    const byBranch = own.get(component);
    if (!byBranch) {
      continue;
    }

    const abbr = E2E_OPERATOR_ABBR[component];
    let onlyConnected = true;
    let anyCoverage = false;
    for (const coverage of byBranch.values()) {
      for (const [version, laneCadence] of coverage.laneCadenceByVersion) {
        anyCoverage = true;
        for (const lane of laneCadence.keys()) {
          if (lane !== "C") {
            onlyConnected = false;
          }
        }

        for (const lane of ["K", "D", "U"]) {
          if (rhwaLaneEntry(version, /** @type {"K"|"D"|"U"} */ (lane), abbr)) {
            onlyConnected = false;
          }
        }
      }
    }

    if (anyCoverage && onlyConnected) {
      connectedOnly.push(abbr);
    }
  }

  if (connectedOnly.length > 0) {
    warnings.push(
      `**Operators with connected-only e2e coverage on every branch**: ${connectedOnly.join(", ")}.`,
    );
  }

  const laggingMain = [];
  for (const component of E2E_OPERATOR_ORDER) {
    const byBranch = own.get(component);
    const coverage = byBranch?.get("main");
    if (!coverage || coverage.versions.size === 0) {
      continue;
    }

    const mainMax = [...coverage.versions].sort(compareVersionsDesc)[0];
    if (newestVersion && mainMax !== newestVersion) {
      laggingMain.push(
        `${E2E_OPERATOR_ABBR[component]} (\`main\` → OCP ${mainMax})`,
      );
    }
  }

  if (laggingMain.length > 0) {
    warnings.push(
      `**\`main\` branches lag the newest OCP version under test (${newestVersion})**: ${laggingMain.join(", ")} — per \`new-ocp-version.sh\` intent, \`main\` should track the newest version.`,
    );
  }

  const cadenceKeys = /** @type {("weekly" | "daily" | "pr")[]} */ ([
    "weekly",
    "daily",
    "pr",
  ]);
  /** @type {string[]} */
  const parts = [
    "<!-- AUTO-GENERATED: Do not edit; overwritten by the wiki-ci-status workflow. -->",
    "# E2E Coverage",
    "",
    "Simplified view of RHWA e2e coverage per operator branch and OCP version, derived from `openshift/release` job definitions. Generated daily by the `wiki-ci-status` workflow.",
    "",
    "## Lanes",
    "",
    "Every e2e test runs in exactly one lane: a content source paired with a cluster environment. Each cadence cell below lists the lane tags that deliver it.",
    "",
    "| Lane | Updated name | Tag | Operator under test | Cluster | Validates |",
    "| --- | --- | --- | --- | --- | --- |",
    "| connected | connected | `C` | built from branch source inside the job, pushed to ttl.sh; peers from upstream community bundles | connected | unreleased branch and PR code |",
    "| konflux | konflux | `K` | Konflux-built product images via the FBC catalog | connected | the shippable artifact |",
    "| disconnected | konflux-disconnected | `D` | the same Konflux-built product images, mirrored in | air-gapped (IDMS) | air-gapped install and operation |",
    "| upstream | upstream-quay | `U` | community releases from quay.io/medik8s | connected | the community artifact |",
    "",
    "Lane names match the ci-operator variant suffixes; the updated names make the shared Konflux content and the cluster environment explicit. The `disconnected` and `upstream` lanes get updated names for new variants; `connected` and `konflux` keep theirs. Existing variants keep their names and job history. `\\*` marks lanes that run from `openshift/rhwa-system-tests` against released/Konflux/upstream content rather than the branch source. ❌ means no test at all. PR tests are always manual-trigger (`always_run: false`, `/test`).",
    "",
    "## Operator branches",
    "",
    "| Operator | Branch | OCP | E2E Weekly | E2E Daily | E2E PR |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  for (const component of E2E_OPERATOR_ORDER) {
    const byBranch = own.get(component);
    if (!byBranch) {
      continue;
    }

    const abbr = E2E_OPERATOR_ABBR[component];
    const branches = [...byBranch.keys()].sort(compareE2eBranches);
    let firstRow = true;

    for (const branch of branches) {
      const coverage = byBranch.get(branch);
      if (!coverage) {
        continue;
      }

      const legacyMark = legacyBranches.get(component)?.has(branch)
        ? " (legacy)"
        : "";
      const kindMark = repoBranchData.get(component)?.kindE2e.has(branch)
        ? " (kind)"
        : "";
      const versions = [...coverage.versions].sort(compareVersionsAsc);
      if (versions.length === 0) {
        parts.push(
          `| ${firstRow ? COMPONENT_TITLES[component] : "〃"} | ${branch}${legacyMark}${kindMark} | — | ❌ | ❌ | ❌ |`,
        );
        firstRow = false;
        continue;
      }

      /** @type {{versions: string[], cells: string[]}[]} */
      const groups = [];
      for (const version of versions) {
        const cells = cadenceKeys.map((cadence) => {
          /** @type {string[]} */
          const lanes = [];
          for (const lane of E2E_LANE_ORDER) {
            const ownCadence = coverage.laneCadenceByVersion
              .get(version)
              ?.get(lane);
            if (ownCadence && ownCadence[cadence]) {
              lanes.push(lane);
              continue;
            }

            const rhwaEntry =
              lane === "C"
                ? null
                : rhwaLaneEntry(
                    version,
                    /** @type {"K" | "D" | "U"} */ (lane),
                    abbr,
                  );
            if (rhwaEntry && rhwaEntry[cadence]) {
              lanes.push(`${lane}\\*`);
            }
          }

          return lanes.length > 0 ? lanes.join(" ") : "❌";
        });

        const last = groups[groups.length - 1];
        if (last && last.cells.join("\u0000") === cells.join("\u0000")) {
          last.versions.push(version);
        } else {
          groups.push({ versions: [version], cells });
        }
      }

      for (const group of groups) {
        parts.push(
          `| ${firstRow ? COMPONENT_TITLES[component] : "〃"} | ${branch}${legacyMark}${kindMark} | ${group.versions.join(", ")} | ${group.cells.join(" | ")} |`,
        );
        firstRow = false;
      }
    }
  }

  if (legacyBranches.size > 0) {
    parts.push(
      "",
      "**(legacy)** Runs the operator repository's own legacy e2e tests rather than the shared `openshift/rhwa-system-tests` suite: rhwa-system-tests lives on `main` and tracks current content, so it is not intended to cover the two oldest `release-*` branches per core operator. SBR and WAO use the shared tests on all of their branches.",
    );
  }

  let anyKindE2e = false;
  for (const repoData of repoBranchData.values()) {
    if (repoData.kindE2e.size > 0) {
      anyKindE2e = true;
      break;
    }
  }

  if (anyKindE2e) {
    parts.push(
      "",
      "**(kind)** Also runs e2e on **Kind** via GitHub Actions (`kind-e2e.yaml`), in addition to the Prow lanes: per-PR and per-push, built from source on a Kind cluster (`hack/local-run.sh` reproduces it locally).",
    );
  }

  parts.push(
    "",
    "## Lane matrix by OCP version",
    "",
    "One row per OCP version; each cadence column lists the lanes that deliver it — `C`/`K`/`D`/`U` as defined in Lanes, plus `upgrade`, `s390x`, `s390x-fresh-install`, and `TLS`, annotated with operators when a lane covers only a few.",
    "",
    "| OCP | E2E Weekly | E2E Daily | E2E PR | Planned lanes | Operators covered |",
    "| --- | --- | --- | --- | --- | --- |",
  );

  /**
   * Compact lane tag for a matrix cell: `C`/`K`/`D`/`U` for the four lanes,
   * `TLS` for cluster TLS checks, otherwise the label. Any lane is annotated
   * with its operators when it covers only a few.
   * @param {string} label
   * @param {E2eMatrixEntry} entry
   * @returns {string}
   */
  const matrixLaneTag = (label, entry) => {
    if (label === "default (TLS checks)") {
      return "TLS";
    }

    const tag =
      label === "connected"
        ? "C"
        : label === "konflux"
          ? "K"
          : label === "disconnected"
            ? "D"
            : label === "upstream"
              ? "U"
              : label;

    if (entry.operators.size > 0 && entry.operators.size <= 3) {
      return `${tag} (${[...entry.operators].sort().join(" ")})`;
    }

    return tag;
  };

  for (const version of [...matrix.keys()].sort(compareVersionsAsc)) {
    const byLabel = matrix.get(version);
    if (!byLabel) {
      continue;
    }

    const labels = [...byLabel.keys()].sort(
      (left, right) =>
        (RHWA_PLATFORM_LABEL_ORDER[left] ?? 9) -
          (RHWA_PLATFORM_LABEL_ORDER[right] ?? 9) || left.localeCompare(right),
    );

    const cadenceCells = cadenceKeys.map((cadence) => {
      /** @type {string[]} */
      const lanes = [];
      for (const label of labels) {
        const entry = byLabel.get(label);
        if (!entry || entry.planned || !entry[cadence]) {
          continue;
        }

        lanes.push(matrixLaneTag(label, entry));
      }

      return lanes.length > 0 ? lanes.join(" ") : "—";
    });

    /** @type {string[]} */
    const plannedList = [];
    for (const label of labels) {
      const entry = byLabel.get(label);
      if (entry && entry.planned) {
        plannedList.push(label);
      }
    }

    const operatorCell = [
      ...new Set(
        labels.flatMap((label) => {
          const entry = byLabel.get(label);
          return entry && !entry.planned ? [...entry.operators] : [];
        }),
      ),
    ]
      .filter((operator) => operator !== "TLS")
      .sort()
      .join(", ");

    parts.push(
      `| ${version} | ${cadenceCells.join(" | ")} | ${plannedList.length > 0 ? plannedList.join(", ") : "—"} | ${operatorCell || "—"} |`,
    );
  }

  parts.push("", "## ⚠️ Coverage warnings", "");
  if (warnings.length === 0) {
    parts.push("_None._", "");
  } else {
    for (const warning of warnings) {
      parts.push(`- ⚠️ ${warning}`);
    }

    parts.push("");
  }

  return parts.join("\n");
}

/**
 * Insert or replace the Home auto-generated daily block.
 * @param {string} pageContent
 * @param {string} sectionBody content between markers (no markers)
 * @returns {string}
 */
function applyDailyAutoBlock(pageContent, sectionBody) {
  const normalizedBody = sectionBody.replace(/\s+$/, "") + "\n";
  const block = `${DAILY_START}\n${normalizedBody}${DAILY_END}`;
  const startIdx = pageContent.indexOf(DAILY_START);
  const endIdx = pageContent.indexOf(DAILY_END);

  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    const rest = pageContent.replace(/^\uFEFF/, "").replace(/^\n+/, "");

    return rest ? `${block}\n\n${rest}` : `${block}\n`;
  }

  const after = pageContent.slice(endIdx + DAILY_END.length).replace(/^\n/, "");

  return `${pageContent.slice(0, startIdx)}${block}${after ? `\n${after}` : "\n"}`;
}

/**
 * @param {string} wikiDir
 * @param {DiscoveredJob[]} jobs
 * @param {{dryRun?: boolean, branchesByRepo?: Record<string, E2eRepoBranchData>}} [options]
 * @returns {{changed: string[], skipped: string[]}}
 */
function updateWiki(wikiDir, jobs, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const homePath = path.join(wikiDir, "Home.md");
  const weeklyPath = path.join(wikiDir, "Weekly-CI-Status.md");
  const candidatesPath = path.join(wikiDir, "Candidates.md");
  const allJobsPath = path.join(wikiDir, "All-Jobs.md");
  const e2eCoveragePath = path.join(wikiDir, "E2E-Coverage.md");

  const homeExisting = fs.existsSync(homePath)
    ? fs.readFileSync(homePath, "utf8")
    : "";
  const homeNext = applyDailyAutoBlock(homeExisting, renderDailySection(jobs));
  const weeklyNext = renderWeeklyPage(jobs);
  const candidatesNext = renderCandidatesPage(jobs);
  const allJobsNext = renderAllJobsPage(jobs);
  const e2eCoverageNext = renderE2ECoveragePage(jobs, {
    branchesByRepo: options.branchesByRepo,
  });

  /** @type {{path: string, next: string}[]} */
  const targets = [
    { path: homePath, next: homeNext },
    { path: weeklyPath, next: weeklyNext },
    { path: candidatesPath, next: candidatesNext },
    { path: allJobsPath, next: allJobsNext },
    { path: e2eCoveragePath, next: e2eCoverageNext },
  ];

  /** @type {string[]} */
  const changed = [];
  /** @type {string[]} */
  const skipped = [];

  for (const target of targets) {
    const previous = fs.existsSync(target.path)
      ? fs.readFileSync(target.path, "utf8")
      : null;
    if (previous === target.next) {
      skipped.push(path.basename(target.path));
      continue;
    }

    changed.push(path.basename(target.path));
    if (!dryRun) {
      fs.writeFileSync(target.path, target.next, "utf8");
    }
  }

  return { changed, skipped };
}

/**
 * @param {string[]} argv
 * @returns {{releaseDir: string, wikiDir: string, dryRun: boolean, branchesFile?: string}}
 */
function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const args = { dryRun: false };
  for (let idx = 0; idx < argv.length; idx += 1) {
    const arg = argv[idx];
    if (arg === "--release-dir") {
      args.releaseDir = argv[++idx];
    } else if (arg === "--wiki-dir") {
      args.wikiDir = argv[++idx];
    } else if (arg === "--branches-file") {
      args.branchesFile = argv[++idx];
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }

  if (args.help) {
    console.log(
      "Usage: node scripts/wiki-ci-status.cjs --release-dir DIR --wiki-dir DIR [--branches-file FILE] [--dry-run]",
    );
    process.exit(0);
  }

  if (typeof args.releaseDir !== "string" || !args.releaseDir) {
    throw new Error("--release-dir is required");
  }

  if (typeof args.wikiDir !== "string" || !args.wikiDir) {
    throw new Error("--wiki-dir is required");
  }

  return {
    releaseDir: path.resolve(args.releaseDir),
    wikiDir: path.resolve(args.wikiDir),
    dryRun: Boolean(args.dryRun),
    branchesFile:
      typeof args.branchesFile === "string" && args.branchesFile
        ? path.resolve(args.branchesFile)
        : undefined,
  };
}

/**
 * @param {string[]} argv
 * @returns {void}
 */
function main(argv = process.argv.slice(2)) {
  const { releaseDir, wikiDir, dryRun, branchesFile } = parseArgs(argv);
  if (!fs.existsSync(releaseDir)) {
    throw new Error(`release dir not found: ${releaseDir}`);
  }

  if (!fs.existsSync(wikiDir)) {
    throw new Error(`wiki dir not found: ${wikiDir}`);
  }

  /** @type {Record<string, import("./wiki-ci-status.cjs").E2eRepoBranchData> | undefined} */
  let branchesByRepo;
  if (branchesFile) {
    if (!fs.existsSync(branchesFile)) {
      throw new Error(`branches file not found: ${branchesFile}`);
    }

    branchesByRepo = JSON.parse(fs.readFileSync(branchesFile, "utf8"));
  }

  const jobs = loadAllJobs(releaseDir);
  console.log(`discovered ${jobs.length} jobs from ${releaseDir}`);

  const { changed, skipped } = updateWiki(wikiDir, jobs, {
    dryRun,
    branchesByRepo,
  });
  if (changed.length === 0) {
    console.log("no wiki changes");
  } else if (dryRun) {
    console.log(`dry-run; would update: ${changed.join(", ")}`);
  } else {
    console.log(`updated: ${changed.join(", ")}`);
  }

  if (skipped.length > 0) {
    console.log(`unchanged: ${skipped.join(", ")}`);
  }
}

module.exports = {
  DAILY_START,
  DAILY_END,
  HISTORY_BASE,
  BADGE_BASE,
  jobStatusBadge,
  classifyCron,
  isCandidateJob,
  isHomeDailyJob,
  isWeeklyJob,
  isCandidatesPageJob,
  allJobsCategory,
  isBuildJob,
  isE2eJob,
  branchFromJobName,
  versionFromVariant,
  variantDisplayName,
  jobBucket,
  compareVersionsDesc,
  compareE2eBranches,
  groupByVersionVariant,
  discoverJobFiles,
  parseJobFile,
  loadAllJobs,
  renderDailySection,
  renderWeeklyPage,
  renderCandidatesPage,
  renderAllJobsPage,
  renderE2ECoveragePage,
  applyDailyAutoBlock,
  updateWiki,
  parseArgs,
  main,
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
