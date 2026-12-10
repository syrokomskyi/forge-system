/*
<MODULE_CONTRACT>
<purpose>declares and implements command for the forge-system package surface within the forge-system package of the forge monorepo.</purpose>
<non-goals>
  <item>Do not broaden this module's scope beyond its exports — sibling responsibilities live in their own modules of the same package.</item>
</non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>Compass hygiene remediation — no product-local RFC governs this change; the work is central WP-1 validation substance clearance under the business control plane.</item>
</CHANGE_SUMMARY>
*/

/* RFC-0043: optional forge-system extraction adapter for system.product.register. */
import { createForgeSystemModule } from "../system/system.module.js";
import { adaptSystemCommand } from "./system-adapter.js";

const core = (await createForgeSystemModule()).commands.find((command) => command.name === "system.product.register");
if (!core) throw new Error("core system command missing: system.product.register");

export const command = adaptSystemCommand(core);
export default command;
