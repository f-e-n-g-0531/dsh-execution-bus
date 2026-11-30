import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { apply } from "../dist/plugin.js";
import { parsePlan } from "../dist/runtime/plan.js";

test("protocol tool index exactly matches the runtime registration", () => {
  const names = [];
  apply({ effect() {}, tools: { register(tool) { names.push(tool.name); } } });
  const text = readFileSync("docs/protocol.md", "utf8").split("## 工具\n")[1].split("\n\n").filter(Boolean)[0];
  const entries = [...text.matchAll(/^\| `([a-z_]+)` \|/gm)].map(match => match[1]);
  assert.deepEqual(entries.sort(), names.sort());
});

test("product maintenance map names each core chain and links implementation and regression files", () => {
  const product = readFileSync("docs/PRODUCT.md", "utf8").split(/\r?\n/);
  const start = product.indexOf("## 维护导航");
  assert.notEqual(start, -1);
  const end = product.findIndex((line, index) => index > start && line.startsWith("## "));
  const rows = product.slice(start + 1, end === -1 ? undefined : end)
    .filter((line) => line.startsWith("| ")).slice(1);
  assert.deepEqual(rows.map((row) => row.split("|")[1].trim()), [
    "调度", "存储与恢复", "结果复核", "通知",
  ]);
  for (const row of rows) {
    const [, chain, implementation, regression] = row.split("|");
    for (const [cell, prefix, suffix] of [
      [implementation, "../src/runtime/", ".ts"],
      [regression, "../test/", ".test.mjs"],
    ]) {
      const targets = [...cell.matchAll(/][(]<([^>]+)>[)]/g)].map((match) => match[1]);
      assert.ok(targets.length, `Missing ${prefix} link for ${chain.trim()}`);
      for (const target of targets) {
        const repository = "https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/main/";
        const linkedPrefix = repository + prefix.slice(3);
        assert.ok(target.startsWith(linkedPrefix) && target.endsWith(suffix), target);
        assert.equal(target.slice(linkedPrefix.length).includes("/"), false, target);
        assert.ok(statSync(target.slice(repository.length)).isFile(), target);
      }
    }
  }
});

test("documented crash drill is a plain runnable DAG with a post-write read", () => {
  const flow = readFileSync("docs/FLOW-TEST.md", "utf8");
  const start = flow.indexOf("## 普通工具 DAG 中断恢复示例");
  const end = flow.indexOf("## 本地会话指标", start);
  assert.ok(start >= 0 && end > start);
  const section = flow.slice(start, end);
  const fence = "```";
  const raw = section.split(fence + "json")[1].split(fence)[0];
  const { steps } = parsePlan(JSON.parse(raw));
  assert.deepEqual(steps.map(({ id, tool, dependsOn }) => [id, tool, dependsOn]), [
    ["check-a", "read", []],
    ["check-b", "read", []],
    ["save", "write", ["check-a", "check-b"]],
    ["verify", "read", ["save"]],
  ]);
  assert.equal(steps[3].input.file_path, steps[2].input.file_path);
  assert.match(section, /runtime_resume/);
  assert.match(section, /不重放该写入/);
});

function docs(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? docs(path.join(dir, entry.name))
        : [path.join(dir, entry.name)],
    )
    .filter((file) => file.endsWith(".md"));
}

test("public documentation has resolvable local links and current README examples", () => {
  for (const file of ["README.md", "THIRD_PARTY_NOTICES.md", ...docs("docs")]) {
    const text = readFileSync(file, "utf8");
    assert.ok(
      !text.includes("../dev/host-snapshot/"),
      file + " contains unshipped evidence link",
    );
    for (const match of text.matchAll(/][(](?:<([^>]+)>|([^\s)]+))[)]/g)) {
      const target = match[1] ?? match[2];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      assert.ok(
        existsSync(
          path.resolve(
            path.dirname(file),
            decodeURIComponent(target.split("#")[0]),
          ),
        ),
        file + " broken link: " + target,
      );
    }
  }
  const readme = readFileSync("README.md", "utf8");
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.ok(readme.includes("当前版本 **" + pkg.version + "**"));
  assert.ok(readme.includes("npm install --ignore-scripts " + pkg.name + String.fromCharCode(10)));
  assert.ok(readme.includes(`docs/releases/${pkg.version}.md`));
  for (const file of ["README.md", "docs/DECLARATIVE-RUNTIME.md"]) {
    const text = readFileSync(file, "utf8");
    const json = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((match) =>
      JSON.parse(match[1]),
    );
    assert.ok(json.length >= 1, file + " has no plan example");
    for (const value of json)
      if (
        value &&
        typeof value === "object" &&
        Array.isArray(value.steps) &&
        !value.protocolVersion
      )
        parsePlan(value);
  }
});

test("current runtime docs keep migration and acceptance boundaries explicit", () => {
  const runtime = readFileSync("docs/DECLARATIVE-RUNTIME.md", "utf8");
  assert.doesNotMatch(runtime, /迁移中|暂保留为兼容|两者当前共存/);
  for (const token of [
    "exactly-once",
    "RUNTIME_INTERRUPTED",
    "RUNTIME_BACKGROUND_UNSUPPORTED",
    "job_output/job_kill",
  ])
    assert.ok(
      runtime.includes(token),
      "missing runtime safety boundary: " + token,
    );
  const validation = readFileSync("docs/validation.md", "utf8");
  assert.doesNotMatch(validation, /全量\s*\*\*\d+\*\*\s*项测试通过/);
  assert.match(validation, /npm run check/);
  for (const file of ["README.md", "docs/protocol.md", "docs/DECLARATIVE-RUNTIME.md", "docs/PRODUCT.md", "docs/host-compatibility.md", "docs/validation.md", "docs/FLOW-TEST.md"]) {
    const text = readFileSync(file, "utf8");
    assert.match(text, /exec\.toolSet/, file);
    assert.doesNotMatch(text, /普通工具 async 不变|普通工具计划的 async 行为不变/, file);
  }
  assert.match(readFileSync("docs/protocol.md", "utf8"), /RUNTIME_ASYNC_ADMISSION_UNSUPPORTED/);
  const release = readFileSync("docs/releases/1.4.1.md", "utf8");
  assert.match(release, /不保证目录项级持久性或断电事务/);
  assert.match(release, /首次写入也无上一检查点可回退/);
  assert.doesNotMatch(release, /掉电不再出现撕裂/);
  assert.match(validation, /shell bridge[^\n]*不是实际 sandbox/);
  assert.match(validation, /真实模型\/桌面 UI\/实际沙箱[^\n]*未验收/);
});

test("crash guidance requires offline lock reconciliation and makes no power-loss guarantee", () => {
  const flow = readFileSync("docs/FLOW-TEST.md", "utf8");
  const crashStep = flow.match(/^4\. [^\r\n]*/m)?.[0] ?? "";
  assert.match(crashStep, /RUNTIME_ROOT_LOCKED.*停止所有访问该目录的宿主.*备份记录.*核验.*离线处置.*interrupted/);
  assert.match(crashStep, /不自动清锁或重发/);
  const operations = readFileSync("docs/OPERATIONS.md", "utf8");
  const lockHelp = operations.split("## 只读根锁诊断")[1]?.split("\n## ")[0] ?? "";
  assert.match(lockHelp, /npm run diagnose:root-lock/);
  assert.match(lockHelp, /不初始化运行时、不获取锁/);
  assert.match(lockHelp, /不删除、抢占或重试/);
  assert.match(flow, /第一项成功且其结果已持久化，第二项已开始但未完成/);
  const protocol = readFileSync("docs/protocol.md", "utf8");
  const checkpoint = protocol.match(/^- 记录路径：[^\r\n]*/m)?.[0] ?? "";
  assert.match(checkpoint, /不保证断电后的目录项持久性/);
  assert.match(checkpoint, /首次保存没有上一检查点可回退/);
  assert.doesNotMatch(checkpoint, /掉电最多回退/);
});
