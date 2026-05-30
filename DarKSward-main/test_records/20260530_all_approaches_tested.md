---
branch: fix/loader-segmented-eval
commit: 14c649f
strategy: 测试所有组合
result: SEG-EVAL + PurpleGfxMem 是最佳组合，但 memset_pattern8 挂住
---

## 测试矩阵

| 模块加载 | pc_address | memset | 循环 | VFS race | PCB |
|---------|-----------|--------|------|----------|-----|
| SEG-EVAL | PurpleGfxMem | ❌ 挂住 | ✅ 8188次 | ✅ pwritev=-1 | ❌ |
| SEG-EVAL | vm_allocate | ✅ | ❌ 第2次挂 | pwritev=0 | ❌ |
| FULL-EVAL | PurpleGfxMem | ❌ PV102挂 | - | - | - |
| FULL-EVAL | vm_allocate | ✅ | ❌ 第2次挂 | pwritev=0 | ❌ |
| 单次650KB | - | - | - | - | 崩溃 |

## 结论

1. **SEG-EVAL + PurpleGfxMem 是最佳组合**：JSC 状态完整，循环正常
2. **PurpleGfxMem 在 13 Pro 上不可写**（可能因为分段 eval 或设备差异）
3. **vm_allocate 可写但破坏 JSC**（第二次 VFS race 后循环挂住）
4. **原版代码在 14 上能工作**（单次 evaluateScript，PurpleGfxMem 可写）

## 根本原因

iPhone 13 Pro + 分段 eval → PurpleGfxMem 页面不可写。
iPhone 14 + 单次 eval → PurpleGfxMem 页面可写。

## 可能的下一步

1. 找到 13 Pro 的 evaluateScript 大小限制（190KB-650KB 之间）
2. 缩小代码到限制以内，单次 eval + PurpleGfxMem
3. 或：用 PurpleGfxMem 方案但跳过 random_marker，改用其他方式检测 race
