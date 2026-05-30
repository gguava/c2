---
date: 2026-05-23 00:16
branch: fix/smaller-chunks-30kb
base: lara-sbx-WebContentRace
commit: 3be71d7
strategy: 将 pe_main 拆分为 ~30KB 小 chunk 逐个 evaluateScript
result: PARTIAL
---

## 表现
- XPC OOL race: 重启手机后成功
- 28 个 30KB chunk 全部 evaluateScript 返回正常（1-5ms 每个）
- 总执行时间约 1.6s（chunk 0 到 chunk 27）
- IOSurface[0x3F00] = 0x0（pe_main 标记未出现）
- func_offsets[0x3F00] = DIAG_OK（pe_diag 遗留）
- FCALLEND 正常写入
- 无 TIMED OUT，无 SyntaxError

## 关键发现
- **30KB chunk evaluateScript 不再挂死**——确认 298KB 大小是挂死原因
- 但 pe_main 代码**虽然被 evaluateScript 接受，却没有实际执行**
- 标记 [0x3F00]=0x0 说明 pe_main 的 IIFE 从未开始执行
- **根因**：30KB 的 chunk 不是合法的独立 JS 代码！
  - chunk 0 = `(() => {\n  // EARLY DIAG...` ← 只有开头，没有闭合
  - chunk N = `...中间代码片段...` ← 不完整的 JS
  - evaluateScript 对不完整的 JS 不会报错，但也不会执行（静默丢弃？）
  - JSC 可能把每个 chunk 当作独立脚本解析，不完整的直接失败但不抛异常

## 下一步
- 30KB 拆分方案的核心问题：chunk 不是合法的独立 JS
- 需要让每个 chunk 都是可独立 evaluate 的合法 JS
- Option 2 (loader + eval) 或 Option 3 (new Function) 更可能成功：
  - loader 方案：把完整代码写入 IOSurface，由 loader eval 一次性执行
  - new Function 方案：分段拼接字符串后一次性 new Function()()
