# 站点入口与 CONFIG 迁移

## 2026-10-31 当前状态

画布内置登录入口仅保留 New API。art 视频站从登录卡片、后台站点选择和快捷 API 模板中暂时下架；保存的 art / cart 账号不再作为新任务的可选配置。已有加密 Key、账号标识、任务记录及下载恢复仍保留，不会自动改绑到 ai。

CONFIG 已热发布 r76：归档 26 个 art 专属条目（包括两个旧参数模板），从 14 个共用条目移除 art 绑定。发布后共 51 个条目，其中 35 个绑定 New API，art 活动绑定为 0；共用条目的独立第三方主机仍保留。art / cart 保留空的目录托管范围，用于阻止旧客户端恢复本地旧模型。

- 操作脚本：`configserver/retire-art-site.mjs`，本机入口 `scripts/retire-art-site.py`，默认预演，`--apply` 发布。
- 回执及原目录：`/var/lib/flow-config/operations/retire-art-1793377754774`，包含 `before.json`、`archived-models.json` 和 `receipt.json`。
- CONFIG PID 保持 69346，运行中容器集合及 ID 未变；没有重启 CONFIG、New API 或生成适配器。
- 公网 CONFIG 和本机 18765 已回读 r76。没有删除历史价格、诊断凭据、钱包、任务或安装包下载设施。
- 客户端入口和新任务拦截已在源码中实现，已构建验证；正在运行的旧客户端需重新加载相应代码，安装版需要随之后的客户端版本更新。本轮未发布安装包。

恢复时先比较操作回执和当前目录，仅恢复本次移除的条目、主机绑定和组；不要把 `before.json` 整包覆盖到后续版本上，也不要把旧 Key 改绑到 New API。

### New API 自动分组

2026-10-31 只读核对 `https://ai.ravenhash.org/api/pricing`：公开目录有 35 个模型，站点 `auto` 的描述是“全模型”，但全局 AutoGroups 当前只包含 `gpt pro20x`、`image2超分`、`Seedance 2.0`、`Seedance 2.5 N-NB`，按公开启用分组的交集实际覆盖 13 个模型。

保持现有顺序，追加 `kiro aws 99缓`、`nanobanana`、`Midjurney` 后，可覆盖当前公开目录全部 35 个模型名。该列表只是核对后的方案，本次没有修改 New API 的 AutoGroups、Key、价格或渠道。公开状态的 `default_use_auto_group` 为 false，新建 Key 时不能假定自动选择 auto。

使用方式是将一个 Key 的分组设为 `auto`，继承管理员维护的自动分组，按需关闭该 Key 的逐模型限制，再在画布登录中选择这个 Key。画布已有一次核验 `/v1/models` 并按用途展开 CONFIG 模型的逻辑，无需为每个模型建一个 Key。

自动分组受用户可用分组及渠道启用状态约束，只覆盖 New API 已接入的模型。同名模型的原生图片和超分等线路仍由分组顺序决定，指定线路应使用对应固定分组或单独配置的自动分组。新图片 / 视频模型的专属参数和协议仍需 CONFIG 支持；自动分组不能替代参数适配，也不会把 art 独有渠道自动迁进 New API。

## 历史记录

2026-10-19：现行站点为视频站 `art.ravenhash.org` 与 New API `ai.ravenhash.org`。
企业站 `cart.ravenhash.org` 从画布登录入口、快捷模板、可选账号和 CONFIG 活动模型绑定中移除。
服务器、钱包、历史任务和加密保存的旧 Key 没有删除，也不会把 cart Key 改绑到 ai。

## 2026-10-19 上线状态

- CONFIG 源站：`154.12.57.46:61979`，服务 `flow-config`，目录 `/srv/flow-config`。
- 发布目录 r74：New API 5 个图片模型、3 个视频模型、27 个文字模型。
- 图片补齐 `gpt-image-2.5-flare`；视频为 `b_seedance_v2.0`、`sd2.5-n`、`sd2.5-nb`。
- 导入用户勾选的已有 Key 时，用 `/v1/models` 核对权限，再按 CONFIG 中的图片、视频、文字用途生成账号配置。
- New API 保留自己的页面，登录兼容 Cookie + `New-Api-User` 和 Bearer；任务页为 `/usage-logs/task`。
- 浏览器下载按本人任务的 `result_url` 精确匹配，成功后回填原画布项目；不按文件名猜任务。

## 价格与统计

CONFIG 每分钟从 New API 读取销售价格与任务统计。售价使用站点计费规则和已公开的 Key 分组倍率；登录导入的 Key 会记录分组用于价格显示。
复杂 `tiered_expr` 计费不使用旧 `model_ratio` 猜价，显示按 Token 阶梯和分组计费。
未公开分组或无法核实的价格显示待核对，不回退成其他分组的价格。

管理员连接保存在 `/var/lib/flow-config/newapi-admin-credentials.json`，仅 flowconfig 可读，不进入公开 CONFIG。
2026-10-25 源码修复将管理请求改为固定 `https://ai.ravenhash.org`，只读 `GET`，限制 API 路径且禁止重定向；凭据文件不能指定任意目标地址，避免服务器迁移后继续依赖旧本机端口。
New API 管理任务接口必须用 `/api/task`，带尾斜杠会返回 301；日志接口则为 `/api/log/`。

视频统计使用 `tasks.submit_time` 和 `finish_time`，图片使用已确认同步调用的完成记录。
公开数据仅包含最近 10 条状态及聚合耗时，缺少完成时间不使用提交延迟替代。
管理员诊断支持 New API 原生请求编号或 `task_` 任务 ID；原站没有保存的网关快照不能补造，画布 `fc_` 编号仍需客户错误报告关联。

## 兼容与发布

新客户端请求 `/config?capabilities=relay-ai`，读取 ai 的分站价格和健康统计。
不带能力参数的旧客户端仍收到其 Schema 可接受的配置，不包含 ai 枚举元数据。
旧客户端的 catalogScope 保留 cart 的空目录作用域，防止删除远程绑定后重新显示本地旧模型；这不是可用站点。
新版画布在没有远端配置时也不会把 cart 账号重新放入模型选项。

CONFIG 内容已线上生效；本次源码入口和登录变更需要重启源码版，安装版需在之后打包发布。
安装包更新源仍保留既有部署地址，站点入口退役不等于停止安装包分发。

## 运维与验证

- 迁移脚本：`configserver/migrate-newapi-sites.mjs`，默认预览，`--apply` 才发布，写入前保存完整配置和价格快照。
- 部署脚本：`scripts/deploy-newapi-sites.py`，通过环境变量提供 SSH 凭据；只覆盖与本地基线一致的服务代码。
- 代码备份：`/srv/flow-config/backups/newapi-sites-20261019-110831`。
- 数据备份：`/var/lib/flow-config/operations/newapi-sites-*`。
- `scripts/config-channel-control.py` 默认连接新源站；常规开关模型仍使用该工具，不重复部署服务。
- 已验证新旧客户端 Schema、双站价格页面、Key 勾选与登录留存、模型目录、原项目回填、真实 New API 任务查询；未提交付费生成。

## 2026-10-25 复查

公网 ai DNS 和 154.12.57.46 的 Caddy 均指向 `45.58.184.163`。新源站使用 SSH 22、`debian`、cloud 私钥和 `sudo -n`；CONFIG 仍位于 `/srv/flow-config`、监听 8087。154.12.57.46 的相关容器已停止，不能再写旧数据库或把其磁盘副本当作线上数据。

已通过 `repair-catalog-scopes.mjs --apply` 热发布 r75，77 个模型条目逐项保持一致，仅修复目录托管范围。CONFIG PID 69346 及运行中容器 ID 在操作前后相同；没有停止或重启任何服务。

- r75 新增按主机区分用途的 `catalogScopes`，保留旧 `catalogScope` 兼容，已取迁移前 `operations/newapi-sites-1792408177506/before.json` 的 `kinds: ["video"]`。第三方手动图片账号和旧客户端 Schema 均已线上回读验证。
- 客户错误报告关联 New API 原生请求编号和 `task_` 任务编号。
- 同步图片统计按模型独立查询，避免高流量文字请求挤掉图片样本；已通过当前公网接口确认 `model_name` 精确过滤。
- 部署逐文件记录替换，任何中间失败都回滚已替换文件。

其余后端修复代码已写入新源站磁盘并备份于 `/var/backups/flow-config-login-20261025T143855Z`，但运行进程尚未重新加载，所以原生错误编号关联、按图片模型独立统计、固定 HTTPS 管理连接暂未在线生效。用户要求不打断进行中的事件，不能为此直接 restart；安全维护时应先排空 CONFIG 活动请求和后台任务，避免双实例同时写同一 dataDir。

客户端网站联动以 `docs/relay-browser.md` 为准。本轮未打安装包。
