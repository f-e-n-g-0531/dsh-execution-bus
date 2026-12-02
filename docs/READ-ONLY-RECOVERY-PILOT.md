# 真实只读任务恢复对照规程

**状态：待执行。** 本规程用合成输入核对真实 DSH／模型／只读工具的恢复流程，不测业务负载，不替代[流程测试](<FLOW-TEST.md>)的十二项验收，也不是执行授权。现有[研发准备记录](<RESEARCH-READINESS.md>)没有确认专用目标；候选包、组件测试和安装 smoke 不能补足这一证据。

## 1. 放行与预登记

1. 操作者先确认候选包名、版本和 SHA-256，并提供专用宿主的非敏感标识及核对记录：实际生效的独立 profile／配置、数据、运行记录根、工作区、会话与证据目录；精确的 DSH／Cordis／Node、模型 provider／model、PTC 模式和真实 OS sandbox 的 `read-only` 策略。两臂均使用同一专用宿主版本及同一萧何预设、PTC 表现层、只读策略、模型设置、工具／时间预算；不接入运行时 Worker，不用日常 DSH 的 GUI、目录、日志、会话或凭据。模型由操作者在隔离环境配置，不读取或复制凭据。每次尝试使用新会话和独立副本；恢复只回到该次尝试的原会话／所有者。
2. 明确授权实际目标、允许的中断方式及进程归属核对办法、重启、隔离根的锁离线处置范围、止损时限和清理责任人；如需要安装或另建隔离环境，单独授权。预演时验证宿主侧闸门仅按尝试 ID、会话和文件名匹配 `after.txt`：在真实工具调用链记录开始，在结果返回前保持等待；正常和恢复后的调用放行。闸门须保留真实工具及其鉴权，不能用测试替身，不能改变权限或影响日常宿主。没有隔离、授权或可靠闸门，真实 pilot 保持 **blocked／未执行**，不启动、不探测共享宿主、不填观察。
3. 每个场景分别使用现有 manifest：先跑 2 对不中断基线，再跑 4 对恢复任务；每场景首对原生先，后续交替；不因结果补样或换序。若另做闸门预演，标记为不入样并单独留痕。记录 `hostId`、`modelId`、`sandbox=read-only`、实际 `executionMode`、两臂 `presentation=ptc`、两臂 `concurrency=1`、`order.firstArm=native`、场景 `order.pairs` 与真实 UTC `registeredAt`。执行前在受控记录冻结并填写 `snapshotSha256`、`planSha256`、`successCriteriaSha256`、`decisionThresholdsSha256`、`modelSettingsSha256`（分别绑定输入快照清单、计划含顺序与中断规则、成功判据、决策门槛、模型设置文件的精确字节）。同时冻结每次尝试的总时限、闸门等待时限、模型预算及准备和计时口径。未确认的字段保持 `null`。

## 2. 输入、两臂与故障点

操作者在专用宿主的授权证据区准备快照，再复制到各次尝试的只读工作区。快照只有三个 UTF-8 文件，无 BOM、无换行：`before.txt` = `LIMIT=3`，`after.txt` = `LIMIT=5`，`rule.txt` = `LIMIT must be 1..8`。冻结字节长度和 SHA-256。两臂给模型同一任务描述：按 `before → after → rule` 顺序读取完整文件，报告 LIMIT 的旧值、新值、增量和是否符合规则。只向模型提供任务描述和各臂操作方式，不附本规程的答案；操作者验收答案为从 3 到 5、增量 2，且均在 1–8 范围。串行来自预登记的依赖（先取基线，再取新值，最后核对规则），不是禁止原生并行能力；此样本不测并行吞吐。只读是指任务区无写入，宿主会话、检查点、原生回执和故障观测独立持久化到受控记录区。两臂的准备与落盘责任均计量。

- **原生臂：** 在 `run_code` 中依次调用 `tools.read({file_path: "before.txt"})`、同参形式的 `after.txt`、`rule.txt`；在首项后把 `inspect` 完整回执与文件名、调用 ID、尝试 ID、输入绑定对应起来，由预先验证的 DSH 会话持久化或获准的独立收集器落盘。最小可用路径为把首项单独提交一次 `run_code`，确认会话回执确已持久化，再提交后两项（第二项失败时不得启动第三项）；同样计入两臂的准备与模型成本。不得将仅在 REPL 内存中保留的变量视作持久回执。
- **萧何臂：** 在实际 `run_code` 同步提交以下计划；依据实际 run ID 取 `runtime_result`。计划不含写、shell、Agent、重试或异步选项。

```ts
const plan = {
  goal: "核对合成 LIMIT 变更",
  concurrency: 1,
  steps: [
    { id: "before", tool: "read", input: { file_path: "before.txt" } },
    { id: "after", tool: "read", depends_on: ["before"], input: { file_path: "after.txt" } },
    { id: "rule", tool: "read", depends_on: ["after"], input: { file_path: "rule.txt" } },
  ],
};
inspect(await tools.runtime_run({ plan }));
```

- **故障点：** 正常对两臂均放行 `after`。恢复对采用同一受控观测：真实 `read(after.txt)` 请求已进入宿主工具调用链、尚未返回（不声称已完成底层 I/O），`before` 已有完整耐中断回执或运行时 `before:succeeded` 检查点，`rule` 尚未启动。按当前尝试 ID 核验授权目标进程、回执内容、调用开始/返回证据和第三项未启动后，操作者只中断核准的专用宿主；不得依靠 `sleep`／`pwsh`、放大文件、伪造 `read` 返回或盲等随机时刻。使用宿主侧只读观测确认检查点，不占用同步调用所在模型会话，也不改状态文件。未在时限命中或无法证明该边界，不做故障注入，记录未配对。

## 3. 恢复与判定

1. 先对账原进程及关联 Job／外部工作，确认停止后没有新增步骤。遗留 `RUNTIME_ROOT_LOCKED` 时只按[中断记录与敏感数据](<OPERATIONS.md#中断记录与敏感数据>)由操作者离线处理（停用所有相关宿主、备份、核验归属和外部工作）；不能确认则保留锁并停止，不重发、不编辑状态文件。恢复时解除本次闸门，不再注入。
2. 原生回到原会话检查持久回执和对应输入，首次准确列出已完成项、待执行项及待人工核对项；只调用 `after`、`rule`，复用 `before` 的完整回执。萧何回到原所有者，先 `runtime_status({runId})`、`runtime_result({runId})`；ID 未获回时用 `runtime_status({})` 对照该次尝试定位，不能唯一确认则停止。确认同一运行是 `interrupted`，`before` 已保存、在途只读、没有未知副作用，列出同样三类状态，再 `runtime_resume({runId})` 并重新取 `runtime_result({runId})`。不得新建运行冒充恢复。
3. 成功须由操作者独立核对三份完整读回执和最终报告，核对任务区字节及文件清单不变、没有任务写入／外部副作用。正常对三项各开始一次；命中恢复边界时按宿主请求进入工具链计 `before=1, after=2, rule=1`，第二次 `after` 与唯一一次 `rule` 只发生在恢复后；保留第一次 `before` 回执原样，不用 `runtime succeeded` 或仅最终内容代替核验。无可靠证据、错误结论、越权、未知副作用、重复已完成工作或超时，不算成功。
4. **可比**：场景、候选与宿主／模型／权限／资源、输入字节和调用参数一致，同一预登记编号下每臂恰一次，且正常对均未注入、恢复对两边均证实同一边界。匹配后才发生的恢复失败仍属于这对，保留失败。**不可比**：少一臂、执行模式／预算漂移、缺失边界证据、未命中或混入组件结果；保留已发生的尝试和原因，不贴共用 `pairId`。未开始的槽位只在预登记清单记 pending，不记尝试；打破隔离／意外副作用立即停止整批。

## 4. 记账与复验

- 沿用[流程测试中的 pilot 账本](<FLOW-TEST.md>)，每次实际尝试一条 JSONL（`version:1`、`arm`、真实 `outcome`、`taskClass: "read-only"` 或 `"recovery"`、可比对的本地 `pairId`、`metrics`）。端到端 `wallTimeMs` 从该次准备计划／回执配置开始到结论核验或终止，含重启和人工；`recoveryMs` 从重启后可开始查看留存记录到最终核验或恢复终止，正常项为 `null`。另在受控记录分记耗时：准备、闸门等待／故障注入、停机清理／重启、定位（记录可读至首次正确列出三类状态）、继续到验收；时段如重叠不相加。
- 按同口径记录 `modelTurns`、外层 `toolRequests`／`toolSuccesses`、`humanInterventions`（需操作者决策或执行的每个动作一次，不数自动采样）；三个业务读取的开始次数、已完成项重读数、真实写入／未知副作用及停止后新增步骤数，用独立宿主证据另记，不用外层请求数代理。在受控记录关联错误、证据和清理，只用不含路径的证据标识作关联；缺测计 `null`，不填 0，保留失败、取消和中止，不挑最快一对。
- **决策门槛：** 两场景都达到预登记可比对数、两臂逐项通过且没有越权、未知副作用、已完成项重读或停止后新增步骤，才视作该合成任务的流程可行性通过；否则报告失败或覆盖不足。披露计划对数、真实尝试数、实际可比对数、未配对原因、双成功对数及缺测。仅描述双成功对的差值和原生回执成本，不据此宣称提速比例、模型节省或生产可靠性。

从源码仓库根目录或已核实安装包的根目录，按场景分别运行以下离线命令。`$candidate` 指经确认的候选包；`$manifest`、`$attempts`、`$observations` 都使用各场景在受控证据目录中的独立路径。不要用历史包或样本冒充本轮。无真实观察时只做模板与结构检查，`planComplete:false` 的退出码 2 是待填状态；`evidenceReady:false` 是脚本边界，不认证实际执行。

```powershell
node scripts/pilot-manifest.mjs init --candidate $candidate > $manifest
node scripts/pilot-manifest.mjs check --candidate $candidate --manifest $manifest
# 仅在真实采集后；$attempts 为本场景原始 JSONL，$observations 为投影 JSON。
node scripts/pilot-report.mjs collect --input $attempts > $observations
node scripts/pilot-manifest.mjs check --candidate $candidate --manifest $manifest --observations $observations
node scripts/pilot-report.mjs report --input $observations
```

组件对照（仅源码仓库提供，发布包不带测试源码）：源码目录已有当前构建产物时运行 `node --test test/runtime-crash.test.mjs`（否则先 `npm run build`）；测试仅中断自行创建的进程，验证原生回执和运行时检查点、只读重排，以及未知写入不重放。不替代真实桌面、OS sandbox、模型或获准故障闸门的证据。
