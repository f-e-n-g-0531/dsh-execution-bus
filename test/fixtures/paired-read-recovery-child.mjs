import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { Context } from "@deepseek-ai/cordis";
import LocalFS from "@deepseek-ai/dsh-fs-local";
import LocalSubprocess from "@deepseek-ai/dsh-subprocess-local";
import NodePtcRuntime from "@deepseek-ai/dsh-ptc-runtime-node";
import { createScope } from "@deepseek-ai/dsh-scope";
import { SessionProjectionRegistry } from "@deepseek-ai/dsh-session-projection";
import * as PtcExecutor from "@deepseek-ai/dsh-tool-executor-ptc";
import * as FileTools from "@deepseek-ai/dsh-tool-fs";
import { ToolRuntime } from "@deepseek-ai/dsh-tools";
import * as Runtime from "../../dist/plugin.js";
import { executeModelToolFixture } from "./host-tools.mjs";
import { mountSystemPrompt } from "./system-prompt.mjs";

const [root, arm, mode, runId] = process.argv.slice(2);
const cwd = process.cwd();
const attempts = path.join(cwd, "effects.ndjson");
const receipts = path.join(cwd, "native-receipts.ndjson");
const inputs = ["fast.txt", "slow.txt", "after.txt"];
const marker = "__PAIRED_RESULT__:";
const read = (file_path) => `tools.read(${JSON.stringify({ file_path })})`;
const send = (message) => new Promise((resolve, reject) => {
  process.send(message, (error) => error ? reject(error) : resolve());
});

// No workspace other than the temporary fork cwd, no model, no real sandbox.
// Use the same real filesystem read tool and per-call Node PTC in both arms.
async function main() {
  assert.ok(["native", "runtime"].includes(arm));
  assert.ok(["normal", "start", "resume"].includes(mode));
  assert.equal(root, path.join(path.dirname(cwd), "runs"));
  process.env.XIAOHE_RUNTIME_DIR = root;
  const controller = new AbortController();
  const ctx = new Context();
  const owner = {
    id: "paired-read-owner",
    session: {
      id: "paired-read-owner",
      header: { cwd },
      append(type, data) {
        if (arm === "native" && type === "tool/ptc-dispatch" && data.name === "read") {
          // A fair native arm retains real PTC subcall receipts, including the
          // result, even though the enclosing run_code never returns at the crash.
          appendFileSync(receipts, JSON.stringify(data) + "\n", { flush: true });
        }
      },
    },
  };
  new SessionProjectionRegistry(ctx);
  await mountSystemPrompt(ctx);
  new ToolRuntime(ctx);
  ctx.provide("workingDirectory");
  ctx.set("workingDirectory", { defaultDirectory: cwd, get: () => cwd, ensure: async () => cwd });
  ctx.provide("agents");
  ctx.set("agents", { get: (id) => id === owner.id ? owner : undefined });
  ctx.provide("sandboxPolicy");
  ctx.set("sandboxPolicy", {
    defaultMode: "danger-full-access",
    resolve: () => ({ mode: "danger-full-access", workspaceRoot: cwd }),
  });
  ctx.provide("sandbox");
  ctx.set("sandbox", { confine() { throw Error("No OS sandbox in component fixture"); } });
  new LocalFS(ctx, LocalFS.Config({ cwd }));
  new LocalSubprocess(ctx);
  new NodePtcRuntime(ctx, NodePtcRuntime.Config({
    executionMode: "per-call", timeoutMs: 20000, maxTimeoutMs: 20000,
  }));
  PtcExecutor.apply(ctx, PtcExecutor.Config({ maxParallelSubCalls: 2 }));
  FileTools.apply(ctx, FileTools.Config({ readImage: false, write: false, edit: false }));
  const scope = createScope(ctx, owner);
  owner.ctx = scope.ctx;
  if (arm === "runtime") Runtime.apply(scope.ctx);
  ctx.on("tools/pre-execute", async (exec, next) => {
    if (exec.name === "read") {
      const tag = exec.arguments.file_path;
      assert.ok(inputs.includes(tag), "only fixture inputs may be read");
      appendFileSync(attempts, JSON.stringify({ tag, pid: process.pid }) + "\n");
      if (mode === "start" && tag === "slow.txt") {
        await send({ type: "entered" });
        // A tool-dispatch barrier, not a timed guess and not a pwsh step.
        await new Promise((resolve) => {
          exec.signal.addEventListener("abort", resolve, { once: true });
          if (exec.signal.aborted) resolve();
        });
        exec.signal.throwIfAborted();
      }
    }
    return next();
  });
  const program = async (body) => {
    const result = await executeModelToolFixture(ctx, {
      name: "run_code",
      arguments: {
        description: "Run fixed read-only recovery fixture",
        code: ["const result = await (async () => {", body, "})();",
          `console.log(${JSON.stringify(marker)} + JSON.stringify(result));`].join("\n"),
      },
      agent: owner, callId: randomUUID(), signal: controller.signal,
    });
    assert.equal(result.isError, false, JSON.stringify(result));
    const value = result.value.logs.find((line) => line.startsWith(marker));
    assert.ok(value, JSON.stringify(result.value));
    return JSON.parse(value.slice(marker.length));
  };
  const go = new Promise((resolve) => process.once("message", resolve));
  await send({ type: "ready", pid: process.pid, cwd });
  assert.equal((await go).type, "go");
  let evidence;
  try {
    if (arm === "native") {
      assert.equal(ctx.tools.get("runtime_run", owner), undefined);
      let body;
      if (mode === "resume") {
        const saved = readFileSync(receipts, "utf8").trim().split("\n").map(JSON.parse);
        assert.equal(saved.length, 1);
        assert.equal(saved[0].isError, false);
        assert.deepEqual(saved[0].arguments, { file_path: inputs[0] });
        body = `const fast = ${JSON.stringify(saved[0].meta.lines[0].text)};
` +
          `const slow = await ${read(inputs[1])};
`;
      } else {
        body = [`const a = await ${read(inputs[0])};`,
          `const slow = await ${read(inputs[1])};`, "const fast = a.lines[0].text;", ""].join("\n");
      }
      evidence = { contents: await program(body + [
        `const after = await ${read(inputs[2])};`,
        "return [fast, slow.lines[0].text, after.lines[0].text];",
      ].join("\n")) };
    } else {
      const plan = {
        concurrency: 1,
        steps: inputs.map((file_path, i) => ({
          id: file_path.split(".")[0], tool: "read", input: { file_path },
          ...(i > 0 ? { depends_on: [inputs[i - 1].split(".")[0]] } : {}),
        })),
      };
      const call = (name, args) => program(`return await tools.${name}(${JSON.stringify(args)});`);
      let before;
      if (mode === "resume") {
        before = await call("runtime_result", { runId });
        assert.equal(before.state, "interrupted");
        assert.deepEqual(before.steps.map((step) => step.state), ["succeeded", "unknown", "pending"]);
      }
      const ended = mode === "resume" ? await call("runtime_resume", { runId }) : await call("runtime_run", { plan });
      assert.equal(ended.state, "succeeded", JSON.stringify(ended));
      const result = await call("runtime_result", { runId: ended.runId });
      assert.equal(result.state, "succeeded");
      assert.equal(result.finished, true);
      evidence = {
        before, result,
        contents: plan.steps.map(({ id }) => result.results[id].value.lines[0].text),
      };
    }
  } finally {
    await scope.dispose();
  }
  await send({ type: "result", ...evidence });
}

void main().catch(async (error) => {
  await send({ type: "fatal", error: error.stack ?? String(error) });
  process.exitCode = 1;
}).finally(() => process.disconnect());
