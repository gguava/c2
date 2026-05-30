---
date: 2026-05-22 23:25
branch: fix/optionB-tiny-pe-main
base: lara-sbx-WebContentRace
commit: 0c56b66
strategy: 极小 pe_main 测试 — 仅 fcall_init + 标记写入 (1.4KB vs 298KB)
result: PASS
---

## 表现
- XPC OOL race: 31ms 赢，6.2s 总时间
- pe_diag: DIAG_OK
- chunk 0 (1.4KB tiny pe_main): **10ms 返回，正常执行**
- chunk 1-4 (pe_main_modules): 各 2-3ms 返回
- 最终标记: DDDDDDDD — pe_main 到达 finally 块
- 第2次刷新 race 失败 (succeeded=false)

## 关键发现
- **evaluateScript 机制本身完全正常**，1.4KB 极小 pe_main 10ms 完成
- **298KB 是根因**：evaluateScript 在解析/执行 298KB JS 时挂死
- 问题不在 CFString 损坏（DATA-CHECK 通过），不在同步/异步调用方式
- JSC 对大脚本的处理有瓶颈，可能是解析时间、内存分配、或栈深度

## 下一步
- 需要 298KB pe_main 的内容能执行，但直接 evaluateScript 挂死
- 可能方向：
  1. 分更多更小的 chunk 逐步 evaluateScript（不是当前 5 个，而是更细粒度）
  2. 用 Function() 构造器代替 evaluateScript（可能有不同的解析路径）
  3. 在 MPD JSC 侧先 evaluateScript 一个 loader，再由 loader 分段加载
