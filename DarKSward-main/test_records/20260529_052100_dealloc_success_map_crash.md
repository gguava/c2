---
branch: fix/loader-segmented-eval
commit: 2a2b796 (modified: BMAP/AMAP diagnostic + dealloc before spray)
strategy: 诊断物理页回收 — mach_vm_deallocate 后 mach_vm_map 崩溃
result: DEAL 成功(0) → SCN 写入 → mach_vm_map 崩溃（0x3F28=0，MAP1 从未写入）
---

## 日志分析

**Poll（05:21:27）**：
- `[0x3F08]=SCN` ✅ — scan loop 到达
- `[0x3F10]=0x0` — BMAP 未写入（代码在 SCN 和 BMAP 之间崩溃）
- `[0x3F18]=DEAL+0` ✅ — mach_vm_deallocate 返回 KERN_SUCCESS
- `[0x3F20]=0x32` (=50) — spray 写入的 socket 数量
- `[0x3F28]=0x0` ❌ — MAP1/MAP2 从未写入
- `[0x3F38]=TCLOK` — tcall 初始化完成

**关键发现**：`mach_vm_deallocate` 成功返回，但代码在写入 BMAP 标记之前就崩溃了。

**崩溃位置**：在 `mach_vm_deallocate` 返回后、`uwrite64(BMAP)` 之前。
两者之间只有 `uwrite64(0x3F08, SCN)` — 这个写入成功了。

所以崩溃发生在 `uwrite64(SCN)` 和 `uwrite64(BMAP)` 之间，即：
```javascript
uwrite64(_marker_surface + 0x3F08n, SCN);  // 成功
uwrite64(_marker_surface + 0x3F10n, BMAP); // 未执行 → 崩溃
```

**可能原因**：0x3F10 之前的诊断写入（DEAL）成功了，但这次 0x3F10 写入失败。
可能是 IOSurface 0x3F10 偏移也有类似 0x3F20 的静默问题？或者进程在 SCN 和 BMAP 之间被杀？

## 下一步

添加 BMAP/AMAP 诊断标记到 0x3F48（已知可用的偏移）。
