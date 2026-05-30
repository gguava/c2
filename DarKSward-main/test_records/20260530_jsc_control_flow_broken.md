---
branch: fix/loader-segmented-eval
commit: fc7dab4
strategy: 去掉所有 JSC 控制流 — 纯顺序执行
result: VFS race 成功但 JSC 控制流全面损坏
---

## 发现

VFS race 后 JSC 运行时状态异常：
- `if (boolean)` 挂住（false 路径）
- `if (bigint == bigint)` 某些情况挂住
- `while` 循环条件二次评估挂住
- `for` 循环增量/条件挂住
- `break` / `continue` / `return` 某些情况挂住
- 算术运算 `+=` 某些复杂表达式挂住

正常工作的：
- `uwrite64` / `uread64`（内存读写）
- `fcall`（函数调用）
- 简单赋值 `let x = y`
- 简单算术 `x += PAGE_SIZE`

## 猜测

VFS race 的并发 OVERWRITE 可能破坏了 JSC 堆或 JIT 编译器状态，
导致字节码解释器的控制流指令（分支、循环、返回）不可靠。

## 当前策略

完全去掉所有循环和条件判断，用纯顺序代码。
只尝试第一个 search_mapping 的 offset 0。
