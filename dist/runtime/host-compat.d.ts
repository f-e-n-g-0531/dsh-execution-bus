import type { Context } from "@deepseek-ai/cordis";
import type { ToolExecutionInput, ToolExecutionResult } from "@deepseek-ai/dsh-tools";
interface HostManifest {
    version: string;
    exports?: Record<string, unknown>;
}
type Step = {
    agent: object;
    declares(entry: unknown): boolean;
};
type Admission = {
    toolStep?: Step;
    host?: unknown;
};
interface ProgramRegistry {
    get(name: string): unknown;
    declaredBy(step: Step): boolean;
    bindings(scope: object, step?: Step): readonly {
        name: string;
    }[];
}
export declare function bindProgramRegistry(owner: object, registry: ProgramRegistry): () => void;
export declare function hasAdmission(exec: ToolExecutionInput & Admission): boolean;
export declare function nestedCall(exec: ToolExecutionInput & Admission & {
    token: NonNullable<ToolExecutionInput["parent"]>;
}): Pick<ToolExecutionInput, "parent" | "toolSet"> & Admission;
export declare function hostUsesLegacyAgentFactory(): boolean;
/** Use only a declared public entry. Never retry a failed policy/dispatch on another path. */
export declare function hostDispatchKind(manifest: HostManifest): "pipeline" | "single";
export declare function executeHostTool(ctx: Context, input: ToolExecutionInput & Admission): Promise<ToolExecutionResult>;
export {};
