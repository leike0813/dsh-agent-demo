# Implementation Plan

## 1. 实施基线与权威来源

基线 `ea6fa84b554c41d83b30805232de4792b21801e0`，Windows，DSH Desktop 0.4.0-rc.1，插件 0.2.0。提交中没有完整的当前产品。跟踪文件中 `probe/{index.js,observe.mjs,package.json}`、语言包、`examples/verify-host.mjs` 和项目文档已有本地修改。未跟踪的 `probe/{bridge.mjs,client.js,teaching.mjs}`、`examples/{verify-rpc,verify-web,walkthrough,walkthrough-profile,provider-import}.mjs`、右栏相关测试、原型、UI 文档、活动变更与 schema 也是实施输入。先核对 `git status --short --untracked-files=all`、`git diff` 并逐个读取目标，不从 HEAD 重建。

以本变更提案 C-01–05、`teaching-data-layer` 的 S-01–09、设计 D-01–06 与主规格 `teaching-observation` 为准。下文「接入」指 `connect-current-conversation` 的设计编号；「探针」指已归档 `add-teaching-observability-probe`，无 D-ID，引用原 Decisions §1–4。右栏旧实现经接入变更复用，旧模拟选项不复活。接入工作树与归档事实分开；不依赖其尚未验收的任务。规划获准后先执行 IP-01，不以 npm 同版静态类型代替 Desktop 验证。

2026-12-29 修订：IP-01 已有隔离证据。按新 D-02 重验 2.2、3.1、4.1，保留原编号与其他已验收项；初次验证不替代新策略回归。复用现有模块和协议，不增加依赖、审批步骤或外部调用。

## 2. 复用与接缝

| IP-ID | 现有文件与符号 | 复用方式 | 禁止复制的事实 |
|---|---|---|---|
| IP-01 | `examples/verify-host.mjs` 的 `launch/verify/check`、`examples/trial.mjs` 的 `runTrial`（探针 §3，接入 D-07） | 复用隔离配置、真实会话和 Agent 创建路径，新增无模型的本地适配器对照 | 手写请求不能充当真实循环标记 |
| IP-02 | `probe/bridge.mjs` 的 `handle/reserve/connect/close`、`probe/index.js` 的 `apply/attach/clear`（接入 D-02/03/06） | 让授权范围跟随原票据和存续期 | 不增第二份授权状态或从选材推定整会话许可 |
| IP-03 | `probe/observe.mjs` 的 `accept/tool/target/excerpt/approvedLine`、`probe/evidence.mjs` 的 `added/evidence`（探针 §1/2/4，接入 D-04） | 先归属再抽取，保留调用配对和原同轮事实 | 不从模型回答反推工具执行，不让旧行指纹成为通用许可 |
| IP-04 | `probe/index.js` 的 `listener/snapshot`、`probe/teaching.mjs` 的 `teaching/resultKind`、`probe/bridge.mjs` 的 `notify`（接入 D-03/04/05） | 同一代次合并两类证据，统一唤醒 | 不把本地请求编号伪装成会话序号 |
| IP-05 | `probe/client.js` 的 `Setup/Panel/presentation/validate/Board/Scene/action/Fade/pin/position`（接入 D-02/04/05/06） | 原页签、动效、回看和可见性检查 | 不抓取左侧聊天，不在页面重算请求差异 |
| IP-06 | `examples/verify-rpc.mjs` 的 `verifyRpc`、`examples/verify-web.mjs` 的 `launch/verify`、`examples/walkthrough.mjs` 入口（接入 D-07） | 分别验证隔离接线和登录后的真实数据 | 进程内传输不能证明浏览器授权或审批 |
| IP-07 | `docs/scenarios.md` 双栏走查、`docs/integration.md` 能力矩阵及本变更任务 | 跟踪真实成果与未验分支 | 既有两轮事件测试不是本次数据层验收 |

## 3. 代码变更映射

A＝专用会话的内容授权；B＝从交接读懂实际任务；C＝可核实的请求组成和比较；D＝内容安全与不干预。符号与来源见同编号接缝。

| IP-ID | C-ID / D-ID / Task | Requirement/Scenario | 文件与符号 | 精确变化 | 不得改变 |
|---|---|---|---|---|---|
| IP-01 | C-02/05；D-03；1.1 | C S-06/07，D S-09 | `verify-host.mjs`、新增 `test/context.test.mjs` | 让真实循环向本地受控适配器提交两轮消息；核实同一模块标记、所属对象、消息引用及观察开关对照。记录无法归属的分支 | 不添加生产注入入口、不外发或记录请求 |
| IP-02 | C-01/05；D-01/06；2.1 | A S-01/02，D S-08/09 | `index.js`、`bridge.mjs`、`test/{bridge,host}.test.mjs` | 校验本机登记与许可交集，拒绝混用、越权和错版；将批准范围送到同一观察器，换绑时销毁全部观察资源 | 保留状态模式、旧特例和冷会话防替换 |
| IP-03 | C-01/03/05；D-02/04；2.2 | B S-03/04，D S-08/09 | `observe.mjs`、`evidence.mjs`、`test/{observe,evidence,teaching}.test.mjs` | `dialogue` 和 `admit` 按当前消息选取公开文本，移除跨轮限制、原句比对和数字累加。以本地局部脱敏替代 `classroomText` 词表，在 `fragment` 裁切前统一处理；`reviewedResult` 先核对实际获准行 | 默认不读取问答，保留 `added` 原语义、材料配对与冲突撤回，未知工具不暴露参数 |
| IP-04 | C-02/03/05；D-02/03/04/06；2.3–2.4 | B S-04，C S-06/07，D S-08/09 | 新增 `probe/context.mjs`，更新 `probe/package.json` 的 files、`index.js`、`evidence.mjs`、`teaching.mjs`、`bridge.mjs` 及相关测试 | IP-01 通过后接入请求观察，按身份建立引用、差异和覆盖范围，更新安全快照并实现限额、冲突撤回与清理 | 不增加外部依赖，不保存请求或重放流 |
| IP-05 | C-01–05；D-01/02/04/05/06；3.1–3.2 | A S-01/02，B S-03–05，C S-06/07，D S-08 | `client.js`、`test/client.test.mjs` | 两入口复用一次授权；`validateContent` 删除正文字符白名单，保留结构、许可、大小和引用校验。角色、应用槽、展开和固定共用处理后的片段，撤回时同步清除 | 不在页面复制脱敏规则，保留原生审批、键盘焦点、时间轨和原型空间关系 |
| IP-06 | C-01–05；D-01–06；4.1–4.3 | A–D S-01–09 | `verify-host.mjs`、`verify-rpc.mjs`、`docs/scenarios.md` 及实际走查入口 | 沿注册 RPC 校验新证据和旧端拒绝，再用不同问题、不同材料和真实审批核对结果；单列教师结论 | 不靠模拟、最终截图或预录结果通关 |
| IP-07 | C-01–05；D-01–06；5.1–5.2 | A–D S-01–09 | 第 7 节文档、本变更任务与交付记录 | 同步能力等级、操作边界和判据；核对前序冲突、独立复核及实际差异 | 不改写历史实验，不跳过失败 |

## 4. 调用与副作用顺序

1. 打开不采集。主动确认后核对本机身份、范围、版本与单租约；预占守护生命周期。仍可见才启动，绑定对象和序号起点，按许可安装监听。半途失败撤销本次注册，迟到回调先查代次。
2. 先用来源、对象和序号过滤会话事件，再按许可提取字段；材料先核验原行，公开内容在生成片段前自动脱敏。请求观察先核实主循环和同一对象，只引用本次准入事实。观察异常与下游异常分开；无论有无可展示内容，执行链只向下传递一次。
3. 在调用链外生成有界安全视图，按版本发布；页面复查许可和可见性后一次替换。冲突撤回所有关联引用；停止先清 UI 再释放监听，重试从新起点开始，不补历史。

## 5. Schema、状态与持久化落实

严格按设计「跨阶段公共契约」和「首版实施边界」实施。桥保留授权范围，观察器持有有界内存证据，前端只持安全视图及固定位置。请求和会话各有独立编号。材料登记不接收网页写入。无数据库迁移、持久内容或跨服务事务，审查仅保留去标识化的断言和顺序。

## 6. 验收证据矩阵

| Requirement/Scenario | IP-ID | 验证入口 | 样本/前置条件 | 关键断言与反例 | 命令或人工操作 |
|---|---|---|---|---|---|
| C S-06/07，D S-09 | IP-01 | 隔离 Desktop | 同文异源、两个会话、辅助调用、下游抛错或中止 | 真实循环可绑定，非目标不读；有无观察时输入、调用次数、流、异常和取消相同 | 扩展后 `node examples/verify-host.mjs`、`node --test test/context.test.mjs` |
| A S-01/02，D S-08/09 | IP-02 | 授权回归 | 状态、旧端、空交集、越权、换绑、第二窗口与迟到请求 | 默认不读，许可互斥，失效不再接收，不误停后续租约 | `node --test test/bridge.test.mjs test/host.test.mjs` |
| B S-03/04，D S-08/09 | IP-03 | 源端与证据回归 | 两组不同问答、既有历史、工具后总结、同句路径与工程数据、跨块敏感内容、未授行和冲突 | 分别断言敏感值消失与原结论可读，包含英文单位、长数字和相邻独立数字；跨公开块识别先于裁切。保留私有段不取值、未授行不投影和冲突撤回的负例 | `node --test test/observe.test.mjs test/evidence.test.mjs test/teaching.test.mjs` |
| B S-04，C S-06/07，D S-08/09 | IP-04 | 请求与投影回归 | 会话相同而下一请求分别包含、未包含、不可比；各上限临界值及超一 | 仅有证据时显示变化；重试不重复，隐藏不等于删除，超限无残留 | `node --test test/context.test.mjs test/evidence.test.mjs test/teaching.test.mjs test/bridge.test.mjs` |
| A S-01/02，B S-03–05，C S-06/07，D S-08 | IP-05 | 客户端与原型对照 | 错版、悬空引用、固定后撤回、窄栏和快速批次 | 非法内容未进入界面或辅助名称；默认摘录可见，展开不扩权 | `node --check probe/client.js`、`node --test test/client.test.mjs`；实际视觉由 IP-06 验证 |
| A–D S-01–09 | IP-06 | 注册 RPC 和专用 Web | `checkLoop` 的 `on` 与 `runtime` 对照、真实 Session、状态与内容客户端及争用 | 两组均从注册处理器取得两问两答，运行环境仅有类别、无正文。核对脱敏后的同一片段与请求引用，退出恢复监听基线。匿名拒绝与登录分验 | `node examples/verify-host.mjs`；获准后 `node examples/verify-web.mjs` |
| A S-01/02，B S-03/04，C S-06/07，D S-08/09 | IP-06 | 私下登录 | 获准专用环境与模型，审核过的非课表材料、缺文件对照 | 换题、续问、请求内容与返回实证一致；审批待决、批准、失败、取消分开核对，未触发不算通过 | 按 `node examples/walkthrough.mjs` 的操作说明，分别实跑，核对双窗、断连及恢复；禁止记录令牌与原始包 |
| B S-03–05，D S-08 | IP-06 | 教师验收 | 1920×1080、1280×720 和紧凑栏，私查整窗 R6 | 遮左栏可复述问题、交接、上下文变化及答案；固定展开、放大还原、渐隐和后排可读 | 教师现场判断，不能安全展示则不共享 |
| A–D S-01–09 | IP-07 | 交付复核 | 完整工作树和实测记录 | 分列离线、隔离、登录和教师结论；缺证据不报完成 | `node --test`、`node examples/demo.mjs`、`git diff --check`、`openspec validate restore-teaching-data-layer --strict --no-interactive`；另审未跟踪文件 |

## 7. 文件清单与升级条件

运行及测试文件见第 3 节。返工时将教学体验优先、自动脱敏与采集硬边界同步到 `AGENTS.md`、`docs/{PRD,requirements}.md`。IP-07 核对 `README.md` 的使用方式、`docs/{UI-requirements,scenarios,integration}.md` 的课堂行为和能力矩阵、`.learning/{STATE,EXPERIENCE}.md` 的现状与决策。按证据勾选本变更任务，持续更新交接记录。保护所有原型、旧变更、主规格、宿主与日常配置，无删除。

若不能可靠绑定请求、必须读原始历史或改宿主、需要扩大许可或引入新依赖、发现数据泄漏或执行行为变化，停止对应路径并提交最小无敏复现；公共契约或范围变化先回到设计审阅。现场授权缺失只阻塞对应实测，不以合成结果替代。
