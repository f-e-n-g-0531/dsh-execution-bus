import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { diagnoseRootLock } from "../scripts/diagnose-root-lock.mjs";

const lockIn = (root) => path.join(root, ".runtime-owner.lock");
const record = (pid) => JSON.stringify({ pid, version: 1, createdAt: 200, token: "do-not-emit" });

function temp(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "xiaohe-lock-diagnosis-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("absent default path does not initialize storage", (t) => {
  const home = temp(t);
  const result = diagnoseRootLock({ env: { DSH_HOME: home } });
  assert.equal(result.rootSource, "default");
  assert.equal(result.root, path.join(home, "tmp", "xiaohe-runtime", "runs"));
  assert.equal(result.status, "not_observed");
  assert.equal(existsSync(path.join(home, "tmp")), false);
});

test("override reports possible holder without exposing token or changing the lock", (t) => {
  const root = temp(t);
  const target = lockIn(root);
  const original = record(process.pid);
  writeFileSync(target, original);
  const mtime = statSync(target).mtimeMs;
  const result = diagnoseRootLock({ env: { XIAOHE_RUNTIME_DIR: root }, now: () => 450 });
  assert.equal(result.rootSource, "override");
  assert.equal(result.status, "possibly_held");
  assert.equal(result.ageMs, 250);
  assert.doesNotMatch(JSON.stringify(result), /do-not-emit/);
  assert.equal(readFileSync(target, "utf8"), original);
  assert.equal(statSync(target).mtimeMs, mtime);
  const denied = diagnoseRootLock({ env: { XIAOHE_RUNTIME_DIR: root }, probe: () => "unknown" });
  assert.equal(denied.status, "unknown");
  assert.equal(denied.pidObservation, "unknown");
});

test("an exited child is only a possibly stale lock", async (t) => {
  const root = temp(t);
  const child = spawn(process.execPath, ["-e", ""]);
  await once(child, "exit");
  const target = lockIn(root);
  writeFileSync(target, record(child.pid));
  const result = diagnoseRootLock({ env: { XIAOHE_RUNTIME_DIR: root } });
  assert.ok(["possibly_stale", "possibly_held", "unknown"].includes(result.status));
  assert.equal(result.status, {not_observed: "possibly_stale", observed: "possibly_held", unknown: "unknown"}[result.pidObservation]);
  // Deterministic classification even if the OS assigned the PID again.
  assert.equal(diagnoseRootLock({ env: { XIAOHE_RUNTIME_DIR: root }, probe: () => "not_observed" }).status, "possibly_stale");
  assert.equal(readFileSync(target, "utf8"), record(child.pid));
});

test("malformed, oversized and non-file locks remain unknown and untouched", (t) => {
  const root = temp(t);
  const target = lockIn(root);
  const input = { env: { XIAOHE_RUNTIME_DIR: root }, probe: () => assert.fail("must not probe") };
  for (const text of ["broken", " ".repeat(1025), record(0)]) {
    writeFileSync(target, text);
    assert.equal(diagnoseRootLock(input).reason, "invalid_record");
    assert.equal(readFileSync(target, "utf8"), text);
  }
  rmSync(target);
  mkdirSync(target);
  assert.equal(diagnoseRootLock(input).reason, "not_regular_file");
  assert.ok(statSync(target).isDirectory());
});

test("changes during probe suppress stale conclusions", (t) => {
  const root = temp(t);
  const target = lockIn(root);
  writeFileSync(target, record(process.pid));
  const observed = diagnoseRootLock({ env: { XIAOHE_RUNTIME_DIR: root }, probe: () => {
    writeFileSync(target, "replacement");
    return "not_observed";
  }});
  assert.equal(observed.status, "unknown");
  assert.equal(observed.reason, "changed_during_read");
  assert.equal(readFileSync(target, "utf8"), "replacement");
});
