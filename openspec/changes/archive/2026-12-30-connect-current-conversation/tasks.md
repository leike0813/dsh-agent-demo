# 执行任务

## 1. 从当前会话授权

- [x] 1.1 IP-01 核对 `git status --short --untracked-files=all` 及施工图第 6 节的目标版公开接口、身份和时序依据。逐项区分可证条件与必须现场验证的假设；若依据推翻设计，先退回审阅。
- [x] 1.2 IP-02 让宿主只接受真实会话，覆盖先授权后激活、其他会话抢先运行、已活跃、对象替换和撤权。运行 `node --test test/bridge.test.mjs test/host.test.mjs`，确认旧配置与旧请求不能打开模拟通道。
- [x] 1.3 IP-03 两入口复用一页，普通会话无需选材料；等待、可用、占用、断开和主动重试可辨。运行 `node --test test/client.test.mjs test/bridge.test.mjs`，检查迟到响应、切换及重连不会复活旧授权。

## 2. 让课堂画面对应实际事件

- [x] 2.1 IP-04 核对普通问答、工具请求与返回、快速多事件、异常撤回及固定展开，修正证据缺口。运行 `node --test test/observe.test.mjs test/teaching.test.mjs test/client.test.mjs`，核对默认无正文、额外许可仅见已审核行。
- [x] 2.2 IP-05 移除走查模拟注入和引导，同步启动、停用与清理说明。运行 `node --check examples/verify-web.mjs && node --check examples/verify-rpc.mjs`，人工沿手动与自动启动路径复核无注入、旧配置不重写，离线夹具不进入产品。
- [x] 2.3 IP-05 运行 `node examples/verify-host.mjs`，以两个真实隔离 Session 通过注册接口验证首条、既有历史、请求先于返回、停止与重启。核对无模型、无端口、无遗留授权；直调控制器不算通过。

## 3. 登录现场与教师验收

- [ ] 3.1 IP-06 更新双栏走查步骤。由教师或另获授权者在专用环境私下登录，从两入口打开，核对旧配置、争用、折叠、切换、停止、断连与重连；不以进程内调用代替。
- [ ] 3.2 IP-06 另获真实调用许可后，在空白会话先授权再首发，继续已有会话，实测无工具问答、原生审批、读表成功与失败及取消。对照原生进度核对首条、请求与结果的可见顺序、授权范围和原任务继续；未实际触发的分支保持未验。
- [ ] 3.3 IP-06 教师私下核对整窗 R6 后再决定投屏；实际检查窄栏、展开固定、放大还原、回到最新和投影可读性，记录教师结论。

## 4. 整合与交付

- [x] 4.1 IP-07 运行 `node --test && node examples/demo.mjs && git diff --check && openspec validate connect-current-conversation --strict --no-interactive`；审阅含未跟踪文件的实际差异，独立复核授权争用、清屏和泄露边界。同步项目说明、决定、能力矩阵与状态，标明旧变更冲突。
- [ ] 4.2 IP-07 逐项核对 C-01 至 C-05、场景和实际证据，按 `openspec instructions delivery --change connect-current-conversation --json` 完成交付记录。中途交接也要记录失败、阻塞和续做条件；必要验收或审查不完整时不勾本项。

## 归档交接 · 2026-12-30

保留 7/11。3.1、3.2 已有部分实测，3.3 缺教师现场结论，4.2 按原判据不勾选。见[收尾记录](delivery.md#验收结论)及[验收证据矩阵](implementation-plan.md#6-验收证据矩阵)。后续如继续现场验收，另行确认范围和授权。
