import {
  closeSync, constants, fstatSync, lstatSync, openSync, readSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const LOCK_NAME = ".runtime-owner.lock";
const MAX_BYTES = 1024;
const sameFile = (a, b) => a.isFile() && b.isFile() &&
  ["dev", "ino", "size", "mtimeNs", "ctimeNs"].every((key) => a[key] === b[key]);

function observePid(pid) {
  try {
    process.kill(pid, 0);
    return "observed";
  } catch (error) {
    return error?.code === "ESRCH" ? "not_observed" : "unknown";
  }
}

/** A local observation only, not a lease check or recovery authorization. */
export function diagnoseRootLock({ env = process.env, now = Date.now, probe = observePid } = {}) {
  const rootSource = env.XIAOHE_RUNTIME_DIR ? "override" : "default";
  // Keep resolution in sync with defaultRunRoot(); this CLI does not load the runtime.
  const root = rootSource === "override" ? path.resolve(env.XIAOHE_RUNTIME_DIR)
    : path.join(env.DSH_HOME ?? path.join(os.homedir(), ".dsh"), "tmp", "xiaohe-runtime", "runs");
  const target = path.join(root, LOCK_NAME);
  const base = { rootSource, root, lockPath: target, verification: "observation_only" };
  const unknown = (reason) => ({ ...base, status: "unknown", reason });
  let initial;
  try {
    initial = lstatSync(target, { bigint: true });
  } catch (error) {
    return error?.code === "ENOENT" ? { ...base, status: "not_observed" }
      : unknown("lookup_failed");
  }
  if (!initial.isFile()) return unknown("not_regular_file");
  if (initial.size > BigInt(MAX_BYTES)) return unknown("invalid_record");
  try {
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0);
    const fd = openSync(target, flags);
    let text;
    try {
      if (!sameFile(initial, fstatSync(fd, { bigint: true }))) return unknown("changed_during_read");
      const bytes = Buffer.alloc(MAX_BYTES + 1);
      let size = 0;
      while (size < bytes.length) {
        const n = readSync(fd, bytes, size, bytes.length - size, null);
        if (n === 0) break;
        size += n;
      }
      if (BigInt(size) !== initial.size ||
          !sameFile(initial, fstatSync(fd, { bigint: true })) ||
          !sameFile(initial, lstatSync(target, { bigint: true }))) return unknown("changed_during_read");
      text = bytes.subarray(0, size).toString("utf8");
    } finally {
      closeSync(fd);
    }
    let lock;
    try { lock = JSON.parse(text); } catch { return unknown("invalid_record"); }
    if (lock?.version !== 1 || !Number.isInteger(lock.pid) || lock.pid < 1 ||
        lock.pid > 0x7fffffff || !Number.isSafeInteger(lock.createdAt) || lock.createdAt < 0 ||
        lock.createdAt > 8.64e15 || typeof lock.token !== "string" || !lock.token) {
      return unknown("invalid_record");
    }
    const probed = probe(lock.pid);
    const pidObservation = probed === "observed" || probed === "not_observed" ? probed : "unknown";
    if (!sameFile(initial, lstatSync(target, { bigint: true }))) return unknown("changed_during_read");
    const status = pidObservation === "observed" ? "possibly_held"
      : pidObservation === "not_observed" ? "possibly_stale" : "unknown";
    const age = now() - lock.createdAt;
    return { ...base, status, pid: lock.pid, pidObservation, createdAt: new Date(lock.createdAt).toISOString(),
      ageMs: age >= 0 ? age : null };
  } catch {
    return unknown("read_or_probe_failed");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) {
    process.stderr.write("Usage: node scripts/diagnose-root-lock.mjs\n");
    process.exitCode = 2;
  } else {
    console.log(JSON.stringify(diagnoseRootLock(), null, 2));
  }
}
