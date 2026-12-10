/*
<MODULE_CONTRACT>
<purpose>index — the public surface barrel of the forge-system package, re-exporting the system module factory, repository assertions and system-map loaders.</purpose>
<non-goals>
  <item>Do not broaden this module's scope beyond its exports — sibling responsibilities live in their own modules of the same package.</item>
</non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>Compass hygiene remediation — no product-local RFC governs this change; the work is central WP-1 validation substance clearance under the business control plane.</item>
</CHANGE_SUMMARY>
*/

export { createForgeSystemModule } from "./system/system.module.js";
export {
  assertSystemRepository,
  edgeVerdict,
  loadSystemMap,
  validateSystemMap,
  type EdgeVerdict,
  type SystemMap,
  type SystemMapLoadResult,
} from "./system/repo.js";
