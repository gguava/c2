---
branch: fix/loader-segmented-eval
commit: 059334a
strategy: MO 映射到 pc_address 用 VM_FLAGS_FIXED|VM_FLAGS_OVERWRITE，试图通过 uread64 从 pc_address 读取 OOB 数据
result: 分段 eval 全部成功，但 uread64(pc_address+oob_offset) 卡死在 DG01，因为覆盖 pc_address 破坏了 uread64 的物理读取机制
---

## 日志分析

### 成功部分
- pe_main_modules_2.js 6 个分段 (0-5) 全部 eval 成功
- pe_main_modules_3.js 4 个分段 (0-3) 全部 eval 成功
- pe_main UTF-8 编码 193190 字节，写入 IOSurface @ 0x40000 成功
- CFString 创建成功 (0xca0948000)，长度 193190 匹配预期
- evaluateScript 被调用，pe_main 开始执行

### 阻塞点
- pe_main 执行后 marker 停在:
  - [0x3F08] = SCN0 (stage 9 扫描循环，s=0)
  - [0x3F10] = DG01 (uread64 之前)
  - [0x3F28] = MAP2 (mach_vm_map 成功)
  - [0x3F38] = TCLLOK (tcall lock OK)
  - [0x3F48] = 0xca1190100 (read target addr)
  - [0x3F50] = 0xca1190000 (pc_address)
- 128 秒内所有 marker 不变，确认卡在第 1452 行 uread64(pc_address + oob_offset)

### 根因
将 MO 映射到 pc_address (VM_FLAGS_FIXED|VM_FLAGS_OVERWRITE) 覆盖了 pc_object，
uread64 依赖 pc_object 在 pc_address 处的 staging buffer 进行物理读取，覆盖后 uread64 死锁

## 修复
回退到 VM_FLAGS_ANYWHERE 方式，MO 映射到独立地址 mo_read_addr，
uread64 可以正常工作（pc_object 保持不变），预期能读取但数据可能仍是 random_marker

## 下一步
需要重新构建并测试，观察 uread64 是否能读到 non-marker 数据
