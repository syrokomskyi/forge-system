/*
<MODULE_CONTRACT>
<purpose>test-fixture wiring for forge-system flow suites — the same primary-install fakes and session helpers the core suite uses, wired through the internal forge test-harness channel.</purpose>
<non-goals>
  <item>Do not broaden this module's scope beyond its exports — sibling responsibilities live in their own modules of the same package.</item>
</non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>Compass hygiene remediation — no product-local RFC governs this change; the work is central WP-1 validation substance clearance under the business control plane.</item>
</CHANGE_SUMMARY>
*/

export * from "@warpgogol/forge/internal/os/flow/tests/helpers";
