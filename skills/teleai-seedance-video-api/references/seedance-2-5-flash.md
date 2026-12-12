# 火山方舟 Seedance 2.5 Flash 接口参考

来源：火山方舟「Doubao-Seedance-2.5 系列教程」，2026-12-12 核对。

## 接口

| 用途 | 方法与地址 |
|---|---|
| 创建任务 | `POST https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks` |
| 查询任务 | `GET https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/{id}` |
| 请求头 | `Content-Type: application/json`、`Authorization: Bearer <ARK_API_KEY>` |

模型 ID：Flash 版是 `doubao-seedance-2-5-flash-261115`，旗舰版是 `doubao-seedance-2-5-260628`。

## 请求参数

| 字段 | 说明 |
|---|---|
| `model` | 模型 ID |
| `content[]` | 文本：`{ "type": "text", "text": "…" }`；图片：`{ "type": "image_url", "image_url": { "url": "…" }, "role": "…" }`，role 可以是 `first_frame`、`last_frame`、`reference_image`；图片可以是 URL、Base64 或素材 ID（大文件不要用 Base64） |
| `resolution` | Flash 版支持 `480p`、`720p`（旗舰版另有 1080p、4k） |
| `ratio` | `16:9`、`adaptive` 等；使用首尾帧或编辑任务时必须是 `adaptive` |
| `duration` | 4–30 的整数，或 `-1`（由模型决定，编辑任务必须是 -1） |
| `generate_audio` | 是否生成声音 |
| `watermark` | 是否加水印 |

Flash 版和旗舰版的区别：最多 10 张参考图（旗舰 30 张）、5 段参考视频、5 段参考音频，不支持样片模式。

## 响应

- 创建成功：返回任务 `id`
- 查询：`status` 取值为 `queued`、`running`、`succeeded`、`failed`、`cancelled`、`expired`；失败时返回 `error`（含 `code`、`message`）
- 成功时：`content.video_url`。视频保存 24 小时，过期后无法访问，最多下载 100 次。用量看 `usage.completion_tokens`

## 限流

| 维度 | 个人账号 | 企业账号 |
|---|---|---|
| 并发任务数（非 4K） | 3 | 10 |
| 每分钟请求数（非 4K） | 180 | 600 |
| 查询任务 QPS | 20 | 20 |

超过限制时返回 `429 Too Many Requests`。Key 缺失或错误时返回 401 `AuthenticationError`。

## 开通

需要账户余额不少于 200 元、购买了不少于 200 元的节省计划，或者有资源包。活动主办方提供的 Key 一般已经开通。
