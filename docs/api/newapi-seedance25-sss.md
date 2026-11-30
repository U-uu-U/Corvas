# Seedance 2.5 SSS 视频 API

模型名：`sd2.5-sss`。标准售价 **6.5 元/条**，CNY 按请求计费，实际结算以账号分组和本站账单为准。

- Base URL：`https://ai.ravenhash.org/v1`
- 鉴权：`Authorization: Bearer YOUR_API_KEY`
- 提交：`POST /videos`，JSON 请求。
- 查询：`GET /videos/{id}`，使用提交返回的完整任务 ID。
- 分组：沿用 `Seedance 2.5 N-NB` 分组标识，或使用包含它的 `auto` Key；旧 N/NB 三档已停止新调用。

固定 720p，时长为 5–30 秒整数，默认 5 秒。支持 21:9、16:9、4:3、1:1、3:4、9:16，默认 16:9。
最多 30 张图片、10 段视频、10 段音频参考，素材必须是公网 HTTP(S) 直链。

```json
{
  "model": "sd2.5-sss",
  "prompt": "产品静置于摄影棚中，镜头缓慢环绕",
  "duration": 8,
  "resolution": "720p",
  "aspect_ratio": "16:9",
  "image_refs": ["https://example.com/reference.png"],
  "video_refs": [],
  "audio_refs": []
}
```

`seconds` 兼容 `duration`，`ratio` 兼容 `aspect_ratio`；同时提供时必须一致。
图片也可使用 `reference_images`、`image_urls`、`images`、`image`、`input_reference`；视频可用 `reference_videos`、`video_urls`、`videos`；音频可用 `reference_audios`、`audio_urls`、`audios`。同一类素材的多个别名必须内容一致，不重复合并。

受理后保存 `id`，处理中继续查询；成功时读取 `video_url` 下载视频，失败时保留任务 ID 联系管理员。
提交超时或结果不明时不要直接重发生成，先查询原任务。查询失败不表示生成失败或已退款。
下载返回的视频地址时，不向其它主机转发 API Key。

本接口不支持 480p / 1080p、4 秒或超过 30 秒的请求。服务端在提交上游前校验这些限制。
