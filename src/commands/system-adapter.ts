/*
<MODULE_CONTRACT>
<purpose>RFC-0043 extraction adapter — expose the legacy advanced system-federation command implementations through the optional forge-system plugin instead of the core Forge command registry.</purpose>
<non-goals>
  <item>No core command registration — src/command-modules.ts no longer activates system.* by default.</item>
</non-goals>
</MODULE_CONTRACT>
<CHANGE_SUMMARY>
  <item>Compass hygiene remediation — no product-local RFC governs this change; the work is central WP-1 validation substance clearance under the business control plane.</item>
</CHANGE_SUMMARY>
*/

import type { ForgeCommandDefinition, ForgeFlagValue, ForgeRuntimeContext } from "@warpgogol/forge";
import type { CommandModule, CommandResult, PluginContext } from "@warpgogol/forge/sdk";

export function adaptSystemCommand(core: ForgeCommandDefinition): CommandModule {
  const metadata = core as Partial<CommandModule>;
  return {
    id: core.name,
    scope: "system",
    description: core.description,
    flags: metadata.flags,
    reads: metadata.reads,
    writes: metadata.writes,
    generates: metadata.generates,
    mutatesState: metadata.mutatesState,
    requiresNetwork: metadata.requiresNetwork,
    envInputs: metadata.envInputs,
    contract: metadata.contract,
    rules: metadata.rules,
    coverage: metadata.coverage,
    coverageNote: metadata.coverageNote,
    timeoutMs: metadata.timeoutMs,
    longRunning: metadata.longRunning,
    async run(ctx: PluginContext, args: Record<string, unknown>): Promise<CommandResult> {
      const runtime: ForgeRuntimeContext = {
        workspaceRoot: ctx.paths.root(),
        logger: {
          section: (message) => ctx.log.info(message),
          info: (message) => ctx.log.info(message),
          warn: (message) => ctx.log.warn(message),
          error: (message) => ctx.log.error(message),
          success: (message) => ctx.log.info(message),
        },
        dryRun: args["dry-run"] === true,
        outputFormat: args["json"] === true ? "json" : "pretty",
      };
      const executed = await core.execute(
        { argv: [], flags: args as Record<string, ForgeFlagValue> },
        runtime,
      );
      if (!executed) {
        return { status: "fail", message: `${core.name}: executor returned no result`, data: {}, violations: [] };
      }
      const result = executed;
      return {
        status: (result.exitCode ?? 1) === 0 ? "pass" : "fail",
        message: result.summary,
        data: typeof result.data === "object" && result.data !== null ? (result.data as Record<string, unknown>) : {},
        violations: (Array.isArray((result.data as { diagnostics?: unknown[] } | undefined)?.diagnostics)
          ? ((result.data as { diagnostics: Array<{ ruleId: string; message: string; severity?: string; file?: string }> }).diagnostics)
          : []
        ).map((d) => ({
          ruleId: d.ruleId,
          message: d.message,
          severity: d.severity === "error" ? "blocking" : "advisory",
          file: d.file,
        })),
      };
    },
  };
}
