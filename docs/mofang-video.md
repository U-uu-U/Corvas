# Seedance 2.5 视频线路

## 2026-11-02 当前状态：SSS

New API 已上架 `sd2.5-sss`，标准售价 **6.5 CNY/条**。固定 720p，5-30 秒整数，最多 30 图 / 10 视频 / 10 音频；沿用该供应商已接入协议的六种画面比例。上游鉴权 `/v1/models` 已确认此精确型号存在，规格按本次用户提供的当前商品截图配置。

- 新渠道 128，插件 `ravenhash-mofang-sss` 1.0.0，适配器 `mofang-video-adapter-sss:3018`，目录 `/opt/corvas-mofang-video-sss`。复用原供应商凭据及本机已有 Python 镜像，没有对外发布适配器端口。
- 旧渠道 111 已手动停用（status 2），`sd2.5-n-480p`、`sd2.5-n`、`sd2.5-nb` 均不再出现在该分组的可调用模型列表。旧插件、适配器、任务状态目录、价格记录和模型元数据保留。
- 沿用 `Seedance 2.5 N-NB` 分组标识，倍率 1，AutoGroups 保持原有成员和顺序；该组说明更新为 SSS。普通该分组 Key 和继承它的 auto Key 可发现新型号；限制为旧模型名的 Key 需要自行调整模型权限。
- CONFIG r77 / r78 使用现有 catalog-control 停用 `ravenhash-video.mofang-n`、`ravenhash-video.mofang-nb`，保留管理卡片。480p 原先未在 CONFIG 收录。r79 新增 `newapi.video.sd2.5-sss`，仅绑定 `ai.ravenhash.org`，发布售价 6.5 元/条、720p、5-30 秒和 30/10/10 参考上限。
- New API 和 CONFIG 进程未重启，原有适配器容器保持原 ID；art/cart 后端没有改动。

部署记录：`/root/flow-canvas-operations/mofang-sss-20261101T164003Z`，含迁移前状态、New API 回执、CONFIG 停用回执和发布回执。CONFIG 新增项发布前备份：`/var/lib/flow-config/operations/mofang-sss-1793551367281`。

本地入口为 `server/mofang-video/deploy-ai-sss.py`，默认预演、`--apply` 执行；已有 SSS 配置时拒绝重复迁移。渠道状态必须走当前 New API 的 `POST /api/channel/{id}/status`，不能把 status 放到通用渠道 PUT 中。此次首次运行已完成 SSS 准备后在旧渠道停用处遇到该接口差异，核对已建资源后用专用状态接口完成，没有重复建渠道。

CONFIG 发布脚本为 `configserver/publish-mofang-sss.mjs`；旧型号开关继续使用 `scripts/config-channel-control.py`。客户接入文档为 `docs/api/newapi-seedance25-sss.md`，同内容已写入 New API 新型号说明。

验证包括上游授权模型列表、新适配器健康、插件 dryrun、本站新旧两种视频路径的非法 4 秒请求拒绝、6.5 元价格回读，以及旧三档从可调用模型列表移除。验证令牌额度消耗为 0，已删除。没有提交有效付费视频，真实出片效果与耗时未在本次验证。本机画布未运行，未能主动刷新；重新打开并刷新 New API Key 权限后可选择新型号。

回退须按回执定向处理新渠道 128、旧渠道 111、相关 CONFIG 模型开关及本次新增条目，不覆盖整个目录或数据库，不停掉仍有任务的适配器。

## 历史接入

2026-10-19 按用户要求仅接入 art 老站和 ai New API，cart 不新增、不停服、不迁移账户。

## 规格与价格

- 上游入口 `https://mf.968968968.xyz/` 实际使用 `https://ap.968968968.xyz/v1`。复用 art 渠道 4 的该供应商凭据，鉴权模型列表确认两个精确型号存在。
- `sd2.5-n`：720p，上游用户确认 4 CNY/次，本站售价 8 CNY/次。
- `sd2.5-nb`：1080p，上游用户确认 10 CNY/次，本站售价 20 CNY/次。
- 两款 4～30 秒整数、30 图 / 10 视频 / 10 音频，支持 21:9、16:9、4:3、1:1、3:4、9:16。规格依据本轮用户提供的当前站点截图。
- 上游公开 `/docs/video.md` 日期为 2026-10-09，用户附件日期为 2026-09-23，均未列新型号；其中旧 sd2.5 的美元报价、固定30秒、无视频参考限制不能覆盖当前 N/NB 的确认规格。

## 部署

- art：45.192.100.246:24775；新增渠道 15，模型 mid 310031/310032，计费规则 56/57，CNY 按次及预扣分别为 8/20。原 968 渠道 4 和旧 sd2.5-route1 未修改。
- ai / CONFIG 实际源站：154.12.57.46:61979，root，密码使用会话环境变量，不写入仓库。New API 容器 `new-api`、数据库 `postgres`、网络 `new-api_new-api-network`。
- 154.12.57.162:22 已退为备用入口转发，ai 转到 `10.0.11.4:3000`，CONFIG 转到 `10.0.11.4:443`。当前 ai 公网 DNS 已直接解析至154.12.57.46。旧 new-api/postgres/redis 已停用，不应向旧数据库写入配置。
- 两站独立目录 `/opt/corvas-mofang-video`、容器 `mofang-video-adapter`，内部端口 3016，不发布主机端口。运行时复用各站已有 Python 镜像，不重启原有视频服务。
- ai 新增渠道 111、任务插件 `ravenhash-mofang25`，当前激活 1.0.1。新分组 `Seedance 2.5 N-NB`，GroupRatio=1，ModelPrice=8/20；加入全局 AutoGroups。已有固定在其他分组的 Key 不自动获得新模型。
- CONFIG r73 `20261019T102558-r73.json`，条目 `ravenhash-video.mofang-n` / `ravenhash-video.mofang-nb`，进入已有 2.5 备用组，hosts 仅 art/ai，参数与公开售价同步。不含上游成本、Key 或私有连接配置。

兼容旧画布：现行源站154.12.57.46及备用入口154.12.57.162的 ai vhost 增加 `/v1/video/generations[/id]` 到 `/v1/videos[/id]` 的路径别名，保留鉴权与正文。原路径不会进入任务插件，曾被普通分发器返回503无可用渠道；不是模型权限缺失。其他站点不改。脚本 `compat-path.py` 先校验配置、备份、定向改写，再 reload Caddy。

## 请求与回传

适配器接受统一 `/v1/videos`，上游使用 `/v1/videos/generations`，查询 `/v1/videos/generations/{request_id}`。规范化图片、视频和音频字段为 `image_refs/video_refs/audio_refs`，校验数量、时长和对应固定分辨率，保留素材顺序及重复项。

只发一次提交 POST。查询异常维持非终态，缓存查询间隔30秒，不能把轮询暂时失败当作生成失败或退款依据。SQLite 只保存凭据摘要及任务结果，不保存鉴权 Key。

上游完成后下载 MP4 到各站媒体目录，下载请求只在精确 HTTPS 上游 origin 携带上游 Key；重定向到外部地址时不携带 Key。art 复用 `/fc-media/files/`；ai 通过 New API 签名产物地址提供文件，不把私有容器路径返回客户。

## 验证与限制

- art/ai 公网模型目录可读取两型号；ai 公开 pricing 回读8/20及新分组；CONFIG公开回读规格、售价和两站范围。
- art 非法3秒请求均在本站适配器返回400，没有向上游提交生成。
- New API 插件1.0.1在 decodeRequest 提前校验非法时长，服务日志确认 `prepare_rejected`。两型号的原生路径与旧画布路径共4个公网探针均返回400及正确参数信息；此次排查的503来自缺少旧路径别名，已在实际源站修复，未调整全站重试策略。
- New API 验证使用临时、模型受限的管理员测试令牌，每轮结束删除；未保留新测试 Key。
- 本地测试覆盖参数、30/10/10参考传递、异常查询、凭据隔离缓存、HTTP提交/查询/文件回传及 New API 插件产物限制。
- 未提交付费生成，未验证这两个型号的真实出片效果、最终结算或客户机器下载速度。

## 备份

- art：`/root/flow-canvas-operations/mofang-video-20261019T102459Z`。
- ai：`/root/flow-canvas-operations/mofang-ai-20261019T102500Z`。
- 入口 Caddy：`/var/backups/Caddyfile-mofang-20261019T102556Z`。
- 源站 Caddy：`/var/backups/Caddyfile-mofang-20261019T104146Z`。
- CONFIG：`/var/lib/flow-config/operations/mofang-video-*`。

回退应定向停用新增条目/渠道并恢复该次入口别名，不覆盖整库或后来修改的目录。脚本 `deploy.py` 的 ai 连接读取 `NEWAPI_SSH_PASSWORD`，可用 `NEWAPI_SSH_HOST/PORT` 覆盖当前源站地址。

## 2026-10-19 请求客户端标识修复

- art 排查编号 `rh_3c39d997d0e136b4a9153e89d96df4bb` 对应 N 模型的 HTTP 403。上游原始错误为 Cloudflare `1010 / browser_signature_banned`，请求在到达生成服务前被拦截。
- 同一台 art 服务器、同一上游 Key 的模型列表对比：Python 默认 User-Agent 返回 403，`Corvas-Mofang/1.0` 返回 200 并包含 N/NB。适配器现对提交、查询和媒体下载统一设置该标识；跨域下载重定向仍移除 Authorization，不增加提交重试。
- art 与 ai 的 `mofang-video-adapter` 已单独更新并通过健康检查。两站均使用部署后的实际适配器验证模型目录，以及 N/NB 的空提示词、零时长请求：上游返回正常的参数错误 400，未再出现 Cloudflare 1010。没有提交付费生成，真实出片仍待验证。
- 本地 6 项适配器测试通过，新增覆盖实际 HTTP 请求头、提交正文保持及下载跳转的凭据隔离。本次不修改价格、目录、客户端版本或其他渠道。
- art 备份：`/root/flow-canvas-operations/mofang-client-identity-20261019T111728Z`；ai 备份：`/root/flow-canvas-operations/mofang-client-identity-20261019T111805Z`。每处保存原 `adapter.py` 与部署回执，回退只恢复此文件并重启对应适配器。

## 2026-10-29 New API 分辨率档位

- 按用户确认的当前上游商品截图，New API 展示三个按请求计费的档位：480p 6 元、720p 8 元、1080p 10 元。
- 为保留旧客户的模型名，720p 仍为 `sd2.5-n`，1080p 仍为 `sd2.5-nb`；新增 `sd2.5-n-480p`。三个名称都由 New API 插件 1.1.0 固定映射到上游 `sd2.5-n`，并锁定分辨率；冲突分辨率在本地拒绝。
- New API 活动渠道 111 指向并行适配器 `mofang-video-adapter-v2:3017`，共享原适配器任务和媒体目录。原 `mofang-video-adapter:3016` 保留运行以便回退；New API 服务未重启，art 老站未修改。
- New API 三档价格和分组说明已回读为 6/8/10 元；公开模型列表和三型号的非计费参数拒绝已验证，临时验证 Key 已删除。没有提交收费生成任务，真实上游出片仍待验证。
- 备份：`/root/flow-canvas-operations/mofang-ai-resolution-tiers-20261029T134441Z`。
- 部署脚本 `server/mofang-video/deploy-ai-resolution-tiers.py` 默认预演；`--apply` 才修改 New API。回滚范围限于渠道 111、插件版本、三档价格、模型说明、分组说明和本次恢复的 480p 草稿。
