# MCP 外部软件连接

Corvas 管理 Rhino、Blender 等本机软件的 MCP 连接，外部 Codex 对话通过 `flow_canvas.handoff.*` 接手任务并调用软件。画布内 Agent 只执行当前项目的画布创作工具，不再发现或调用外部 MCP。

## 连接方式

进入 **设置 > 创作 > MCP 外部软件连接**，点击加号；应用中心的“连接管理”也可直达这里。

| 类型 | 配置 |
| --- | --- |
| 本地程序（stdio） | 程序路径或命令、参数 JSON 数组、可选工作目录和环境变量 |
| Streamable HTTP | 完整 MCP URL、可选认证请求头 |
| SSE | 旧版 SSE URL、可选认证请求头 |

参数必须是数组，例如 `["/absolute/path/to/server.js"]`，不能把整行 shell 命令塞进“程序”。工作目录使用绝对路径。安装包不会捆绑 Node、Python、uv、Rhino 或 Blender；按外部 MCP 项目的要求安装运行环境和软件侧插件。macOS 图形应用的 PATH 可能与终端不同，程序使用绝对路径更可靠。

保存并连接后会显示连接状态和完整工具列表。已有配置可编辑、停用、删除或重新连接；重连会重新读取工具。外部助手只能调用交接任务目标软件的已启用连接。Blender 服务名称包含 Blender；Rhino 名称包含 Rhino/Cordyceps，或提供 `rhino_scene` 工具。

应用中心支持把网页和本地软件加入有序工作流，详见 [应用中心与常用工作流](application-center.md)。显式绑定优先；通用工作流创建时固定各步骤的 `serverId`，之后按该快照发现工具。未绑定的网页不会自动获得其他软件的连接权限。

环境变量和请求头不会回传到表单。编辑时留空保留原值，输入 `{}` 清空。配置使用 Electron `safeStorage` 加密，单独保存在应用数据目录的 `data/mcp-clients.json`，不改动已有 API 配置。解密失败时保留原文件，不静默覆盖。

## Codex 交接

工作台的预览、整理或动画按钮创建持久交接任务，固定原项目、有序素材节点和素材版本。用户复制交接指令到已连接 Corvas MCP 的 Codex 对话；创建任务不会自动发送消息或唤醒空闲对话。接手后状态回写到工作台，确认和错误处理在 Codex 中完成。记录对话链接后可从工作台返回该对话。

- `handoff.list/get`：显式传入 `projectId`，读取任务与 `referenceIssues`；素材变化时先核对原始要求。
- `handoff.templates/skill/start`：发现可视化 Skill、读取规范、在用户要求执行时创建运行任务。`skill` 支持模板 ID 或原项目/任务 ID，运行任务使用固定快照。
- `handoff.claim`：未接手任务使用稳定 `clientId`；跨对话恢复时沿用返回的 `owner.clientId`。可记录 `codex://threads/<uuid>` 的 `conversationUrl`。
- `handoff.tools`：取得目标软件真实 schema、`serverId`、远端 `name` 和 `binding`，不返回启动命令、环境变量、认证头或连接 URL。
- `handoff.call`：传入原项目、任务、owner、工具绑定、参数和稳定 `requestId`。响应丢失时复用原请求，不换 ID 重发。
- `handoff.node`：节点图任务还需传 `nodeId`，依次更新当前节点的 `running/awaiting_user/completed/failed`；完成时提交真实 `resultNodeIds/files/text` 和验收摘要。读取 `currentInputs/currentTransition` 取得上一步产物及交接说明。Harness 模式可以使用助手自己的工具，无需每个应用都配置画布 MCP。人工节点必须在画布中确认；失败节点由用户继续；使用画布 MCP 调用时也传该 `nodeId`。
- `handoff.update`：同步 `running/awaiting_user/completed/failed/canceled` 与摘要。只有原项目已存在的产物才能填入 `resultNodeIds`。

节点图任务的 `resultNodeIds` 与完成状态改由输出节点产生，不能通过 `handoff.update` 跳过节点。原有无节点图的 Rhino/Blender 任务保留原行为。不能显示在画布上的模型文件使用节点的 `files` 记录，在任务中查看和打开文件位置。

产物回画布使用 `flow_canvas.item.add` 并显式传任务的 `projectId`；切换当前项目不会改变输出归属。同一路径重复导入会复用节点。单纯返回截图或文件路径不代表已经入库。

## 执行与恢复

- 通过官方 MCP SDK 完成初始化、工具发现、调用、超时和取消。内部工具名按服务 ID 和远端工具名哈希，避免不同软件的同名工具冲突。
- 同一个连接上的操作串行提交；工具参数按发现的 JSON Schema 校验。配置或工具 schema 变更后，旧规划不能直接执行。
- 任务状态和调用回执独立保存在 `data/external-handoffs.json`。外部助手负责规划和用户确认，不调用内部文字模型。服务的 `readOnlyHint` 是服务提供的提示。
- 工具文本、结构化数据和图像进入持久回执，图像通过 MCP 原生内容返回外部助手；单次结果限制为 4 MB。
- 调用前写入检查点。崩溃、超时或断连造成修改结果不明时，中止该轮执行；恢复不能自动重发。已保存的完成结果可复用，避免再次操作场景。
- 停止请求会通知 MCP 服务，但不能保证外部程序撤回已经执行的操作。Flow Canvas 的画布撤销不等于 Rhino/Blender 的场景撤销。

## 当前边界

这是通用客户端，并未自动安装 Rhino/Blender 的软件侧插件。地址、启动命令和工具能力应以用户安装的 MCP 服务为准，不将普通软件 socket 端口当成标准 MCP HTTP 地址。

外部软件的活动文档是全局状态，Codex 应先读取场景再操作。同一连接存在未知写操作时，其他项目或任务也不能继续写入；阻断信息指出原任务。不同连接指向同一场景仍不能保证互斥，应避免重复配置。

未知结果可用声明只读的工具核验。混合读写工具不能仅凭 action 参数推定只读；没有独立只读工具时，可在软件界面核验后，通过 `update.resolvedCalls` 提交观察结果。已取消任务也可补充核验，但不能重新开启。

对外可使用 `mcp/flow-canvas-mcp.mjs` 本机 stdio 入口，或设置里提供的本机 Streamable HTTP MCP 地址；不包含公网托管或 OAuth。内部 Agent 的历史外部任务保留可读记录，但不能继续执行通用软件调用。混元到 Rhino 固定流程保留 `workflow.*` 及检查点；独立模式用 `workflow.list/configure` 查看和设置。应用中心通用模板由外部 Agent 接手，不由该固定流程自动执行。

## 账号与模型绑定

外部 Harness 可通过三个独立工具检查已有账号及修正默认模型。这些工具不加入画布内 Agent 的工具列表，不创建 Key、不改端点，也不会提交生成。

1. `flow_canvas.account.list {"kind":"image"}`：读取已有账号、已核验的模型权限、当前默认项和配置 `revision`。`kind` 可省略；结果不含 Key，未核验账号没有可选模型。
2. `flow_canvas.account.verify {"accountId":"已有账号ID","baseRevision":12}`：使用该账号已保存的 Key 与原端点查询模型权限。成功后的结果包含新的配置版本；失败不凭模型名称猜权限。
3. `flow_canvas.account.select {"accountId":"已有账号ID","model":"gpt-image-2.5-sunburst","kind":"image","baseRevision":13}`：仅选择已核验且当前 CONFIG 允许的模型作为该用途默认项。传入上一步实际返回的版本，冲突时重新读取，不盲目覆盖。

选择默认账号不改已有节点绑定、历史任务或正在运行的生成。若用户要修复某个现存节点，先核对该节点原绑定，再通过画布事务显式修改；不要以更改默认项替代节点修复。

HTTP 和 stdio 使用同一份工具定义，内部均转发至 `POST /account/tools/<toolName>` 并读取结果。`accountToolsVersion=1` 只在旧配置升级时补充这三个允许项；升级后用户显式禁用的工具不会再次开启，调用仍经过普通 MCP allowlist。运行中的旧安装包若没有账号接口，仅替换 stdio 脚本不会使它具备该能力，需要运行相应新版客户端。

## 验证

```powershell
node --test electron-main/mcp-client.test.cjs electron-main/agent-runtime.test.cjs
npm run build
node scripts/mcp-client-smoke.cjs
```

桌面冒烟测试使用 Playwright（可通过 `PLAYWRIGHT_MODULE` 指定模块路径）、隔离配置和模拟服务，不读取用户 API、不产生付费调用。覆盖软件任务交接、真实 stdio/HTTP 调用、内部模型隔离、状态回写和连接设置。测试结束关闭进程并删除临时配置。
