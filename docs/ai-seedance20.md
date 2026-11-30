# ai 站 Seedance 2.0 15秒

2026-10-09 按用户要求，将画布中的“Seedance 2.0 15秒”接入 `https://ai.ravenhash.org/v1`。

- 服务器：154.12.57.162:22，与 CONFIG 同机。New API 为 `calciumion/new-api:v1.0.0-rc.41`，不是 art/cart 的 tokensbyte 后端。
- 对外模型名：`b_seedance_v2.0`；上游鉴权模型列表当前返回 `seedance_v2.0`（数字 ID 3），15秒、最多9图。
- 新增渠道 106，类型 61，插件 `ravenhash-seedance20`，分组 `Seedance 2.0`。
- ModelPrice=2，分组倍率=1，本站 USDExchangeRate=1、显示币种 CNY，因此配置售价为 2 元/次。未修改已有模型价格、用户余额或历史账单。
- 将新分组追加到 UserUsableGroups 和 AutoGroups；使用此专用分组或 auto Key。已有固定在其他分组的 Key 不会自动获得新分组。
- 公开协议：`POST /v1/videos`、`GET /v1/videos/{task_id}`。插件返回本站签名产物地址，服务端以无凭据请求下载 CDN 视频，不向 CDN 发送渠道 Key。

## 服务与配置

私有适配器目录 `/opt/corvas-ai-seedance20`，容器 `seedance-direct-adapter`，仅加入 `new-api_new-api-network`，无公开端口。复用已修复的查询逻辑：临时404、查询网络异常和媒体解析未准备好保持非终态，避免 New API 直接按轮询404失败退款。

环境为 `UPSTREAM=http://38.76.169.86:8080`、`UPSTREAM_MODEL=seedance_v2.0`；公开请求仍校验 `b_seedance_v2.0`。`UPSTREAM_MODEL` 只在提交到上游时替换，不修改客户端或轮询标识。art/cart 的已部署实例没有改动，未提供该环境变量的适配器仍保留原默认值。

插件源码、部署管理脚本、CONFIG 发布脚本分别位于 `server/seedance-direct/newapi-plugin.mjs`、`newapi-configure.py`、`newapi-publish.mjs`。部署脚本只从 stdin 接受上游 Key，复用服务器已有管理员 API 凭据，通过管理 API 写入，不将密钥纳入源码或 CONFIG。首次部署脚本拒绝重复添加已有模型。

CONFIG r58：`20261009T080752-r58.json`，新增 `ravenhash-ai-video.seedance20-direct`，仅绑定 ai 主机。原有条目保持不变，新增条目通过精确 endpoint 匹配避免覆盖 art/cart。售价通过该条目的独立 pricing 元数据保存。

客户端 `buildVideoGenerationEndpoint` 已增加该模型与 ai HTTPS origin 的精确匹配，将 `/v1` 转为 `/v1/videos`。旧客户端默认使用 `/v1/video/generations`，无法调用此插件；需要包含本次路由修改的客户端。此次未打包。源码版需要重启主进程。部署时本机桥接返回 `MODEL_CONFIG_UNAVAILABLE`，未把发布成功当作画布已收到。

## 验证与备份

- 本站 Key 鉴权 `/v1/models` 返回新模型。
- 对 `/v1/videos` 提交故意错误的4秒参数，返回400与“requires exactly 15 seconds”，在插件参数校验阶段终止，没有触发上游收费生成。
- 管理 API 的插件 dryrun 验证9图请求转换和查询异常非终态；适配器健康及名称映射已回读。
- 62项相关 JS 测试、12项适配器测试及相关 ESLint 通过。未验证新提交任务的真实出片、扣费与客户端下载全流程。
- ai 管理配置备份：`/root/flow-canvas-operations/ai-seedance20-20261009T080553Z`。
- CONFIG 备份：`/var/lib/flow-config/operations/ai-seedance20-1791533272175`。
- 适配器名称映射前源码：`/opt/corvas-ai-seedance20/adapter.py.before-model-map`。

不要用备份整包覆盖后续运营修改。回退只处理本次新渠道、插件、分组成员、模型价格和新增 CONFIG 条目。

## 2026-10-13 对外接入文档

已将 `docs/api/newapi-seedance-2.0.md` 发布到 New API 模型元数据 `b_seedance_v2.0`
的 description，模型元数据 ID 为 3。通过管理 API 创建，未修改渠道 106、模型售价或分组倍率。
公开 `/api/pricing` 已回读完整说明及 `openai-video` 的 `POST /v1/videos` 文档入口。
New API 仍可能保留按渠道类型推导的通用 OpenAI 标签；本型号以专用视频接口说明为准。

发布脚本：`scripts/publish-newapi-sd20-doc.py`，默认预演，`--apply` 写入。
脚本核对服务器已启用的插件 source_hash，备份原模型元数据，回读文档并确认渠道及计费配置未变。
备份：`/root/flow-canvas-operations/newapi-sd20-doc-20261013T142706Z`。
文档 SHA-256：`3b60f2bfe9feaaafd932a09c0c83e27748265cfc01dddd352fc2b7dfc17cdc44`。
两份 JSON 示例已通过当前插件的 decodeRequest 校验，未提交收费生成任务。
当时画布 CONFIG 中该模型为 disabled/hidden，本次没有重新启用。

## 2026-10-15 上游模型名修复

New API 渠道 106 曾连续返回 HTTP 404 `model not found or inactive`。只读核对发现，
上游 `http://38.76.169.86:8080/v1/models` 当前返回的公开模型名是
`b_seedance_v2.0`，而适配器容器环境仍使用旧映射 `UPSTREAM_MODEL=seedance_v2.0`。

已将 New API 专用适配器容器改为 `UPSTREAM_MODEL=b_seedance_v2.0`，保留原渠道、插件、
上游地址和鉴权 Key。修复后用 4 秒非法时长请求做非收费校验：旧模型名返回“model not found
or inactive”404，新模型名返回“no billing rule for this model/seconds”400，证明模型路由
已经识别，且校验在上游计费前终止。容器健康检查通过，未提交有效 15 秒任务。

本地 `server/seedance-direct/compose.yml` 已同步固定 `UPSTREAM_MODEL=b_seedance_v2.0`，
避免后续重建容器时回退到旧名称。

## 2026-10-15 画布视频接入与实测

AI 站原有视频条目被停用且未归组，CONFIG 会把未归组视频规范化为隐藏。
已单独启用 `ravenhash-ai-video.seedance20-direct` 并加入 `seedance20-ai` 分组，
当前发布为 r72 `20261015T053430-r72.json`，enabled/visible 均为 true。
启用回执 `8a7e558e-2844-47bf-b44b-3d612192c74e`；归组前备份位于
`/var/lib/flow-config/operations/ai-seedance20-group-1792042470703`。

用户提供的 Key 经本站模型列表核验，仅返回 `b_seedance_v2.0`；已通过本机加密配置
保存为 `AI Seedance 2.0` 视频账号，ID `api_1792041990843eago7`，现有生图账号保留。
画布已可读取该账号的 15 秒、16:9/9:16、最多 9 图及 2 元/次售价信息。

客户端站点入口改名为“AI 站”，新增“AI 站视频”快捷模板。远端目录尚未加载时，
按原始账号 ID 保留已保存的远程图片、视频及文字选择，不再因变体列表为空清除绑定。
仍按 CONFIG 目录和 Key 权限选择模型，没有将图片 Key 转换成视频 Key。

45 项相关测试和 ESLint 通过；独立源码版 Electron 窗口验证启动、重启保留账号、
视频参数控件与 AI 站视频模板。截图和无密钥回执位于
`output/ai-seedance-live-20261015/`。

用户授权的一次真实测试已从画布提交：15 秒、16:9、纯文本，客户端仅发送一次 POST。
New API 任务 `task_n2En4V5uAZyJYtfrG5uZXfMUPKYFDpLW`，上游任务 `104617`。
该任务成功受理，随后于北京时间 2026-10-15 13:55 被上游标记 failed，原因是
“AI 模型服务过载或限流”。New API tasks 表状态 FAILURE 与画布错误一致；本次无 404，
没有可下载视频，没有重提第二次生成。客户排查编号
`fc_c42e7d0d67f5b555c0c0e55e95d15e9b`。

## 2026-10-16 二次开发对接文档

按用户提供的用户版文档结构，重写并发布 `docs/api/newapi-seedance-2.0.md`，包含鉴权、
参考图、提交、轮询、下载、模型列表、错误响应及完整 Python 示例。文档遵循本站实际
`POST /v1/videos`、`GET /v1/videos/{id}`、字符串任务 ID 和 `video_url` 协议，仍为
15 秒、9 图、9:16/16:9、2 元/次；未照搬上游路径、共享图片处理凭据或上游账务字段。

使用现有该模型分组的测试 Key，从独立 Python 请求本站公网：模型列表 HTTP 200 且包含
`b_seedance_v2.0`；原测试任务查询 HTTP 200；4 秒无效参数在插件校验返回 HTTP 400，
没有新建收费任务。两份 curl 请求已通过当前插件解码，Python 示例通过模拟提交、续查、
无凭据下载及不确定提交不重试检查。未新增真实出片验证。

通过已有发布脚本更新模型元数据 ID 3，回读确认渠道和计价配置未变；公网说明摘要与本地
一致。备份：`/root/flow-canvas-operations/newapi-sd20-doc-20261016T042631Z`。
文档 SHA-256：`e18f1b721c92b5beea4edece10f2c19f018259b3cfc50de6d03935351133a944`。
同内容客户 TXT 导出位于 `output/api/b_seedance_v2.0-API对接文档.txt`。
