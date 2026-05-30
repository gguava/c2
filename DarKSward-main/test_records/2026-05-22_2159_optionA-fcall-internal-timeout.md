---
date: 2026-05-22 21:59
branch: fix/optionA-fcall-internal-timeout
base: lara-sbx-WebContentRace
commit: 6db40e0
strategy: fcall_internal + 120s超时 + 标记轮询
result: FAIL
---

## 表现
- XPC OOL race: ~5s 赢
- pe_diag: DIAG_OK (fcall_init + func_resolve + write64 all OK)
- DIAG-1: mpd_evaluateScript('1+1') → 正常返回 0xcc0398a60
- DIAG-2: mpd_fcall_internal 小脚本 → 正常返回 0xcc0398a80
- DIAG-3: CALLOC → 0x100d7bb90 (MPD alive)
- DATA-CHECK: match=true (前64字节正确)
- chunk 0: mpd_fcall_internal 120s 超时 → TIMED OUT
- IOSurface[0x3F00]: 全程 0x5050505050505050 (pe_diag遗留的PPPPPP)
- FCALLEND: 未写入（未到达后chunk代码）

## 关键发现
- 改用 mpd_fcall_internal 仍然超时，说明问题不是"同步 mpd_evaluateScript 阻塞"
- evaluateScript 本身在处理 298KB pe_main.js 时挂住，JS 代码从未开始执行
- MPD 进程活着（CALLOC 正常），但 evaluateScript 调用不返回
- 可能是 JSC 解析 298KB 代码时无限循环/栈溢出/内存不足

## 下一步
- 测试 optionB (极小 pe_main) 验证 evaluateScript 机制本身是否可用
