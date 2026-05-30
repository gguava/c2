---
branch: fix/loader-segmented-eval
commit: 2a2b796
strategy: 延迟 free_thread spawn（spray 完成后才 spawn），主线程独占 fcall 做 socket spray
result: 两次测试均卡在 SPRY（600 sockets），比之前 99 有进步但未完成 7000
---

## 日志分析

**测试 1 (01:50)**：
- `[0x3F08]=PV104s` → spray loop 入口 ✓
- `[0x3F50]=0x3c00` → fd limit 15360 验证通过 ✓
- `[0x3F08]=SPRY`，`[0x3F20]=0x258` (600) → 到达 SPRY
- 日志在 SPRY 后停止

**测试 2 (01:53)**：
- 同上，PV104s → SPRY at 600
- Poll 2 (8s) 和 Poll 3 (14s) 的 `[0x3F48]` 完全不变 → 确认卡死
- `[0x3F48]` 值 (`0x4c51b150...`) 两次测试不一致，可能有竞态

## 进展

- 延迟 free_thread spawn 有效：99 → 600 sockets（6x 提升）
- fd limit 15360 持续验证通过
- 两次独立测试结果一致，说明模式稳定

## 阻塞点

fcall 累积死锁概率：600 次 fcall(SOCKET) + 之前的 search_mapping mallocs → 死锁概率接近 100%

## 下一步

- 减小 search_mapping 的 malloc 次数（减少 spray 前的 fcall 调用）
- 或尝试用 tcall（pthread）做 socket spray，每次新 pthread 避免累积
- 或降低 max_sockets（7000 → 2000）看能否跑通全流程
