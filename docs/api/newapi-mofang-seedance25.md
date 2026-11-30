# Seedance 2.5 N 视频 API

适用于 New API 的 sd2.5-n-480p、sd2.5-n 和 sd2.5-nb 三个模型。三个模型都映射到上游 Seedance 2.5 N，分辨率由模型名固定。

| New API 模型名 | 输出分辨率 | 售价 |
|---|---:|---:|
| sd2.5-n-480p | 480p | 6 元/条 |
| sd2.5-n | 720p | 8 元/条 |
| sd2.5-nb | 1080p | 10 元/条 |

售价按一次成功的生成请求计。账号必须有对应模型权限和可用额度，实际结算以 New API 账单为准。

## 接口

- Base URL：https://ai.ravenhash.org/v1
- 鉴权：Authorization: Bearer YOUR_API_KEY
- 提交：POST /videos
- 查询：GET /videos/{id}
- 视频：查询任务完成后读取响应中的 video_url。

New API 令牌应保存在自己的服务端环境变量中，不要放进网页前端、公开代码或 URL 参数。

## 生成参数

| 字段 | 规则 |
|---|---|
| model | 必填，使用上表中的一个模型名 |
| prompt | 必填，非空字符串 |
| duration | 可选，4–30 的整数秒，默认 5 秒 |
| seconds | duration 的兼容写法；与 duration 同时提供时，两者必须一致 |
| aspect_ratio | 可选：21:9、16:9、4:3、1:1、3:4、9:16，默认 16:9 |
| ratio | aspect_ratio 的兼容写法；同时提供时必须一致 |
| resolution | 可省略。若提供，必须与模型固定分辨率一致，不能用它跨档 |
| 图片参考 | 最多 30 个公网 HTTP(S) URL |
| 视频参考 | 最多 10 个公网 HTTP(S) URL |
| 音频参考 | 最多 10 个公网 HTTP(S) URL |

图片可使用 images、image_urls、reference_images 或 image_refs；视频可使用 videos、video_urls、reference_videos 或 video_refs；音频可使用 audios、audio_urls、reference_audios 或 audio_refs。也支持 image 单图字段。引用项可以是 URL 字符串，也可以是含 url 或 image_url 的对象。

所有引用必须是生成服务可访问的 HTTP(S) 直链；本接口不接收本地路径、Base64 或 data URL。避免在同一请求中用多个不同别名重复传同类素材。

## 提交示例

    curl -X POST 'https://ai.ravenhash.org/v1/videos' +      -H 'Authorization: Bearer YOUR_API_KEY' +      -H 'Content-Type: application/json' +      -d '{
        "model": "sd2.5-n-480p",
        "prompt": "产品置于干净的摄影棚背景中，镜头平稳推进",
        "duration": 8,
        "aspect_ratio": "16:9",
        "images": ["https://example.com/product.png"]
      }'

成功受理后保存返回的任务 id。不要因客户端超时而盲目重复提交；先用原任务 ID 查询。

## 查询和下载

    curl 'https://ai.ravenhash.org/v1/videos/TASK_ID' +      -H 'Authorization: Bearer YOUR_API_KEY'

处理中继续查询；完成后使用响应的 video_url 下载 MP4；失败时读取错误信息并保留任务 ID 供排查。下载视频地址时不要把 API Key 转发给不同域名。

## 固定分辨率

- sd2.5-n-480p 始终请求上游 480p。
- sd2.5-n 始终请求上游 720p。
- sd2.5-nb 始终请求上游 1080p。

若请求体里的 resolution 与模型名不匹配，API 会拒绝请求，不会按较低档售价生成更高分辨率视频。

## 错误处理

HTTP 400 通常表示参数、时长、分辨率或素材 URL 不符合要求；401/403 检查令牌和模型权限；429 或 5xx 应查询原任务状态后再决定下一步。保留 HTTP 状态、响应中的错误信息、模型名和任务 ID。不要在日志或工单中粘贴完整 API Key。
