# 天翼 AI Xing-Video2.0 接口参考

来源：天翼 AI 开放平台「Xing-Video2.0（8005400045）接口文档」，2026-12-12 核对（文档最后更新于 2026-12-10）。

## 接口

| 用途 | 方法与地址 |
|---|---|
| 提交任务 | `POST https://api-maas.teleai.com.cn/v1/services/aigc/video-generation/video-synthesis` |
| 查询任务 | `GET https://api-maas.teleai.com.cn/v1/tasks/{task_id}`（task_id 取自提交响应的 `output.task_id`） |
| 请求头 | `Content-Type: application/json`、`Authorization: Bearer <API_KEY>` |

只支持轮询查询，没有回调。API Key 在控制台「API Key」里创建：<https://console.teleai.com.cn/model-service-web/system-management/api-key>

## 请求参数

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `model` | string | 是 | 必须是 `Xing-Video2.1` |
| `input.prompt` | string | 是 | 不超过 2500 个中文字符或 5000 个非中文字符，超出部分会被截断 |
| `input.media[]` | array | 否 | 不填就是文生视频；`type` 为 `first_frame` 或 `last_frame`（各最多 1 张），`url` 必须是公网可访问的 jpg/jpeg/png |
| `parameters.resolution` | string | 否 | `720P`（默认）或 `480P` |
| `parameters.ratio` | string | 否 | `16:9`（默认）、`4:3`、`1:1`、`3:4`、`9:16`、`21:9`；只对文生视频生效 |
| `parameters.duration` | float | 否 | 5.0–15.0，默认 5 |
| `parameters.seed` | int | 否 | -1 或 0–2147483647；相同 seed 也不保证结果一致 |
| `parameters.prompt_extend` | boolean | 否 | 默认 true，会改写提示词并增加耗时 |
| `parameters.watermark` | boolean | 否 | 默认 false，控制右下角"AI生成"角标；隐式水印始终存在 |
| `parameters.audio` | boolean | 否 | 默认 true；false 输出无声视频 |

首帧图片建议不低于输出规格（720P 时 ≥ 1280×720，480P 时 ≥ 854×480）。

## 响应

- 提交成功：`output.task_id`、`output.task_status`（固定为 `PENDING`）、`request_id`
- 查询：`output.task_status` 取值为 `PENDING`（排队）、`RUNNING`（处理中）、`SUCCEEDED`、`FAILED`、`UNKNOWN`（不存在或未知）
- 成功时：`output.video_url` 是带签名的相对路径，下载地址是 `https://api-maas.teleai.com.cn/aipaas-file/lm` + `video_url`，临时有效；同时返回 `output.actual_prompt`（改写后的提示词）
- `usage`（仅成功时返回）：`output_video_duration`（计费秒数）、`fps`、`output_width`、`output_height` 等

## 计费

Token 用量 = 输出视频时长（秒）× 1.5。

## 错误

| HTTP | 错误码 / 信息 | 含义 | 处理 |
|---|---|---|---|
| 200 | 10903 | 缺字段、类型或取值错误、媒体校验失败、模型名不支持 | 检查参数（特别是 model） |
| 200 | 990003 / 990004（外层 code 为 -1） | 网关异常，如 Content-Type 错误或参数转换失败 | 检查请求头和请求体 |
| 400 | InvalidParameter | 参数、格式、图片问题 | 检查参数 |
| 401 | 10010021 ApiKey认证失败 | Key 错误 | 检查 Key |
| 403 | 10011013 该appid无访问权限 | 没有开通该模型 | 去控制台「开通管理」开通 |
| 404 | TaskNotFound | 任务不存在或已过期 | 重新提交 |
| 429 | 10011001 请求数太多 | 被限流 | 退避后重试 |
| 500 | InternalError | 服务内部错误 | 可以重试 |
| 503 | ServiceUnavailable | 服务暂不可用 | 稍后重试 |
