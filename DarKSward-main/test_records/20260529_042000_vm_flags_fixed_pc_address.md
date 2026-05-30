---
branch: fix/loader-segmented-eval
commit: 2a2b796 (modified: VM_FLAGS_FIXED at pc_address)
strategy: 直接 MO 映射 → 改用 VM_FLAGS_FIXED 在 pc_address 上（替代 VM_FLAGS_ANYWHERE + mapped_base）
result: 待测试 — MAP2 后 scan loop 冻结问题的修复
---

## 日志分析

**第 3 次测试结果**（quick-check 优化后）：
- `[0x3F28]=MAP2` — 4MB chunk 映射成功
- `[0x3F20]=0x0` — 循环体从未执行（seeking_offset 未写入）
- `[0x3F18]=0x0` — 从未进入 physical_oob_read_mo
- 完全冻结，poll 100+ 秒无变化

## 根因分析

`VM_FLAGS_ANYWHERE` + `uread64(mapped_base + ...)` 导致崩溃：

1. `new_bigint()` 创建 BigInt(0x3333)
2. `mach_vm_map(VM_FLAGS_ANYWHERE)` 写入映射地址到 BigInt 的内部 payload
3. `uread64(mapped_base + offset)` 读取映射地址 → **SIGBUS 崩溃**

`mapped_base` 通过 JSC BigInt payload 间接寻址。`VM_FLAGS_ANYWHERE` 返回的地址可能：
- 超出 typed array backing store 有效范围
- 映射页面实际不可从用户空间读取

## 修复方案

改用 `VM_FLAGS_FIXED | VM_FLAGS_OVERWRITE` 在 `pc_address` 上：
- `pc_address` 是已知可访问的地址（memset_pattern8 成功使用过）
- `mach_vm_map(FIXED|OVERWRITE)` 将 MO 直接映射到 pc_address
- `uread64(pc_address + offset)` 从已知有效地址读取
- 扫描后恢复 pc_address 到原始 PC 映射

pe_v1 和 pe_v2 两个扫描循环都已修改。

## 下一步

刷新手机测试，观察：
1. MAP2 后 0x3F20 是否推进（seeking_offset 递增）
2. 是否出现 CORR/FOUND marker
3. 是否出现 MAPF（映射失败）
