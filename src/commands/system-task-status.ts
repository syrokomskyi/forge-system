/* RFC-0043: optional forge-system extraction adapter for system.task.status. */
import { createForgeSystemModule } from "../system/system.module.js";
import { adaptSystemCommand } from "./system-adapter.js";

const core = (await createForgeSystemModule()).commands.find((command) => command.name === "system.task.status");
if (!core) throw new Error("core system command missing: system.task.status");

export const command = adaptSystemCommand(core);
export default command;
