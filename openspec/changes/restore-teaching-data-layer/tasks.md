# 执行任务

按编号顺序实施。各项按实际证据更新；先核对已有测试，只补稳定行为缺口。必要条件未满足时保留未完成状态，不以降级显示替代请求实证。

2026-12-29：按修订后的 D-02 返工并重验 2.2、3.1、4.1。原有隔离结果和新策略的对照分列在[交接记录](delivery.md#实际验证)。

## 1. 证明请求可以安全观察

- [x] 1.1 IP-01 在隔离 Desktop 用真实 Agent 循环和受控本地适配器核对请求归属与消息身份，对照观察开启、关闭及故障时的原调用。运行 `node --test test/context.test.mjs` 和 `node examples/verify-host.mjs`，在能力矩阵记录可证与不可证的边界。不能安全绑定或透传时停止请求分支并交审。

## 2. 让每条内容带有明确的许可与来源

- [x] 2.1 IP-02 实现本机材料登记与专用会话范围校验，保留状态模式，验证旧端、争用、过期、换绑和撤销。运行 `node --test test/bridge.test.mjs test/host.test.mjs`，同步授权说明。
- [x] 2.2 IP-03 宿主按 D-02 自动局部脱敏，移除课堂词表、数字长度和跨轮封锁。验证混合文本保留工程数值、工具后总结和历史续问可读，私有段不读、未授材料不下发、冲突可撤回。运行 `node --test test/observe.test.mjs test/evidence.test.mjs test/teaching.test.mjs`，同步项目原则和样本说明。
- [x] 2.3 IP-04 通过 1.1 后接入请求观察，对照相同会话下后续请求包含、未包含和不可比三种情况。运行 `node --test test/context.test.mjs test/evidence.test.mjs`，核对重复调用、跨轮比较与辅助请求隔离。
- [x] 2.4 IP-04 将请求和片段引用纳入安全视图，验证限额、缺口、撤销与迟到更新。运行 `node --test test/teaching.test.mjs test/bridge.test.mjs test/host.test.mjs`，同步请求证据分级。

## 3. 在原生右栏读懂真实交接

- [x] 3.1 IP-05 两入口一次授权，不逐条确认。去除正文字符白名单，核对正常中英文、公式、单位与遮盖标记可读，展开和固定不恢复原值。仍拒绝错版、越权、超限或悬空引用，失效清空可见及辅助文本。运行 `node --check probe/client.js` 和 `node --test test/client.test.mjs`，更新使用步骤。
- [x] 3.2 IP-05 按原型将实际摘录放到参与角色和交接路径上，在应用槽展开、比较、固定并返回最新。运行 `node --test test/client.test.mjs`，用不同内容但相同事件数量的两组样本核对默认画面差异，更新 UI 验收说明。

## 4. 分层验证

- [x] 4.1 IP-06 重跑注册 RPC：保留运行环境消息，核对有、无环境两组均显示两问两答且不含环境原文；确认混合内容局部遮盖、引用一致、新旧授权隔离、退出释放与透传。运行 `node examples/verify-host.mjs`，获准后运行 `node examples/verify-web.mjs`，分列受控适配器、身份与传输替身的范围。
- [ ] 4.2 IP-06 按双栏走查在获准的专用环境私下登录，核实模型与样本外发许可。换题、续问并核对相邻真实请求，再实测另一份材料、原生审批、成功、缺文件、取消、争用和断连重开。记录实际发生的顺序与未触发项，不保存原始载荷。
- [ ] 4.3 IP-06 教师先私查整窗 R6，再决定是否投屏。分别在 1920×1080、1280×720 和紧凑栏遮住左侧，核对能否复述问题、交接双方、请求变化和回答，实测固定、展开、放大还原、渐隐和后排可读性。记录教师结论。

## 5. 整合与交付

- [ ] 5.1 IP-07 核对跟踪和未跟踪差异，完成请求透传、授权泄露边界与原生 UX 独立复核，处理问题并同步项目状态、操作说明与能力矩阵。运行 `node --test`、`node examples/demo.mjs`、`git diff --check` 和 `openspec validate restore-teaching-data-layer --strict --no-interactive`。
- [ ] 5.2 IP-07 运行 `openspec instructions delivery --change restore-teaching-data-layer --json`，逐项核对 C-01–05 和 S-01–09 的实际证据、审查及未验项，完成交付记录后再勾选。中途交接须保留失败、阻塞与续做条件，不视作最终完成。

## 续做入口

运行 `openspec instructions apply --change restore-teaching-data-layer --json` 核对任务与依赖。从 4.2 继续，先看[交接记录](delivery.md#未完成事项与下一步)和[双栏走查](../../../docs/scenarios.md#双栏走查)，在私人交互终端登录，不转发登录地址。
