# 执行任务

## 1. 在含有旧消息的请求中核实新增

- [x] 1.1 IP-01 扩展现有请求对照样本，先复现缺失与误判风险，再实现局部新增。运行 `node --test test/context.test.mjs`，核对迟到关联、单侧局部、工具返回、断开恢复和完整比较。
- [x] 1.2 IP-02 接通可选能力和安全视图；运行 `node --test test/bridge.test.mjs test/teaching.test.mjs test/client.test.mjs`，核对只开组成不读正文、旧端、非法引用与清屏。

## 2. 教师从右栏定位新带入的内容

- [x] 2.1 IP-03、IP-05 在卡片、展开和固定状态复用同一组已核实引用，同步 README 与双栏走查。运行 `node --check probe/client.js`、`node --test test/client.test.mjs`，核对局部不报零或移除，固定后看不到未来回答。

## 3. 分层验证

- [x] 3.1 IP-04、IP-05 在隔离循环增加有历史的重新授权对照。获准临时配置后运行 `node examples/verify-host.mjs`，核实注册通道、运行环境、透传与清理，更新能力矩阵。
- [x] 3.2 IP-04、IP-05 增加独立走查参数并更新 README。运行 `node --check examples/verify-browser.mjs`，在获准的临时本地服务与登录环境运行无参 `node examples/verify-browser.mjs`，核对无外发、重开、断连和清理。
- [x] 3.3 IP-04、IP-05 单独核准外发、费用及留图后，按施工图运行 `node examples/verify-browser.mjs --live-resume --screenshots`。逐项核对新授权首问、续问、局部标记、实际可读内容和撤权，记录宽窄栏结果。未授权或无旧项时保留未完成。教师现场投影不在本次范围。

## 4. 整合与交付

- [x] 4.1 IP-05 独立复核误报、授权与透传、右栏截图，处理问题。核对跟踪和未跟踪差异，运行 `node --test`、`git diff --check`、`openspec validate show-verified-request-additions --strict --no-interactive`，同步本地状态与决策。
- [x] 4.2 IP-05 执行 `openspec instructions delivery --change show-verified-request-additions --json`，核对 C-01–03、S-06/07/10–13 及各层证据后写 `delivery.md`。缺验证时只作交接，原任务和本项不勾选。

## 交付入口

见[交付记录](delivery.md)中的验收结论、实机截图位置与未覆盖范围。执行 `openspec instructions apply --change show-verified-request-additions --json` 可核对本清单。
