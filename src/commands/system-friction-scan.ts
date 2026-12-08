/* RFC-0043: optional forge-system extraction adapter for system.friction.scan. */
import { createForgeSystemModule } from "../system/system.module.js";
import { adaptSystemCommand } from "./system-adapter.js";

const core = (await createForgeSystemModule()).commands.find((command) => command.name === "system.friction.scan");
if (!core) throw new Error("core system command missing: system.friction.scan");

export const command = adaptSystemCommand(core);
export default command;
