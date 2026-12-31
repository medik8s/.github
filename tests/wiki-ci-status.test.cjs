// @ts-check

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  DAILY_START,
  DAILY_END,
  classifyCron,
  applyDailyAutoBlock,
  renderDailySection,
  renderWeeklyPage,
  renderCandidatesPage,
  renderAllJobsPage,
  renderE2ECoveragePage,
  isBuildJob,
  isE2eJob,
  branchFromJobName,
  discoverJobFiles,
  loadAllJobs,
  updateWiki,
} = require("../scripts/wiki-ci-status.cjs");

test("classifyCron distinguishes daily, weekly, and other", () => {
  assert.equal(classifyCron("0 4 * * *"), "daily");
  assert.equal(classifyCron("30 9 * * *"), "daily");
  assert.equal(classifyCron("0 4 * * 1"), "weekly");
  assert.equal(classifyCron("0 12 * * 3"), "weekly");
  assert.equal(classifyCron("0 12 1 * *"), "other");
  assert.equal(classifyCron("invalid"), "other");
});

test("applyDailyAutoBlock prepends when markers are missing", () => {
  const next = applyDailyAutoBlock(
    "# Manual\n\nKeep me.\n",
    "# Current CI Status\n\ndaily\n",
  );
  assert.match(next, new RegExp(`^${escapeRegex(DAILY_START)}`));
  assert.match(next, /# Current CI Status/);
  assert.match(next, /# Manual/);
  assert.match(next, /Keep me\./);
  assert.ok(next.indexOf(DAILY_START) < next.indexOf("# Manual"));
});

test("applyDailyAutoBlock replaces only the marked block", () => {
  const existing = [
    DAILY_START,
    "old daily",
    DAILY_END,
    "",
    "## Previous Versions",
    "",
    "keep",
    "",
  ].join("\n");
  const next = applyDailyAutoBlock(existing, "new daily\n");
  assert.match(next, /new daily/);
  assert.doesNotMatch(next, /old daily/);
  assert.match(next, /## Previous Versions/);
  assert.match(next, /\nkeep\n/);
});

test("renderers include expected headings and no badges on All Jobs", () => {
  /** @type {import('../scripts/wiki-ci-status.cjs').DiscoveredJob[]} */
  const jobs = [
    {
      name: "periodic-ci-openshift-rhwa-system-tests-main-5.0-upstream-e2e-far-daily-aws",
      type: "periodic",
      org: "openshift",
      repo: "rhwa-system-tests",
      component: "rhwa-system-tests",
      variant: "5.0-upstream",
      target: "e2e-far-daily-aws",
      cron: "0 4 * * *",
      scheduleClass: "daily",
      sourceFile: "x",
    },
    {
      name: "periodic-ci-openshift-rhwa-system-tests-main-5.0-upstream-e2e-nhc-candidate-daily-aws",
      type: "periodic",
      org: "openshift",
      repo: "rhwa-system-tests",
      component: "rhwa-system-tests",
      variant: "5.0-upstream",
      target: "e2e-nhc-candidate-daily-aws",
      cron: "0 5 * * *",
      scheduleClass: "daily",
      sourceFile: "x",
    },
    {
      name: "periodic-ci-medik8s-fence-agents-remediation-main-5.0-e2e-system-tests-far-fbc-upgrade",
      type: "periodic",
      org: "medik8s",
      repo: "fence-agents-remediation",
      component: "fence-agents-remediation",
      variant: "5.0",
      target: "e2e-system-tests-far-fbc-upgrade",
      cron: "30 9 * * *",
      scheduleClass: "daily",
      sourceFile: "x",
    },
    {
      name: "periodic-ci-openshift-rhwa-system-tests-main-5.0-konflux-e2e-far-aws",
      type: "periodic",
      org: "openshift",
      repo: "rhwa-system-tests",
      component: "rhwa-system-tests",
      variant: "5.0-konflux",
      target: "e2e-far-aws",
      cron: "0 16 * * 2",
      scheduleClass: "weekly",
      sourceFile: "x",
    },
    {
      name: "pull-ci-openshift-rhwa-system-tests-main-5.0-upstream-e2e-far-aws",
      type: "presubmit",
      org: "openshift",
      repo: "rhwa-system-tests",
      component: "rhwa-system-tests",
      variant: "5.0-upstream",
      target: "e2e-far-aws",
      optional: true,
      alwaysRun: false,
      sourceFile: "x",
    },
  ];

  const daily = renderDailySection(jobs);
  assert.match(daily, /Current CI Status/);
  assert.match(daily, /^## Version 5\.0$/m);
  assert.match(daily, /^### upstream$/m);
  assert.match(daily, /#### Operators/);
  assert.match(daily, /e2e-far-daily-aws/);
  assert.match(
    daily,
    /badge\.svg\?jobs=periodic-ci-openshift-rhwa-system-tests-main-5\.0-upstream-e2e-far-daily-aws/,
  );
  assert.match(
    daily,
    /job-history\/gs\/test-platform-results-public\/logs\/periodic-ci-openshift-rhwa-system-tests-main-5\.0-upstream-e2e-far-daily-aws/,
  );
  assert.doesNotMatch(daily, /fbc-upgrade/);
  assert.doesNotMatch(daily, /e2e-nhc-candidate-daily-aws/);
  assert.doesNotMatch(daily, /konflux/);
  assert.doesNotMatch(daily, /## FAR/);

  const weekly = renderWeeklyPage(jobs);
  assert.match(weekly, /Weekly CI Status/);
  assert.match(weekly, /^## Version 5\.0$/m);
  assert.match(weekly, /^### konflux$/m);
  assert.match(weekly, /0 16 \* \* 2/);
  assert.doesNotMatch(weekly, /e2e-nhc-candidate-daily-aws/);

  const candidates = renderCandidatesPage(jobs);
  assert.match(candidates, /^# Candidates$/m);
  assert.match(candidates, /e2e-nhc-candidate-daily-aws/);
  assert.match(
    candidates,
    /badge\.svg\?jobs=periodic-ci-openshift-rhwa-system-tests-main-5\.0-upstream-e2e-nhc-candidate-daily-aws/,
  );
  assert.doesNotMatch(candidates, /e2e-far-daily-aws/);

  const allJobs = renderAllJobsPage(jobs);
  assert.match(allJobs, /All Jobs/);
  assert.match(allJobs, /^## PRs \(general\)$/m);
  assert.match(allJobs, /^## PRs \(by operator\)$/m);
  assert.match(allJobs, /^## Periodics$/m);
  assert.match(allJobs, /^## Other$/m);
  assert.match(allJobs, /presubmit/);
  assert.match(
    allJobs,
    /pull-ci-openshift-rhwa-system-tests-main-5\.0-upstream-e2e-far-aws/,
  );
  assert.doesNotMatch(allJobs, /job-history/);
  const generalIdx = allJobs.indexOf("## PRs (general)");
  const periodicsIdx = allJobs.indexOf("## Periodics");
  const pullIdx = allJobs.indexOf(
    "pull-ci-openshift-rhwa-system-tests-main-5.0-upstream-e2e-far-aws",
  );
  const farDailyIdx = allJobs.indexOf(
    "periodic-ci-openshift-rhwa-system-tests-main-5.0-upstream-e2e-far-daily-aws",
  );
  assert.ok(generalIdx < pullIdx && pullIdx < periodicsIdx);
  assert.ok(periodicsIdx < farDailyIdx);
});

test("version/variant helpers and WAO/interop buckets", () => {
  const {
    versionFromVariant,
    variantDisplayName,
    jobBucket,
    compareVersionsDesc,
  } = require("../scripts/wiki-ci-status.cjs");
  assert.equal(versionFromVariant("5.0-upstream"), "5.0");
  assert.equal(versionFromVariant("4.22-konflux"), "4.22");
  assert.equal(versionFromVariant("5.0"), "5.0");
  assert.equal(versionFromVariant(""), "(no version)");
  assert.equal(variantDisplayName("5.0", "5.0-upstream"), "upstream");
  assert.equal(variantDisplayName("5.0", "5.0"), "default");
  assert.ok(compareVersionsDesc("5.0", "4.22") < 0);

  assert.equal(
    jobBucket({
      name: "periodic-ci-medik8s-workload-availability-operator-main-5.0-install-wao-nmo-daily-aws",
      component: "workload-availability-operator",
      target: "install-wao-nmo-daily-aws",
    }),
    "wao",
  );
  assert.equal(
    jobBucket({
      name: "periodic-ci-openshift-rhwa-system-tests-main-5.0-konflux-e2e-far-nhc-interop-aws",
      component: "rhwa-system-tests",
      target: "e2e-far-nhc-interop-aws",
    }),
    "interop",
  );
  assert.equal(
    jobBucket({
      name: "periodic-ci-openshift-rhwa-system-tests-main-5.0-upstream-e2e-far-daily-aws",
      component: "rhwa-system-tests",
      target: "e2e-far-daily-aws",
    }),
    "operators",
  );
});

const releaseRoot = process.env.RELEASE_DIR;
const releaseAvailable = Boolean(
  releaseRoot && fs.existsSync(String(releaseRoot)),
);

test(
  "discoverJobFiles finds rhwa and medik8s yaml when release fixture exists",
  {
    skip: releaseAvailable
      ? false
      : "set RELEASE_DIR to an openshift/release checkout",
  },
  () => {
    const files = discoverJobFiles(/** @type {string} */ (releaseRoot));
    assert.ok(files.some((file) => file.includes("rhwa-system-tests")));
    assert.ok(files.some((file) => file.includes("fence-agents-remediation")));
    assert.ok(
      !files.some((file) => /system-tests\/OWNERS$/.test(file)),
      "OWNERS-only dirs must not contribute files",
    );

    const jobs = loadAllJobs(/** @type {string} */ (releaseRoot));
    assert.ok(jobs.length > 0);
    assert.ok(jobs.some((job) => job.scheduleClass === "daily"));
    assert.ok(jobs.some((job) => job.scheduleClass === "weekly"));
    assert.ok(jobs.some((job) => job.type === "presubmit"));
  },
);

test("updateWiki is idempotent and skips unchanged files", () => {
  const wikiDir = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-ci-"));
  try {
    fs.writeFileSync(
      path.join(wikiDir, "Home.md"),
      "## Previous Versions\n\nmanual\n",
      "utf8",
    );

    /** @type {import('../scripts/wiki-ci-status.cjs').DiscoveredJob[]} */
    const jobs = [
      {
        name: "periodic-ci-medik8s-workload-availability-operator-main-5.0-install-wao-nmo-daily-aws",
        type: "periodic",
        org: "medik8s",
        repo: "workload-availability-operator",
        component: "workload-availability-operator",
        variant: "5.0",
        target: "install-wao-nmo-daily-aws",
        cron: "0 4 * * *",
        scheduleClass: "daily",
        sourceFile: "x",
      },
    ];

    const first = updateWiki(wikiDir, jobs);
    assert.deepEqual(first.changed.sort(), [
      "All-Jobs.md",
      "Candidates.md",
      "E2E-Coverage.md",
      "Home.md",
      "Weekly-CI-Status.md",
    ]);

    const home = fs.readFileSync(path.join(wikiDir, "Home.md"), "utf8");
    assert.match(home, new RegExp(escapeRegex(DAILY_START)));
    assert.match(home, /Previous Versions/);
    assert.match(home, /manual/);

    const second = updateWiki(wikiDir, jobs);
    assert.deepEqual(second.changed, []);
    assert.deepEqual(second.skipped.sort(), [
      "All-Jobs.md",
      "Candidates.md",
      "E2E-Coverage.md",
      "Home.md",
      "Weekly-CI-Status.md",
    ]);
  } finally {
    fs.rmSync(wikiDir, { recursive: true, force: true });
  }
});

test("isBuildJob detects prowgen build presubmits only", () => {
  const buildPresubmit = (/** @type {string} */ name) =>
    /** @type {import("../scripts/wiki-ci-status.cjs").DiscoveredJob} */ ({
      name,
      type: "presubmit",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      sourceFile: "x",
    });

  assert.ok(
    isBuildJob(
      buildPresubmit(
        "pull-ci-medik8s-node-healthcheck-operator-main-5.0-images",
      ),
    ),
  );
  assert.ok(
    isBuildJob(
      buildPresubmit(
        "pull-ci-medik8s-node-healthcheck-operator-main-5.0-ci-bundle-my-bundle",
      ),
    ),
  );
  assert.ok(
    isBuildJob(
      buildPresubmit(
        "pull-ci-medik8s-workload-availability-operator-main-5.0-ci-index",
      ),
    ),
  );
  assert.ok(
    !isBuildJob(
      buildPresubmit(
        "pull-ci-medik8s-node-healthcheck-operator-main-5.0-e2e-system-tests-nhc-pr-aws",
      ),
    ),
  );
  assert.ok(
    !isBuildJob(
      buildPresubmit("pull-ci-medik8s-must-gather-main-verify-gather-script"),
    ),
  );
  assert.ok(
    !isBuildJob({
      name: "periodic-ci-medik8s-node-healthcheck-operator-medik8s-5.8-5.0-e2e-system-tests-nhc-daily-aws",
      type: "periodic",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      sourceFile: "x",
    }),
  );
});

test("renderAllJobsPage omits build presubmits but keeps test presubmits", () => {
  /** @type {import('../scripts/wiki-ci-status.cjs').DiscoveredJob[]} */
  const jobs = [
    {
      name: "pull-ci-medik8s-node-healthcheck-operator-main-5.0-images",
      type: "presubmit",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "[images]",
      optional: true,
      alwaysRun: true,
      sourceFile: "x",
    },
    {
      name: "pull-ci-medik8s-node-healthcheck-operator-main-5.0-ci-bundle-my-bundle",
      type: "presubmit",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "my-bundle",
      optional: true,
      alwaysRun: true,
      sourceFile: "x",
    },
    {
      name: "pull-ci-medik8s-node-healthcheck-operator-main-5.0-e2e-system-tests-nhc-pr-aws",
      type: "presubmit",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "e2e-system-tests-nhc-pr-aws",
      optional: true,
      alwaysRun: false,
      sourceFile: "x",
    },
  ];

  const page = renderAllJobsPage(jobs);
  assert.match(page, /excluding prowgen build jobs/);
  assert.match(page, /e2e-system-tests-nhc-pr-aws/);
  assert.doesNotMatch(page, /main-5\.0-images/);
  assert.doesNotMatch(page, /ci-bundle-my-bundle/);
  assert.doesNotMatch(page, /main-5\.0-ci-index/);
});

test("branchFromJobName extracts the branch segment", () => {
  assert.equal(
    branchFromJobName({
      name: "pull-ci-medik8s-node-healthcheck-operator-main-5.0-e2e-system-tests-nhc-pr-aws",
      type: "presubmit",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "e2e-system-tests-nhc-pr-aws",
      sourceFile: "x",
    }),
    "main",
  );
  assert.equal(
    branchFromJobName({
      name: "periodic-ci-medik8s-node-healthcheck-operator-medik8s-5.8-5.0-e2e-system-tests-nhc-daily-aws",
      type: "periodic",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "e2e-system-tests-nhc-daily-aws",
      sourceFile: "x",
    }),
    "medik8s-5.8",
  );
});

test("compareE2eBranches orders main first, then versions descending", () => {
  const { compareE2eBranches } = require("../scripts/wiki-ci-status.cjs");
  const branches = [
    "release-0.10",
    "medik8s-5.8",
    "release-0.12",
    "main",
    "release-0.11",
    "medik8s-5.9",
  ];
  assert.deepEqual(branches.sort(compareE2eBranches), [
    "main",
    "medik8s-5.9",
    "medik8s-5.8",
    "release-0.12",
    "release-0.11",
    "release-0.10",
  ]);
});

test("renderE2ECoveragePage renders lane cells, missing branches, and warnings", () => {
  /** @type {import('../scripts/wiki-ci-status.cjs').DiscoveredJob[]} */
  const jobs = [
    {
      name: "pull-ci-medik8s-node-healthcheck-operator-main-5.0-e2e-system-tests-nhc-pr-aws",
      type: "presubmit",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "e2e-system-tests-nhc-pr-aws",
      optional: true,
      alwaysRun: false,
      sourceFile: "x",
    },
    {
      name: "periodic-ci-medik8s-node-healthcheck-operator-main-5.0-e2e-system-tests-nhc-upstream-pr-upgrade",
      type: "periodic",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "e2e-system-tests-nhc-upstream-pr-upgrade",
      cron: "0 6 * * *",
      scheduleClass: "daily",
      sourceFile: "x",
    },
    {
      name: "periodic-ci-medik8s-node-healthcheck-operator-medik8s-5.8-5.0-e2e-system-tests-nhc-daily-aws",
      type: "periodic",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "e2e-system-tests-nhc-daily-aws",
      cron: "0 4 * * *",
      scheduleClass: "daily",
      branch: "medik8s-5.8",
      sourceFile: "x",
    },
    {
      name: "periodic-ci-medik8s-node-healthcheck-operator-release-0.11-4.21-e2e-nhc-daily-aws",
      type: "periodic",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "4.21",
      target: "e2e-nhc-daily-aws",
      cron: "0 4 * * *",
      scheduleClass: "daily",
      branch: "release-0.11",
      sourceFile: "x",
    },
    {
      name: "periodic-ci-medik8s-node-healthcheck-operator-medik8s-5.9-5.1-e2e-system-tests-nhc-daily-aws",
      type: "periodic",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.1",
      target: "e2e-system-tests-nhc-daily-aws",
      cron: "0 2 * * *",
      scheduleClass: "daily",
      branch: "medik8s-5.9",
      sourceFile: "x",
    },
    {
      name: "periodic-ci-openshift-rhwa-system-tests-main-5.0-konflux-e2e-nhc-weekly-aws",
      type: "periodic",
      org: "openshift",
      repo: "rhwa-system-tests",
      component: "rhwa-system-tests",
      variant: "5.0-konflux",
      target: "e2e-nhc-weekly-aws",
      cron: "0 16 * * 5",
      scheduleClass: "weekly",
      sourceFile: "x",
    },
    {
      name: "periodic-ci-openshift-rhwa-system-tests-main-5.0-disconnected-e2e-nhc-weekly-aws-disconnected",
      type: "periodic",
      org: "openshift",
      repo: "rhwa-system-tests",
      component: "rhwa-system-tests",
      variant: "5.0-disconnected",
      target: "e2e-nhc-weekly-aws-disconnected",
      cron: "0 0 * * 3",
      scheduleClass: "weekly",
      sourceFile: "x",
    },
    {
      name: "pull-ci-medik8s-node-healthcheck-operator-main-5.0-images",
      type: "presubmit",
      org: "medik8s",
      repo: "node-healthcheck-operator",
      component: "node-healthcheck-operator",
      variant: "5.0",
      target: "[images]",
      optional: true,
      alwaysRun: true,
      sourceFile: "x",
    },
  ];

  const page = renderE2ECoveragePage(jobs, {
    branchesByRepo: {
      "node-healthcheck-operator": {
        branches: [
          "main",
          "medik8s-5.8",
          "medik8s-5.9",
          "release-0.10",
          "release-0.11",
          "release-0.12",
        ],
        kindE2e: ["main", "medik8s-5.8", "medik8s-5.9", "release-0.12"],
      },
    },
  });

  assert.match(page, /^# E2E Coverage$/m);
  assert.match(page, /## Operator branches/);
  assert.match(page, /## Lanes/);
  assert.match(page, /\| connected \| connected \| `C` /);
  assert.match(page, /\| konflux \| konflux \| `K` /);
  assert.match(page, /\| disconnected \| konflux-disconnected \| `D` /);
  assert.match(page, /\| upstream \| upstream-quay \| `U` /);
  assert.ok(
    page.includes(
      "| NHC — Node Health Check | main (kind) | 5.0 | K\\* D\\* | U | C |",
    ),
    "main row lists lanes per cadence",
  );
  assert.ok(
    page.includes("| 〃 | medik8s-5.9 (kind) | 5.1 | ❌ | C | ❌ |"),
    "branch at the newest OCP version has no rhwa lanes yet",
  );
  assert.ok(
    page.includes("| 〃 | medik8s-5.8 (kind) | 5.0 | K\\* D\\* | C | ❌ |"),
    "rhwa weekly lanes are starred",
  );
  assert.ok(
    page.includes("| 〃 | release-0.12 (kind) | — | ❌ | ❌ | ❌ |"),
    "newest release branch sorts before release-0.11",
  );
  assert.ok(
    page.includes("| 〃 | release-0.11 (legacy) | 4.21 | ❌ | C | ❌ |"),
    "legacy branch is marked and lists only the C lane",
  );
  assert.ok(
    page.includes("| 〃 | release-0.10 (legacy) | — | ❌ | ❌ | ❌ |"),
    "oldest expected release branch is marked as legacy",
  );
  assert.match(
    page,
    /not intended to cover the two oldest `release-\*` branches per core operator/,
  );
  assert.match(page, /e2e on \*\*Kind\*\* via GitHub Actions/);

  assert.match(page, /## Lane matrix by OCP version/);
  assert.ok(
    page.includes("| 5.0 | K (NHC) D (NHC) | C (NHC) | C (NHC) | — | NHC |"),
    "one row per OCP version lists lanes per cadence column",
  );
  assert.ok(
    page.includes("| 4.21 | — | C (NHC) | — | — | NHC |"),
    "connected-only version shows a single lane in the daily column",
  );
  assert.ok(
    page.includes(
      "| 5.1 | — | C (NHC) | — | konflux, konflux-disconnected, upstream-quay | NHC |",
    ),
    "planned lanes are listed in their own column with updated names",
  );
  assert.match(
    page,
    /The planned 5\.1 lanes: `konflux`, `konflux-disconnected`, `upstream-quay`/,
  );
  assert.match(
    page,
    /No Konflux builds are available for OCP 5\.1 and above yet/,
  );

  assert.match(page, /## ⚠️ Coverage warnings/);
  assert.match(page, /No e2e PR job runs automatically/);
  assert.match(
    page,
    /Branches without any Prow CI jobs\*\*: NHC `release-0\.12`, NHC `release-0\.10`/,
  );
  assert.doesNotMatch(page, /main-5\.0-images/);
});

/**
 * @param {string} value
 * @returns {string}
 */
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
