import { mkdtemp, readFile, writeFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runInstallSmoke } from "./install-smoke.mjs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { npm, report } from "./npm.mjs";
import { satisfies } from "semver";
assert.ok(
  process.argv.length <= 3,
  "Usage: npm run test:install -- [local.tgz]",
);
const root = process.cwd(),
  temp = await mkdtemp(path.join(tmpdir(), "execution-bus-install-"));
try {
  const archive = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(
        temp,
        report(
          npm([
            "pack",
            "--ignore-scripts",
            "--json",
            "--pack-destination",
            temp,
          ]),
        ).filename,
      );
  assert.ok(archive.endsWith(".tgz") && (await stat(archive)).isFile());
  const expected = JSON.parse(await readFile("package.json", "utf8"));
  // Install the exact byte snapshot we hashed, even if another pack replaces the source path.
  const bytes = await readFile(archive);
  const snapshot = path.join(temp, "candidate-snapshot.tgz");
  await writeFile(snapshot, bytes, { flag: "wx" });
  console.log(
    "Candidate SHA256:",
    createHash("sha256").update(bytes).digest("hex"),
  );
  await writeFile(
    path.join(temp, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  // A real host install supplies one coherent SDK set. Resolving these wide
  // peer ranges freely lets npm mix alpha/rc packages from different releases.
  const hostTarget = "0.2.3-alpha.2";
  const hostPins = {
    "@deepseek-ai/cordis": "4.2.0-alpha.1",
    "@deepseek-ai/cordis-plugin-include": "1.2.0-alpha.1",
  };
  const specs = Object.keys(expected.peerDependencies).filter(name => name !== "@deepseek-ai/dsh-tool-registry-ptc").map((name) =>
    name + "@" + (hostPins[name] ?? hostTarget),
  );
  // Match the loader in the locked alpha.2 host SDK instead of allowing its
  // optional peer range to pull a newer loader requiring Cordis alpha.2.
  specs.push("@deepseek-ai/cordis-plugin-loader@1.2.0-alpha.1");
  npm(
    [
      "install",
      "--ignore-scripts",
      "--save-exact",
      "--no-audit",
      "--no-fund",
      ...specs,
    ],
    temp,
  );
  npm(
    [
      "install",
      "--ignore-scripts",
      "--omit=dev",
      "--no-audit",
      "--no-fund",
      snapshot,
    ],
    temp,
  );
  const installed = path.join(temp, "node_modules/@feng0531/dsh-execution-bus");
  const actual = JSON.parse(
    await readFile(path.join(installed, "package.json"), "utf8"),
  );
  assert.equal(actual.name, expected.name);
  assert.equal(actual.version, expected.version);
  assert.deepEqual(actual.peerDependencies, expected.peerDependencies);
  for (const [name, range] of Object.entries(expected.peerDependencies)) {
    if (name === "@deepseek-ai/dsh-tool-registry-ptc") continue; // Absent on the locked alpha.2 host.
    const peer = JSON.parse(
      await readFile(
        path.join(temp, "node_modules", name, "package.json"),
        "utf8",
      ),
    );
    assert.ok(
      satisfies(peer.version, range),
      "Installed host peer outside declared range: " + name + "@" + peer.version,
    );
    if (!name.startsWith("@deepseek-ai/dsh-")) continue;
    assert.equal(
      peer.version,
      hostTarget,
      "Installed host peer differs from the pinned SDK set: " + name,
    );
  }
  console.log(
    "Production host peers verified as one coherent DSH " + hostTarget + " set",
  );
  // A fresh child process rooted outside this checkout prevents resolving source devDependencies.
  const source = `import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import * as plugin from './node_modules/@feng0531/dsh-execution-bus/dist/plugin.js';
const preset=await import('./node_modules/@feng0531/dsh-execution-bus/dist/preset.js');assert.equal(preset.PRESET_ID,'xiao-he-runtime');assert.equal(preset.derivePreset('[]').plugins.at(-1).name,'@feng0531/dsh-execution-bus/mode');const mode=await import('@feng0531/dsh-execution-bus/mode');const legacy=await import('@feng0531/dsh-execution-bus/test-mode');assert.equal(mode,legacy);assert.equal(mode.apply,legacy.apply);
assert.equal(plugin.name,'xiao-he-runtime');assert.deepEqual(plugin.inject,['tools','systemPrompt','agents','agentPresets','workingDirectory']);const localeManifest=JSON.parse(readFileSync('./node_modules/@feng0531/dsh-execution-bus/package.json','utf8'));assert.equal(localeManifest.exports['./locale/*.json'],'./locale/*.json');const localeEn=JSON.parse(readFileSync('./node_modules/@feng0531/dsh-execution-bus/locale/en.json','utf8')).meta;const localeZh=JSON.parse(readFileSync('./node_modules/@feng0531/dsh-execution-bus/locale/zh.json','utf8')).meta;assert.equal(localeEn.title,'萧何 / Xiao He');assert.equal(localeZh.title,'萧何 / Xiao He');assert.match(localeEn.description,/DAG/);assert.match(localeZh.description,/DAG/);assert.deepEqual(mode.inject,plugin.inject);const tools=[];const disposers=[];
plugin.apply({effect(fn){disposers.push(fn())},tools:{register(t){tools.push(t)}}});assert.deepEqual(tools.map(t=>t.name).sort(),['runtime_acknowledge','runtime_cancel','runtime_capabilities','runtime_decision','runtime_handoff','runtime_notification','runtime_query','runtime_result','runtime_resume','runtime_review','runtime_run','runtime_status','runtime_task']);const run=tools.find(t=>t.name==='runtime_run');assert.equal(typeof run.execute,'function');
await assert.rejects(run.execute({},{}),/OWNING_SESSION_REQUIRED/);for(const dispose of disposers)await dispose();
const acceptance=await import('./node_modules/@feng0531/dsh-execution-bus/scripts/acceptance-report.mjs');const template=acceptance.createTemplate({packageName:'@feng0531/dsh-execution-bus',version:'fixture',candidateSha256:'a'.repeat(64)});assert.equal(acceptance.evaluateReport(template).ready,false);await import('./node_modules/@feng0531/dsh-execution-bus/scripts/pilot-report.mjs');const manifest=await import('./node_modules/@feng0531/dsh-execution-bus/scripts/pilot-manifest.mjs');assert.equal(manifest.checkManifest(manifest.createTemplate('a'.repeat(64)),'a'.repeat(64)).evidenceReady,false);await import('./node_modules/@feng0531/dsh-execution-bus/scripts/benchmark-runtime.mjs');await import('./node_modules/@feng0531/dsh-execution-bus/scripts/session-metrics.mjs');const rootLock=await import('./node_modules/@feng0531/dsh-execution-bus/scripts/diagnose-root-lock.mjs');assert.equal(typeof rootLock.diagnoseRootLock,'function');
console.log('Production-only entries, registration and offline tool imports passed (stub host, not live DSH)');
`;
  await writeFile(path.join(temp, "verify.mjs"), source);
  const child = runInstallSmoke("verify.mjs", temp);
  if (child.error) throw child.error;
  assert.equal(child.status, 0);
} finally {
  assert.ok(temp.startsWith(path.join(tmpdir(), "execution-bus-install-")));
  await rm(temp, { recursive: true, force: true });
}
