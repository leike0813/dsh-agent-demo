# Implementation Plan

## 1. 实施基线与权威来源

2026-12-29 教师确认将后续适配目标改为 DSH `0.4.0-rc.1`。IP-05 的两套启动器继续按清单精确校验并报告版本差异。以下为原始基线，旧版实测不算作新版登录证据。

基线 `ea6fa84b554c41d83b30805232de4792b21801e0`，Windows、Node 24.15.0、DSH 0.3.0-rc.4、插件 0.2.0。HEAD 不含完整实现：`probe/index.js`、`observe.mjs`、清单、语言包、项目说明和多份文档已有修改；`probe/{bridge.mjs,client.js,teaching.mjs}`、走查脚本、相关测试、设计资产及两个活动变更等未跟踪。开始前复核 `git status --short --untracked-files=all` 与 `git diff`，逐个读未跟踪目标；不能仅从 HEAD 重建。

权威：本变更 C-01–05、`current-conversation-teaching`、主规格 `teaching-observation` 和本设计 D-01–07。唯一直接衔接 `move-teaching-to-right-sidebar`，旧设计无 D-ID，以下用其真实标题编号 §1–4 引用，均为已在工作树核实的实现，不依赖未完成任务。来源和授权冲突按提案处理。可先验证 IP-01；现场证据不能由开发假设代替。

## 2. 复用与接缝

| IP-ID | 现有文件与符号 | 复用方式 | 禁止复制的事实 |
| --- | --- | --- | --- |
| IP-01 | `examples/verify-host.mjs` 的 `check/create`，`probe/client.js` 的 `eligible`（旧 §2） | 对照宿主的会话创建、激活、写入及页签边界 | 不拿客户端字符串证明存续 |
| IP-02 | `probe/bridge.mjs` 的 `bridge/handle/current/wait/reset`，`probe/index.js` 的 `apply/authorize/revoke/listener` | 留单租约和单观察器，拆分释放职责 | 不用第二套监听或脚本会话 |
| IP-03 | `probe/client.js` 的 `open/Panel/Setup/presentation`（旧 §1–2） | 同一页签完成导航、授权与即时清屏 | 不在输入框另存授权 |
| IP-04 | `probe/observe.mjs` 的 `observe/accept/tool`，`probe/teaching.mjs` 的 `teaching`，`probe/client.js` 的 `Board/position/action/Fade`（旧 §3–4） | 观察、派生、展示分层 | 不在页面猜测工具结果或重算证据 |
| IP-05 | `examples/verify-web.mjs` 的 `launch/verify/simulate`，`examples/verify-rpc.mjs` 的 `verifyRpc/installSimulation`，`examples/verify-host.mjs` 的 `launch/check` | 走查与受控回归分开 | 不再通过产品开关暴露测试派发器 |
| IP-06 | `examples/walkthrough.mjs` 入口、`docs/scenarios.md` 双栏走查 | 真实登录私下操作 | 不拿受控回归冒充用户操作 |
| IP-07 | `docs/integration.md` 能力矩阵、项目状态与决策记录 | 在同一处标明证据等级 | 不改写历史实验结论 |

## 3. 代码变更映射

下表 A＝当前会话是唯一课堂来源，B＝授权只跟随同一会话的新增事实，C＝课堂交接可与本次原生操作逐项核对。符号见同编号接缝。

| IP-ID | C-ID / D-ID / Task | Requirement/Scenario | 文件与符号 | 精确变化 | 不得改变 |
| --- | --- | --- | --- | --- | --- |
| IP-01 | C-01/02/03；D-02/03/04；1.1 | A S-02；B S-03/04；C S-08 | `check/create`、`eligible`、宿主公开类型 | 核准只读打开与释放、身份连续性、下一序号、created/disposed 参数、Peer 生命周期及输入来源；标出只能现场证实的条件 | 不假定草稿有 ID，不触碰历史内容 |
| IP-02 | C-01/02/04；D-01/02/03/06；1.2 | A S-01/02；B S-03–07 | `bridge`、`apply`；`test/{bridge,host}.test.mjs` | 移除 mode、setSimulation、配置派发与替代订阅；按 D-03 注入已有 sessionData，限定参数、预占、启动、转接与过期；替换旧模拟成功测试 | 保留进程内离线验证的来源区分、单实例隔离和原生任务 |
| IP-03 | C-01/02/04；D-01/02/03/06；1.3 | A S-01/02；B S-03–07 | `Setup/Panel/presentation` 与 `test/client.test.mjs` | 去掉来源、材料和 mode 请求；默认不传摘录许可；识别等待、已连接、占用、不可用与断开，修复静默退出和永久加载；每次异步返回前核验票据 | 保持两入口、可见性检查及清屏优先 |
| IP-04 | C-03/05；D-04/05/06；2.1 | C S-08–11 | `accept/tool/teaching/Board`；`test/{observe,teaching,client}.test.mjs` | 只按证实的来源补映射；实测来源守卫，空视图、快速批次、回看与撤回逐项核对；只修本轮发现的缺口 | 不增采正文、虚构审批事件或用动画延后真实进度 |
| IP-05 | C-01–05；D-01–07；2.2/2.3 | A S-01/02；B S-03–07；C S-08–11 | `launch/verify/check/verifyRpc` 与 `README.md` | 移除走查脚本注入、旧就绪提示与新配置开关；把验证移到隔离宿主，走实际注册处理器和 Store，必要的传输替身明确标出 | 不改持久走查配置、不加产品后门 |
| IP-06 | C-01–05；D-01–07；3.1–3.3 | A S-01/02；B S-03–07；C S-08–10 | `docs/scenarios.md` 双栏走查及实际入口 | 先更新操作步骤，再分开记录登录、普通问答、工具审批、退出和教师验收 | 不为验证切换日常配置或自动发送 |
| IP-07 | C-01–05；D-01–07；4.1/4.2 | A、B、C 全部场景 | 项目说明、能力矩阵及交付工件 | 修正实测口径，核查每项证据与变更范围，保留失败及阻塞 | 不改旧变更历史进度 |

## 4. 调用与副作用顺序

1. 打开只导航。点击后核验可见性 → 本机权限及参数 → `prepare` 预占票据并监听创建与释放 → 核实会话 → 返回 key。此时不订阅内容，失败只回收该次预占和监听。
2. 再核验可见性 → `start` → 复查对象 → 相符活对象同步订阅，否则保持已核实的等待。创建与复查重复命中时仅绑定一次，取消早于激活则永不绑定。禁止转接时调用会销毁自身租约的旧 revoke 路径。
3. 新事件按对象及下界过滤 → 有界关联 → 唤醒单路 watch → 白名单视图 → 票据仍有效才渲染；心跳不重绘。取消先清前台，再尽力 stop；后端释放计时器、监听、观察记录及等待者。重试从空白和新下界开始。

## 5. Schema、状态与持久化落实

请求、错误、版本、状态、容量和超时按设计公共契约；页面只有当前展示位置和本次内存票据。宿主负责身份与事实，桥持有租约，观察器持有有界证据。无需数据库、迁移或跨进程事务；不更改原生记录。仅在交付记录保留去标识化的阶段、类别、先后和断言结果。

## 6. 验收证据矩阵

| Requirement/Scenario | IP-ID | 验证入口 | 样本/前置条件 | 关键断言与反例 | 命令或人工操作 |
| --- | --- | --- | --- | --- | --- |
| A S-02；B S-03/04；C S-08 | IP-01 | 版本核对 | 目标安装包和工作树 | 指明公开身份与生命周期依据；找不到连续性证明就停，不假定成功 | 核对调查列出的 session-data、session-store、connection 及原生会话类型和实际监听签名 |
| A S-01/02；B S-05 | IP-02/03 | 权限与入口回归 | 旧开关开启、无权、错误 ID、重复点击、第二页 | 旧请求被拒；无主动操作不订阅，合法竞争不能抢占 | `node --test test/bridge.test.mjs test/client.test.mjs` |
| B S-03–07 | IP-02/03 | 生命周期回归 | 延迟 prepare/start/watch、撤销、同 ID 换对象、重连 | 无迟到恢复和误停新租约；受拒、断开和等待可辨 | `node --test test/bridge.test.mjs test/host.test.mjs test/client.test.mjs` |
| C S-08–11 | IP-04 | 安全投影回归 | 短轮次、请求后暂缓结果、两次失败、冲突、取消、容量、未审内容 | 无工具不亮工具；无返回不成功；固定项撤回；授权外内容不进入摘要或展开 | `node --test test/observe.test.mjs test/teaching.test.mjs test/client.test.mjs` |
| A S-01/02；B S-03–07；C S-08–11 | IP-05 | 隔离真实宿主，无模型 | 两个真实 Session，合成无敏事件；分别延迟目标激活、预写历史、先运行另一会话，停用再启 | 经注册 RPC 取得目标首条和后续、请求先于返回、默认无摘录、冲突撤回、停止无监听。真实分支若恒拒绝，本项必须失败 | `node examples/verify-host.mjs`；核查默认模式不带凭据、不监听端口 |
| A S-01/02；B S-05–07 | IP-05/06 | 登录专用环境 | 教师启动或另行获准，使用原有走查配置 | 两入口一页；无模拟；重开、重连无授权；竞争页不接收 | 私下按 `node examples/walkthrough.mjs` 的说明登录，测试双入口、重复打开、第二页、切换、折叠、隐藏、停止和断连 |
| B S-03/04；C S-08 | IP-06 | 两次真实操作 | 另获真实调用许可，使用无敏问题 | 首条可见、不断流、不串台、不需再授权；继续会话无历史；记录首发前后绑定是否相同、浏览器连续更新是否成功 | 空白先授权再发普通问题；另选已有历史会话授权再提问，对照原生进度和回看 |
| B S-06/07；C S-09/10 | IP-06 | 工具与原生审批 | 另获许可，专用读表成功与缺文件对照，另测取消 | 审批前见请求；返回后才出现结果。默认无正文，另许仅审核行；停止示教不影响原任务 | 暂缓原生审批核对请求，再批准、取消或停止示教；核对实到结果。没有实际请求或审批不算通过 |
| C S-10 | IP-06 | 教师整窗检查 | 已获准的真实教学内容，先私下检查 | 固定与展开可核对、渐隐准确、恢复跟随；原生操作可用，整窗满足 R6 | 教师核对窄栏、放大、还原及投影距离；不安全不共享 |
| A/B/C S-01–11 | IP-07 | 交付审查 | 全部已获证据和未验项 | 分开写已知失败与缺证据；截图不证明实接 | `node --test`、`node examples/demo.mjs`、`git diff --check`、`openspec validate connect-current-conversation --strict --no-interactive`；人工核对未跟踪文件和交付矩阵 |

## 7. 文件清单与升级条件

运行与测试文件见第 2、3 节。`README.md` 写启动与停止，`docs/scenarios.md` 写现场操作，`docs/integration.md` 修正第 144 行及能力矩阵，`docs/PRD.md`、`docs/requirements.md` 消除产品与原型混用，`AGENTS.md` 固定接入验收约束，`.learning/STATE.md` 记录进度，`.learning/EXPERIENCE.md` 记录决策。执行时更新 `tasks.md`，交接时新增 `delivery.md`。不删文件、不改原型、宿主、清单依赖、登录配置、历史变更或主规格。

若真实宿主没有可验证的首发身份、授权期内换绑、Peer 不连续、首写早于接入、需要额外服务或权限、协议变化或范围扩大，保留阻塞证据并重新审阅受影响的决策。缺少登录或调用授权时只进行独立工作；现场项保持未完成。
