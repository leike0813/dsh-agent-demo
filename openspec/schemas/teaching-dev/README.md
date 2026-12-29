# teaching-dev｜示教插件开发

借鉴 RiskFlow 的 `riskflow-dev` 单会话流程，保留调查、稳定决策编号、施工图和事后交付。这里追踪教师目标 R1–R6 与现场证据，无须访问其他项目。

```mermaid
flowchart LR
    proposal --> investigation
    investigation --> specs & design
    specs & design --> implementation-plan --> tasks
    tasks -.实际执行后.-> delivery
```

使用 `openspec new change <name> --schema teaching-dev`。用 `openspec status --change <name> --json` 查依赖，按 `openspec instructions <artifact> --change <name> --json` 生成工件。前六项齐备后交审，`delivery` 此时应当不存在。已获实施授权后按 `openspec instructions apply --change <name> --json` 继续。

完成判据 C、场景 S、设计决策 D、施工项 IP 都在所属 change 内编号，编号不复用。跨变更引用带上变更名。复查时从教师实际操作一路追到断言和结果，也要反向检查每个改动是否有依据。

例如：右栏显示工具成功动画，最多说明某个输入能渲染；若登录后当前会话没有收到实际请求和返回，对应场景就没有通过。已知缺陷写 FAIL，未具备实测条件写 BLOCKED，二者并存时分别保留，整体不通过。

`openspec schema validate teaching-dev` 检查结构和模板，`openspec validate <name> --strict` 检查变更格式。CLI 依据文件存在和复选框计算进度，不会审查对应关系、渲染图或验证课堂效果。`delivery` 显示 ready 仅表示可写，不能证明执行或验收。
