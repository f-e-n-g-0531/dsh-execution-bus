import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadRuntime, measureBlocking, runtimeArtifactDigest } from "../scripts/benchmark-runtime.mjs";

import { measureFsCalls } from "./fs-probe.mjs";

const dist = new URL("../dist/", import.meta.url);
const owner = "query-benchmark-owner";
const payload = "x".repeat(48 * 1024);
const presets = [
  { name: "small-history", records: 100, multiOwner: false, payloadBytes: 16, offset: 0 },
  { name: "mixed-small", records: 1000, multiOwner: true, payloadBytes: 16, offset: 0 },
  { name: "mixed-large", records: 1000, multiOwner: true, payloadBytes: payload.length, offset: 0 },
  { name: "mixed-large-deep", records: 1000, multiOwner: true, payloadBytes: payload.length, offset: 400, view: "review" },
];

// CI verifies the same invariants without thousands of fsyncs per job.
const smokePresets = presets.map((scenario) => ({
  ...scenario, records: 40, offset: scenario.offset === 0 ? 0 : 10,
}));

function harnessDigest() {
  const hash = createHash("sha256");
  for (const name of ["./benchmark-query.mjs", "../scripts/benchmark-runtime.mjs", "./fs-probe.mjs"]) {
    const bytes = readFileSync(new URL(name, import.meta.url));
    hash.update(`${name}\0${bytes.length}\0`).update(bytes);
  }
  return hash.digest("hex");
}

export function parseIterations(args) {
  if (args.length === 0) return 5;
  if (args.length === 2 && args[0] === "--iterations" && /^(?:[1-9]|10)$/.test(args[1])) return Number(args[1]);
  throw Error("QUERY_BENCHMARK_INVALID_OPTIONS: use --iterations 1..10");
}

function seedScenario(runtime, store, scenario) {
  const owners = [];
  const tasks = [];
  const reviews = [];
  const plan = runtime.parsePlan({ steps: [{ id: "read", tool: "read", input: {} }] });
  for (let i = 0; i < scenario.records; i++) {
    const runId = `run-query-${String(i).padStart(8, "0")}`;
    // Four sparse owner matches at old positions; extra failures belong to peer owners.
    const own = !scenario.multiOwner || i % 2 === 0;
    const failed = own ? i < 8 && i % 2 === 0 : i % 51 === 1;
    const time = 1_700_000_000_000 + i;
    if (own) owners.push(runId);
    if (own) (failed ? tasks : reviews).unshift(runId);
    store.save({
      version: 1, runId, ownerSessionId: own ? owner : `peer-${i % 3}`,
      plan, state: failed ? "failed" : "succeeded", createdAt: time, updatedAt: time + 1, finishedAt: time + 1,
      steps: [{ id: "read", tool: "read", state: failed ? "failed" : "succeeded", attempts: 1,
        startedAt: time, finishedAt: time + 1 }],
      results: failed ? {} : { read: { value: payload.slice(0, scenario.payloadBytes) } },
    });
  }
  const review = scenario.view === "review";
  const matched = review ? reviews : tasks;
  return { scannedCount: owners.length, matchedCount: matched.length,
    groups: { needsAction: tasks.length, review: reviews.length },
    runIds: matched.slice(scenario.offset, scenario.offset + 2),
    action: review ? "review_results" : "inspect_failure",
    state: review ? "succeeded" : "failed",
    hasMore: scenario.offset + 2 < matched.length };
}

function verify(result, expected) {
  if (!result || result.kind !== "owner_metadata_query" ||
      result.scannedCount !== expected.scannedCount || result.matchedCount !== expected.matchedCount ||
      result.groups.needsAction !== expected.groups.needsAction || result.groups.review !== expected.groups.review ||
      result.hasMore !== expected.hasMore || result.runs.length !== expected.runIds.length ||
      ["invalidRecords", "oversizedRecords", "readFailures", "writeFailures"].some((key) => result.diagnostics[key] !== 0)) return false;
  return result.runs.every((r, i) => r.runId === expected.runIds[i] && r.action.kind === expected.action &&
    r.state === expected.state && !Object.hasOwn(r, "results") && !Object.hasOwn(r, "ownerSessionId"));
}

async function pair(runtime, scenario, iteration, countFs) {
  const root = mkdtempSync(path.join(os.tmpdir(), "xiaohe-bench-query-"));
  let service;
  try {
    const store = new runtime.RunStore(root);
    service = new runtime.RuntimeService({}, store);
    // Seed after startup maintenance so an explicit backlog is measured, not pruned at construction.
    const expected = seedScenario(runtime, store, scenario);
    const input = { view: scenario.view ?? "needs_action", limit: 2, offset: scenario.offset };
    const exec = { agent: { id: owner }, signal: new AbortController().signal };
    const invoke = () => service.query(input, exec);
    const measure = countFs ? measureFsCalls : measureBlocking;
    const first = await measure(invoke);
    const repeat = await measure(invoke);
    return [["first", first], ["repeat", repeat]].map(([phase, sample]) => {
      const outcome = sample.failed ? "query_error" : verify(sample.value, expected) ? "verified" : "mismatch";
      const reading = countFs
        ? { fs: Object.fromEntries(Object.entries(sample.calls).map(([name, { calls, failures }]) => [name, { calls, failures }])) }
        : { operationMs: sample.operationMs, immediateDelayMs: sample.eventLoopProbeDelayMs };
      return { scenario: scenario.name, iteration, phase, outcome, ...reading, expected };
    });
  } finally {
    try { await service?.dispose(); } finally { rmSync(root, { recursive: true, force: true }); }
  }
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return { min: sorted[0], median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2, max: sorted.at(-1) };
}

export async function runQueryBenchmark(iterations, countFs = false, smoke = false) {
  const scenarios = smoke ? smokePresets : presets;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 10) throw Error("QUERY_BENCHMARK_INVALID_OPTIONS");
  const artifactSha256 = runtimeArtifactDigest(dist);
  const harnessSha256 = harnessDigest();
  const runtime = await loadRuntime();
  const samples = [];
  // Rotate scenario order so no scenario is always first in the process.
  for (let i = 0; i < iterations; i++)
    for (let j = 0; j < scenarios.length; j++) samples.push(...await pair(runtime, scenarios[(i + j) % scenarios.length], i + 1, countFs));
  if (runtime.artifactDigest !== artifactSha256 || runtimeArtifactDigest(dist) !== artifactSha256 || harnessDigest() !== harnessSha256)
    throw Error("QUERY_BENCHMARK_INPUT_CHANGED");
  const summary = scenarios.flatMap(({ name }) => ["first", "repeat"].map((phase) => {
    const rows = samples.filter((sample) => sample.scenario === name && sample.phase === phase);
    const verified = rows.filter((sample) => sample.outcome === "verified");
    return { scenario: name, phase, attempted: rows.length, verified: verified.length,
      ...(!countFs && { operationMs: distribution(verified.map((sample) => sample.operationMs)),
        immediateDelayMs: distribution(verified.map((sample) => sample.immediateDelayMs)) }) };
  }));
  return { version: 1, node: process.version, platform: process.platform, arch: process.arch,
    artifactSha256, harnessSha256, mode: countFs ? "fs-counts" : "timing", iterations, profile: smoke ? "smoke" : "full", scenarios, samples, summary,
    verified: samples.every((sample) => sample.outcome === "verified") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    const countFs = args.includes("--fs-counts");
    const smoke = args.includes("--smoke");
    if (countFs) args.splice(args.indexOf("--fs-counts"), 1);
    if (smoke) args.splice(args.indexOf("--smoke"), 1);
    const report = await runQueryBenchmark(parseIterations(args), countFs, smoke);
    console.log(JSON.stringify(report, null, 2));
    if (!report.verified) process.exitCode = 2;
  } catch {
    console.error("QUERY_BENCHMARK_FAILED: check options, built dist, and temporary storage");
    process.exitCode = 1;
  }
}
