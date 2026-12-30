# 调查依据

## 当前事实与复用选择

目标：`probe/package.json` 0.2.0，DSH 0.3.0-rc.4，Web 插件。以下为工作树和该安装包 `node_modules/@deepseek-ai` 文档的静态核查，非登录实测。

```mermaid
flowchart LR
    A[输入区或右栏] --> B[Setup 强制选材料]
    B --> C[prepare]
    C --> D{当前 ID 查到活对象吗}
    D -->|否| E[closed]
    D -->|是| F[start 订阅 session/event]
    F --> G[observe 与 teaching 白名单] --> H[watch 和 Board]
    C -->|模拟| I[进程内剧情] --> G
    J[原生首发] -.身份和实际事件未核实.-> F
```

复用 `probe/client.js:5–90,223–252` 的单页、可见性检查和代次隔离；保留 `probe/observe.mjs:41–116` 的对象、序号下界、容量与调用关联和 `probe/teaching.mjs` 的二次筛选。`probe/index.js:21–48` 的 authorize 先 revoke 并 reset 通道，冷转热时若直接套用会销毁等待租约。不能把等待放在课堂渲染层。

## 能力缺口、反例与证据

| 来源 / 等级 | 可以确认 | 不能推出 / 绕过点 | 承接 |
| --- | --- | --- | --- |
| `client.js:62–86,190–221`、`bridge.mjs:65–96`、`observe.mjs:42` / 静态 | 三处依赖预设材料，部分不满足条件的启动静默返回，通道以 closed 合并错误 | 删按钮或改错误文案不能修通 | C-01/04 |
| `dsh-api-session-controller/README.md:40–44`、`dsh-session-store/README.md:82–84` / 宿主契约 | 历史可见不要求活对象；get 只查 live。announce 完成前不可写，移除后停写 | 当前实现对非活对象必拒；不能断言教师现场只有这一个原因 | C-02 |
| `dsh-session-data/README.md:38–42`、`dsh-client-ui-session/README.md:11,28` / 宿主契约 | 存储可只读取指定会话的身份与边界；原生绑定有访问范围 | 不能把未找到的任意 ID 当未来授权，更不能把后台挂载当可见 | C-02/04 |
| `dsh-client-connection/README.md:43–55`、`bridge.mjs:61–63,84` / 静态 | owner、回环、PeerScope 和密钥都是现有约束 | 进程内复用同一 Peer 不证明浏览器连续请求或取消语义 | C-02/04 |
| `examples/verify-web.mjs:144–154,188–193,243–246`、`verify-rpc.mjs:42–95` / 受控脚本 | 手动安装模拟源，自动自检替换 fetch 并绕开真实 HTTP，均可绕过实际 Session | 即使真实分支永远 closed，旧自检仍可绿；不能据此认定手动环境有残余租约 | C-01/02 |
| `examples/verify-host.mjs:91–145`、`test/{bridge,client}.test.mjs` / 测试能力 | 有真 Store 的创建、追加、停用与重启；单测可控乱序及失效 | 前者直调授权，后者是假宿主，均非登录首发 | C-02/04 |
| `observe.mjs:62–64`、`dsh-api-session-controller/README.md:42` / 静态 | 当前仅识别 user；Remote 提交来源可为 user-rpc | 不足以确定落到持久事件时的实际来源，不能直接放宽白名单 | C-03/05 |

`docs/integration.md:144` 把空白会话及首发连续写成现状，与同文 122–127、148–152 的未验记录不符。旧变更 `teaching-presentation` 第 21–40 行与当前要求冲突，处理方式见提案。日常 GUI 的插件配置不能证明隔离走查环境已加载。

## 影响方案的未知项与实验

1. 受控宿主：两个独立 ID，分别先授权后激活和活跃中授权，插入历史、并发、首条、停止后事件。检验等待转接、序号与对象一致、无遗留监听。无模型，不启动 Web。实现后跑；本轮未运行。
2. 登录专用环境：只记录首发前后绑定是否一致、状态和事件类别，不留标识或文本。核对浏览器连续请求、原生输入的落盘来源、首条和后续事件。另测审批准入前后及切换。未登录、未调用，教师验收未进行。

## 结论与承接

可以确定要删除替代链路、解除材料门槛、把等待与拒绝分开。若原生空白页无稳定可验证身份、首发换绑且宿主无连续性证明、跨请求 Peer 不连续，或首条事件早于可安全接入点，相关验收阻塞，停止并带证据修订设计。不得推测继承、放宽鉴权、回读历史补帧或改宿主。缺少现场授权只阻塞对应实测，不阻塞独立离线工作。
