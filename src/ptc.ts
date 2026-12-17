import type { Context } from "@deepseek-ai/cordis";
import { scopeOf } from "@deepseek-ai/dsh-scope";
import { bindProgramRegistry } from "./runtime/host-compat.js";

// Only the derived preset on registry-based hosts imports this optional peer.
const moduleName = "@deepseek-ai/dsh-tool-registry-ptc";
const ptc = await import(moduleName);
export const { Config, inject, name } = ptc;

export function apply(ctx: Context, config: unknown) {
  const owner = scopeOf(ctx);
  if (!owner) throw Error("PTC requires an Agent preset scope");
  const registry = new ptc.PtcToolRegistry(ctx, {
    name: "run_code", host: "bound", config,
  });
  registry.mountRoot();
  ctx.effect(() => bindProgramRegistry(owner, registry));
}
