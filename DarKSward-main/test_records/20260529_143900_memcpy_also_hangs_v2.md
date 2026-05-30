---
branch: fix/loader-segmented-eval  
commit: 059333a
strategy: segmented eval + Phase 1-3 memcpy rewrite  
result: memcpy 也挂死，MO 页面在 MPD 中完全不可读 — 需要回到 DarkSword VFS race
---

## 日志分析 (14:39:44)

**关键标记**:
- `[0x3F48]=0x1026d8100` — read_target 修复生效 (之前是 0x0) ✅
- `[0x3F10]=DG01` — 代码到达 memcpy 阶段 ✅
- DG01a 永远不到 — `memcpy(read_buffer, read_target, 8)` 通过 fcall 也挂死 ❌

**结论**: MO 页面通过 `mach_vm_map(VM_FLAGS_ANYWHERE)` 映射后:
- `uread64(type confusion)` → 挂死
- `fcall(memcpy, MO_addr, calloc_buf, 8)` → 挂死

MO 页面在 MPD 地址空间中完全不可直接读取。

## 根因

MO (memory object) 的物理页在 socket spray 后被内核回收，变为 kernel-owned 页。
在 A15/A12+ 设备上，PPL (Page Protection Layer) 阻止用户态直接读取这些页。
任何从用户态通过虚拟地址访问 MO 页的操作都会触发不可解决的页错误。

DarkSword 原始方案正确: 必须通过 VFS 层 (pwritev/pread) 来读取 MO 数据。
VFS 层有自己的页缓存路径，能绕过 PPL 限制。

## 下一步方案

必须恢复 VFS race + 调试 pwritev 挂死问题:
1. **恢复 VFS race 代码**: spawn_overwrite_thread + pwritev + pread
2. **调试 pwritev**: 之前 fcall(pwritev) 即使写有效数据也挂死
3. **尝试 tcall 替代 fcall**: tcall 创建新 pthread，避免 fcall 累积状态
