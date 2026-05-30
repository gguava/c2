---
branch: fix/loader-segmented-eval
commit: 059334a
strategy: js_thread_spawn + Uint8Array (原版 DarkSword 方式)
result: js_thread_spawn 在 MPD 中挂死 — 不管 Uint8Array 还是 string 都不行
---

## 日志分析

标记序列（全部冻结，30+ 秒无变化）：
- `[0x3F08]=PI07` — pe_init 中 js_thread_spawn 调用
- `[0x3F10..3F60]` 全部为 0
- 浏览器闪退（MPD 进程崩溃）

## 关键发现

`js_thread_spawn` 在 MPD 环境中完全不可用：
- 创建新 JSC 上下文 + 线程的机制在 MPD 中被阻塞
- 不管用 Uint8Array 还是 string 都会挂死
- 挂死导致 MPD 进程崩溃 → Safari 闪退

## 结论

1. `js_thread_spawn` 不可用 → 不能用原版 DarkSword 的 free_thread 方案
2. tcall（spawn_overwrite_thread）可用 → 线程创建成功
3. 问题回到 tcall 方案的恢复步骤：`mach_vm_map(FIXED|OVERWRITE, pc_address, pc_object)` 挂死

## 下一步

需要找到不依赖 js_thread_spawn 的同步机制。方案：
1. 去掉恢复步骤（不恢复 pc_address，每次重新分配）
2. 用 tcall + 共享内存 spinlock 代替 js_thread_spawn
