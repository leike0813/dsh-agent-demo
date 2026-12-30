---
name: teaching-ui-rehearsal
description: Inspect and compare real DSH teaching sidebar screenshots. Use when designing, refining, debugging, or reviewing the classroom UI, responsive layout, readability, motion, or visual regressions in this project.
---

# 示教右栏视觉演练

## 目标与边界

用完整任务观察教师实际能看到什么，让截图决定下一步改哪里。只要求评审时，给出问题和改进建议，不改代码。纯宿主逻辑、文档或模型配置任务不需要启动演练。演练不能替代整窗安全检查、真实模型验证或教师投影验收。

## 输入与输出

输入是用户想改善的体验，可附截图、复现步骤、尺寸、基线目录或本地轨迹。未指定尺寸时，先选最可能暴露问题的一档，另选一档检查副作用。

输出要能定位到批次、任务、节点和实测尺寸。给出原图或对照页链接、看见的现象、对课堂阅读的影响、改后变化与未覆盖项。区分观察和推测，例如「末项只露出编号」是观察，「容器分配不足」要结合代码核实。

## 执行流程

### 1. 改代码前先看画面

从仓库根目录执行。优先核对用户指定的 `manifest.json`。若无法确认某批次对应改前工作树、轨迹和所需状态，就在修改前录一组；不要按目录新旧猜基线。只读审阅只使用已有材料，缺图时说明缺口。

| 要判断的问题 | 优先打开的场景和节点 |
|---|---|
| 主画面比例、视觉重心、长提问、任务调度 | `report` 的 `idle`、`working`、`answer` |
| 请求和结果是否容易分清、失败后是否残留误导信息 | `recover` 的 `request`、`result`、`answer`、`evidence` |
| 展开后挤压、文件读回和修改差异 | `report` 的 `evidence`、`change`，与 `answer` 对读 |
| 上下文的来源、新增项、阅读层级 | 两个任务的 `context`、`compare` |
| 交接动效、布局跳动 | 依次看 `follow`、`transition`、`transition-end`、`working` |

`report` 连续完成检索、读取、建报告、修订和核对；`recover` 从汇总表缺失转向查读原记录。两者都含教师回看。优先复用任务，不为每个组件另造一个静态场景。

```powershell
node examples/visual.mjs --help
node examples/visual.mjs --scene report --size 1080 --ratio 30
```

记下命令输出的 `artifacts/visual/run-*` 路径。默认运行两个任务，视口高度 `1080`、目标栏宽 `50`。`--size` 可选 `1080|1440|2160`，`--ratio` 可选 `30|50|70`。`--full` 展开未指定的维度；例如 `--full --size 1080` 覆盖这一高度的两任务三栏宽。指定 `--trace` 时只跑报告任务，前后使用同一份本地轨迹。

### 2. 用原图确认问题，再定位实现

在 `manifest.json` 的 `frames` 中按 `scene`、`key`、`height`、`ratio` 找到记录，按批次目录解析 `image`。**使用图像读取工具实际打开 PNG**。先读目标帧和一张相邻状态，必要时从 `index.html` 尺寸矩阵选出反常画面再看原图。不要一次把整批帧输入上下文。

- 第一眼能否看出谁在工作、交给谁、传递了什么？重要内容是否被大块留白、过密换行或相同权重的标签淹没？
- 展开前后对照：主体是否移位，文字、按钮、连接线或列表末项是否被遮挡？摘录在真实截断处是否有提示？外框 `overflow: 0` 不能排除内部裁切。
- 看连续帧时核对 `moving` 和 `elapsedMs`。动态抽样可能处在不同动画阶段，不能凭单帧判断流畅性，也不要把历史回看当实时播放。

把问题写成可复核的改动目标，再检查 `probe/client.js` 中对应组件及容器规则。例如「窄栏展开修订后仍能识别最后一次调用，且不挤掉文件名」。沿用项目指定原型的视觉语言。未经实现授权，停在审阅结论。

### 3. 小步复拍，再扩大覆盖

每完成一组相关改动，先用原参数和基线目录复拍。以下 `$before` 取改前命令实际输出的批次目录，不是 `index.html` 或 `frames/`。

```powershell
node examples/visual.mjs --scene report --size 1080 --ratio 30 --baseline "$before"
```

打开前后两张原图，对齐任务、输入、节点、视口和 `actualWidth`、`actualHeight`。原生栏宽可能达不到目标比例；若实测不同，说明差异，不能把它归因于代码。核查目标是否改善、相邻状态是否退化。仍有问题时回到实现，保留最初基线。

局部修改抽查另一档；涉及共用布局、响应式规则或整体验收时，改前和改后都覆盖相应矩阵，可运行 `node examples/visual.mjs --full --baseline "$before"`。缺少配对帧的尺寸只能报告当前表现。列明实际看过的画面，区分「已生成」与「已审阅」。

## 分工、禁止事项与失败处理

脚手架负责隔离宿主、本地模型回放、原生工具和侧栏操作、截图及幻灯片。Agent 负责选取证据、看图判断、核对原因和复验；测试通过不代表视觉通过。

**不得为视觉走查调用付费模型、代批工具、改变日常配置、强改宿主尺寸或用假页面充当实机截图。** 保留基线目录，分享前检查公开内容。演练失败时核对失败阶段与清理结果，仅引用清单中已完成的组合。缺少环境或看图能力时报告未验证范围，不擅自装依赖。

## 参考入口

- 运行前置条件、批次结构和轨迹限制：[演练说明](../../../docs/visual-rehearsal.md)。
- 核查参数和拍摄节点：[录制入口](../../../examples/visual.mjs)；核查任务内容：[场景定义](../../../examples/visual/scenes.mjs)。
- 判断视觉方向：[指定原型走查](../../../design/open-design/walkthrough.md)；判断课堂行为：[场景与验收](../../../docs/scenarios.md)。
