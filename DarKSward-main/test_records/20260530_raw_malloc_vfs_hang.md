---
branch: fix/loader-segmented-eval
commit: $(git rev-parse --short HEAD)
strategy: raw malloc pc_address + VFS race + free_thread usleep
result: 卡死在 SCN 阶段，physical_oob_read_mo 第一次迭代就挂住
---

## 日志分析

IOSurface markers:
- 0x3F00 = 0x5050505050505050 (PPP, initial)
- 0x3F08 = 0x53434e0000000000 (SCN, scanning search_mapping s=0)
- 0x3F18 = 0x0 (pwritev 未返回)
- 0x3F30 = 0x0 (try_idx 未更新)
- 0x3F38 = TCLOK (tcall init OK)
- 0x3F80 = JSSK (free_thread spawned OK)

三次轮询 (2s, 8s, 14s) markers 完全不变 → 进程死锁

## 根因分析

free_thread 的 `mach_vm_map(OVERWRITE)` 在 raw malloc 地址上失败 → free_thread exit(0n) →
race_sync_ptr 永远停在 1 → 主线程 cmp8_wait_for_change(race_sync_ptr, 1) 永远 spin → 死锁

核心问题：raw malloc 没有 vm_map_entry，OVERWRITE 无法正确替换页表。

## 进展

- 确认了 raw malloc 方案不可行（OVERWRITE 失败）
- 已恢复原版 IOSurface PurpleGfxMem + mach_vm_map 方案

## 阻塞点

需验证 PurpleGfxMem 的 mach_vm_map 映射在 MPD 中是否可被 memset_pattern8(fcall) 写入
