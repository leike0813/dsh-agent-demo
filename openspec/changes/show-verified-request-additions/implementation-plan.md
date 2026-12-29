# Implementation Plan

## 1. 实施基线与权威来源

`main`，`7dab576177ebe2e3916d99b661c888ea49ec3ee8`。规划时无已跟踪文件改动；新变更、6 个截图目录及 2 份图册未跟踪。后两类仅本地保留。直接依赖 `restore-teaching-data-layer` 已归档，以下均为基线上已有符号；新行为以[规格增量](specs/teaching-data-layer/spec.md)与[设计](design.md)为准，待教师审阅后实施。下表 A 代表唯一修订要求「可核实的请求组成和比较」。

## 2. 复用与接缝

| IP-ID | 现有文件与符号 | 复用方式 | 禁止复制的事实 |
| --- | --- | --- | --- |
| IP-01 | `probe/context.mjs` 的 `context`、`event`、`prepare`、`capture`、`composition`、`compare` | 沿用主请求身份和失效路径 | 客户端不重建边界 |
| IP-02 | `probe/bridge.mjs` 的 `grant`、`probe/teaching.mjs` 的 `teaching`、`probe/client.js` 的 `validateContent` | 授权、投影、验包 | 不另取正文 |
| IP-03 | `probe/client.js` 的 `Setup`、`Scene`、`RequestDetail`、`evidence`、`Board` | 复用局部状态、操作、定位与固定 | 不复制历史和片段 |
| IP-04 | `examples/verify-host.mjs` 的 `checkLoop`，`examples/verify-browser.mjs` 的 `run`、`authorize`、`send`、`readable`、`capture` | 对照注册通道与原生操作 | 不把模拟输入当实测 |
| IP-05 | `README.md` 操作入口、`docs/scenarios.md` 双栏走查、`docs/integration.md` 能力矩阵 | 同步实测与未测 | 不覆盖旧结论 |

## 3. 代码变更映射

| IP-ID | C-ID / D-ID / Task | Requirement/Scenario | 文件与符号 | 精确变化 | 不得改变 |
| --- | --- | --- | --- | --- | --- |
| IP-01 | C-01/02，D-01/02，1.1 | A S-06/07/10/11/12 | 上表 `context` 内部及 `test/context.test.mjs` | 把紧前可信请求和对象弱集合放在同一基线中。两端完整保留 `compare`，否则只产生 D-02 的非空新增编号；中断清理两者 | 禁读正文，透传一次，不留原始数组 |
| IP-02 | C-02/03，D-03，1.2 | A S-07/11/12/13 | 上表 `grant`、`teaching`、`validateContent` 及 `test/{bridge,teaching,client}.test.mjs` | 按 D-03 处理可选声明、精确投影及互斥引用验证，异常包清屏 | 无声明的旧协议和授权范围 |
| IP-03 | C-01/03，D-03/04，2.1 | A S-06/10/11/13 | 上表右栏组件和 `test/client.test.mjs` | 仅选择组成才声明能力；卡片与详情共用比较类型和新增 ID，复用按序号跳转，未命中不标，完整专属统计仅走原分支 | 原型交接、底图、固定时点及双入口 |
| IP-04 | C-01–03，D-01–04，3.1–3.3 | A 全场景 | 上表两个走查入口 | 隔离循环增加重新授权样本；单独解析 `--live-resume` 并沿用 `live` 配置，在新授权内核对首个请求和续问 | 无参不外发，原付费参数不增加发送；不接管日常窗口 |
| IP-05 | C-01–03，D-01–04，2.1、3.1–3.3、4.1/4.2 | A 全场景 | 上表三份文档、本地状态和交付记录 | 说明局部对照与完整对照差别，按证据分层更新 | 不补签旧任务 |

## 4. 调用与副作用顺序

授权桥核对范围、身份和能力 → 原监听取授权后事件 → 组装时只读匹配对象并输出编号 → 安全视图筛选 → 客户端验包后原子替换 → 展开按固定时点取证。观察异常不包裹下游调用；中断后不能跨请求补比较；停止先清屏再释权，迟到消息丢弃。无自动重试、持久写入或原文审计。

## 5. Schema、状态与持久化落实

按 D-01–03 执行。`verifiedAdditions` 只声明理解新字段，不授权内容；`verified` 与 `delta` 二选一或均无。时间线 `after` 不是请求 ID。基线仅存在本次观察器，超限沿用缺口处理。无数据库、事务、新依赖和迁移。

## 6. 验收证据矩阵

| Requirement/Scenario | IP-ID | 验证入口 | 样本/前置条件 | 关键断言与反例 | 命令或人工操作 |
| --- | --- | --- | --- | --- | --- |
| A S-06/07/10/11/12 | IP-01 | 请求观察 | 完整、单侧或双侧局部、迟到、同文、两返回只带一条、重复、跳步、重试、读失败后恢复 | 对照三轮首无后两次各两条；早先未关联对象后来取得序号仍不计，避免仅凭序号误报；全集差异不回退 | `node --test test/context.test.mjs` |
| A S-07/11/12/13 | IP-02 | 桥到验包 | 只开组成的正文禁读样本、新旧能力、伪造引用和撤权 | 无旧正文、错误许可、非相邻、重复、越界、双差异或未知字段均不可展示 | `node --test test/bridge.test.mjs test/teaching.test.mjs test/client.test.mjs` |
| A S-06/10/11/13 | IP-03 | 右栏纯逻辑 | 旧消息加新问答，固定在组装时 | 只有本次命中项可标新，无未来回答，撤权为空；不以此证明真实布局 | `node --check probe/client.js`、`node --test test/client.test.mjs` |
| A S-06/07/10–13 | IP-04 | 隔离宿主 | 获准临时配置；内存适配器、运行环境、旧轮、辅助流、重复尝试 | 注册通道引用正确，原开关对照与清理继续成立，非真实模型 | `node examples/verify-host.mjs` |
| A S-10/13 | IP-04 | 专用 Chrome | 另核登录、费用、无敏样本、路由和截图许可 | 一题后折叠重开，重新授权，无前期摘录；新首问无标，续问仅上答与新问。固定、展开、返回、停止；980/599/370 像素复核可读性。没有未关联旧项不能算通过 | 获准后 `node examples/verify-browser.mjs`；另获准才运行 `node examples/verify-browser.mjs --live-resume --screenshots`，只留示教区 |
| A 全场景 | IP-05 | 总检 | 以上证据与差异 | 独立复核误报、泄露、透传和画面；未运行不判通过 | `node --test`、`git diff --check`、`openspec validate show-verified-request-additions --strict --no-interactive`；另查未跟踪文件 |

## 7. 文件清单与升级条件

修改范围以第 2、3 节和设计文件清单为限；本地 `.learning/STATE.md`、`.learning/EXPERIENCE.md` 不提交。执行后新增 `delivery.md`，无删除。保护正式规格、旧变更、原型、截图和用户配置。若必须改宿主、增加字段或权限、突破预算、调整外发或验收范围，暂停并返回规划，不在任务内临时放宽条件。
