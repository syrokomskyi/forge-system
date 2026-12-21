/*
<MODULE_CONTRACT>
<purpose>Packed-artifact closure tests for @warpgogol/forge-system — prove the npm tarball loads as a consumer plugin and declares the core peer contract it actually uses.</purpose>
<non-goals>
  <item>No monorepo-source plugin-load proof — the consumer install sees only packed tarballs.</item>
</non-goals>
<CHANGE_SUMMARY>
  <item>RFC-0043: repair vNext packed plugin closure coverage</item>
</CHANGE_SUMMARY>
</MODULE_CONTRACT>
*/

// Defect: wave8-forge-system-closure (published @warpgogol/forge-system@2.0.0
// fails plugin loading against @warpgogol/forge@11.0.0); pre-fix sha
// 11b7020fcbb836a89bb14c6355ef9683e472462a.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

const PACKAGE_ROOT = path.join(import.meta.dirname, "..", "..", "..");
const MONOREPO_ROOT = path.join(PACKAGE_ROOT, "..", "..");
const FORGE_PACKAGE_ROOT = path.join(MONOREPO_ROOT, "packages", "forge");
const isMonorepoLayout = existsSync(path.join(MONOREPO_ROOT, "pnpm-workspace.yaml"));

const CHILD_ENV = {
  ...process.env,
  NPM_TOKEN: "",
  NODE_AUTH_TOKEN: "",
  GITHUB_TOKEN: "",
};

interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

function runCapture(command: string, args: string[], cwd: string): RunResult {
  const result = spawnSync(command, args, {
    cwd,
    env: CHILD_ENV,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function runOrThrow(command: string, args: string[], cwd: string): RunResult {
  const result = runCapture(command, args, cwd);
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed in ${cwd} with exit ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
  return result;
}

function packPackage(packageRoot: string, destination: string): string {
  const packed = runOrThrow("pnpm", ["pack", "--pack-destination", destination], packageRoot).stdout.trim();
  const filename = packed.split("\n").at(-1)?.trim();
  if (!filename) throw new Error(`pnpm pack produced no tarball name for ${packageRoot}`);
  const tarball = path.isAbsolute(filename) ? filename : path.join(destination, filename);
  if (!existsSync(tarball)) throw new Error(`pnpm pack did not create ${tarball}`);
  return tarball;
}

describe.skipIf(!isMonorepoLayout)("packed forge-system artifact", () => {
  it("declares peer and loader ranges for the forge major whose internal modules it imports", () => {
    const systemPackage = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as {
      peerDependencies?: Record<string, string>;
    };
    const corePackage = JSON.parse(readFileSync(path.join(FORGE_PACKAGE_ROOT, "package.json"), "utf8")) as {
      version: string;
    };
    const pluginManifest = parseYaml(readFileSync(path.join(PACKAGE_ROOT, "forge.plugin.yaml"), "utf8")) as {
      forgeRange?: string;
    };
    // The ranges must ADMIT the running core, not pin it in lockstep: a
    // caret-only declaration against the previous major is what broke plugin
    // loading the day core shipped a new major (wave8 at 11.0.0, again at
    // 12.0.0). The loader grammar is a single term (^x.y.z | >=x.y.z | exact);
    // the npm peer range additionally admits ||-compound terms.
    const parseVersion = (v: string): [number, number, number] => {
      const m = v.match(/^(\d+)\.(\d+)\.(\d+)$/);
      if (!m) throw new Error(`unparseable version: ${v}`);
      return [Number(m[1]), Number(m[2]), Number(m[3])];
    };
    const cmpVersions = (a: [number, number, number], b: [number, number, number]): number => {
      for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
      return 0;
    };
    const termAdmits = (version: string, term: string): boolean => {
      const v = parseVersion(version);
      if (term.startsWith("^")) {
        const rp = parseVersion(term.slice(1));
        if (cmpVersions(v, rp) < 0) return false;
        if (rp[0] > 0) return v[0] === rp[0];
        if (rp[1] > 0) return v[0] === 0 && v[1] === rp[1];
        return cmpVersions(v, rp) === 0;
      }
      if (term.startsWith(">=")) return cmpVersions(v, parseVersion(term.slice(2))) >= 0;
      return cmpVersions(v, parseVersion(term)) === 0;
    };
    const rangeAdmits = (version: string, range: string): boolean =>
      range.split("||").some((term) => termAdmits(version, term.trim()));

    const peerRange = systemPackage.peerDependencies?.["@warpgogol/forge"];
    expect(peerRange, "peerDependencies must declare @warpgogol/forge").toBeDefined();
    expect(
      rangeAdmits(corePackage.version, peerRange!),
      `peer range ${peerRange} must admit running core ${corePackage.version}`,
    ).toBe(true);
    expect(pluginManifest.forgeRange, "forge.plugin.yaml must declare forgeRange").toBeDefined();
    expect(pluginManifest.forgeRange!.split("||").length, "the loader grammar is single-term").toBe(1);
    expect(
      rangeAdmits(corePackage.version, pluginManifest.forgeRange!),
      `loader range ${pluginManifest.forgeRange} must admit running core ${corePackage.version}`,
    ).toBe(true);
  });

  it("loads through a clean consumer CLI install without plugin-load errors", async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "forge-system-packed-"));
    try {
      runOrThrow("pnpm", ["run", "build"], FORGE_PACKAGE_ROOT);
      runOrThrow("pnpm", ["run", "build"], PACKAGE_ROOT);
      const forgeTarball = packPackage(FORGE_PACKAGE_ROOT, tmp);
      const systemTarball = packPackage(PACKAGE_ROOT, tmp);

      writeFileSync(
        path.join(tmp, "package.json"),
        `${JSON.stringify(
          {
            name: "forge-system-packed-consumer",
            private: true,
            type: "module",
            devDependencies: {
              "@warpgogol/forge": `file:${forgeTarball}`,
              "@warpgogol/forge-system": `file:${systemTarball}`,
            },
          },
          null,
          2,
        )}\n`,
      );
      writeFileSync(
        path.join(tmp, "forge.yaml"),
        ['schema: forge/config@1', "plugins:", '  - "@warpgogol/forge-system"', ""].join("\n"),
      );
      runOrThrow("pnpm", ["install", "--ignore-scripts", "--no-frozen-lockfile"], tmp);

      const forgeBin = path.join(tmp, "node_modules", ".bin", "forge");
      const registryRun = runCapture(forgeBin, ["command.registry.export", "--json"], tmp);
      expect(registryRun.status).toBe(0);
      expect(registryRun.stderr).not.toContain("plugin load failed");
      const registry = JSON.parse(registryRun.stdout) as { commands?: Array<{ name?: string }> };
      expect(registry.commands?.some((command) => command.name === "system.map.validate")).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 240_000);
});
