---
branch: fix/loader-segmented-eval
commit: 2a2b796 (modified: page recycling + BMAP/AMAP diagnostic)
strategy: 诊断物理页回收 — mach_vm_deallocate 后 MO 映射
result: 路线 A 确认不可行 — MO 持有引用阻止页面回收，释放后 MO 无效
---

## 日志分析

**Test 8（05:24:08）BMAP 诊断**：
- `[0x3F48]=BMAP+1` ✅ — 代码到达 mach_vm_map 之前
- `[0x3F28]=0` ❌ — MAP1 未写入
- `[0x3F48]` 仍为 BMAP+1（不是 AMAP）→ **mach_vm_map 崩溃/挂起**
- `[0x3F18]=DEAL+0` — mach_vm_deallocate 成功

**结论**：
1. `mach_vm_deallocate` 成功释放 search_mapping 虚拟映射
2. 但 MO 的物理页引用变得无效
3. `mach_vm_map(MO)` 尝试映射已释放的物理页 → 崩溃

**根本矛盾**：
- MO 持有引用 → 页面不被回收 → scan 读到 random_marker
- 释放页面（dealloc）→ MO 无效 → 无法映射读取
- **路线 A（Batch Staging/页面回收）不可行**

## 路线切换

切换到 VFS race 路线：
- 不依赖 MO 页面包含内核数据
- 使用 pwritev 触发内核页面分配 → 读取回收页中的旧内核数据
- 需要 tcall 线程配合时序

## fcall 预算（50 sockets）
- Init: ~164 fcall
- Spray 50 × 4: 200 fcall
- tcall 创建: ~16 fcall
- VFS race: ~580 / 2 ≈ 290 次迭代
