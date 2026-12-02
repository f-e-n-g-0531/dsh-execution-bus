import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseIterations } from "../dev/benchmark-query.mjs";

const script = fileURLToPath(new URL("../dev/benchmark-query.mjs", import.meta.url));

test("query benchmark bounds repeat count and does not accept input paths", () => {
  assert.equal(parseIterations([]), 5);
  assert.equal(parseIterations(["--iterations", "10"]), 10);
  for (const args of [["--iterations", "0"], ["--iterations", "11"], ["--iterations", "1.0"], ["--root", "."]])
    assert.throws(() => parseIterations(args), /QUERY_BENCHMARK_INVALID_OPTIONS/);
});

test("query benchmark checks old actions, deep pages and separates timed and instrumented data", { timeout: 120000 }, () => {
  const run = (...flags) => JSON.parse(execFileSync(process.execPath, [script, ...flags, "--smoke", "--iterations", "1"],
    { encoding: "utf8", timeout: 55000 }));
  const timed = run();
  const counted = run("--fs-counts");
  assert.equal(timed.verified, true);
  assert.equal(counted.verified, true);
  assert.equal(timed.mode, "timing");
  assert.equal(timed.profile, "smoke");
  assert.equal(counted.profile, "smoke");
  assert.ok(timed.scenarios.every((scenario) => scenario.records === 40));
  assert.equal(counted.mode, "fs-counts");
  assert.equal(timed.artifactSha256, counted.artifactSha256);
  assert.equal(timed.harnessSha256, counted.harnessSha256);
  assert.match(timed.artifactSha256, /^[a-f0-9]{64}$/);
  assert.equal(timed.samples.length, 8);
  assert.deepEqual(timed.samples.map((s) => s.expected), counted.samples.map((s) => s.expected));
  const deep = timed.samples.find((s) => s.scenario === "mixed-large-deep");
  const sparse = timed.samples.find((s) => s.scenario === "mixed-large");
  assert.deepEqual(deep.expected.runIds, ["run-query-00000018", "run-query-00000016"]);
  assert.deepEqual(sparse.expected.runIds, ["run-query-00000006", "run-query-00000004"]);
  assert.equal(sparse.expected.scannedCount, 20);
  assert.equal(sparse.expected.matchedCount, 4);
  for (const sample of timed.samples) {
    assert.ok(Number.isFinite(sample.operationMs) && sample.operationMs >= 0);
    assert.ok(Number.isFinite(sample.immediateDelayMs) && sample.immediateDelayMs >= 0);
    assert.equal(sample.fs, undefined);
  }
  for (const sample of counted.samples) {
    assert.ok(sample.fs.readSync.calls > 0);
    assert.equal(sample.fs.readSync.failures, 0);
    assert.equal(sample.operationMs, undefined);
  }
});
