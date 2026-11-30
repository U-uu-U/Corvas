# Seedance 2.0 视频生成 API 对接文档（用户版）

更新时间：2026-10-16。

本服务提供异步视频生成 API。提交提示词和可选参考图片后，保存任务 ID，再轮询查询结果。可以从自己的后端程序、网站服务或支持自定义视频接口的第三方软件调用，无需安装 Corvas 画布或保持网页登录。

- 服务地址：`https://ai.ravenhash.org`
- Base URL：`https://ai.ravenhash.org/v1`
- 模型名：`b_seedance_v2.0`
- 编码：UTF-8；请求及任务响应格式：JSON。
- 当前型号：固定 **15 秒**，支持 **9:16 / 16:9**，最多 **9 张参考图片**。
- 标准售价：**2 元/次**。账号分组和优惠以本站实际账单为准。

本文按本站 New API 已开放的协议编写。模型广场出现的 OpenAI 标签不代表本模型支持聊天接口；不要通过 `/v1/chat/completions` 或图片接口提交视频任务。

## 1. 鉴权

模型查询、任务提交和任务查询统一使用：

```http
Authorization: Bearer YOUR_API_KEY
```

在本站“令牌”页面创建或选择 Key，分组选 **Seedance 2.0**，或使用包含此分组的 **auto** 配置。如果开启模型限制，需要允许 `b_seedance_v2.0`。先调用 `GET /v1/models` 确认当前 Key 可以看到这个模型。

Key 的有效期、额度及 IP 限制以令牌设置为准，不是所有 Key 都永久有效。API Key 保存在自己的服务端环境变量中，网页前端通过自己的后端调用。

本文约定 Bearer Header，不使用 URL 参数传递 Key，也不依赖网页登录 Cookie。视频签名下载链接的鉴权方式见第 5 节。

## 2. 参考图处理

### 2.1 公网图片链接

将参考图片上传到自己的对象存储或其他允许访问的文件服务，再传入图片直链：

```json
{
  "reference_images": [
    "https://example.com/subject.png",
    "https://example.com/scene.jpg"
  ]
}
```

`example.com` 仅作示例，调用前替换为真实可访问的图片地址。图片链接在任务处理期间应持续有效，不应要求登录或额外认证头。

图片按数组顺序提交。提示词可写“第 1 张参考图是主体，第 2 张参考图是场景”。本地文件名或提示词里的 `@文件名` 不会自动上传文件。

### 2.2 已处理的图片

如需裁剪、压缩或打码，调用方先完成处理，再将处理后的公网图片 URL 放入 `reference_images`。本站接口不提供图片上传或人脸打码服务，不需要向本站提交第三方图片处理服务的 Key。

本型号只支持图片参考，不支持视频或音频参考；不接收本地路径、图片 Base64、`mediakit://` 引用或 multipart 文件上传。

## 3. 视频生成接口

端点：**POST `/v1/videos`**。

```http
Content-Type: application/json
Authorization: Bearer YOUR_API_KEY
```

请求参数：

- `model`：必填字符串，固定为 `b_seedance_v2.0`。
- `prompt`：必填非空字符串，描述主体、动作、场景、镜头和参考图用途。
- `seconds`：整数，当前型号只能为 `15`；省略也按 15 秒处理。
- `aspect_ratio`：字符串，只支持 `9:16`、`16:9`，默认 `9:16`。
- `reference_images`：可选字符串数组，最多 9 个公网图片 URL；文生视频可省略。

兼容字段：`duration` 等价于 `seconds`，`ratio` 等价于 `aspect_ratio`，`image_urls` 或 `images` 可代替 `reference_images`。图片数组也支持 `{ "url": "https://..." }` 元素。单图可用 `input_reference`。每类参数建议只用一种写法；多个别名同时出现时内容必须一致，`input_reference` 不可与非空图片数组混用。

当前没有可选择的输出分辨率，不使用 `resolution`、`size` 指定 720p、1080p 或 4K。不要填写 5/10/30 秒或 1:1，也不要提交视频、音频参考字段。

### 纯文本示例

以下 shell 示例中的 `$API_KEY` 从调用方环境变量读取：

```bash
curl -sS "https://ai.ravenhash.org/v1/videos" \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  --data-binary '{
    "model": "b_seedance_v2.0",
    "prompt": "海浪拍打礁石，固定镜头，柔和自然光，动作连贯，无字幕。",
    "seconds": 15,
    "aspect_ratio": "16:9"
  }'
```

### 带参考图示例

```bash
curl -sS "https://ai.ravenhash.org/v1/videos" \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  --data-binary '{
    "model": "b_seedance_v2.0",
    "prompt": "第1张参考图是主体，第2张参考图是场景。主体缓慢走入场景，保持外观一致，固定镜头，无字幕。",
    "seconds": 15,
    "aspect_ratio": "9:16",
    "reference_images": [
      "https://example.com/subject.png",
      "https://example.com/scene.jpg"
    ]
  }'
```

提交成功后读取响应的 **`id` 字段**。任务 ID 是本站生成的字符串，例如 `task_example`；把它完整保存，不要转为数字，也不要使用其他系统的任务编号替换。

响应结构示意，具体值以实际返回为准：

```json
{
  "id": "task_example",
  "object": "video",
  "model": "b_seedance_v2.0",
  "status": "queued",
  "progress": 0,
  "created_at": 1792108800,
  "seconds": 15
}
```

这里只能确认任务已受理，不能当作视频已经生成。请求超时、连接断开或 5xx 时，不自动重复提交；有任务 ID 就查询原任务，没有 ID 则先查看本站任务记录。

## 4. 任务轮询

端点：**GET `/v1/videos/{id}`**。

使用有权访问该任务的本站 Key；建议提交和查询使用同一个 Key。每 5～10 秒查询一次，并设置总等待时限。

```bash
curl -sS "https://ai.ravenhash.org/v1/videos/TASK_ID" \
  -H "Authorization: Bearer $API_KEY"
```

主要响应字段：

- `id`：字符串，原任务 ID。
- `model`：模型名。
- `status`：`queued`（排队）、`in_progress`（处理中）、`completed`（成功）或 `failed`（失败）。
- `progress`：数字进度，不应拿它推算剩余时间。
- `created_at`：Unix 时间戳，单位秒。
- `seconds`：视频时长，本型号为 15。
- `video_url`：完成后返回的视频签名下载地址。
- `error`：失败时返回的错误对象，读取 `error.message` 和可选 `error.code`。

完成响应的关键字段示意：

```json
{
  "id": "task_example",
  "model": "b_seedance_v2.0",
  "status": "completed",
  "progress": 100,
  "seconds": 15,
  "video_url": "https://ai.ravenhash.org/RETURNED_SIGNED_VIDEO_URL"
}
```

上面的下载地址仅为占位示例，必须使用服务实际返回的完整 `video_url`。本站不约定原生接口中的数字 `task_id`、`pending/processing`、`billing.credits_reserved`、`download_url` 等字段。

任务 `failed` 表示该次生成失败；任务查询本身暂时网络失败或 HTTP 5xx，不等于生成已经失败。保留 ID，恢复后继续查询，不重新提交生成。

## 5. 获取与下载视频

从已完成任务的响应中取出 **`video_url`**，直接下载或播放。签名链接无需附加 API Key，不要把生成 Key 转发给下载链接或拼在 URL 后面。

```bash
curl -fL "VIDEO_URL_FROM_RESPONSE" -o result.mp4
```

该地址用于下载视频内容，不要按“先取 JSON，再读取 `url`”的两级方式解析。客户端应校验 HTTP 状态和 Content-Type，避免把 JSON 错误或 HTML 页面保存成 MP4。

签名链接应及时使用；本文不承诺固定有效期。遇到过期或拒绝访问时，先用原任务 ID 重新查询以获取当前地址。下载失败只重试查询或下载，不重提视频生成。

完成状态尚无 `video_url` 时，继续查询原任务；持续缺失则携带任务 ID 联系管理员。

## 6. 模型列表

端点：**GET `/v1/models`**。

```bash
curl -sS "https://ai.ravenhash.org/v1/models" \
  -H "Authorization: Bearer $API_KEY"
```

响应的关键字段示意：

```json
{
  "object": "list",
  "data": [
    {
      "id": "b_seedance_v2.0",
      "object": "model"
    }
  ]
}
```

以 **`data[].id`** 作为请求中的模型名。这里只返回当前 Key 有权使用的模型，不保证包含时长、比例等完整参数限制；这些限制以本文及本站模型说明为准。

如果列表没有 `b_seedance_v2.0`，检查令牌分组、模型限制、有效期和启用状态，不需要重新安装画布。

## 7. 错误响应与排查

接口错误通常包含 `error.message`，并可能带有 `type`、`code` 或请求编号。不要依赖某一种固定英文错误文案作业务判断。

```json
{
  "error": {
    "message": "This model requires exactly 15 seconds (request id: EXAMPLE)"
  }
}
```

常见情况：

- HTTP 400：检查请求体、15 秒时长、9:16/16:9 比例、参考图数量和字段冲突。
- HTTP 401/403：检查 Key、有效期、权限、账号状态和 IP 限制；具体原因读取 `error.message`。
- HTTP 404：检查本站端点、完整模型名和任务 ID，不把其他服务的路径直接套过来。
- HTTP 429：请求受限，延迟后查询原任务，避免立即密集重试。
- HTTP 5xx 或网络超时：先确认原任务是否受理，不盲目重新提交。
- 余额或额度不足：检查本站账户和令牌额度，以接口返回信息为准，不固定假设一定为 HTTP 402。
- 查询 HTTP 200 但 `status` 为 `failed`：读取任务的 `error`，这也是生成失败，不能只判断 HTTP 状态。

排查时保留本站任务 ID、模型名、提交时间、HTTP 状态、错误消息和请求编号，不提交完整 Key。费用及退费以本站账单为准，不能从网络错误或缺少 `billing` 字段推定。

## 8. 完整对接示例（Python）

依赖：Python 3.9+、`requests`，安装命令 `pip install requests`。

运行前设置环境变量 `RAVENHASH_API_KEY`。如已有任务需要继续查询，设置 `RAVENHASH_TASK_ID`，脚本就不会创建新任务。成功受理后会立即打印任务 ID。

```python
import os
import time
from pathlib import Path
from urllib.parse import quote, urlparse

import requests

BASE = "https://ai.ravenhash.org/v1"
KEY = os.environ["RAVENHASH_API_KEY"]
HEADERS = {"Authorization": f"Bearer {KEY}"}
TASK_ID = os.environ.get("RAVENHASH_TASK_ID", "").strip()


def response_json(response):
    try:
        data = response.json()
    except ValueError:
        raise RuntimeError(f"HTTP {response.status_code}: response is not JSON") from None
    if not response.ok:
        error = data.get("error", {}) if isinstance(data, dict) else {}
        message = error.get("message", "API request failed") if isinstance(error, dict) else str(error)
        raise RuntimeError(f"HTTP {response.status_code}: {message.replace(KEY, '[redacted]')}")
    if not isinstance(data, dict):
        raise RuntimeError("Unexpected API response")
    return data


if not TASK_ID:
    # Submit once. Never retry this POST automatically.
    try:
        response = requests.post(
            f"{BASE}/videos", headers=HEADERS,
            json={
                "model": "b_seedance_v2.0",
                "prompt": "海浪拍打礁石，固定镜头，柔和自然光，无字幕。",
                "seconds": 15,
                "aspect_ratio": "16:9",
                # "reference_images": ["https://your-storage.example/subject.png"],
            },
            timeout=(15, 120),
        )
    except requests.RequestException:
        raise SystemExit("Submission unconfirmed. Check the site task history before resubmitting.") from None
    if response.status_code >= 500 or response.status_code == 408:
        raise SystemExit("Submission unconfirmed. Check the site task history before resubmitting.")
    submitted = response_json(response)
    TASK_ID = submitted.get("id")
    if not isinstance(TASK_ID, str) or not TASK_ID:
        raise SystemExit("No task ID returned. Check the site task history; do not resubmit automatically.")

print("task_id:", TASK_ID, flush=True)
task_url = f"{BASE}/videos/{quote(TASK_ID, safe='')}"
deadline = time.monotonic() + 60 * 60
video_url = None

while time.monotonic() < deadline:
    try:
        response = requests.get(task_url, headers=HEADERS, timeout=(15, 30))
    except requests.RequestException:
        time.sleep(10)
        continue
    if response.status_code == 429 or response.status_code >= 500:
        time.sleep(10)
        continue
    data = response_json(response)
    if data.get("id") != TASK_ID:
        raise RuntimeError("Task ID mismatch")
    status = data.get("status")
    print("status:", status, flush=True)
    if status == "failed":
        error = data.get("error") or {}
        message = error.get("message", "Video generation failed") if isinstance(error, dict) else str(error)
        raise RuntimeError(message.replace(KEY, "[redacted]"))
    if status == "completed" and data.get("video_url"):
        video_url = data["video_url"]
        break
    if status not in {"queued", "in_progress", "completed"}:
        raise RuntimeError(f"Unrecognized task status; retain task ID: {TASK_ID}")
    time.sleep(5)

if not video_url:
    raise SystemExit(f"Polling timed out. Resume with RAVENHASH_TASK_ID={TASK_ID}; do not generate again.")
if urlparse(video_url).scheme not in {"http", "https"}:
    raise RuntimeError("Invalid video URL")

# A separate unauthenticated request prevents leaking the API Key to media hosts.
output = Path(f"video-{quote(TASK_ID, safe='')}.mp4")
partial = output.with_suffix(".mp4.part")
try:
    with requests.get(video_url, stream=True, timeout=(15, 120)) as response:
        response.raise_for_status()
        media_type = response.headers.get("Content-Type", "").split(";", 1)[0].lower()
        if media_type not in {"video/mp4", "application/octet-stream"}:
            raise RuntimeError(f"Expected video, received {media_type}")
        chunks = response.iter_content(1024 * 1024)
        first = next((chunk for chunk in chunks if chunk), b"")
        if len(first) < 12 or first[4:8] != b"ftyp":
            raise RuntimeError("Response does not contain an MP4 header")
        with partial.open("wb") as file:
            file.write(first)
            for chunk in chunks:
                if chunk:
                    file.write(chunk)
    partial.replace(output)
except (requests.RequestException, OSError, RuntimeError):
    partial.unlink(missing_ok=True)
    raise SystemExit(f"Download failed. Resume with RAVENHASH_TASK_ID={TASK_ID}; do not generate again.") from None

print("saved:", output)
```

客户端应保存任务 ID，并把提交、查询、下载作为三个阶段分别管理。以上等待时限是示例设置，不是生成时长承诺。只支持聊天或图片协议的第三方软件，需要增加本视频协议适配后才能调用。
