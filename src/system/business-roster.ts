/*
<MODULE_CONTRACT>
<purpose>RFC-0043 system-product checkout resolution. In a business control
plane the forge/business-roster@1 roster is authoritative for active managed
products; products absent from the roster may still resolve through the
legacy system/products.local.yaml map so system-only hubs and migration-era
members remain operable. Legacy standalone system hubs keep products.local.yaml
resolution unchanged.</purpose>
<non-goals>
  <item>No federation edge evaluation and no lifecycle mutation — resolution only.</item>
</non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>RFC-0043: resolve managed-product dispatch targets through the business roster.</item>
  <item>RFC-0043: share roster-first checkout resolution across dispatch, status and collect.</item>
  <item>F-0051: consume the authoritative business manifest schema instead of a stale local copy.</item>
</CHANGE_SUMMARY>
*/

import path from "node:path";
import YAML from "yaml";
import { z } from "zod";

import type { WorkspaceIO } from "../types.ts";
import { loadSystemMap } from "./repo.ts";
import { SYSTEM_ID_PATTERN } from "./schemas.ts";

// Mirrors forge/business@1 from @warpgogol/forge/src/business/types.ts. The
// plugin peer policy spans the whole forge major, so this copy cannot import a
// schema surface introduced mid-major; keep it in sync when the runtime adds
// fields.
const containedPathSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      !value.startsWith("/") &&
      !value.startsWith("\\") &&
      !/^[A-Za-z]:[\\/]/.test(value) &&
      !value.split(/[\\/]/).includes(".."),
    { message: "path must be repository-relative inside the business root" },
  );

const businessDocumentSchemaEntry = z
  .object({
    schema: z.string().min(1),
    template: containedPathSchema,
    rulebook: containedPathSchema,
  })
  .strict();

const businessManifestSchema = z
  .object({
    schema: z.literal("forge/business@1"),
    role: z.literal("business-control-plane"),
    mode: z.literal("direct"),
    forgeVersion: z.string().min(1),
    productsDir: z.literal("products"),
    roster: containedPathSchema,
    exportsDir: z.literal("exports").optional(),
    documents: z.object({ rfc: businessDocumentSchemaEntry.optional() }).strict().optional(),
    validation: z
      .object({
        surfaces: z
          .array(
            z
              .object({
                id: z.string().min(1),
                run: z
                  .string()
                  .refine((value) => value.trim().length > 0, {
                    message: "run must not be empty or whitespace-only",
                  }),
              })
              .strict(),
          )
          .min(1),
      })
      .strict()
      .optional(),
    decisionsDir: containedPathSchema.optional(),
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

export type SystemProductCheckoutResolution =
  | {
      kind: "resolved";
      productRoot: string;
      source: "business-roster" | "products-local";
    }
  | { kind: "none"; reason: string }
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

type BusinessControlPlane =
  | { kind: "none" }
  | { kind: "invalid"; message: string; fixHint?: string }
  | {
      kind: "valid";
      rosterPath: string;
      productsDir: string;
      products: z.infer<typeof businessRosterEntrySchema>[];
    };

async function readBusinessControlPlane(
  root: string,
  io: WorkspaceIO,
): Promise<BusinessControlPlane> {
  const forgeYaml = path.join(root, "forge.yaml");
  let doc: unknown;
  try {
    doc = YAML.parse(await io.readFile(forgeYaml));
  } catch {
    return { kind: "none" };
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
    return { kind: "none" };
  }

  const manifest = businessManifestSchema.safeParse(business);
  if (!manifest.success) {
    return {
      kind: "invalid",
      message: `invalid forge/business@1 in forge.yaml: ${schemaIssues(manifest.error)}`,
      fixHint: "repair the business control-plane block before resolving system task products",
    };
  }

  const rosterRel = manifest.data.roster;
  const rosterPath = insideRoot(root, rosterRel);
  if (rosterPath === null) {
    return {
      kind: "invalid",
      message: `business roster path escapes the control plane: ${rosterRel}`,
      fixHint: "point business.roster at a repository-relative file inside the control plane",
    };
  }
  if (!(await io.exists(rosterPath))) {
    return {
      kind: "invalid",
      message: `business roster is missing at ${path.relative(root, rosterPath)}`,
      fixHint: "restore the forge/business-roster@1 file before resolving system task products",
    };
  }

  let raw: unknown;
  try {
    raw = YAML.parse(await io.readFile(rosterPath));
  } catch (error) {
    return {
      kind: "invalid",
      message: `business roster is not parseable YAML: ${error instanceof Error ? error.message : String(error)}`,
      fixHint: "repair the forge/business-roster@1 file",
    };
  }
  const roster = businessRosterSchema.safeParse(raw);
  if (!roster.success) {
    return {
      kind: "invalid",
      message: `business roster fails forge/business-roster@1: ${schemaIssues(roster.error)}`,
      fixHint: "repair the forge/business-roster@1 file",
    };
  }
  return {
    kind: "valid",
    rosterPath,
    productsDir: manifest.data.productsDir,
    products: roster.data.products,
  };
}

/** Whether the root is a valid direct business control plane. */
export async function isBusinessControlPlane(root: string, io: WorkspaceIO): Promise<boolean> {
  return (await readBusinessControlPlane(root, io)).kind === "valid";
}

/** Repository-relative managed-product container for a business control plane. */
export async function businessControlPlaneProductsDir(
  root: string,
  io: WorkspaceIO,
): Promise<string | null> {
  const business = await readBusinessControlPlane(root, io);
  if (business.kind !== "valid") return null;
  return path.join(root, business.productsDir);
}

/** All roster product paths, including inactive products, for leak screening. */
export async function listBusinessRosterProductPaths(
  root: string,
  io: WorkspaceIO,
): Promise<Record<string, string> | null> {
  const business = await readBusinessControlPlane(root, io);
  if (business.kind !== "valid") return null;
  return Object.fromEntries(business.products.map((product) => [product.id, product.path]));
}

/**
 * Resolve the checkout for a system task product. A valid active business
 * roster entry wins over products.local.yaml; unknown roster products may use
 * the legacy folder map, while inactive/invalid roster entries fail closed.
 */
export async function resolveSystemProductCheckout(
  root: string,
  io: WorkspaceIO,
  productId: string,
): Promise<SystemProductCheckoutResolution> {
  const business = await readBusinessControlPlane(root, io);
  if (business.kind === "invalid") {
    return { kind: "error", message: business.message, ...(business.fixHint ? { fixHint: business.fixHint } : {}) };
  }

  if (business.kind === "valid") {
    const matches = business.products.filter((product) => product.id === productId);
    if (matches.length > 1) {
      return {
        kind: "error",
        message: `duplicate product id '${productId}' in the business roster`,
        fixHint: "make product ids unique in the business roster",
      };
    }
    const entry = matches[0];
    if (entry && entry.status !== "active") {
      return {
        kind: "error",
        message: `product '${productId}' is inactive in the business roster`,
        fixHint: "choose an active managed product or reactivate it in the business roster",
      };
    }
    if (entry) {
      const productRoot = insideRoot(root, entry.path);
      if (productRoot === null) {
        return {
          kind: "error",
          message: `business roster path for '${productId}' escapes the control plane: ${entry.path}`,
          fixHint: "keep managed-product paths repository-relative inside the control plane",
        };
      }
      return { kind: "resolved", productRoot, source: "business-roster" };
    }
  }

  const loaded = await loadSystemMap(root, io);
  const folders = loaded.map?.local?.folders ?? {};
  const folder = Object.prototype.hasOwnProperty.call(folders, productId)
    ? folders[productId]
    : undefined;
  if (folder !== undefined) {
    const trimmed = folder.trim();
    if (trimmed !== "") {
      const productRoot = path.isAbsolute(trimmed) ? trimmed : path.resolve(root, trimmed);
      return { kind: "resolved", productRoot, source: "products-local" };
    }
  }

  return {
    kind: "none",
    reason:
      business.kind === "valid"
        ? `product '${productId}' has no active business-roster entry and no folder in system/products.local.yaml`
        : `product '${productId}' has no folder in system/products.local.yaml`,
  };
}
