# 流程测试说明

以下步骤须先完成本页前置清单并确认专用隔离目标；本轮未执行，不是让操作者立即运行的指令。

1. 对当前源码执行 check、verify:package、pack:candidate，在隔离 DSH 配置安装同一候选 tgz，确认预设 **xiao-he-runtime** 出现且默认预设未变。不要覆盖日常配置，不要以另开网页服务器代替现有桌面。
2. 在目标预设的实际 `run_code` 中，通过生成 SDK 调用 `runtime_run`，提交两独立 read + 依赖 write/pwsh 的计划，核对真实文件、结果、cwd 和父权限链；普通预设仍无运行时工具。分别运行只读拒绝、工作区允许写/工作区外拒绝，以及审批拒绝，核对禁止路径没有副作用。
3. 标准模型调用携带 `exec.toolSet` 时，普通工具 `async:true` 计划应在创建 run 前报 `RUNTIME_ASYNC_ADMISSION_UNSUPPORTED`，且无步骤副作用；改用同步调用。仅无批次准入集合的受控宿主集成可提交普通工具 `async:true` 计划，用 `runtime_status`/`runtime_result` 取回，成功接收后外层 signal 不应取消它。同步 run/resume 应绑定外层 signal；`runtime_cancel` 应及时停止调度，但不能据此断言不合作工具已退出或副作用已回滚。
4. 在专用隔离宿主上模拟硬崩溃。若遗留 `.runtime-owner.lock`，第一次重启后调用 `runtime_status` 应报 `RUNTIME_ROOT_LOCKED`，不会扫描或恢复记录。按[离线处置说明](<OPERATIONS.md#中断记录与敏感数据>)停止所有访问该目录的宿主，备份记录并核验外部进程、Job 和副作用，再由操作者离线处置；不能确认时保留锁并停止验收，不自动清锁或重发。处置后再重启，从原所有者会话检查 `runtime_status`：仍可读取的失联 `running` 记录应为 `interrupted`。显式 `runtime_resume` 保留已保存的成功步骤，可重排在途只读步骤；遇到未知副作用或未知 Agent，整个 run 失败且不启动新步骤。
5. 验证普通 Agent 看不到 `runtime_*` 工具，宿主写策略拒绝仍生效。
6. 核对同 root 单进程共享 8 个 active run、run/resume 准入和 status 分页（`limit` 1–100、`offset` 0–10000）；默认仅清理超过最新 100 条的终态，保护 `running/interrupted`。
7. `pwsh` 显式 `run_in_background:true` 应在预检拒绝；自动转后台不能放行下游，须从 `runtime_result` 取 `jobId` 并用原生 `job_output/job_kill` 收集或停止。

边界：以上是验收步骤，不是已通过记录。自动化测试范围见[验证范围](<validation.md>)，通过与跳过状态以本次 `npm run check` 实际输出为准。真实 fork kill + 重启、真实 ToolRuntime 嵌套 deny、真实 pwsh 工具与实际 pwsh 进程属于不同证据层次；pwsh 测试的 shell bridge 不是实际 sandbox。真实模型、桌面 UI 与实际沙箱仍未验收。

## 隔离真实验收的前置条件

无对应证据的项目保持 `pending`。开始前须确认专用目标和允许的生命周期操作；不能用日常 DSH、当前会话权限或组件夹具代替隔离环境。

- 确定同一候选 tgz 的包名、版本、SHA-256，以及精确宿主、Cordis、Node、模型 provider/model ID 和权限配置。候选内容变化须重建报告，旧版本或另一个哈希的 pass 不可移用。
- 操作者确认独立的 profile/配置、DSH 数据、运行记录、工作区、会话与副作用记录；不得指向日常 DSH 目录。临时安装 smoke 设置的 DSH_HOME 和 XIAOHE_RUNTIME_DIR 不证明真实桌面启动已隔离，仍需核对目标宿主实际使用的目录。
- 在实际隔离目标 GUI 验证派生预设、默认预设和普通 Agent 可见性；不以启动另一个网页服务器冒充桌面验收。只有可被中断、卸载及重启的专用宿主，才可执行第 4 步和生命周期用例；不操作日常 DSH。
- 使用真实 OS sandbox provider 分别验证 read-only、workspace-write 和审批拒绝；准备独立的工作区外探针，核对拒绝路径无副作用。工具 hook deny、full-access PTC 夹具和 shell bridge 均不能作为 OS 沙箱证据。
- 模型和所需授权由操作者在隔离环境配置；核查仅需精确模型 ID、可用性及非敏感配置标识，不读取或复制 token。真实条件不可用时仅准备账本/实验 manifest，不生成成功样本。
- 分开登记标准入口与受控适配器 fixture：标准 0.2.3 可用普通工具 DAG 和宿主原生委派，但运行时 Worker 必须保持拒绝。标准入口拒绝用例需要明确错误码及零 Worker 创建/零模型请求证据；原生委派成功不计作运行时 Worker 验收。受控 fixture 的成功不改标准门禁。
- 预先记录允许中断/卸载的精确目标、停止条件、清理责任人和失败后实际副作用核对方式；不能因锁忙偷锁、删除活动目录，或为通过用例改用 full-access。
- 每项保存受控的时间、调用关系、实际文件/副作用计数及清理结果，用不含路径的 evidenceId 关联。未知副作用必须人工核对，不从 unknown 推断未执行，不从取消回执推断已退出。

最小证据应能回答“哪个候选、在哪个独立环境、用什么模型/权限、何时执行、观察到哪些副作用、是否清理”。本地存在候选、依赖版本一致或组件测试通过，都不足以将真实十二项改为 pass。上游依赖安全告警单独评估，见[宿主兼容性](<host-compatibility.md#依赖安全告警>)。

## 候选绑定的验收记录

自动化组件测试不是以下真实环境验收。先完成候选打包，使用脚本所属包的实际版本定位同一候选，再初始化全部 pending 的记录：

~~~powershell
$version = node -p "require('./package.json').version"
$candidate = "artifacts/candidate/feng0531-dsh-execution-bus-$version.tgz"
node scripts/acceptance-report.mjs init --candidate $candidate > artifacts/acceptance.json
node scripts/acceptance-report.mjs check --candidate $candidate --report artifacts/acceptance.json
~~~

init 只计算候选字节 SHA-256 并输出模板，不安装或重启宿主，也不自动验证 tgz 的内容。候选身份应先通过上面的打包及安装检查；报告里的 packageName/version 取自运行脚本所属包。

逐项真实执行后，在本地报告填入环境和 assertions，pass 必须有带时区的起止时间、全部 true 的断言，以及不含路径的 evidenceId（对应受控保存的日志/副作用记录）。包含 PTC 链、权限/沙箱、审批拒绝、取消、async、卸载、整宿主重启、unknown 人工核对、Job 清理和真实模型十二项；桌面操作在实际目标 GUI 中验证。

check 的退出码：0 表示操作者报告完整且与候选匹配；2 表示仍有 pending/skipped/fail 或缺环境；1 表示报告非法、候选不匹配或读取失败。默认全 pending 得到 2 是正常的未验收状态，不能改成 pass 来消除退出码。工具只是人工证据账本，不认证断言真实性，不是发布授权或收益证明。输入报告 ≤1MiB、候选 ≤32MiB；不上传网络。日志证据单独保管，不把命令、路径或凭据塞进报告字段。

### 失败、跳过与未执行账本

复用同一候选报告的 `cases`，不新增字段或另造验收平台；条目状态只能使用脚本支持的 `pending/pass/fail/skipped`：

| 状态 | 填写口径 |
|---|---|
| `pending` | 未执行或前置条件未满足；时间、证据和未观察断言保持 null，不填假时间或 true |
| `skipped` | 已决定本轮不执行；在受控证据记录中写明缺失条件、适用范围及再评估条件，不视为通过 |
| `fail` | 已执行但断言不满足；已观察的失败断言填 false，未观察仍为 null，保留失败时间、错误和副作用核对记录 |
| `pass` | 仅真实执行、全部必需断言为 true 且时间/证据齐全；不从运行状态或脚本退出码推导 |

当前脚本不接收 reason、attempts、授权或清理等附加字段；原因、尝试序号、错误、未覆盖范围、操作者及清理结果保存在既有受控日志，由 `evidenceId` 关联。复测须保留上一尝试的报告/证据快照，不覆盖或抹去失败；候选变化则重新绑定，未执行不计失败尝试或成功样本。失败、跳过和 pending 均不能用其他候选/组件 pass 抵销。`async-detach` 仅适用于无父 `toolSet` 的受控集成；标准模型链的异步拒绝另留证据，不能把预期拒绝填成该项成功。

正式安装包也携带这些离线工具：在安装包目录运行上述 node 命令，或在源码仓库用对应 npm 脚本。故障处理见[运行状态与故障处置](<OPERATIONS.md>)。

## 普通工具 DAG 中断恢复示例

### 准备与提交

仅在上文确认的专用隔离宿主操作。每次尝试都从同一快照恢复到独立工作区，创建 `input-a.txt` 和 `input-b.txt`（分别写入 `sample A`、`sample B`），确保 `review-note.txt` 尚不存在。任务是核查两份输入、保存预先约定的核查记录，再读取该记录并核对实际字节。此示例只演示依赖与恢复，不从前一步输出生成写入内容。

在萧何预设通过 `runtime_run({ plan })` 同步提交以下计划（不要设 `async: true`）：

```json
{
  "goal": "核查两个输入并保存验证记录",
  "concurrency": 2,
  "steps": [
    { "id": "check-a", "tool": "read", "input": { "file_path": "input-a.txt" } },
    { "id": "check-b", "tool": "read", "input": { "file_path": "input-b.txt" } },
    { "id": "save", "tool": "write", "depends_on": ["check-a", "check-b"], "input": { "file_path": "review-note.txt", "content": "Checked input-a.txt and input-b.txt" } },
    { "id": "verify", "tool": "read", "depends_on": ["save"], "input": { "file_path": "review-note.txt" } }
  ]
}
```

先做一轮正常运行，核对两份输入的结果、`verify` 返回的文本和工作区最终状态：只新建 `review-note.txt`，实际内容与计划一致。两臂都以此为任务成功判据，不能只看运行状态。

### 中断与核对

- **目标中断点：**一次写入已经完成、最终读取尚未完成。在萧何臂用已保存的 `save:succeeded` 佐证；原生臂用写入成功回执和进度记录佐证。示例读取很快，不保证人工能赶上；预先约定可观察同一边界的夹具或操作者方法。没有捕获目标状态就记录未命中，不把正常完成或另一故障点算作配对，也不为延时插入 `pwsh`，它不属于可重排的只读步骤。
- **恢复入口：**先核实宿主、外部进程、Job 和实际副作用；若遗留锁，按[离线处置说明](<OPERATIONS.md#中断记录与敏感数据>)操作，无法确认就停止。重启后回到原所有者会话，先用 `runtime_status({ runId })` 和 `runtime_result({ runId })` 核对记录；未记下 ID 时先用 `runtime_status({})` 定位，不新建计划冒充恢复。
- **已保存写入：**确认运行是 `interrupted`、`save` 已成功落盘、未完成项仅为只读步骤，且不存在其他未知副作用，再显式调用 `runtime_resume({ runId })`。复查 `save` 的尝试数和实际写入次数均未增加，最终验证结果符合预期。
- **写入结果未知：**不能根据文件存在与否或回执缺失就认定该步骤可重跑。停止操作，人工核对工作区和外部状态；运行时即使收到恢复请求，也应停止整个运行，不重放该写入、不启动待执行步骤。此负例不作为两臂主配对。

组件级复验：在源码仓库完成构建后执行 `node --test test/runtime-crash.test.mjs`。用例只中断自行创建的测试进程，核对已保存写入不重放、在途只读重排及未知写入停止。纯读配对还使用同一个原生 Node PTC、实际文件读取工具和三步相同依赖顺序，分别验证正常执行、相同边界中断后的恢复以及证据一致。原生臂保存显式回执，运行时臂使用检查点；两臂都不应重读首项。它不是桌面或真实模型对照。

### 与原生 PTC 对照

原生臂直接使用相同工具和依赖顺序，允许用独立的进度记录保存已完成步骤及回执；不降低原生并行能力。在同一模型、权限和资源预算下，预先固定两臂顺序、重复次数、目标中断点与判据，按[下方试验流程](<#小范围收益对照试验待真实-pilot>)记录。

| 指标 | 记录方式 |
|---|---|
| 恢复定位耗时 | 从可以开始查看各自留下的记录起，到操作者首次准确列出已完成、待执行、待人工核对为止；另记重启与清理时间。 |
| 人工核对与重复执行 | 记录人工核对次数，以及已经完成的每种操作被重复执行的次数；用工具记录或独立证据核对写入次数，不从最终文件字节反推。 |
| 正常运行额外成本 | 计入准备 DAG 或进度记录的时间，记录正常轮的端到端耗时；不把仅限试验的故障注入开销算成产品收益。 |

未确认专用隔离宿主前，只准备候选与空白账本。未命中故障点、失败和人工终止都保留；没有真实配对结果，不写节省比例。

### 首个真实只读配对怎么选

- 在受控本地记录中冻结 C3Engine 的父提交、目标提交与要核查的变更文件。优先选一份两侧均能完整读取、不会触发输出截断的普通文本。只把批准的两侧快照复制到各自隔离工作区，核对两侧字节哈希；不直接对日常业务工作树做故障注入。真实路径、提交与源码不写入公开账本。
- 两臂固定相同的读取工具、参数、输入字节和并发额度；允许原生 PTC 使用显式进度回执。用只在试验宿主启用的读取闸门保证中断点一致：第一项成功且其结果已持久化，第二项已开始但未完成。没有可靠回执、无法确认闸门命中，或中断操作未经确认，按未配对保留；不要用会写入或转后台的命令模拟只读。
- 恢复后逐项对账：核查两侧完整字节或预先登记的证据哈希；独立记录每个读取开始次数、已完成步骤重读数、是否复用正确回执。计入准备、恢复定位与人工介入；模型轮次和总用时另记。原生也能凭回执避免重读时，结论应比较保存、定位和继续的成本，不宣称只有萧何能避免重复读取。
- 先用一个任务校验两臂的记录口径与中断闸门是否可用，再按预登记顺序重复；组件夹具只验证契约，不代替此真实 DSH／模型对照。

## 本地会话指标

`npm run metrics:sessions -- --sessions <日志目录> --preset xiao-he-runtime --json` 仅读取本地会话日志，不发送网络遥测。`--preset` 精确筛选创建时预设，不代表整个会话都用该预设；可选 `--project <cwd>` 按创建头 cwd 本地规范化后精确匹配（Windows 大小写折叠，不匹配子目录前缀），不输出路径。输出包含 runtime 工具请求、观测运行状态与步骤 attempts；同一会话内按运行/步骤去重。取消和恢复仅计请求，缺失结果不推测成功；跨会话重复出现的运行分别计数。默认不输出业务输入、命令、路径或结果正文，但哈希标识不等于匿名。需要支持 zstd 的 Node 构建（22.15+ 或 23.8+）；坏日志和不支持的事件会报告诊断，不静默当作零使用。

统计器区分全部 13 个 `runtime_*` 接口、原生委派请求及 DAG/agent/普通工具步骤请求；请求不是成功或实际执行次数。`creationPreset`、`finalPreset` 与 `presetSegments` 反映预设切换，分段按调用时预设归因，不能把创建预设当全会话执行路径。`quality` 保留运行时及原生委派的缺失结果/无调用 ID/未配对结果与 `observations-only` 标记；`summary.sampleQuality` 区分 `partial/withoutDetectedGaps`（后者不证明完整），`sampleCounts` 保留 selected/excluded/unknown 分母；`diagnostics` 仍覆盖全扫描，`sampleDiagnostics.selected/excluded/unknown` 区分所选样本、排除样本与无法归属异常，不能把全库异常直接归因于项目样本。日志不完整时不推断零使用、采用率、当前运行存活或产品收益。

### 耗时怎么读

`--json` 的 `summary.stageTiming` 和 `stageTimingByOrigin` 汇总提交、恢复、结果读取、宿主 Job 读取的调用区间，以及有证据的三个后续区间：运行回执的创建到结束、Job 注册到结束／结束到匹配读取返回、结果读取回执到同一回合后续步骤开始。最后一项可包含外层 PTC 收尾，不是模型独占耗时；Job 注册到结束可包含排队。各区间可能重叠，不能相加当作任务总耗时。

每项给出候选、已配对、未配对及观测耗时；没有配对时耗时为 `null`。提交分类区分工具错误、其中根锁拒绝的子计数、可识别的运行回执、未能分类的回执和缺回执。运行回执可能是失败或仍在运行，不等同任务完成。结果读取区分整次、分页、无法判定；Job 只按明确的标识和时间配对，不解析普通输出正文来猜关联。使用单独收集的实验日志与日常日志（`--sessions`）供比较，脚本不从对话文本推断样本类型。

### 执行使用与观察使用的分母

`--origin root|child|unknown` 按可核实的头部字段筛选：明确 `origin:subagent` 为 child；无 origin 且明确 `delegationDepth:0` 为 root；缺失或矛盾字段为 unknown，不把 parentSession 或缺 origin 当根任务证据。根会话也不等同独立用户或独立业务任务。

`summary.runtimeRequestKinds` 将 `runtime_run` 执行请求、只读观察请求和其余控制/记账请求分开；查询能力不计作提交运行计划。`summary.xiaoHeAdoption.byOrigin` 分别记录创建预设、包含萧何分段、实际观察到 turn/step/工具请求的萧何分段，按会话及分段给出互斥使用路径及各自分母。不将 child/unknown 混进 root，不以空分段作实际使用；无调用不能证明任务不适用，也不能仅靠该比例宣称产品收益。

## 小范围收益对照试验（待真实 pilot）

- 固定任务、输入快照、成功判据、宿主与模型版本、权限及资源预算；两组使用相同环境与重复次数，保留失败和人工中止样本。
- 对照组使用原生工具与原生并行能力，而不只是串行调用；实验组使用运行时 DAG。记录计划准备与恢复成本，避免把不同并发额度当成运行时收益。
- 分别记录任务成功率、模型调用次数、人工介入次数和端到端耗时；按同一口径比较，不只报告成功样本或单次最快耗时。
- 在相同故障点中断并恢复，核对实际副作用计数、已保存步骤重放数、未知副作用及停止后的新增步骤数；`unknown` 不能计作未发生副作用。
- 未完成真实 pilot 前不写收益数字，不从自动化契约测试推导模型效率、成本或生产可靠性结论。

### 预登记候选与实验配置

建议使用一个精确模型，对只读（read-only）、混合读写（mixed）、故障恢复（recovery）三类各选两个任务，每个重复三次、两臂合计 36 次尝试（18 对）；这不是工具强制样本量，最终方案须事先固定。复用现有统计工具，manifest 仅补充配置与字节绑定：

~~~powershell
$version = node -p "require('./package.json').version"
$candidate = "artifacts/candidate/feng0531-dsh-execution-bus-$version.tgz"
node scripts/pilot-manifest.mjs init --candidate $candidate > artifacts/pilot-manifest.json
node scripts/pilot-manifest.mjs check --candidate $candidate --manifest artifacts/pilot-manifest.json
# 仅在真实采集后附加实际观察文件：
node scripts/pilot-manifest.mjs check --candidate $candidate --manifest artifacts/pilot-manifest.json --observations artifacts/observations.json
~~~

init 输出 pending 模板，不执行任务；pairs 初始为 null，不自动生成 18 对或成功数据。操作者在本地填入精确 hostId/modelId、sandbox、executionMode（per-call 或 persistent-in-memory）、两臂 presentation（native 或 ptc）、相同并发额度（1–4）、交替顺序及 firstArm/pairs；在外部预登记输入快照、任务计划、成功判据、决策阈值和模型设置的 SHA-256 与 registeredAt。模式写入 manifest 不证明对应模式已实际验收。

check 校验候选字节、声明结构及观察文件摘要绑定，输出仅保留标识哈希，不输出原始模型/宿主 ID、正文、命令或路径。它不认证真实执行、时间或配对环境；evidenceReady 始终为 false，完整 manifest 或退出码 0 都不是收益证据。真实条件不可用时保留待采集状态，不为满足样本数伪造观察。

### 采集尝试记录与生成对照报告

每次任务尝试写一条 JSON/JSONL（不是每个工具调用一条）。arm 用 native/runtime；pairId 为相同任务/模型/设置的一对尝试的本地编号，跨重复使用不同编号；不得只采成功样本：

~~~json
{"version":1,"arm":"native","outcome":"succeeded","pairId":"task-a-repeat-1","taskClass":"read-only","metrics":{"wallTimeMs":1200,"modelTurns":3,"toolRequests":4,"toolSuccesses":4,"humanInterventions":0}}
~~~

~~~powershell
node scripts/pilot-report.mjs collect --input artifacts/attempts.jsonl > artifacts/observations.json
node scripts/pilot-report.mjs report --input artifacts/observations.json --json > artifacts/pilot-summary.json
node scripts/pilot-report.mjs report --input artifacts/observations.json
~~~

outcome 支持 succeeded/failed/aborted/cancelled/interrupted/unknown/running，不能把 runtime succeeded 直接当任务成功。taskClass 支持 read-only/mixed/maintenance/recovery；指标还可填 promptTokens、completionTokens、pollingRequests、retryRequests、recoveryMs。缺失或非法数值保持 null，不当成零；toolRequests 与 toolSuccesses 分开。报告保留各 outcome、缺失覆盖与异常输入计数；仅唯一且两边成功的配对计算差值，同时披露失败配对，不从成功子集推断总体收益。pairKey 是哈希化的本地配对标识，不等于匿名；请自行确认配对环境一致。

### 组件容量与长尾基准

先 npm run build，或使用已校验的包内 dist。基准不自动重建，不调用模型，不碰已有运行目录，只用可清理的系统临时目录：

~~~powershell
node scripts/benchmark-runtime.mjs --suite dag --iterations 3 --concurrency 2,4 > artifacts/dag-benchmark.json
node scripts/benchmark-runtime.mjs --suite capacity --sizes 1000,10000 --interrupted 0,0.5,0.9 --iterations 1 > artifacts/capacity-benchmark.json
~~~

默认只跑短 DAG；容量基准需显式选择。每个操作独立生成历史，准备时间不计入操作耗时；recoverable 比例内包含已有 interrupted 和失联 running，分别测 list、warm-list、prune、RuntimeService 启动。list 是新 RunStore 实例的首次元数据读取，warm-list 是同实例第二次读取，两者都不是清空 OS 文件缓存后的冷读；两者是同一历史的配对样本，不是独立重复。iterations 才是独立生成历史的重复数；单次示例不能支撑稳定收益判断。setImmediate 探针包含同步阻塞和调度基线，不是 CPU 时间或独立归因。大规模测试会写入大量临时文件，应确认磁盘空间并在非繁忙时间运行。

DAG 对照的 native 是相同并发额度的可补位 Promise 调度，运行时臂使用真实执行器与磁盘检查点，同样对纯只读步骤完成即补槽；混合计划保留批次屏障，不在该样本内，不能把测试数字宣传成模型节省。先按实际负载制定延迟预算，再决定索引、增量清理、结果制品或调度协议升级；不通过提高并发额度制造虚假收益。
