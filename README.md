# dsh-agent-demo｜DeepSeek Harness 实时示教插件

教师在 DeepSeek Harness（DSH）里像平时一样提问、读文件、调用工具，课堂上同时呈现一张动态的 **Harness 剖面图**。学生不必读调试日志，就能指出：谁正在工作，传递了什么信息，哪条新证据改变了下一步。

**2026-12-18 · V0 观测验证完成。** 在隔离 DSH 的真实任务中，探针先看到读表请求，随后才看到课程原文或“文件未找到”。能证明会话新增了什么，不能证明下一次模型请求带了什么。见[实测证据与限制](docs/integration.md#真实任务实测与能力矩阵)。尚无课堂界面或发布版本。

## 从一个课堂问题理解产品

教师输入：“请读取工作目录中的课程安排表，告诉我下周一有哪些课程。”当画面上出现读取请求时，教师问：**现在模型已经看到课表了吗？**

学生应该能从图上区分：模型提出请求，Harness 调度工具，工具返回课表片段或错误，随后哪些结果进入了新的模型请求。教师可以展开经筛选的真实片段，对比前后变化。若只能看见调用而没有返回证据，画面就不能宣称读取成功。

三层展示缺一不可：**结构**解释组成，**行为**说明发生了什么，**数据**让人核查实际内容、组成和变化。实时、直观、美观、适合投屏是核心要求；原始日志面板、预先排练的动画及事后报告均不能单独满足目标。

## 文档入口

| 先看什么 | 解决什么问题 |
|---|---|
| [产品需求文档 PRD](docs/PRD.md) | 课堂体验、首版范围、证据边界与验收标准 |
| [AGENTS.md](AGENTS.md) | 接手顺序、边界、开发和报告规则 |
| [产品要求与教学依据](docs/requirements.md) | 教师确认了什么，什么仍是建议，什么不要做 |
| [课堂场景与验收](docs/scenarios.md) | 画面如何区分请求与结果，怎样走查成功、失败和安全边界 |
| [接入与验证](docs/integration.md) | 事件与数据来源线索、首个验证任务、能力矩阵、工程建议和出处 |
| [变更计划](openspec/changes/) | 当前变更的提案、规格、设计与任务；本地交接笔记不随仓库分发 |

## 离线验证

在仓库根目录用 Node.js（已用 v24.15.0 验证）运行。不装依赖，不启动 DSH，不需要账号、网络、模型调用或外部服务。

```sh
node examples/demo.mjs
node --test
```

第一条用[虚构课表](examples/s1/课程安排表.txt)和[合成事件](examples/events.mjs)演示两个分支。看带“模拟”标记的输出：#0 只有请求；#1 在 A 中给出返回的周一原文，在 B 中给出文件未找到；两者均无法确认后续请求包含什么。第二条运行离线边界测试。进程退出即释放内存，无需卸载或清理生成文件。输出只用于开发验证。

## 在隔离 Host 中复现

已验证环境：Windows x64、Node.js v24.15.0、已安装的 DSH Desktop `0.3.0-rc.4`，系统临时目录可写。获准创建独立测试配置后，在仓库根目录运行：

```sh
node examples/verify-host.mjs
```

[脚本](examples/verify-host.mjs)默认查找 `%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe`，也可将本机该程序的完整路径作为第一个参数传入。用普通 Node.js 运行脚本，不用在日常 DSH 里安装插件或切换配置。

- **加载**：每次新建临时工作目录和 `DSH_HOME`，把[本地包](probe/package.json)复制到 `teaching-check` 独立配置中。子进程用 Desktop 自带运行时启动 `runProfile`，只挂载探针和两个会话服务，不加载持久化后端、模型或工具。无需构建、下载依赖或登录。
- **验证**：脚本向两个空白内存会话提交合成事件，检查只有绑定的会话能产生摘要、切换时不保留原内容、撤权后不补历史。通过 Loader 停用再启用探针，检查旧控制柄失效，新实例需重新授权且只增加一个监听器。
- **结束**：脚本自动撤权、关闭会话和 Host，清除本次临时配置与运行时缓存。应看到“隔离 Host 通过（合成事件）”和“已清理临时配置并确认目录不存在”，且退出码为 0。若强行中断或遇到意外文件，只核对本次 `dsh-teaching-` 临时目录，不清理日常配置。

### 真实任务与预检

下列模式使用上述默认安装位置。由[实验程序](examples/trial.mjs)创建新的 DSH 智能体和空白会话，探针只读。先运行不带密钥、不提交消息的预检：

```sh
node examples/verify-host.mjs --preflight control
node examples/verify-host.mjs --preflight A
node examples/verify-host.mjs --preflight B
```

**只有 `--live` 会产生真实模型调用和费用。** 先确认账号、费用和材料外发授权。仅使用 `minimax-cn/DeepSeek-Flash`；临时配置显式声明手动添加的模型，不导入日常配置。启动进程需已有 `MINIMAX_CN_API_KEY` 环境变量，不把值写进文件或命令。向端点提供简短系统提示、任务和本轮必要历史；读表组还包含工具定义、阅读指导，可能包括[完整虚构课表](examples/s1/课程安排表.txt)或工具错误。探针的展示白名单更窄，只允许 A 的指定行。

```sh
node examples/verify-host.mjs --live control
node examples/verify-host.mjs --live A
node examples/verify-host.mjs --live B
node examples/verify-host.mjs --live A off
node examples/verify-host.mjs --live A reload
node examples/verify-host.mjs --live A fault
```

- `control` 问一加一，不提供工具，限 1 步、输出上限 256 tokens。A、B 用[同一指令](examples/s1/指令.txt)，只有内置 `read` 和指定文件的只读映射，各限 3 步、每步输出上限 512 tokens。A 放课表，B 目录全空。模型服务重试上限为 0，模型仍可在下一步再次请求工具。每次实测子进程限时 90 秒。
- 默认 `on`。`off` 在提交前停用插件；`reload` 经停用、重载并重新授权；`fault` 让快照消费者抛错。可把任一实测命令换成 `--preflight` 预检相同配置，预检不会触发实际输出故障。
- 看 `TRIAL` 摘要及临时目录清理结果。`live:true` 表示实测，`stats.completed` 只指轮次结束。退出码为 0 仍要核对是否真的发起指定读取、结果是否匹配、`samples` 与 `gaps` 是否支持结论。模型可能改走其他分支。停用组没有探针数据，故障组没有展示样本。开发输出不直接投屏。

### 同进程控制接口

1. [探针](probe/index.js)默认不订阅。验证端用 `ctx.loader.resolve('include:teaching-probe').moduleNamespace.controller()` 取得唯一控制柄 `api`。未加载或多实例时停止验证。不开放端口，也不自动选取会话。
2. 操作者确认材料后，在提交任务前调用 `api.authorize(session, material, source)`。传入已授权的活会话，材料限定为 `control`（无工具对照）、`A` 或 `B`（[材料与目录](docs/scenarios.md)）。来源默认为 `模拟`；只有另行获准、由操作者发起的真实任务才标 `实测`。返回 `false` 就停止。授权本身不会发起任务或代替审批。
3. 按需调用 `api.snapshot()` 查看冻结副本；在任务结束前独立读取，勿把批次顺序当成实时可见性。已知中断时调用 `api.disconnect()` 标记缺口并停止接收；不能从静默推断断联。重连须重新授权，不补历史。
4. 结束前调用 `api.revoke()`，确认 `api.snapshot()` 为 `null`，并释放验证端已取走的副本。不要把快照写进日志。

## 下一步：验证课堂效果

在同一张剖面图上跑通读表成功与失败。让教师能选中已发生的交接，对比请求和返回，展开一次获准的真实片段。即使两条记录只相隔几毫秒，也不必让工具等人看完。投影走查与教师验收另做。

本项目独立维护插件。讲义只使用经验证的示范，不要求学生安装、配置或开发本插件。教师后续决定以本仓库中的最新记录为准。
