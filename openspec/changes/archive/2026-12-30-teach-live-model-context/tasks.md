# Tasks

## 1. 先恢复跨轮跟随（D3）

- [x] 1.1 在 `probe/client.js` 分开阅读和回放，按播放位置独立选择最近主请求；扩展 `test/client.test.mjs`，验证连续三轮展开、收起不固定，新问未组装时上一份输入仍可读，主动回看无未来答案。
- [x] 1.2 为关键交接加入按稳定身份去重的播放队列、最小停留、积压提示和追至实时；用可控时钟验证同批三步分别可见、真实等待不重复、撤回立即生效，运行 `node --test test/client.test.mjs`。
- [x] 1.3 更新 `examples/verify-browser.mjs` 与 `docs/scenarios.md`，把跨轮自动跟随和主动回放分成两条走查；运行 `node --check examples/verify-browser.mjs`，复核前者不靠点击返回最新，能区分无新修订、未接收和未播放。

## 2. 会话一键启用与撤销（D2）

- [x] 2.1 同步 `AGENTS.md`、`docs/requirements.md` 的授权与阅读约束，核实目标版前台会话信号及连接销毁时机并记入 `docs/integration.md`；逐项对照会话 S-03 至 S-07、S-12，确认不依赖右栏常驻或读取聊天 DOM。
- [x] 2.2 在 `probe/bridge.mjs`、`probe/index.js` 拆分内存许可、单会话观察和可见读取，核验连接、存续身份、代次与新旧协议；运行 `node --test test/bridge.test.mjs test/host.test.mjs`，覆盖超出旧续期时间重开、冷激活、竞争、替换、断连和迟到响应。
- [x] 2.3 在现有两入口接入一键启用、同会话重开、切换清屏、恢复和撤权，更新 `README.md` 及对应走查；验证 `node --test test/client.test.mjs test/bridge.test.mjs`，覆盖授权中退出、隐藏不下发、切回不串会话、旧权限不扩大。

## 3. 实际请求与长会话（D4）

- [x] 3.1 扩展 `probe/context.mjs`、`probe/observe.mjs` 的单次调用及交接关联，保留消息顺序、角色、来源、工具定义和可证用量；以 `node --test test/context.test.mjs test/observe.test.mjs` 验证同轮多请求、先前历史、同文异源、部分纳入、重试和辅助调用隔离。
- [x] 3.2 在 `probe/evidence.mjs` 与 `probe/teaching.mjs` 统一指令、工具定义与获准问答、参数、返回的安全内容；运行 `node --test test/evidence.test.mjs test/teaching.test.mjs`，用同组样本核对长英文首尾、嵌套定义和工程数值可读，跨页敏感值不下发、禁读字段访问为零。
- [x] 3.3 将累计即停改为有界回看，接入正文分页、修订、撤回和客户端校验；扩展桥、观察器、投影和客户端用例，运行 `node --test` 验证 S-20、失效页拒绝、重复通知与固定项滑出不误选，记录实际预算和上限。
- [x] 3.4 将单句带指令与多工具、同轮工具前后两次输入、长文和容量口径加入 `examples/verify-rpc.mjs` 及 `docs/integration.md`；验证 `node --check examples/verify-rpc.mjs`，对照数据 S-06 至 S-16 核查普通差异及不干预路径。

## 4. 压缩专项对照（D5）

- [x] 4.1 从同会话事件关联压缩起止、摘要、实际替换和辅助调用，区分遗漏、裁剪、近期引用与原样保留；用 `node --test test/context.test.mjs test/observe.test.mjs` 验证失败、取消、单独裁剪、重复及连续压缩不误报。
- [x] 4.2 将替换范围与前后主请求分别投影并校验，保留普通比较的中断保护；扩展 `test/teaching.test.mjs`、`test/client.test.mjs` 和 `docs/scenarios.md`，验证 S-17 至 S-19，特别是未再调用时无未来输入、角色为用户的检查点不算教师提问。

## 5. 原位改造五区与阅读交互（D1）

- [x] 5.1 原位调整 `probe/client.js` 的主图、顶栏和时间轨，移除本轮会话列表，固定五区与端口，应用分调度和上下文；验证 `node --test test/client.test.mjs`，补充同栏宽长短问答、无工具、并行及返回前后的布局走查。
- [x] 5.2 用模型上下文替换依据区，接入有序正文、工具定义和实际返回分读、查找、分段、放大、普通对照及压缩定位；验证 `node --test test/client.test.mjs test/teaching.test.mjs`，检查阅读不进入回放、历史定义不随配置改变、缺口与等待有别。
- [x] 5.3 同步 `README.md`、`docs/PRD.md`、`docs/scenarios.md`、`examples/verify-browser.mjs` 及本地状态和决策记录；运行 `node --check examples/verify-browser.mjs`，核对键盘、撤权、压缩入口和双栏步骤，不改 `design/open-design/`。

## 6. 分层集成验收

2026-12-30，教师总体认可本版并同意保留 19/19 的任务勾选归档。勾选表示本阶段收尾，不代表全部分支实测通过。见[分层记录](../../../../docs/integration.md#新版离线验证与待验收项)：6.3 三组真实走查已通过，原生审批未触发、真实压缩无替换样本；6.4 仅有自动布局抽查，未做教师投影、停留节奏与整窗 R6 验收。

- [x] 6.1 复核最终差异、插件打包文件与相对链接，运行 `node --test` 和 `openspec validate teach-live-model-context --type change --strict --no-interactive`；记录通过范围、失败和未测项。
- [x] 6.2 经许可在隔离临时环境执行 `node examples/verify-host.mjs`，核对关闭、开启、观察异常时的输入、调用次数、审批、取消与结果一致，确认临时资源清理；不以替身结果代替浏览器验收。
- [x] 6.3 另获服务、账号、样本、外发与费用许可后，在专用右栏走查三轮跟随、重开与撤权、读表成败、原生审批及真实压缩；记录主请求前后和替换证据，未触发的分支不得勾为通过。
- [x] 6.4 经教师许可检查紧凑、常规、宽栏和两种投影尺寸下的几何稳定、正文可读、最小停留与整窗 R6；将教师验收和实机结果分别写回 `docs/integration.md` 与本地状态，未经许可不留图或投屏。
