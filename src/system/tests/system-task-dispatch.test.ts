/*
<MODULE_CONTRACT>
<purpose>RFC-1509 acceptance tests for system.task.dispatch — product
resolution, edge gates, brief leak checks, branch/worktree creation,
git-exclusion of .forge/task/ and the launcher argv.</purpose>
<non-goals>
  <item>Not a contract source of truth — the implementation under test owns the behaviour.</item>
</non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>RFC-1509: step 5 — dispatch acceptance tests</item>
  <item>RFC-1509: implement RFC-1509 — system task queue, dispatch briefs and task reports</item>
  <item>RFC-1509: close RFC-1509 review r1 findings — mark-failed escape, open-error refusal, dry-run coverage</item>
  <item>RFC-1616: close RFC-1616 r13 trust-boundary counterexamples</item>
  <item>RFC-0043: cover business-roster dispatch resolution and roster precedence over legacy local folders.</item>
</CHANGE_SUMMARY>
*/

// @vitest-environment node

import { describe, expect, it } from "vitest";

import { gitExec } from "../../flow/tests/helpers.ts";
import { runSystemTaskDispatch } from "../handlers/system-task-dispatch.ts";
import { readTask } from "../task-store.ts";
import {
  BUSINESS_CONTROL_PLANE_YAML,
  businessRosterFor,
  localMapFor,
  makeContext,
  makeProduct,
  makeSystemRepo,
  readyBrief,
  taskYaml,
  VALID_EDGES_YAML,
  VALID_PRODUCTS_YAML,
  VALID_SYSTEM_YAML,
} from "./helpers.ts";

function input(flags: Record<string, string | string[] | boolean>) {
  return { argv: [], flags };
}

interface DispatchFixture {
  systemRoot: string;
  productRoot: string;
}

/** System repo + governed alpha product + ready T-0001 wired in local map. */
async function dispatchFixture(overrides: Record<string, string> = {}): Promise<DispatchFixture> {
  const productRoot = await makeProduct();
  const systemRoot = await makeSystemRepo({
    "system/system.yaml": VALID_SYSTEM_YAML,
    "system/products.yaml": VALID_PRODUCTS_YAML,
    "system/edges.yaml": VALID_EDGES_YAML,
    "system/products.local.yaml": localMapFor({ alpha: productRoot, beta: "./beta" }),
    "beta/.gitkeep": "",
    "queue/tasks/T-0001.yaml": taskYaml({ state: "ready" }),
    "queue/briefs/T-0001.md": readyBrief(),
    ...overrides,
  });
  return { systemRoot, productRoot };
}

describe("system.task.dispatch", () => {
  it("AC-4/5/6: dispatch opens auto/task-… with task owner, records branch, worktree stays clean", async () => {
    const { systemRoot, productRoot } = await dispatchFixture();
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(0);
    expect(result.data?.dispatched).toBe(true);
    const branch = result.data!.branch!;
    expect(branch).toMatch(/^auto\/task-\d{6}-\d{2}-fixture-task$/);

    // AC-5: the task file records the actual branch + worktree.
    const io = (await import("../../utils/io.ts")).resolveIo(undefined);
    const { task } = await readTask(systemRoot, io, "T-0001");
    expect(task!.state).toBe("dispatched");
    expect(task!.dispatch!.branch).toBe(branch);
    expect(task!.dispatch!.worktree).toBe(result.data!.worktree);
    expect(task!.briefSha256).toMatch(/^[0-9a-f]{64}$/);

    // Registry owner is the task.
    const registry = await io.readFile(`${productRoot}/.git/forge/registry.yaml`);
    expect(registry).toContain(`kind: task`);
    expect(registry).toContain(`id: T-0001`);

    // AC-6: the brief file exists and the worktree is porcelain-clean
    // (.forge/task/ self-hides through its own .gitignore — info/exclude
    // would refuse the evidence channel, CX-141).
    const briefInTree = await io.readFile(`${result.data!.worktree}/.forge/task/brief.md`);
    expect(briefInTree).toContain("forge/dispatch-brief@1");
    const gitignore = await io.readFile(`${result.data!.worktree}/.forge/task/.gitignore`);
    expect(gitignore.trim()).toBe("*");
    const status = await gitExec(result.data!.worktree!, ["status", "--porcelain"]);
    expect(status.stdout.trim()).toBe("");
  });

  it("AC-9: --dry-run validates but opens no branch and writes nothing", async () => {
    const { systemRoot, productRoot } = await dispatchFixture();
    const result = await runSystemTaskDispatch(
      input({ task: "T-0001", "dry-run": true }),
      makeContext(systemRoot),
    );
    expect(result.exitCode).toBe(0);
    const branches = await gitExec(productRoot, ["branch", "--list", "auto/*"]);
    expect(branches.stdout.trim()).toBe("");
    const io = (await import("../../utils/io.ts")).resolveIo(undefined);
    const { task } = await readTask(systemRoot, io, "T-0001");
    expect(task!.state).toBe("ready");
  });

  it("AC-7: a forbidden contract edge refuses dispatch (SYSTEM-TASK-03)", async () => {
    const { systemRoot, productRoot } = await dispatchFixture({
      "system/edges.yaml": `schema: forge/system-edges@1
allowed: []
forbidden:
  - consumer: alpha
    contract: secret-contract
    reason: never
`,
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready", contracts: ["secret-contract"] }),
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(1);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-03")).toBe(true);
    const branches = await gitExec(productRoot, ["branch", "--list", "auto/*"]);
    expect(branches.stdout.trim()).toBe("");
  });

  it("undeclared contract edge warns (SYSTEM-TASK-04) but dispatches", async () => {
    const { systemRoot } = await dispatchFixture({
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready", contracts: ["undeclared-x"] }),
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(0);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-04")).toBe(true);
    expect(result.data?.dispatched).toBe(true);
  });

  it("AC-8: a brief leaking the system id refuses (SYSTEM-TASK-06)", async () => {
    const { systemRoot, productRoot } = await dispatchFixture();
    // Embed the system id (demo-system) in the brief body.
    const { writeFile } = await import("node:fs/promises");
    const path = await import("node:path");
    await writeFile(
      path.join(systemRoot, "queue/briefs/T-0001.md"),
      readyBrief() + "\nContext: the demo-system repository wants this.\n",
    );
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(1);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-06")).toBe(true);
    const branches = await gitExec(productRoot, ["branch", "--list", "auto/*"]);
    expect(branches.stdout.trim()).toBe("");
  });

  it("a brief leaking another product's folder refuses (SYSTEM-TASK-06)", async () => {
    const beta = await makeProduct("forge-beta-");
    const { systemRoot } = await dispatchFixture({
      "system/products.local.yaml": localMapFor({ alpha: await makeProduct(), beta }),
      "queue/briefs/T-0001.md": readyBrief() + `\nSibling checkout: ${beta}\n`,
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(1);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-06")).toBe(true);
  });

  it("dispatch refuses a non-ready task (SYSTEM-TASK-02)", async () => {
    const { systemRoot } = await dispatchFixture({
      "queue/tasks/T-0001.yaml": taskYaml({ state: "proposed" }),
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(1);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-02")).toBe(true);
  });

  it("dispatch refuses a product without a local folder (SYSTEM-TASK-05)", async () => {
    const { systemRoot } = await dispatchFixture({
      "system/products.local.yaml": localMapFor({ beta: "./beta" }),
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(1);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-05")).toBe(true);
  });

  it("AC-10: launcher argv substitutes {worktree} and {task}", async () => {
    const productRoot = await makeProduct();
    const log = `${productRoot}/launcher.log`;
    const systemRoot = await makeSystemRepo({
      "system/system.yaml": VALID_SYSTEM_YAML,
      "system/products.yaml": VALID_PRODUCTS_YAML,
      "system/edges.yaml": VALID_EDGES_YAML,
      "system/products.local.yaml": localMapFor(
        { alpha: productRoot },
        // The log path rides argv $3 — interpolating a Windows path
        // (C:\Users\…) unquoted into the -c string would let sh consume
        // every backslash as an escape.
        ["sh", "-c", 'echo "$1|$2" > "$3"', "sh", "{worktree}", "{task}", log],
      ),
      "beta/.gitkeep": "",
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready" }),
      "queue/briefs/T-0001.md": readyBrief(),
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(0);
    expect(result.data?.launcherRan).toBe(true);
    expect(result.data?.launcherExit).toBe(0);
    const { readFile } = await import("node:fs/promises");
    const logged = await readFile(log, "utf8");
    expect(logged.trim()).toBe(`${result.data!.worktree}|T-0001`);
  });

  it("a failed worktree-setup hook leaves the task ready and writes nothing (FLOW-OPEN-07)", async () => {
    const { systemRoot, productRoot } = await dispatchFixture();
    const { mkdir, writeFile } = await import("node:fs/promises");
    const path = await import("node:path");
    await mkdir(path.join(productRoot, "hooks"), { recursive: true });
    await writeFile(path.join(productRoot, "hooks", "worktree-setup.sh"), "exit 7\n");
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(1);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "FLOW-OPEN-07")).toBe(true);
    expect(result.data?.dispatched).toBe(false);
    const io = (await import("../../utils/io.ts")).resolveIo(undefined);
    const { task } = await readTask(systemRoot, io, "T-0001");
    expect(task!.state).toBe("ready");
    expect(task!.dispatch).toBeNull();
    // The launcher must not run into the broken worktree.
    expect(result.data?.launcherRan).toBe(false);
  });

  it("dispatch --dry-run exercises the governed check — an ungoverned folder fails", async () => {
    const { mkdtemp } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const ungoverned = await mkdtemp(path.join(os.tmpdir(), "ungoverned-"));
    const { systemRoot } = await dispatchFixture({
      "system/products.local.yaml": localMapFor({ alpha: ungoverned }),
    });
    const result = await runSystemTaskDispatch(
      input({ task: "T-0001", "dry-run": true }),
      makeContext(systemRoot),
    );
    expect(result.exitCode).toBe(1);
    expect(
      result.data?.diagnostics.some(
        (d) => d.ruleId === "FLOW-OPEN-06" || d.ruleId === "FLOW-OPEN-01",
      ),
    ).toBe(true);
  });

  it("a brief whose frontmatter names a different task refuses (SYSTEM-TASK-02)", async () => {
    const { systemRoot } = await dispatchFixture({
      "queue/briefs/T-0001.md": readyBrief("T-0099"),
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(1);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-02")).toBe(true);
  });

  it("a brief naming the resolved sibling folder refuses (SYSTEM-TASK-06)", async () => {
    const { mkdtemp } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const betaParent = await mkdtemp(path.join(os.tmpdir(), "beta-parent-"));
    const beta = path.join(betaParent, "beta-checkout");
    await (await import("node:fs/promises")).mkdir(beta, { recursive: true });
    const { systemRoot } = await dispatchFixture({
      "system/products.local.yaml": localMapFor({ alpha: await makeProduct(), beta }),
      "queue/briefs/T-0001.md": readyBrief() + `\nSibling checkout lives at ${beta}\n`,
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(1);
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-06")).toBe(true);
  });

  it("launcher non-zero exit warns SYSTEM-TASK-09 but the task stays dispatched", async () => {
    const productRoot = await makeProduct();
    const systemRoot = await makeSystemRepo({
      "system/system.yaml": VALID_SYSTEM_YAML,
      "system/products.yaml": VALID_PRODUCTS_YAML,
      "system/edges.yaml": VALID_EDGES_YAML,
      "system/products.local.yaml": localMapFor({ alpha: productRoot }, ["sh", "-c", "exit 3"]),
      "beta/.gitkeep": "",
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready" }),
      "queue/briefs/T-0001.md": readyBrief(),
    });
    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));
    expect(result.exitCode).toBe(0);
    expect(result.data?.dispatched).toBe(true);
    expect(result.data?.launcherExit).toBe(3);
    expect(
      result.data?.diagnostics.some(
        (d) => d.ruleId === "SYSTEM-TASK-09" && d.severity === "warning",
      ),
    ).toBe(true);
  });

  it("business control plane resolves the dispatch product through the roster without products.local.yaml", async () => {
    const productOutside = await makeProduct();
    const systemRoot = await makeSystemRepo({
      "forge.yaml": `profile: system
business:
  schema: forge/business@1
  role: business-control-plane
  mode: direct
  forgeVersion: "11.0.4"
  productsDir: products
  roster: system/business-products.yaml
  exportsDir: exports
`,
      "system/system.yaml": VALID_SYSTEM_YAML,
      "system/products.yaml": VALID_PRODUCTS_YAML,
      "system/edges.yaml": VALID_EDGES_YAML,
      "system/business-products.yaml": `schema: forge/business-roster@1
products:
  - id: alpha
    path: products/alpha
    remote: https://example.invalid/alpha.git
    profile: typescript
    status: active
`,
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready" }),
      "queue/briefs/T-0001.md": readyBrief(),
    });
    const { mkdir, rename } = await import("node:fs/promises");
    const path = await import("node:path");
    const productRoot = path.join(systemRoot, "products", "alpha");
    await mkdir(path.dirname(productRoot), { recursive: true });
    await rename(productOutside, productRoot);

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));

    expect(result.exitCode).toBe(0);
    expect(result.data?.dispatched).toBe(true);
    expect(result.data?.worktree).toContain("alpha@auto-task-");
    expect(result.data?.diagnostics.some((d) => d.ruleId === "SYSTEM-TASK-05")).toBe(false);
  });

  it("a mid-operation product primary refuses dispatch through the central FLOW-OPEN-01 discipline (AC-5)", async () => {
    // AC-5 success-path proof: the central open surface's own semantics
    // (sweepPrimary mid-operation refusal) reach dispatch — before RFC-0045
    // the direct core call skipped them entirely.
    const productOutside = await makeProduct();
    const systemRoot = await makeSystemRepo({
      "forge.yaml": `profile: system
business:
  schema: forge/business@1
  role: business-control-plane
  mode: direct
  forgeVersion: "11.0.4"
  productsDir: products
  roster: system/business-products.yaml
`,
      "system/system.yaml": VALID_SYSTEM_YAML,
      "system/products.yaml": VALID_PRODUCTS_YAML,
      "system/edges.yaml": VALID_EDGES_YAML,
      "system/business-products.yaml": `schema: forge/business-roster@1
products:
  - id: alpha
    path: products/alpha
    remote: https://example.invalid/alpha.git
    profile: typescript
    status: active
`,
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready" }),
      "queue/briefs/T-0001.md": readyBrief(),
    });
    const { mkdir, rename, writeFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const productRoot = path.join(systemRoot, "products", "alpha");
    await mkdir(path.dirname(productRoot), { recursive: true });
    await rename(productOutside, productRoot);
    // Marker-file mid-merge state — the exact signal detectPrimaryMidOperation reads.
    await writeFile(
      path.join(productRoot, ".git", "MERGE_HEAD"),
      "0000000000000000000000000000000000000000\n",
    );

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));

    expect(result.exitCode).toBe(1);
    expect(result.data?.dispatched).toBe(false);
    const diagnostic = result.data?.diagnostics.find((d) => d.ruleId === "FLOW-OPEN-01");
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.message).toContain("mid-merge");
  });

  it("uncertain business discovery without a proven control plane refuses instead of mutating the hub (containment)", async () => {
    // Round-1 F1 regression: a parseable forge.yaml carrying a business key
    // that is not a valid control-plane declaration makes discovery
    // uncertain; with no proven root, delegation would treat the hub itself
    // as the open target. The honest outcome is a typed refusal.
    const { systemRoot } = await dispatchFixture({
      "forge.yaml": `profile: system
business:
  role: managed-product
`,
    });

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));

    expect(result.exitCode).toBe(1);
    expect(result.data?.dispatched).toBe(false);
    const diagnostic = result.data?.diagnostics.find(
      (d) => d.ruleId === "SYSTEM-TASK-05" && d.message.includes("uncertain"),
    );
    expect(diagnostic).toBeDefined();
  });

  it("uncertain discovery below a valid enclosing control plane still refuses (containment ordering)", async () => {
    // Round-2 N1 regression: a malformed intermediate forge.yaml can shadow
    // even a proven enclosing control plane for the strict async discovery
    // the central surface uses — delegation would then mutate the hub.
    const { systemRoot: outerRoot } = await dispatchFixture({
      "forge.yaml": `profile: system
business:
  role: managed-product
`,
    });
    const { mkdtemp, mkdir, rename, writeFile } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const controlPlane = await mkdtemp(path.join(os.tmpdir(), "dispatch-cp-"));
    await writeFile(
      path.join(controlPlane, "forge.yaml"),
      `profile: system
business:
  schema: forge/business@1
  role: business-control-plane
  mode: direct
  forgeVersion: "11.0.4"
  productsDir: products
  roster: system/business-products.yaml
`,
    );
    const nested = path.join(controlPlane, "nested-hub");
    await mkdir(path.dirname(nested), { recursive: true });
    await rename(outerRoot, nested);

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(nested));

    expect(result.exitCode).toBe(1);
    expect(result.data?.dispatched).toBe(false);
    const diagnostic = result.data?.diagnostics.find(
      (d) => d.ruleId === "SYSTEM-TASK-05" && d.message.includes("uncertain"),
    );
    expect(diagnostic).toBeDefined();
  });

  it("a control-plane declaration failing full manifest validation refuses instead of delegating (round-3 F4)", async () => {
    // schema+role match but mode is wrong — the strict async loader rejects
    // such a manifest, so honouring it as proven would split the two
    // discovery implementations and route the mutation into the hub.
    const { systemRoot } = await dispatchFixture({
      "forge.yaml": `profile: system
business:
  schema: forge/business@1
  role: business-control-plane
  mode: session
  forgeVersion: "11.0.4"
  productsDir: products
  roster: system/business-products.yaml
`,
    });

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));

    expect(result.exitCode).toBe(1);
    expect(result.data?.dispatched).toBe(false);
    // Fail-closed at whichever layer fires first: roster resolution rejects
    // the invalid manifest directly, and the discovery strictness parity
    // (schema+role match, full validation fails) backstops the open path.
    const diagnostic = result.data?.diagnostics.find(
      (d) =>
        d.ruleId === "SYSTEM-TASK-05" &&
        (d.message.includes("uncertain") || d.message.includes("invalid forge/business@1")),
    );
    expect(diagnostic).toBeDefined();
  });

  it("business roster resolution wins over a conflicting legacy products.local folder", async () => {
    const productOutside = await makeProduct();
    const { mkdtemp, mkdir, rename } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const staleLocal = await mkdtemp(path.join(os.tmpdir(), "stale-local-alpha-"));
    const systemRoot = await makeSystemRepo({
      "forge.yaml": `profile: system
business:
  schema: forge/business@1
  role: business-control-plane
  mode: direct
  forgeVersion: "11.0.4"
  productsDir: products
  roster: system/business-products.yaml
`,
      "system/system.yaml": VALID_SYSTEM_YAML,
      "system/products.yaml": VALID_PRODUCTS_YAML,
      "system/edges.yaml": VALID_EDGES_YAML,
      "system/products.local.yaml": localMapFor({ alpha: staleLocal }),
      "system/business-products.yaml": `schema: forge/business-roster@1
products:
  - id: alpha
    path: products/alpha
    remote: https://example.invalid/alpha.git
    profile: typescript
    status: active
`,
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready" }),
      "queue/briefs/T-0001.md": readyBrief(),
    });
    const productRoot = path.join(systemRoot, "products", "alpha");
    await mkdir(path.dirname(productRoot), { recursive: true });
    await rename(productOutside, productRoot);

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));

    expect(result.exitCode).toBe(0);
    expect(result.data?.dispatched).toBe(true);
    expect(result.data?.worktree).toContain("alpha@auto-task-");
  });



  it("business roster sibling paths are screened as brief leaks", async () => {
    const productOutside = await makeProduct();
    const systemRoot = await makeSystemRepo({
      "forge.yaml": BUSINESS_CONTROL_PLANE_YAML,
      "system/system.yaml": VALID_SYSTEM_YAML,
      "system/products.yaml": `schema: forge/system-products@1
products:
  - id: alpha
    remote: https://example.invalid/alpha.git
    offers:
      - alpha-contract
`,
      "system/edges.yaml": VALID_EDGES_YAML,
      "system/business-products.yaml": businessRosterFor({
        alpha: "products/alpha",
        beta: "products/beta",
      }),
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready" }),
      "queue/briefs/T-0001.md": `${readyBrief()}
Do not inspect products/beta while implementing this.
`,
    });
    const { mkdir, rename } = await import("node:fs/promises");
    const path = await import("node:path");
    const productRoot = path.join(systemRoot, "products", "alpha");
    await mkdir(path.dirname(productRoot), { recursive: true });
    await rename(productOutside, productRoot);

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));

    expect(result.exitCode).toBe(1);
    expect(result.data?.dispatched).toBe(false);
    const diagnostic = result.data?.diagnostics.find((d) => d.ruleId === "SYSTEM-TASK-06");
    expect(diagnostic?.message).toContain("folder of product 'beta'");
  });

  it("a business control plane refuses dispatch to system-only products absent from the roster (RFC-0045 topology routing)", async () => {
    // RFC-0045 defect 3 regression: the pre-fix shape dispatched through the
    // legacy products.local fallback even when the business roster did not
    // manage the product — a topology-blind mutation bypassing the central
    // flow.open --product discipline. The honest outcome is a typed refusal.
    const { systemRoot } = await dispatchFixture({
      "forge.yaml": `profile: system
business:
  schema: forge/business@1
  role: business-control-plane
  mode: direct
  forgeVersion: "11.0.4"
  productsDir: products
  roster: system/business-products.yaml
`,
      "system/business-products.yaml": `schema: forge/business-roster@1
products: []
`,
    });

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));

    expect(result.exitCode).toBe(1);
    expect(result.data?.dispatched).toBe(false);
    const diagnostic = result.data?.diagnostics.find((d) => d.severity === "error");
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.ruleId).toMatch(/^(BIZ-TARGET|SYSTEM-TASK)/);
  });

  it("an inactive business-roster product refuses dispatch as SYSTEM-TASK-05", async () => {
    const systemRoot = await makeSystemRepo({
      "forge.yaml": `profile: system
business:
  schema: forge/business@1
  role: business-control-plane
  mode: direct
  forgeVersion: "11.0.4"
  productsDir: products
  roster: system/business-products.yaml
`,
      "system/system.yaml": VALID_SYSTEM_YAML,
      "system/products.yaml": VALID_PRODUCTS_YAML,
      "system/edges.yaml": VALID_EDGES_YAML,
      "system/business-products.yaml": `schema: forge/business-roster@1
products:
  - id: alpha
    path: products/alpha
    remote: https://example.invalid/alpha.git
    profile: typescript
    status: frozen
`,
      "queue/tasks/T-0001.yaml": taskYaml({ state: "ready" }),
      "queue/briefs/T-0001.md": readyBrief(),
    });

    const result = await runSystemTaskDispatch(input({ task: "T-0001" }), makeContext(systemRoot));

    expect(result.exitCode).toBe(1);
    expect(result.data?.dispatched).toBe(false);
    const diagnostic = result.data?.diagnostics.find((d) => d.ruleId === "SYSTEM-TASK-05");
    expect(diagnostic?.message).toContain("business roster");
  });

});
