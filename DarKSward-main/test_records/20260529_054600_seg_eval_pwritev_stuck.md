---
branch: fix/loader-segmented-eval
commit: 5cedade (modified: tcall socket spray)
strategy: 分段 eval 修复 + pwritev offset=0 测试
result: 分段 eval 全部成功，pwritev 仍然挂起（offset=0 修复无效）
---

## 日志分析

**完整流程**：
1. sbx1 sandbox escape ✅
2. pe_diag: fcall_init + func_resolve + write64 全部 OK ✅
3. pe_main.js 分段 eval（193K → 3+6+4=13 segments）✅
4. pe_main_modules_1.js 3 segments ✅
5. pe_main_modules_2.js 6 segments ✅
6. pe_main_modules_3.js 4 segments ✅
7. pe_main evaluateScript → polling

**Marker 解读**：
- `[0x3F00]` = 0x5050505050505050 = "PPPPPPPP" — pe() 入口标记，未更新
- `[0x3F08]` = 0x53434e0000000000 = "SCN" + s=0 — scanning 第0轮
- `[0x3F10]` = 0x5354503400000001 = "STP4"+1 — pwritev 调用前，未返回
- `[0x3F38]` = 0x54434c4c4f4b0000 = "TCLOK" — tcall 初始化成功
- `[0x3F20]` = 0x32 = 50 — socket spray 数量（cap reached）

**关键发现**：
- pwritev(write_fd, test_iov, 1, 0n) 仍然挂起
- 之前的修复（offset 从 target_file_size 改为 0n）无效
- socket spray 使用 cap=50，成功达到上限
- fcall health check 在每次 segment eval 前都通过

## 根因分析

pwritev 通过 fcall 调用挂起。fcall 在分段 eval 期间执行了大量操作（CFStringCreate、
evaluateScript、calloc 等几十次调用），累积的内部状态可能导致死锁。

关键证据：socket 创建（spray_socket）使用 fcall 成功，mach_make_memory_entry_64
使用 fcall 成功，但 pwritev 使用 fcall 挂起。这说明 fcall 不是完全损坏，
而是 pwritev 系统调用本身在当前上下文中阻塞。

## 修复方向

**方案 A（推荐）**：移除 pwritev DIAG 测试。`physical_oob_read_mo()` 已使用
直接 `mach_vm_map` 替代 VFS race，pwritev 不再是必须的。

**方案 B**：将 pwritev 改用 tcall 机制调用（类似 socket spray 的做法）。
