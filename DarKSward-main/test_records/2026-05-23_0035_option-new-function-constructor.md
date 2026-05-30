---
date: 2026-05-23 00:35
branch: fix/new-function-constructor
base: lara-sbx-WebContentRace
commit: 5e68a43
strategy: 分段模板字符串拼接 _pe_code + new Function()() 执行
result: FAIL
---

## 表现 (3 次运行)

### 运行 1 (00:28:56)
- race: 成功 (7s)
- 27 segment 全部成功 (每个 10-150ms)
- `new Function(_pe_code)()`: **120s 超时**
- [0x3F00] = 0x5050505050505050 (PPPPPP，pe_diag 遗留)

### 运行 2 (00:28:50)
- race: 成功
- segment 27 超时 (30s)，其余成功
- 之后的 mpd_fcall 连续 15s 超时（MPD 可能崩溃）
- [0x3F00] = 0x0（IOSurface 被清零，MPD 重启了？）

### 运行 3 (00:31:12)
- race: 成功
- segment 27 成功，但 new Function()() 继续挂住
- [0x3F00] = 0x5050505050505050 (PPPPPP)

## 关键发现
- 模板字符串分段拼接 `_pe_code` 机制完全正常（27 段全部成功）
- **new Function() 对 790KB 代码同样挂死**，跟 evaluateScript 一样
- JSC 解析大代码的瓶颈不在 evaluateScript vs new Function，而是 JSC 解析器本身
- 运行 2 中 MPD 可能崩溃（连续 fcall 超时 + IOSurface 清零）
