/*
<MODULE_CONTRACT>
<purpose>RFC-0043 business-roster product resolution for system task dispatch. In a business control plane the roster is the authority for managed-product checkout paths; legacy system hubs keep products.local.yaml resolution in the caller.</purpose>
<non-goals>
  <item>No federation edge evaluation and no lifecycle mutation — resolution only.</item>
</non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>RFC-0043: resolve managed-product dispatch targets through the business roster.</item>
</CHANGE_SUMMARY>
*/

import path from "node:path";
import YAML from "yaml";
import { z } from "zod";

import type { WorkspaceIO } from "../types.ts";
import { SYSTEM_ID_PATTERN } from "./schemas.ts";

const businessManifestSchema = z
  .object({
    schema: z.literal("forge/business@1"),
    role: z.literal("business-control-plane"),
    mode: z.literal("direct"),
    forgeVersion: z.string().min(1),
    productsDir: z.literal("products"),
    roster: z.string().min(1),
  })
  .strict();

const businessRosterEntrySchema = z
  .object({
    id: z.string().regex(SYSTEM_ID_PATTERN),
    path: z.string().min(1),
    remote: z.string().nullable().default(null),
    profile: z.string().min(1),
    status: z.enum(["active", "frozen", "extracted"]).default("active"),
    federation: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const businessRosterSchema = z
  .object({
    schema: z.literal("forge/business-roster@1"),
    products: z.array(businessRosterEntrySchema),
  })
  .strict();

export type BusinessRosterProductResolution =
  | { kind: "not-business" }
  | { kind: "resolved"; productRoot: string }
  | { kind: "error"; message: string; fixHint?: string };

function schemaIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues
    .map((issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

function insideRoot(root: string, rel: string): string | null {
  if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) return null;
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, rel);
  const relative = path.relative(resolvedRoot, resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return resolved;
}

/**
 * Resolve a managed product through forge/business-roster@1 when `root` is a
 * business control plane. Returns `not-business` for legacy standalone system
 * hubs so the caller can keep its products.local.yaml behavior.
 */
export async function resolveBusinessRosterProduct(
  root: string,
  io: WorkspaceIO,
  productId: string,
): Promise<BusinessRosterProductResolution> {
  const forgeYaml = path.join(root, "forge.yaml");
  let doc: unknown;
  try {
    doc = YAML.parse(await io.readFile(forgeYaml));
  } catch {
    return { kind: "not-business" };
  }
  const business =
    doc !== null && typeof doc === "object" && !Array.isArray(doc)
      ? (doc as Record<string, unknown>)["business"]
      : undefined;
  if (
    business === undefined ||
    business === null ||
    typeof business !== "object" ||
    Array.isArray(business) ||
    (business as Record<string, unknown>)["schema"] !== "forge/business@1"
  ) {
    return { kind: "not-business" };
  }

  const manifest = businessManifestSchema.safeParse(business);
  if (!manifest.success) {
    return {
      kind: "error",
      message: `invalid forge/business@1 in forge.yaml: ${schemaIssues(manifest.error)}`,
      fixHint: "repair the business control-plane block before dispatching system tasks",
    };
  }

  const rosterRel = manifest.data.roster;
  const rosterPath = insideRoot(root, rosterRel);
  if (rosterPath === null) {
    return {
      kind: "error",
      message: `business roster path escapes the control plane: ${rosterRel}`,
      fixHint: "point business.roster at a repository-relative file inside the control plane",
    };
  }
  if (!(await io.exists(rosterPath))) {
    return {
      kind: "error",
      message: `business roster is missing at ${path.relative(root, rosterPath)}`,
      fixHint: "restore the forge/business-roster@1 file before dispatching system tasks",
    };
  }

  let raw: unknown;
  try {
    raw = YAML.parse(await io.readFile(rosterPath));
  } catch (error) {
    return {
      kind: "error",
      message: `business roster is not parseable YAML: ${error instanceof Error ? error.message : String(error)}`,
      fixHint: "repair the forge/business-roster@1 file",
    };
  }
  const roster = businessRosterSchema.safeParse(raw);
  if (!roster.success) {
    return {
      kind: "error",
      message: `business roster fails forge/business-roster@1: ${schemaIssues(roster.error)}`,
      fixHint: "repair the forge/business-roster@1 file",
    };
  }

  const matches = roster.data.products.filter((product) => product.id === productId);
  if (matches.length > 1) {
    return {
      kind: "error",
      message: `duplicate product id '${productId}' in the business roster`,
      fixHint: "make product ids unique in the business roster",
    };
  }
  const entry = matches[0];
  if (!entry || entry.status !== "active") {
    return {
      kind: "error",
      message: `product '${productId}' is unknown or inactive in the business roster`,
      fixHint: "choose an active managed product or register it in the business roster",
    };
  }

  const productRoot = insideRoot(root, entry.path);
  if (productRoot === null) {
    return {
      kind: "error",
      message: `business roster path for '${productId}' escapes the control plane: ${entry.path}`,
      fixHint: "keep managed-product paths repository-relative inside the control plane",
    };
  }
  try {
    if (!(await io.stat(productRoot)).isDirectory) {
      return {
        kind: "error",
        message: `business roster path for '${productId}' is not a directory: ${productRoot}`,
      };
    }
  } catch {
    return {
      kind: "error",
      message: `business roster path for '${productId}' does not exist: ${productRoot}`,
    };
  }
  return { kind: "resolved", productRoot };
}
