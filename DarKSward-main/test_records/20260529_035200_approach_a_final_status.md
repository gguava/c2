---
branch: fix/loader-segmented-eval
commit: 5cedade (local: fcall(SOCKET) + 200 cap + SPREND marker, uncommitted)
strategy: 方案A - 纯 fcall(SOCKET) + 200 socket cap（回退 tcall_socket）
result: spray 200 sockets 成功 → 进入 VFS race → 卡在第一个 spawn_overwrite_thread 的 mmap（~950 fcall 耗尽）
---

## 日志分析

**标记序列（全部冻结）**：
- `[0x3F08]=SCN` — search_mapping 扫描阶段（s=0，第2次 oob_read）
- `[0x3F18]=RCE1` — physical_oob_read_mo 第 try_idx=0 次迭代开始
- `[0x3F20]=0x1` — 上一次 SCN 的残留值（未被 RCE2 覆盖）
- `[0x3F28]=SP1` — spawn_overwrite_thread 入口已写入
- `[0x3F38]=TCLOK` — tcall 初始化完成

**关键推断**：
1. SP1 已写入 → spawn_overwrite_thread 被调用
2. SP2 未写入 → 卡在 SP1 和 SP2 之间
3. SP1 和 SP2 之间只有 `tcall_create_stack` × 2（mmap×2 + mprotect×4）
4. → **第一个 mmap 调用就死锁了**（fcall 预算耗尽）

## fcall 预算精确计算

| 阶段 | fcall 数 |
|------|---------|
| 初始化（func_resolve 等） | ~100 |
| search_mapping（16 × malloc×4 + uwrite） | ~64 |
| tcall 初始化 | ~30 |
| test_sock | 4 |
| spray 200 sockets × 4 fcall | 800 |
| **合计到 spawn_overwrite_thread 之前** | **~998** |

死锁阈值约 950-1000 fcall，第一次 mmap 调用（第 999+ 个 fcall）触发死锁。

## 两个方案的困境

| | 方案A（减 fcall 数量） | 方案B（tcall 替代 fcall） |
|---|---|---|
| 核心思路 | 减少 fcall 总使用量，保持在 budget 内 | 用 tcall(pthread+JOP) 替代 fcall(SIGBUS+JOP) |
| spray 阶段 | 4 fcall/socket | 16 fcall/socket（更差） |
| 200 sockets | 800 fcall ✓ | 3200 fcall ✗ |
| VFS race 阶段 | 18 fcall/迭代 × N = 不可能 | 同样 18 fcall/迭代 |
| 结论 | spray 通过，race 不可能 | spray 就死锁 |

## 根本问题

fcall 死锁阈值太低（~950），而整个 exploit 需要的 fcall 远超此数：
- 即使 spray 0 sockets，init+search_mapping 就消耗 ~164 fcall
- VFS race 每迭代 18 fcall，100 次迭代 = 1800 fcall
- 两者相加 ~1964 >> 950 预算

## 下一步

需要从根本上减少 fcall 使用量：
1. 能否用 uwrite64 直接操作代替部分 fcall（如 getrlimit/setrlimit）
2. 能否批量操作减少 fcall 调用次数
3. 能否找到 fcall 死锁的根因并修复（而非规避）
