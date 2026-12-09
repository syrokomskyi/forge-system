/*
<MODULE_CONTRACT>
<purpose>Resolve the branch that carries canonical committed system evidence.
Session-mode products use develop; direct business control planes use main.
A fallback keeps migration-era and standalone repositories inspectable without
inventing evidence when neither branch exists.</purpose>
<non-goals><item>No checkout or lifecycle mutation — branch selection only.</item></non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>RFC-0043: select committed evidence branches according to system topology.</item>
</CHANGE_SUMMARY>
*/

import { verifierGit } from "../utils/verifier-git.ts";
import type { WorkspaceIO } from "../types.ts";
import { isBusinessControlPlane } from "./business-roster.ts";

/**
 * Canonical committed-evidence branch for this repository. Business control
 * planes are direct-mode authorities whose queue/evidence commits land on
 * `main`; legacy session-mode system hubs and products canonically integrate
 * to `develop`. The opposite branch remains a migration fallback when the
 * preferred branch is absent. If neither exists, the preferred branch name is
 * returned so callers preserve their existing fail-closed unreadable verdict.
 */
export async function committedEvidenceRef(root: string, io: WorkspaceIO): Promise<string> {
  const business = await isBusinessControlPlane(root, io);
  const preferred = business ? ["main", "develop"] : ["develop", "main"];
  const refs = await verifierGit(root, ["for-each-ref", "--format=%(refname:short)", "refs/heads/"]);
  if (refs.exitCode !== 0) return preferred[0]!;
  const branches = new Set(refs.stdout.split("\n").map((line) => line.trim()).filter((line) => line.length > 0));
  return preferred.find((ref) => branches.has(ref)) ?? preferred[0]!;
}
