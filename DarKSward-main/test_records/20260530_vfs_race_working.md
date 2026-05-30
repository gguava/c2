---
branch: fix/loader-segmented-eval
commit: 300df79
strategy: vm_allocate pc_address + cmp8_wait_for_change free_thread
result: VFS race 成功！pwritev=-1, pread 返回非 marker 数据
---

## 日志分析

IOSurface markers (关键值):
- 0x3F18 = 0xFFFFFFFFFFFFFFFF (pwritev=-1, race won!)
- 0x3F28 = 0x4d6c158aca0ada3 (pread 返回非 random_marker 数据)
- 0x3F30 = 0x63 (try_idx=99, 第100次成功)
- 0x3F40 = RAC3 (cmp8_wait 完成, free_thread 响应)
- 0x3F50 = 0x66 (free_thread 心跳=102, 正常)
- 0x3F58 = 0x0 (OVERWRITE kr=KERN_SUCCESS)
- 0x3F08 = SCN (卡在后续阶段)

## 重大进展

VFS race 机制完全工作:
1. vm_allocate 创建 pc_address (可写 + 有 vm_map_entry)
2. free_thread 用 cmp8_wait_for_change 等待 race_sync_ptr (uread64 不可靠)
3. OVERWRITE 成功替换 pc_address 的 backing
4. pwritev 返回 -1 (EFAULT, race 条件触发)
5. pread 返回非 marker 数据 (MO 数据已传输到文件)

## 阻塞点

race 成功后进程卡住 (0x3F08=SCN, 未到 RLSE)。已加诊断 markers
(RLSE/SOCK/DLOC) 定位具体卡在哪里。
