import { test } from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RunStore } from "../dist/runtime/store.js";

const childFile = fileURLToPath(
  new URL("./fixtures/runtime-child.mjs", import.meta.url),
);
async function bounded(promise, label, ms = 8000) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Timed out: " + label)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function launch(root, cwd, scenario, mode, runId = "", entry = childFile) {
  const child = fork(entry, [root, scenario, mode, runId], {
    cwd,
    execArgv: [],
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const queue = [];
  const waiters = new Set();
  let ended = false;
  let failure;
  let killed;
  const closed = new Promise((resolve) => child.once("close", (code, signal) => resolve({ code, signal })));
  const exit = new Promise((resolve) => {
    child.once("exit", (code, signal) => {
      ended = true;
      resolve({ code, signal });
      for (const waiter of waiters)
        waiter.reject(
          Error(
            "Child exited before " + waiter.type + ": " + code + "/" + signal,
          ),
        );
      waiters.clear();
    });
    child.once("error", (error) => {
      failure = error;
      ended = true;
      resolve({ error: error.message });
      for (const waiter of waiters) waiter.reject(error);
      waiters.clear();
    });
  });
  child.on("message", (message) => {
    if (message.type === "fatal") {
      failure = Error(message.error);
      for (const waiter of waiters) waiter.reject(failure);
      waiters.clear();
      return;
    }
    const waiter = [...waiters].find(
      (candidate) => candidate.type === message.type,
    );
    if (waiter) {
      waiters.delete(waiter);
      waiter.resolve(message);
    } else queue.push(message);
  });
  return {
    child,
    exit,
    async message(type) {
      if (failure) throw failure;
      const index = queue.findIndex((message) => message.type === type);
      if (index !== -1) return queue.splice(index, 1)[0];
      if (ended) throw Error("Child already exited before " + type);
      let waiter;
      try {
        return await bounded(
          new Promise((resolve, reject) => {
            waiter = { type, resolve, reject };
            waiters.add(waiter);
          }),
          "child IPC " + type,
        );
      } finally {
        waiters.delete(waiter);
      }
    },
    async go() {
      return new Promise((resolve, reject) =>
        child.send({ type: "go" }, (error) =>
          error ? reject(error) : resolve(),
        ),
      );
    },
    async assertDead() {
      // PID liveness is the production recovery precondition. Never treat errors
      // other than ESRCH as death or reconcile a lock while that PID is alive.
      const deadline = Date.now() + 4000;
      do {
        try { process.kill(child.pid, 0); } catch (error) {
          if (error.code === "ESRCH") return;
          throw error;
        }
        // A reused or not-yet-unobservable PID cannot authorize recovery.
        // Wait for the exact safe condition, never infer death from elapsed time.
        await new Promise(resolve => setTimeout(resolve, 20));
      } while (Date.now() < deadline);
      throw Error("Crash fixture owner PID is still observable: " + child.pid);
    },
    kill() {
      // Bind cleanup to this child lifecycle, not to a PID that may later be reused.
      return killed ??= (async () => {
        if (!ended) assert.equal(child.kill("SIGKILL"), true, "kill must be requested");
        const result = await bounded(exit, "child kill/exit");
        if (result.error) throw Error(result.error);
        await bounded(closed, "child close");
        return result;
      })();
    },
  };
}
function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "xiaohe-crash-"));
  const cwd = path.join(dir, "isolated-cwd");
  const root = path.join(dir, "runs");
  mkdirSync(cwd);
  mkdirSync(root);
  const children = [];
  return {
    dir,
    cwd,
    root,
    spawn(scenario, mode, runId, entry) {
      const handle = launch(root, cwd, scenario, mode, runId, entry);
      children.push(handle);
      return handle;
    },
    effects() {
      return readFileSync(path.join(cwd, "effects.ndjson"), "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    async close() {
      await Promise.all(children.map((handle) => handle.kill()));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test(
  "real crash: durable fast write is never replayed while same-batch slow read is rescheduled",
  { timeout: 30000 },
  async () => {
    const f = fixture();
    try {
      const first = f.spawn("completed-write", "start");
      const ready = await first.message("ready");
      assert.equal(ready.cwd, f.cwd);
      assert.notEqual(ready.cwd, process.cwd());
      await first.go();
      const checkpoint = await first.message("checkpoint");
      const started = await first.message("started");
      assert.equal(checkpoint.runId, started.runId);
      assert.equal(checkpoint.record.state, "running");
      assert.deepEqual(
        checkpoint.record.steps.map((step) => step.state),
        ["succeeded", "running"],
      );
      const store = new RunStore(f.root);
      const durable = store.load(started.runId);
      assert.equal(durable.steps[0].state, "succeeded");
      assert.deepEqual(durable.results.fast.value, {
        tag: "fast",
        content: "result:fast",
      });
      assert.equal(
        f.effects().filter((entry) => entry.tag === "fast").length,
        1,
      );
      // Exit acknowledgement is essential: recovery must not race a live PID.
      await first.kill();
      await first.assertDead();
      assert.equal(
        store.load(started.runId).state,
        "running",
        "SIGKILL must not execute graceful disposal",
      );

      // Test operator reconciliation: child exit acknowledged, checkpoint and
      // recorded effects inspected above. Never remove this lock in production automatically.
      assert.ok(readFileSync(path.join(f.root, ".runtime-owner.lock"), "utf8"));
      rmSync(path.join(f.root, ".runtime-owner.lock"));
      const second = f.spawn("completed-write", "resume", started.runId);
      const recoveryReady = await second.message("ready");
      assert.notEqual(recoveryReady.pid, first.child.pid, "recovery must not reuse owner PID");
      await first.assertDead();
      await second.go();
      const recovered = await second.message("result");
      const exited = await bounded(second.exit, "recovery exit");
      assert.equal(exited.code, 0);
      assert.equal(recovered.before.state, "interrupted");
      assert.deepEqual(
        recovered.before.steps.map((step) => step.state),
        ["succeeded", "unknown"],
      );
      assert.equal(recovered.resumed.state, "succeeded");
      assert.equal(recovered.result.finished, true);
      assert.deepEqual(
        recovered.result.steps.map((step) => step.attempts),
        [1, 2],
      );
      assert.deepEqual(recovered.result.results.fast, durable.results.fast);
      assert.deepEqual(recovered.result.results.slow.value, {
        tag: "slow",
        content: "result:slow",
      });
      const effects = f.effects();
      assert.equal(effects.filter((entry) => entry.tag === "fast").length, 1);
      assert.equal(effects.filter((entry) => entry.tag === "slow").length, 2);
      assert.equal(
        new Set(
          effects
            .filter((entry) => entry.tag === "slow")
            .map((entry) => entry.pid),
        ).size,
        2,
      );
      assert.equal(store.load(started.runId).state, "succeeded");
    } finally {
      await f.close();
    }
  },
);

test(
  "real crash: in-flight unknown write stops resume without replay or unrelated later side effects",
  { timeout: 30000 },
  async () => {
    const f = fixture();
    try {
      const first = f.spawn("inflight-write", "start");
      await first.message("ready");
      await first.go();
      const barrier = await first.message("write-entered");
      const started = await first.message("started");
      assert.equal(barrier.runId, started.runId);
      assert.deepEqual(
        barrier.record.steps.map((step) => step.state),
        ["running", "pending"],
      );
      assert.deepEqual(
        f.effects().map((entry) => entry.tag),
        ["uncertain"],
      );
      await first.kill();
      await first.assertDead();

      // Explicit test-operator reconciliation after confirmed exit and effects inspection.
      assert.ok(readFileSync(path.join(f.root, ".runtime-owner.lock"), "utf8"));
      rmSync(path.join(f.root, ".runtime-owner.lock"));
      const second = f.spawn("inflight-write", "resume", started.runId);
      const recoveryReady = await second.message("ready");
      assert.notEqual(recoveryReady.pid, first.child.pid, "recovery must not reuse owner PID");
      await first.assertDead();
      await second.go();
      const recovered = await second.message("result");
      assert.equal(
        (await bounded(second.exit, "failed recovery exit")).code,
        0,
      );
      assert.equal(recovered.before.state, "interrupted");
      assert.equal(recovered.before.steps[0].state, "unknown");
      assert.equal(recovered.resumed.state, "failed");
      assert.equal(recovered.result.error, "RUNTIME_INTERRUPTED");
      assert.deepEqual(
        recovered.result.steps.map((step) => step.state),
        ["failed", "pending"],
      );
      assert.deepEqual(
        recovered.result.steps.map((step) => step.attempts),
        [1, 0],
      );
      assert.deepEqual(recovered.result.results, {});
      assert.deepEqual(
        f.effects().map((entry) => entry.tag),
        ["uncertain"],
      );
      assert.equal(new RunStore(f.root).load(started.runId).state, "failed");
    } finally {
      await f.close();
    }
  },
);

const pairedChild = fileURLToPath(new URL("./fixtures/paired-read-recovery-child.mjs", import.meta.url));
const pairedFiles = { "fast.txt": "sample A", "slow.txt": "sample B", "after.txt": "sample C" };
const pairedNames = Object.keys(pairedFiles);
const pairedContents = Object.values(pairedFiles);
const pairedOwner = "paired-read-owner";

async function waitForCheckpoint(probe) {
  const deadline = Date.now() + 8000;
  do {
    const checkpoint = probe();
    if (checkpoint) return checkpoint;
    await new Promise((resolve) => setTimeout(resolve, 20));
  } while (Date.now() < deadline);
  assert.fail("No committed fast read while the slow read was held at the interruption boundary");
}

test("paired component crash: native PTC receipts and Runtime checkpoints both preserve completed reads",
  { timeout: 90000 }, async (t) => {
    for (const mode of ["normal", "start"]) {
      for (const arm of ["native", "runtime"]) {
        await t.test(`${arm}: ${mode === "normal" ? "uninterrupted control" : "kill and recover"}`, async () => {
          const f = fixture();
          try {
            for (const [name, content] of Object.entries(pairedFiles)) writeFileSync(path.join(f.cwd, name), content);
            const first = f.spawn(arm, mode, "", pairedChild);
            const { pid } = await first.message("ready");
            assert.equal(pid, first.child.pid);
            await first.go();
            let recoveredFrom, recoveryPid;
            let resultChild = first;
            if (mode === "start") {
              await first.message("entered");
              const store = new RunStore(f.root);
              const receipts = path.join(f.cwd, "native-receipts.ndjson");
              const readReceipts = () => readFileSync(receipts, "utf8").trim().split("\n").map(JSON.parse);
              const checkpoint = await waitForCheckpoint(() => {
                if (arm === "native") return existsSync(receipts) && readReceipts();
                const run = store.list(1, pairedOwner)[0];
                if (run?.steps[0].state === "succeeded") return run;
              });
              if (arm === "native") {
                assert.equal(checkpoint.length, 1);
                assert.equal(checkpoint[0].isError, false);
                assert.deepEqual(checkpoint[0].arguments, { file_path: "fast.txt" });
                assert.equal(checkpoint[0].meta.lines[0].text, pairedFiles["fast.txt"]);
              } else {
                assert.equal(checkpoint.ownerPid, pid);
                assert.deepEqual(checkpoint.steps.map((step) => step.state), ["succeeded", "running", "pending"]);
                assert.equal(checkpoint.results.fast.value.lines[0].text, pairedFiles["fast.txt"]);
                recoveredFrom = checkpoint.runId;
              }
              const before = pairedNames.slice(0, 2).map((tag) => ({ tag, pid }));
              assert.deepEqual(f.effects(), before);
              const killed = await first.kill();
              assert.equal(killed.signal, "SIGKILL");
              await first.assertDead();
              assert.deepEqual(f.effects(), before, "no further read before recovery");
              if (arm === "native") {
                assert.deepEqual(readReceipts(), checkpoint);
              } else {
                assert.equal(store.load(recoveredFrom).state, "running", "no graceful teardown");
                // Only reconcile this test-created lock after validating its
                // owner, confirming death and independently checking attempts.
                const lock = path.join(f.root, ".runtime-owner.lock");
                assert.equal(JSON.parse(readFileSync(lock, "utf8")).pid, pid);
                rmSync(lock);
              }
              resultChild = f.spawn(arm, "resume", recoveredFrom, pairedChild);
              recoveryPid = (await resultChild.message("ready")).pid;
              assert.notEqual(recoveryPid, pid);
              await first.assertDead();
              await resultChild.go();
            }
            const evidence = await resultChild.message("result");
            assert.equal((await bounded(resultChild.exit, "paired result child exit")).code, 0);
            assert.deepEqual(evidence.contents, pairedContents);
            const expected = pairedNames.map((tag) => ({ tag, pid }));
            if (mode === "start") expected.splice(2, 1,
              ...pairedNames.slice(1).map((tag) => ({ tag, pid: recoveryPid })));
            assert.deepEqual(f.effects(), expected);
            for (const [name, content] of Object.entries(pairedFiles)) {
              assert.equal(readFileSync(path.join(f.cwd, name), "utf8"), content);
            }
            assert.deepEqual(readdirSync(f.cwd).sort(), [
              ...pairedNames, "effects.ndjson", ...(arm === "native" ? ["native-receipts.ndjson"] : []),
            ].sort(), "only test instrumentation files may be added");
            assert.equal(existsSync(path.join(f.root, ".runtime-owner.lock")), false);
            if (arm === "runtime") {
              assert.deepEqual(evidence.result.steps.map((step) => step.attempts),
                mode === "start" ? [1, 2, 1] : [1, 1, 1]);
              if (mode === "start") {
                assert.equal(evidence.result.runId, recoveredFrom);
                assert.deepEqual(evidence.result.results.fast, evidence.before.results.fast);
              }
            }
          } finally {
            await f.close();
          }
        });
      }
    }
  },
);
