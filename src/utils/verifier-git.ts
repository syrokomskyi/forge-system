/*
<MODULE_CONTRACT>
<purpose>verifier-git — barrel re-exporting the public surface of its module cluster</purpose>
<non-goals>
  <item>Do not broaden this module's scope beyond its exports — sibling responsibilities live in their own modules of the same package.</item>
</non-goals>
</MODULE_CONTRACT>
<KEY_DECISIONS>
  <item>One implementation shared through the internal re-export — the hardened git primitives exist exactly once in the monorepo.</item>
</KEY_DECISIONS>
<CHANGE_SUMMARY>
  <item>Compass hygiene remediation — no product-local RFC governs this change; the work is central WP-1 validation substance clearance under the business control plane.</item>
</CHANGE_SUMMARY>
*/

export * from "@warpgogol/forge/internal/src/utils/verifier-git";
