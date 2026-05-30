---
branch: fix/loader-segmented-eval
commit: 2a2b796 (modified: fcall(SOCKET) + cap 200 + SPREND marker)
strategy: 纯 fcall(SOCKET) + 200 socket cap，回退 tcall_socket
result: spray 200 sockets 成功完成！进入 search_mapping 扫描阶段，但卡在 physical_oob_read_mo VFS race
---

## 日志分析

**Poll 数据（完全冻结，32 秒无变化）**：
- `[0x3F08]=0x53434e0000000000` = "SCN" — search_mapping 扫描阶段（第 s=0 个 mapping 的 scan）
- `[0x3F18]=0x5243453100000001` = "RCE1" + 0x01 — RCE 阶段残留
- `[0x3F20]=0x1` = `(s << 32) | (seeking_offset >> 12)` → s=0, seeking_offset=0x1000
- `[0x3F28]=0x5350310000000000` = "SP1" — spawn phase 1
- `[0x3F38]=0x54434c4c4f4b0000` = "TCLOK" — tcall 已初始化

**执行流程重建**：
1. PV101 → PV102 → PV103 → PV104（search_mapping 分配）
2. test_sock 成功 → spray loop 开始
3. 200 sockets × fcall(SOCKET) → cap reached → SPREND（被后续 marker 覆盖）
4. SRCH → MME(0) → MLK(0) → SCN(0) — 进入 physical_oob_read_mo
5. 第一次 physical_oob_read_mo(seeking_offset=0) 可能成功（offset 推进到 0x1000）
6. **第二次 physical_oob_read_mo(seeking_offset=0x1000) 卡死**

## 进展

- **spray 200 sockets 成功** — fcall 预算足够（~950 fcall，未触发死锁）
- 代码推进到了 physical memory scanning 阶段（之前版本从未到达）
- SCN marker 证明 search_mapping 分配和 mach_make_memory_entry_64 都成功
- VFS race (physical_oob_read_mo) 是新的阻塞点 — 这是版本1已知问题

## 阻塞点

physical_oob_read_mo 使用 tcall 机制（每次创建新 pthread + mach_vm_map OVERWRITE + preadv），每次读取约消耗 10+ fcall。虽然 fcall 总量可能未达死锁阈值，但 VFS race 本身可能无法命中（pwritev 永远返回 0x1000 而非 -1）。

## 下一步

- 分析 physical_oob_read_mo 的 tcall 开销和 VFS race 机制
- 考虑是否 200 sockets 太少（PCB 命中概率低）
- 如果 VFS race 本身有机制问题，需要参考 leaked source 修复 race 策略
