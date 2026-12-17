import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const host = require("@deepseek-ai/dsh-tools/package.json");
const programs = new WeakMap();
export function bindProgramRegistry(owner, registry) {
    if (programs.has(owner))
        throw Error("Duplicate PTC root");
    programs.set(owner, registry);
    return () => { programs.delete(owner); };
}
export function hasAdmission(exec) {
    return exec.toolSet !== undefined || exec.toolStep !== undefined;
}
export function nestedCall(exec) {
    // alpha.3 introduced ToolStep. From alpha.4, calls must inherit the host too.
    if (/^0\.(?:2\.3-alpha\.[34]|3\.)/.test(host.version)) {
        if (exec.toolSet !== undefined)
            throw Error("RUNTIME_HOST_ADMISSION_UNSUPPORTED");
        const parent = host.version === "0.2.3-alpha.3"
            ? exec.token : { token: exec.token, host: exec.host };
        return { parent: parent, toolStep: exec.toolStep };
    }
    return { parent: exec.token, toolSet: exec.toolSet };
}
export function hostUsesLegacyAgentFactory() {
    return hostDispatchKind(host) === "single";
}
/** Use only a declared public entry. Never retry a failed policy/dispatch on another path. */
export function hostDispatchKind(manifest) {
    if (!/^0\.(?:2\.\d+(?:-[0-9A-Za-z.-]+)?|3\.0-(?:alpha\.1|rc\.[123]))$/.test(manifest.version))
        throw Error("RUNTIME_HOST_UNSUPPORTED");
    if (Object.prototype.hasOwnProperty.call(manifest.exports ?? {}, "./pipeline"))
        return "pipeline";
    if (/^0\.2\.[01]-/.test(manifest.version))
        return "single";
    throw Error("RUNTIME_HOST_UNSUPPORTED");
}
export async function executeHostTool(ctx, input) {
    if (hostDispatchKind(host) === "single") {
        // 0.2.0/0.2.1 publicly execute a parsed invocation through their full policy pipeline.
        // A modern admission capability must never be silently dropped by a legacy API.
        if (hasAdmission(input))
            throw Error("RUNTIME_HOST_ADMISSION_UNSUPPORTED");
        const tools = ctx.tools;
        return tools.execute(input);
    }
    const { ToolExecutionPipeline } = await import("@deepseek-ai/dsh-tools/pipeline");
    // The registry-based pipeline rechecks identity at dispatch. Resolve through
    // the selected root, never the unrestricted list of registrations.
    const modern = typeof ctx.tools.setRoot === "function";
    if (modern ? input.toolSet !== undefined : input.toolStep !== undefined)
        throw Error("RUNTIME_HOST_ADMISSION_UNSUPPORTED");
    const source = {
        get(name, scope, step) {
            const registry = ctx.tools;
            if (step && step.agent !== scope)
                return undefined;
            const program = programs.get(scope);
            if (program && input.parent !== undefined) {
                // Only resolve bindings of the same mounted program, and require the
                // captured definition to still be live at both prepare and dispatch.
                if (!step || !program.declaredBy(step) ||
                    registry.get("run_code", scope) !== program.get("run_code"))
                    return undefined;
                const pinned = program.bindings(scope, step).find(tool => tool.name === name);
                return pinned && program.bindings(scope).includes(pinned) ? pinned : undefined;
            }
            const entry = registry.get(name, scope);
            return entry !== undefined && (!step || step.declares(entry)) ? entry : undefined;
        },
    };
    const Pipeline = ToolExecutionPipeline;
    const pipeline = modern ? new Pipeline(ctx, source) : new Pipeline(ctx);
    const prepared = await pipeline.prepare(input);
    const outcome = prepared.kind === "dispatch"
        ? await pipeline.dispatch(prepared.exec)
        : prepared;
    return pipeline.complete(prepared.exec, outcome);
}
