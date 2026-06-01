---
branch: fix/loader-segmented-eval
commit: 5af3a52
strategy: TextEncoder 修复 UTF-16 截断 + evaluateScript nowait_exit 避免超时死锁
result: 重大突破 — pe_main_cfstring 有效堆地址，CFString length=779744，但设备在 evaluateScript 发送后立即重新加载
---

## 日志分析

- `[DIAG] pe_main_cfstring=0x70c005760 (type=bigint)` — 有效堆地址（修复前是 0x9a82dcb79051d641 PAC 签名垃圾）
- `[MPD] [DIAG] CFString length=779744 chars` — 完整字符数（修复前是 1）
- `[MPD] [STEP] evaluateScript pe_main sent_nowait_exit` — 异步发送成功
- `[DIAG] sbx1 eval returned` — sbx1 正常返回
- 设备立即 GET / 重新加载 → 浏览器崩溃或 sbx1 触发了 WebContent/MediaPlayer 异常

## 进展

1. `mpd_get_cstring` 增加 TextEncoder 路径，JS string → UTF-8 字节 → gpuCopyBuffer → mpd_memwrite
2. `pe_main_js_data` 不再调用 `get_cstring()`，保留为 JS string 直接传 mpd_create_cfstring
3. `mpd_evaluateScript` 改为 `nowait_exit` 模式，避免 780KB bundle 同步执行导致 30s 超时死锁

## 阻塞点

设备在 evaluateScript 异步发送后立即重新加载。需要判断是 MPD 进程崩溃、还是 evaluateScript 在 MPD 内部执行时抛错导致 MediaPlayer/WebContent 异常退出。pe_main.js 本身的错误可能因为缺少 stage1 注入的 primitives 变量（mpd_uread64/mpd_uwrite64 等）而失败。

下一步：检查 MPD 是否还活着、pe_main.js 内部如何知道 stage1 primitives 已注入。
