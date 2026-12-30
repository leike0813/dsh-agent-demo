# Tasks

## 1. 绑定当前工作区（D1）

- [x] 1.1 对照目标 Desktop `0.4.0-rc.1` 的工作区、文件系统和工具契约，在 `docs/integration.md` 记录与 rc.2 的差异、可用字段和不可证明的分支；逐项核对 D1、D2 的事件来源，不以命令行版本代签。
- [x] 1.2 在 `probe/index.js`、`probe/bridge.mjs` 将新许可绑定连接、会话、工作区和主机，处理冷激活、休眠换根、撤销和迟到分页。扩展 `node --test test/bridge.test.mjs test/host.test.mjs test/permission.test.mjs`，验证会话 S-13–15、旧端不扩权及普通问答降级。
- [x] 1.3 在 `probe/workspace.mjs` 实现目标身份与安全相对名判定，纳入 `probe/package.json`。用 `node --test test/workspace.test.mjs` 对照同名、别名、父级越界、同前缀目录、Windows 盘符、联接、换链、已删目标和不同主机，验证不扫描、不读文件正文。
- [x] 1.4 同步 `AGENTS.md`、`docs/requirements.md`、`.learning/EXPERIENCE.md` 的工作区边界；核对普通示教不再要求逐文件审核，旧许可、整窗 R6 和原生审批边界未放宽。

## 2. 记录实际对象和影响（D2）

- [x] 2.1 在 `probe/index.js`、`probe/workspace.mjs`、`probe/observe.mjs` 关联请求、实际目标、最终工具结果与会话返回，先打通未登记读取。运行 `node --test test/observe.test.mjs test/workspace.test.mjs`，覆盖区间、行号越界与缺文件、审批拒绝、取消、并发、乱序、重复及观察异常。
- [x] 2.2 按逐文件证据接入写入、新建、编辑、移动、删除及多项补丁。用同组测试核实仅写入、部分完成、跳过、移动源残留和多次修改，确认提议值不会冒充落盘结果。
- [x] 2.3 接入搜索、目录和有独立证据的命令影响。扩展 `test/workspace.test.mjs` 验证空结果、实际命中、截断与命令回显反例；在 `docs/integration.md` 标清各工具能证明的动作、限制和来源。

按教师确认的 S-23 边界验收：`glob` 核实检索目录和匹配文件，`grep` 核实搜索命中。已验证空集、截断、范围冲突、命中身份冲突和命令回显反例。目标版不提供完整目录清单或 `pwsh` 逐文件影响，均不推断。详见接入文档「文件证据能说明什么」。

## 3. 控制内容与回放引用（D3）

- [x] 3.1 统一 `probe/evidence.mjs` 对文件名、参数、工具消息、差异及嵌套历史的安全投影。运行 `node --test test/evidence.test.mjs test/workspace.test.mjs`，同组核对敏感目标禁止读取、混合内容局部遮盖、跨页不泄露、教学读数仍可见。
- [x] 3.2 扩展 `probe/teaching.mjs`、`probe/context.mjs`、`probe/window.mjs` 的活动与可读引用，区分实际返回和主请求版本。运行 `node --test test/teaching.test.mjs test/context.test.mjs test/observe.test.mjs`，核验部分纳入、未纳入、冲突撤回、超限滑窗和过期页拒绝；将预算和缺口规则写入 `docs/integration.md`。

## 4. 原位展示与回放（D4）

- [x] 4.1 在 `probe/client.js` 更新双入口的一键范围提示，移除材料填写，校验新版活动及引用。运行 `node --test test/permission.test.mjs test/client.test.mjs`，验证一次启用、重开、换区和畸形包拒绝。
- [x] 4.2 按当前播放帧生成本轮资源列表，复用原节点和端口，增加最近活动、内部滚动和有证据的交接。扩展 `test/client.test.mjs` 验证 W-01、W-02、前一轮结束保留、新轮清空及回放不提前出现文件。
- [x] 4.3 在现有阅读区接入操作历史、对应调用、正文和可证差异。运行 `node --test test/client.test.mjs` 验证 W-03、阅读不暂停、同名不串、失效和窗口滑出不恢复。更新 `docs/PRD.md` 及 `docs/scenarios.md` 的示教路径和三档栏宽判据。
- [x] 4.4 调整 `examples/browser-profile.mjs`、`examples/verify-browser.mjs`、`examples/verify-host.mjs`、`examples/verify-rpc.mjs`，按需同步 `examples/verify-web.mjs` 的临时样本清理。用 `node --check` 逐一核对；更新 `README.md` 与本地状态，确认新版走查不预登记材料、旧协议隔离样例仍可单独验证。

## 5. 分层验收

- [x] 5.1 审核最终差异、插件打包项与本地链接。运行 `node --test`、`git diff --check` 和 `openspec validate show-workspace-activity --type change --strict --no-interactive`，记录离线结果及未覆盖项。
- [x] 5.2 经许可在目标版隔离宿主运行 `node examples/verify-host.mjs`，验证真实文件工具、工作区切换、非干预及临时资源清理。区分原生操作、受控审批与合成事件，未覆盖的操作保留待测。
- [x] 5.3 经单独许可执行专用浏览器走查；真实发送须另核账号、样本、费用和次数。核对无材料启用、读写成败、搜索、多文件历史、回放、撤权、键盘和三档尺寸。将实机与教师投影、整窗 R6 验收分别记录，未经许可不外发、不留图、不投屏。

进度：默认无消息走查通过双入口、无材料启用、双窗争用与释放、重开、放大还原、三档空栏和断线后重新授权。`--preflight` 本地模型配置核对及启用、撤销通过。`--live-materials` 两次发送通过读取成功与缺失对照、后续输入定位、三档回放、键盘操作和展开撤权清屏。

多文件实测：`--live-workspace` 一次发送、六次工具调用通过，核实搜索、同名读取、报告新建修改与读回、同轮历史、最终输入定位、三档焦点与回放、撤权及清理。

本地失败对照：`--local-files` 用内存模型驱动真实会话和原生工具，在三档栏宽核实目录检索、长路径阅读、写入目录失败、请求回放及撤权。原生人工审批未触发，整窗 R6 和教师投影未验收，按教师确认单列，归档不代表课堂放行。
