import { Context, Service } from "@deepseek-ai/cordis";
import type { PresetDefinition } from "@deepseek-ai/dsh-agent-preset-registry";
import { entryListProblem } from "@deepseek-ai/dsh-agent-preset-registry";
import * as Include from "@deepseek-ai/cordis-plugin-include";
import { createRequire } from "node:module";
import type { Schema } from "js-yaml";
import { setTimeout as pause } from "node:timers/promises";
import { PRODUCT } from "./product.js";
import { ERRORS } from "./error-codes.js";
export const PRESET_ID = PRODUCT.presetId;
/** Host include dialects: 1.0/1.1 publish a js-yaml schema; 1.2+ publishes a parser. */
type IncludeDialect = {
  parseEntryYaml?: (content: string) => unknown;
  entryListSchema?: unknown;
};
const include = Include as unknown as IncludeDialect;
/** js-yaml is only needed by the pre-1.2 fallback; load it lazily so 1.2 hosts do not require it. */
const loadJsYaml = () =>
  createRequire(import.meta.url)("js-yaml") as typeof import("js-yaml");
/** Parse a composition in the host include package's YAML dialect, keeping `!!js` nodes as data.
 *  include 1.2 replaced `entryListSchema` with `parseEntryYaml`; an unknown dialect fails closed
 *  rather than parsing without the expression tag. */
export function parseEntryList(content: string): unknown {
  if (typeof include.parseEntryYaml === "function")
    return include.parseEntryYaml(content);
  if (include.entryListSchema !== undefined)
    return loadJsYaml().load(content, {
      schema: include.entryListSchema as Schema,
    });
  throw Error(
    "Unsupported @deepseek-ai/cordis-plugin-include dialect: neither parseEntryYaml nor entryListSchema is available",
  );
}
/** 校验派生源组合：拒绝已含运行时，以及缺少公开基准地址的相对模块/include 子文件。 */
function validateDerivation(rows: PresetDefinition["plugins"]): void {
  for (const row of rows) {
    if (
      row.id === "xiao-he-runtime" ||
      row.name?.startsWith("@feng0531/dsh-execution-bus")
    )
      throw Error(ERRORS.PTC_PRESET_ALREADY_CONTAINS_BUS);
    if (
      row.name?.startsWith(".") ||
      row.name === "@deepseek-ai/cordis-plugin-include"
    )
      throw Error(ERRORS.PTC_PRESET_RELATIVE_BASE_UNSUPPORTED);
    if (row.group && Array.isArray(row.config)) validateDerivation(row.config);
  }
}
/** Bound group traversal before the host's recursive shape validator sees YAML aliases. */
function validateGroupGraph(plugins: unknown): void {
  const active = new Set<unknown>();
  let rows = 0;
  const visit = (value: unknown, depth: number): void => {
    if (!Array.isArray(value)) return; // The host supplies the shape diagnostic.
    if (active.has(value))
      throw Error("Invalid PTC preset: cyclic plugin groups");
    if (depth > 64 || (rows += value.length) > 10000)
      throw Error("Invalid PTC preset: plugin group traversal limit exceeded");
    active.add(value);
    for (const row of value) {
      if (row && typeof row === "object" && row.group)
        visit(row.config, depth + 1);
    }
    active.delete(value);
  };
  visit(plugins, 0);
}
/** Capture the host-declared composition without evaluating !!js or changing disabled rows. */
export function derivePreset(content: string): PresetDefinition {
  if (Buffer.byteLength(content) > 1048576)
    throw Error(ERRORS.PTC_PRESET_TOO_LARGE);
  const plugins = parseEntryList(content);
  validateGroupGraph(plugins);
  const problem = entryListProblem(plugins);
  if (problem) throw Error("Invalid PTC preset: " + problem);
  const rows = plugins as PresetDefinition["plugins"];
  validateDerivation(rows);
  return {
    id: PRESET_ID,
    name: PRODUCT.name,
    order: 20,
    description:
      "PTC 声明式工具 DAG（runtime_*）：标准宿主支持普通工具计划，独立分析可用原生委派；运行时 Worker 仅适用于显式接入可信父策略适配器的受控宿主。Lead 负责修改与验收，授权和沙箱由宿主管理，不保证 exactly-once。",
    plugins: [
      ...rows.map(row => row.name === "@deepseek-ai/dsh-tool-registry-ptc"
        ? { ...row, name: "@feng0531/dsh-execution-bus/ptc" }
        : row),
      {
        id: "xiao-he-runtime",
        name: PRODUCT.modeEntry,
      },
    ],
  };
}
/** Host-plane registrar. readDocument is a public serialized declaration, not a private registry read. */
export default class XiaoHePreset {
  static inject = ["agentPresets"];
  constructor(private ctx: Context) {}
  async *[Service.init]() {
    let document;
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        document = await this.ctx.agentPresets.readDocument("ptc");
        break;
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !("code" in error) ||
          error.code !== "agent-preset/not-found"
        )
          throw error;
        if (attempt === 49)
          throw Error(
            "Xiao He requires a declared ptc preset. Load the host PTC preset before this bundle.",
          );
        await pause(100);
      }
    }
    if (!document) throw Error(ERRORS.PTC_PRESET_UNAVAILABLE);
    yield await this.ctx.agentPresets.register(derivePreset(document.content));
  }
}
