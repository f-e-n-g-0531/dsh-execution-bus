# 可信父策略：最低宿主合同与验收条件

**结论（2026-12-02）：当前标准桌面宿主仍阻塞。** 本次核对的 DSH 为 **0.2.3-alpha.2**，没有找到同时补查父 Agent 独有的工具准入策略、又不重跑子 Agent 已覆盖策略的公开宿主接口。不接入适配器，不开启声明式 Worker。标准入口的含 `agent` 计划继续以 `RUNTIME_AGENT_POLICY_UNSUPPORTED` 拒绝；普通工具 DAG 和原生委派是独立路径。

## 核验对象与证据

- `DSH_PROFILE=desktop`；`DSH_INSTALL_DIR` 指向桌面 ASAR 内的 `dsh/node_modules/@deepseek-ai/dsh`。下表宿主源码位置均相对于安装包的 `dsh/node_modules/`，版本见 `@deepseek-ai/dsh/package.json:1–4`。以安装自带 Electron 的 Node 模式确认 Electron **44.11.5**、Node **24.22.3**，并仅解析入口、不加载插件。`dsh-tools`、`dsh-agent`、`dsh-scope` 和 `dsh-sdk-jsonrpc-server` 都解析到同一 ASAR，包版本为 **0.2.3-alpha.2**；Cordis 为 **4.2.0-alpha.1**。
- 项目源码核验基线为 `362fb76282598b87714c91008c6dd2f506a9c267`。本会话实际调用只读 `runtime_capabilities({})`，得到 `ordinaryDag: supported`、`worker: unavailable`、`workerReason: trusted_adapter_missing`、`workerAsync: false`。这只是能力观察，未提交运行或恢复、未启动 Worker，也不证明模型、权限或容量就绪。

| 候选入口 | 实际覆盖与缺口 |
| --- | --- |
| `@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-tools/pipeline` | `@deepseek-ai/dsh-tools/package.json:16–27` 明确导出根和 `./pipeline`，Electron 实际解析到存档中的 `lib/index.js` 和 `lib/pipeline.js`。`@deepseek-ai/dsh-tools/src/index.ts:239–296` 的 `executable` 和 `resolve` 解决定义身份与当步准入，不是策略检查。`@deepseek-ai/dsh-tools/src/pipeline.ts:191–233` 的 `prepare` 固定走选定 Agent 的 `tools/pre-execute`、必要时审批、再 `checkGuards`；`@deepseek-ai/dsh-tools/src/pipeline.ts:16–25` 中的 `get/reject` 控制工具查找和前置拒绝，不选择策略层。`@deepseek-ai/dsh-tools/src/index.ts:380–401` 仅公开注册和检查 global + Agent 整条祖先链，未提供局部差集或来源枚举。 |
| Cordis 事件与 `@deepseek-ai/dsh-scope` | `@deepseek-ai/dsh-scope/src/index.ts:158–184` 接受无 scope 监听和当前 scope/祖先监听。`@deepseek-ai/cordis/src/events.ts:110–115、162–184` 的 `{global:true}` 跳过 receiver filter；公开 `dispatch` 只返回已绑定的回调，不返回注册所有者或稳定注册身份，不能可靠确定父子差集。更换过滤器、对回调做相等判断、读取私有注册表都不是可信宿主合同。 |
| Agent 创建、共享预设、原生委派 | `@deepseek-ai/dsh-agent/src/index.ts:66–131` 的 `meta.parentSession` 是 lineage；`setup` 是发布前组合，不是策略继承。Agent 以自身作为 scope key（`@deepseek-ai/dsh-agent-loop/src/agent.ts:135–147`）；`composeFrom`（`@deepseek-ai/dsh-agent-preset-registry/src/index.ts:265–325`）让父子共享父保留的预设世代，不把父 Agent 局部层放入子链。原生委派继承预设、记录权限状态快照（`@deepseek-ai/dsh-subagent/src/child-agent.ts:179–260`），也不是任意父局部 hooks/guards 的实时适配器。 |
| 进程外 SDK | `@deepseek-ai/dsh-sdk-protocol`、`@deepseek-ai/dsh-sdk-jsonrpc-server` 入口在当前安装可解析；`@deepseek-ai/dsh-sdk-client/package.json` 从同一安装锚点返回 `MODULE_NOT_FOUND`，不推断它在其他分发中的可用性。当前 `@deepseek-ai/dsh-sdk-jsonrpc-server/src/server.ts:602–665` 的会话驱动接口无补查父策略端点，不能替代宿主能力。 |

项目公开导出的是自己的 [`RuntimeService` / `DelegationPolicyAdapter`](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/src/plugin.ts#L37-L45>)，不是 DSH SDK 的同名能力。标准 [插件入口](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/src/plugin.ts#L78-L87>) 只调用 `new RuntimeService(ctx)`；受信任宿主才可通过 [构造参数](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/src/runtime/service.ts#L271-L275>) 提供适配器。[run](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/src/runtime/service.ts#L402-L414>) 在创建运行记录及调度前拒绝，[resume](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/src/runtime/service.ts#L1046-L1058>) 在继续调度前拒绝；这不表示访问标准工具完全不初始化存储。

## 最低宿主合同

以下是未来宿主必须提供的语义，**不是当前 DSH API 提案签名已存在**。项目侧接口已有 [`checkParentPolicy({ parentCall, childCall })`](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/src/runtime/agent.ts#L176-L189>)，仅由受控宿主实现和注入。

1. **认领真实调用。** 宿主校验活动父调用、子 Agent、当前当步 `toolSet`、调用关联、工具定义、冻结参数和取消信号。父视角以真实父 Agent、原父准入集及当前子调用为准；不能从模型参数、提示词、handoff、子输出或历史结果恢复权限。父、子均须准入同一个当前可执行的工具定义；不能用工具名相等代替。
2. **只补缺失准入策略。** 宿主负责确定哪些父 `tools/pre-execute` hooks 和 guards 在本次子原生流程中不覆盖，保持这些检查的相对顺序、取消与拒绝语义；普通 global、`global:true`、共享预设及其他共同祖先按真实注册覆盖去重，不靠函数、插件或预设名称。父局部 hook 提前返回 allow 也不免除父局部 guard。共同层和子局部层仍由子 Native 管线处理；不得仅因共同层理论上可见就假定它已执行，必须遵守原生 waterfall 的短路行为并对无法确认的强制检查拒绝执行。不再跑父完整 `prepare`、guard 全链或工具执行。此当前项目接口是**执行前准入补查**，不承诺继承父专属的 `tools/execute` 包装器或 `tools/post-execute` 策略；若部署的强制约束依赖这些阶段且无公开的等效执行保证，不能接入。
3. **只认明确 allow，其余默认拒绝。** 否决、ask、cancel、异常、缺少上下文、覆盖未知或生效范围变化后无法重新核验，一律不得执行工具体；适配器不弹窗、不派发工具、不得修改状态来获得放行。取消后不能用迟到的 allow 恢复执行；核验必须覆盖调用时的有效策略，与热卸载、重组和当步准入撤回协调。若不能保证完整性或去重，以未支持处理，不挂适配器。
4. **保留子侧防线与收束。** 维持独立新上下文、`read-only`、审批 `never`、Native executor、`read/glob/grep` 白名单（仅现有受控依赖引用读取可另行显式绑定），禁 shell、写入和递归委派；[子 guard](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/src/runtime/agent.ts#L289-L371>) 必须确认同一调用确实经过适配器、仍未取消且父子定义身份一致，防止子 hook 提前返回 allow 时漏查。运行同步；取消/超时等待受管清理，不宣称强杀或回滚，未知 Worker 不自动重放。

## 验收矩阵

以下是新宿主能力出现后的验收要求，不是本次执行结果。使用隔离、版本固定的宿主和无外部副作用的计数夹具；最终须用宿主的真实公开策略入口验证，不以手工登记的 fixture 代替。

| 场景 | 必须观察到的结果 |
| --- | --- |
| 无适配器、参数提供假适配器、宿主无法证明覆盖 | 标准 `run` / `resume` 拒绝，Worker 创建、新模型请求、嵌套调用均为零；合法提交不新增运行，恢复目标的检查点不变。普通 DAG 行为不变。 |
| 父独有 hook 与 guard；双方共享普通全局 hook、`global:true` hook、预设世代 hook/guard | 给每次注册与调用独立计数。全 allow 时，父独有、共享及子独有均各一次、工具体一次；共享层不由补查重复触发。含同名注册/不同预设世代、注册撤回或替换的对照。 |
| 父局部 deny / ask / cancel / throw；父 hook 提前 allow、父 guard 否决 | 分别验证工具体零、父附加审批请求零；最后一例证明 guard 未被绕过。 |
| 子局部否决、子 hook 提前 allow 跳过补查 | 工具体零；后一例应由子 guard 检出缺失的同调用补查凭据。 |
| 父 `toolSet` 撤回或不可用、同名定义替换、身份不符或越过只读范围 | 不因静态白名单、名称一致或历史许可获得执行资格；工具体零。 |
| 在补查等待中取消、策略代次不可确认、宿主清理中断 | 不以迟到 allow 放行；验证实际清理与未启动体计数，保留中断记录且不自动重放；单独核对普通 DAG 回归。 |

现有 [Worker fixture](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/test/runtime-agent.test.mjs#L176-L213>) 仅持有其自行登记的父局部回调；它不是当前 Desktop 枚举任意已安装策略的证据。[标准宿主 smoke 断言](<https://github.com/f-e-n-g-0531/dsh-execution-bus/blob/362fb76282598b87714c91008c6dd2f506a9c267/test/host-compat-smoke.test.mjs#L18-L19>) 提供零创建、零嵌套调用的回归基线。本次只静态读取这些断言，未运行。下一步由宿主提供公开、受支持且可独立验证的准入差集能力，再在隔离宿主验证本矩阵；在此之前不改日常安装、配置或标准 Worker 门禁。
