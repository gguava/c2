---
branch: fix/loader-segmented-eval
commit: ad7c4d5
strategy: 所有方案测试完毕
result: 13 Pro 设备限制 — PurpleGfxMem 不可行，vm_allocate 只能一次 race
---

## 设备信息

- iPhone 13 Pro (A15), iOS 18.6.1
- 之前在 iPhone 14 上用原版代码成功获取通讯录

## 测试结果

| 方案 | 结果 | 原因 |
|------|------|------|
| 原版 778KB 单次 eval | ❌ 崩溃 | 13 Pro evaluateScript 大小限制 |
| SEG-EVAL + PurpleGfxMem | ❌ mach_make_memory_entry_64 挂住 | 13 Pro 内核不支持 PurpleGfxMem |
| FULL-EVAL + PurpleGfxMem | ❌ 更早挂住 | 大段 eval 破坏 JSC |
| vm_allocate + 原版重试循环 | ⚠️ 只能一次 race | 第二次 race 后 JSC 损坏 |
| 单次 650KB eval | ❌ 崩溃 | 大小限制 |

## 已验证可行

1. VFS race 机制本身可行（pwritev=-1, pread 读到非 marker 数据）
2. vm_allocate 可写，PurpleGfxMem 不可写
3. 分段 eval 25KB 是最佳大小
4. free_thread + cmp8_wait_for_change 工作正常

## 根本问题

iPhone 13 Pro 上 PurpleGfxMem 的 mach_make_memory_entry_64 挂住。
vm_allocate 方案只能做一次 VFS race（JSC 状态损坏）。

## 下一步方向

1. 在 iPhone 14 上测试（PurpleGfxMem 应该能工作）
2. 研究 13 Pro 上 mach_make_memory_entry_64 挂住的原因
3. 找到不破坏 JSC 的替代内存方案
4. 或：研究为什么 vm_allocate 方案第二次 race 会损坏 JSC
