---
branch: fix/loader-segmented-eval
commit: 059334a
strategy: segmented eval + fcall(memcpy) 替代 uread64 读 MO 映射
result: BUG - 删除了 let read_target 定义导致 undefined 引用，memcpy(src=0) 挂死
---

## 日志分析

所有 marker 与上次完全一致：
- [0x3F10] = DG01（写成功）
- [0x3F48] = 0x0（应该是 read_target 但因变量未定义写成了 0）
- [0x3F10] 停在 DG01，不到 DG01a

## 阻塞点

编辑时意外删除了 `let read_target = mo_read_addr + oob_offset;` 这行。
JSC 将 undefined 转为 BigInt(0)，memcpy(read_buffer, 0, 8) 触发 JOP 线程 SIGSEGV 挂死。

## 修复

已加回 `let read_target = mo_read_addr + oob_offset;`（line 1458）。
