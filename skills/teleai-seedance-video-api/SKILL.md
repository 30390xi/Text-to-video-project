---
name: teleai-seedance-video-api
description: 调用天翼 AI Xing-Video2.0（model 要填 Xing-Video2.1）和火山方舟 Seedance 2.5 Flash 文生视频接口的要点：异步提交与轮询、两家参数写法的差异、错误判断、临时视频地址的下载、并发与计费，附一个零依赖的 Node 脚本。Use when generating video clips with the TeleAI Xing-Video or Volcengine Ark Seedance APIs, or debugging their requests, task statuses and errors.
---

# 天翼 Xing-Video2.0 / 火山方舟 Seedance 2.5 Flash 调用要点

两家接口都是**异步任务**：先提交、拿到任务号，再轮询查询，成功后下载视频。下面的内容于 2026-12-12 对照官方文档核对过（天翼文档最后更新于 2026-12-10）。参数细节和错误码见：

- [references/xing-video-2.md](references/xing-video-2.md)
- [references/seedance-2-5-flash.md](references/seedance-2-5-flash.md)

## 两家差异

| | 天翼 Xing-Video2.0 | 火山方舟 Seedance 2.5 Flash |
|---|---|---|
| 提交 | `POST https://api-maas.teleai.com.cn/v1/services/aigc/video-generation/video-synthesis` | `POST https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks` |
| 查询 | `GET https://api-maas.teleai.com.cn/v1/tasks/{task_id}` | `GET https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/{id}` |
| 鉴权 | `Authorization: Bearer <天翼 Key>` | `Authorization: Bearer <方舟 Key>` |
| model | `Xing-Video2.1`（产品叫 2.0，但必须填 2.1） | `doubao-seedance-2-5-flash-261115` |
| 时长 | 5–15 秒，可以是小数，默认 5 | 4–30 秒整数，或 -1（由模型决定） |
| 清晰度 | `480P` / `720P`（大写 P），默认 720P | `480p` / `720p` |
| 画幅 | `ratio` 只对文生视频生效 | `ratio`；用首尾帧时必须是 `adaptive` |
| 图片输入 | 首帧、尾帧，**只收公网 URL** | 首帧、尾帧，或最多 10 张参考图；URL、Base64 都可以 |
| 声音 | `audio`，默认 true | `generate_audio` |
| 任务状态 | PENDING / RUNNING / SUCCEEDED / FAILED / UNKNOWN | queued / running / succeeded / failed / cancelled / expired |
| 视频地址 | `output.video_url`，相对路径，要拼前缀；临时有效 | `content.video_url`，24 小时有效，最多下载 100 次 |
| 并发 | 文档没写，超限返回 429（建议同时 2 个） | 个人账号最多 3 个，RPM 180 |
| 计费 | 输出视频秒数 × 1.5 Token | 按返回的 `usage.completion_tokens` |

## 最小请求体

天翼（文生视频）：

```json
{
  "model": "Xing-Video2.1",
  "input": { "prompt": "电影质感，雨夜的城市街头，一只橘猫从便利店门口跑过" },
  "parameters": { "resolution": "480P", "ratio": "16:9", "duration": 5, "prompt_extend": false, "watermark": false, "audio": true }
}
```

首帧图生视频：加上 `"media": [{ "type": "first_frame", "url": "https://…" }]`，放在 `input` 里，同时**不要传 ratio**。

火山方舟（文生视频）：

```json
{
  "model": "doubao-seedance-2-5-flash-261115",
  "content": [{ "type": "text", "text": "电影质感，雨夜的城市街头，一只橘猫从便利店门口跑过" }],
  "resolution": "480p", "ratio": "16:9", "duration": 5, "generate_audio": true, "watermark": false
}
```

首帧：在 `content` 里加 `{ "type": "image_url", "image_url": { "url": "…" }, "role": "first_frame" }`，并把 `ratio` 改成 `"adaptive"`。首尾帧和参考图不能同时使用。

## 一定会踩的坑

1. **天翼的 model 必须填 `Xing-Video2.1`**，填 2.0 会报参数错误。
2. **天翼的参数错误也返回 HTTP 200**：业务错误码 10903，网关错误 990003/990004（外层 code 为 -1）。判断提交是否成功要看有没有 `output.task_id`，不能只看状态码。
3. **天翼的 `video_url` 是带签名的相对路径**：
   - 下载地址 = `https://api-maas.teleai.com.cn/aipaas-file/lm` + `video_url`。
   - 路径和 `X-Amz-*` 签名参数一个字都不能改，**下载时也不要带 Authorization 头**。
   - 链接是临时的，拿到就下载。
4. 天翼的 `prompt_extend` 默认开启，会改写提示词、增加耗时。多镜头需要保持一致时要关掉。
5. 天翼的首帧、尾帧只收公网可访问的图片地址，本地图片要先上传；火山方舟可以直接传 Base64。
6. 查询偶尔会返回 UNKNOWN，连续多次（比如 5 次）才判定为失败。
7. **提交只在服务端明确返回 429 或 5xx 时才重试**。网络超时的时候，任务可能已经建好了，盲目重新提交会重复扣费。查询请求可以放心重试。
8. 把 task_id 存下来：程序重启后用它接着查，不用重新提交。
9. 火山方舟的模型要开通后才能调用（需要账户余额不少于 200 元，或有资源包）；主办方提供的 Key 一般已经开通。

## 零依赖脚本

[scripts/t2v.mjs](scripts/t2v.mjs) 用 Node 18 及以上版本直接运行，不需要安装任何包。

```bash
# 只打印请求体，不提交、不花额度
node scripts/t2v.mjs --provider xing --prompt "雨夜的城市街头，一只橘猫跑过" --dry-run

# 天翼：真实生成并下载
TELEAI_API_KEY=你的Key node scripts/t2v.mjs --provider xing --prompt "…" --duration 5 --out cat.mp4

# 火山方舟
ARK_API_KEY=你的Key node scripts/t2v.mjs --provider seedance --prompt "…" --duration 5 --out cat.mp4
```

Windows PowerShell 里先执行 `$env:TELEAI_API_KEY="你的Key"`，再运行脚本。

## 在本仓库中的实现

| 环节 | 代码 |
|---|---|
| 两家适配器、参数规整 | `server/providers/xing.js`、`seedance.js`、`normalize.js` |
| 提交 → 轮询 → 下载、重试策略、续查 | `server/engine/generate.js` |
| 并发、限流、删除项目时取消任务 | `server/engine/queue.js` |
| 用当前配置真实生成一条 | `npm run smoke -- --prompt "…"` |

`test/skills.test.js` 会检查脚本生成的请求体和应用里的适配器完全一致。

## 来源

- 天翼 AI 开放平台 · Xing-Video2.0 接口文档：<https://www.teleai.com.cn/doc/Im4Zp3LRtbMvyY8RiuUY/dRRAI3tnr4szrwlEF3bn>
- 火山方舟 · Doubao-Seedance-2.5 系列教程：<https://ark.volcengine.com/region:cn-beijing/docs/seedance-2-5>
