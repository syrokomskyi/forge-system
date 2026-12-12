/*
<MODULE_CONTRACT>
<purpose>system.task.status (RFC-1509) — read-only projection of every task
plus the product-side flow facts for dispatched work. The system task file
is authoritative for the state; the product layer adds registry/journal
evidence: branch registered, integrated/discarded per journal, orphaned
(no registry entry AND no journal integrate/discard for dispatch.branch),
or unknown when the product repo cannot be read.</purpose>
<non-goals>
  <item>Never mutates — no task writes, no registry writes.</item>
</non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>RFC-1509: step 3 — system.task.status handler</item>
  <item>RFC-1509: implement RFC-1509 — system task queue, dispatch briefs and task reports</item>
  <item>RFC-1509: close RFC-1509 review r1 findings — mark-failed escape, open-error refusal, dry-run coverage</item>
  <item>RFC-1509: address RFC-1509 review r2 — mark-failed without product, journal-read warning, status map diagnostics, V-49 deviations</item>
  <item>RFC-0043: skip product checkout probes for terminal integrated/verified/done tasks.</item>
</CHANGE_SUMMARY>
*/

import { resolveIo } from "../../utils/io.ts";
import type {
  Diagnostic,
  ForgeCommandInput,
  ForgeCommandResult,
  ForgeRuntimeContext,
} from "../../types.ts";
import { collectFlowStatus } from "../../flow/handlers/flow-status.ts";
import { commonGitDir, readJournal } from "../../flow/registry.ts";
import { resolveSystemProductCheckout } from "../business-roster.ts";
import { assertSystemRepository, loadSystemMap } from "../repo.ts";
import type { SystemTask } from "../task-schemas.ts";
import { listTasks, readTask } from "../task-store.ts";

export type TaskProductStatus =
  | "registered"
  | "integrated"
  | "discarded"
  | "orphaned"
  | "unknown"
  | "not-dispatched"
  | "completed-elsewhere";

export interface TaskStatusRow {
  id: string;
  title: string;
  product: string;
  kind: string;
  state: SystemTask["state"];
  branch: string | null;
  productStatus: TaskProductStatus;
  productMessage: string | null;
  completion?: "elsewhere";
  completedElsewhere?: string;
  previousDispatchBranch?: string;
}

export interface SystemTaskStatusResult {
  command: "system.task.status";
  tasks: TaskStatusRow[];
  diagnostics: Diagnostic[];
}

function flagString(input: ForgeCommandInput, name: string): string | null {
  const v = input.flags[name];
  return typeof v === "string" && v.length > 0 ? v : null;
}

export async function runSystemTaskStatus(
  input: ForgeCommandInput,
  context: ForgeRuntimeContext,
): Promise<ForgeCommandResult<SystemTaskStatusResult>> {
  const io = resolveIo(context.io);
  const root = context.workspaceRoot;
  const diagnostics: Diagnostic[] = [];

  const refusalDiag = await assertSystemRepository(root, io);
  if (refusalDiag) diagnostics.push(refusalDiag);

  const only = flagString(input, "task");
  let tasks: SystemTask[] = [];
  if (diagnostics.every((d) => d.severity !== "error")) {
    if (only !== null) {
      const read = await readTask(root, io, only);
      if (read.diagnostic) diagnostics.push(read.diagnostic);
      if (read.task) tasks = [read.task];
    } else {
      const listed = await listTasks(root, io);
      diagnostics.push(...listed.diagnostics);
      tasks = listed.tasks;
    }
  }

  let map: Awaited<ReturnType<typeof loadSystemMap>>["map"] = null;
  if (tasks.length > 0) {
    const loaded = await loadSystemMap(root, io);
    // Surface map-load diagnostics — a corrupt products.local.yaml must not
    // masquerade as a plain "no folder" productMessage below.
    diagnostics.push(...loaded.diagnostics);
    map = loaded.map;
  }

  const rows: TaskStatusRow[] = [];
  const reportedCheckoutErrors = new Set<string>();
  for (const task of tasks) {
    const row: TaskStatusRow = {
      id: task.id,
      title: task.title,
      product: task.product,
      kind: task.kind,
      state: task.state,
      branch: task.dispatch?.branch ?? null,
      productStatus: "not-dispatched",
      productMessage: null,
    };
    const last = task.history.at(-1);
    const external = task.state === "done" && last?.from === "ready" && last.to === "done" ? last.completedElsewhere : undefined;
    if (external) {
      row.completion = "elsewhere";
      row.completedElsewhere = external;
      row.productStatus = "completed-elsewhere";
      row.branch = null;
      if (task.dispatch) row.previousDispatchBranch = task.dispatch.branch;
    } else if (
      task.dispatch !== null &&
      (task.state === "integrated" || task.state === "verified" || task.state === "done")
    ) {
      // Terminal queue states already prove the integration transition. Do
      // not re-scan the product checkout on every dashboard read — retired
      // or protected members may be huge or deliberately unavailable.
      row.productStatus = "integrated";
    } else if (task.dispatch !== null && task.state !== "cancelled") {
      const resolution = await resolveSystemProductCheckout(root, io, task.product);
      if (resolution.kind === "error") {
        row.productStatus = "unknown";
        row.productMessage = resolution.message;
        if (!reportedCheckoutErrors.has(resolution.message)) {
          reportedCheckoutErrors.add(resolution.message);
          diagnostics.push({
            ruleId: "SYSTEM-TASK-05",
            severity: "error",
            message: resolution.message,
            ...(resolution.fixHint ? { fixHint: resolution.fixHint } : {}),
          });
        }
      } else if (resolution.kind === "none" || map === null) {
        row.productStatus = "unknown";
        row.productMessage =
          map === null
            ? "system map failed to load — see diagnostics"
            : resolution.kind === "none"
              ? resolution.reason
              : "product checkout is unresolvable";
      } else {
        const productRoot = resolution.productRoot;
        try {
          const status = await collectFlowStatus(productRoot, io);
          const entry = status.data.branches.find(
            (b) => b.registered && b.name === task.dispatch!.branch,
          );
          let journalEvent: "integrate" | "discard" | null = null;
          let journalReadable = true;
          try {
            const common = await commonGitDir(io, productRoot);
            const events = await readJournal(io, common);
            const found = events.find(
              (e) =>
                (e.event === "integrate" || e.event === "discard") &&
                e.branch === task.dispatch!.branch,
            );
            journalEvent = found?.event === "discard" ? "discard" : found ? "integrate" : null;
          } catch {
            journalReadable = false;
          }
          if (status.registryError !== null || !journalReadable) {
            // Orphaned is a negative claim — corrupt evidence must not assert it.
            row.productStatus = "unknown";
            row.productMessage = status.registryError
              ? `product registry is corrupt: ${status.registryError.message}`
              : "product journal is unreadable";
          } else if (entry !== undefined) {
            row.productStatus = "registered";
            row.productMessage = `worktree ${entry.worktree ?? "(none)"}`;
          } else if (journalEvent === "integrate") {
            row.productStatus = "integrated";
          } else if (journalEvent === "discard") {
            row.productStatus = "discarded";
          } else {
            row.productStatus = "orphaned";
            row.productMessage = `branch ${task.dispatch.branch} has no registry entry and no journal integrate/discard event`;
          }
        } catch (error) {
          row.productStatus = "unknown";
          row.productMessage = `product repo unreadable: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    }
    rows.push(row);
  }

  const errors = diagnostics.filter((d) => d.severity === "error").length;
  return {
    data: { command: "system.task.status", tasks: rows, diagnostics },
    exitCode: errors > 0 ? 1 : 0,
    summary: `system.task.status: ${rows.length} task(s)${errors > 0 ? ` — ${errors} error(s)` : ""}`,
  };
}
