# Task Plan: pe_main Stage 9 — Physical Memory Scanning

## Context

pe_main Stage 9 物理内存扫描一直无法突破。经过 8 轮测试，确认：
1. **直接 MO 映射方案不可行**：MO 持有物理页引用 → 内核不回收 → scan 读到 random_marker
2. **页面回收方案不可行**：释放物理页后 MO 无效，mach_vm_map 崩溃
3. **fcall 累积死锁**（~950 上限）严重限制可用操作数

## 根因

iOS 18 的 Mach VM 机制中，`mach_make_memory_entry_64` 创建的 MO 持有物理页的内核引用。即使释放虚拟映射（mach_vm_deallocate），MO 仍阻止物理页被内核回收。因此 search_mapping 的物理页永远包含用户空间数据（random_marker），不会被内核用于 PCB 结构。

## 各版本回顾

| 版本 | 策略 | 结果 |
|------|------|------|
| V1-V3 | VFS race / tcall_socket / 纯 fcall spray | fcall 预算耗尽 |
| V4-V5 | 直接 MO 映射 (VM_FLAGS_ANYWHERE/FIXED) | 机制工作但页面无内核数据 |
| V6-V8 | 诊断 + 页面回收 | MO 崩溃，确认路线 A 不可行 |

## 开发路线

### 路线 C：VFS race（推荐下一步）

**原理**：
- pwritev 写文件 → 内核从空闲池分配页面 → 页面可能含旧内核数据（未归零的回收页）
- tcall 线程在 pwritev 期间映射 MO → race 读取回收页中的内核数据
- 关键前提：iOS 18.6.1 内核不归零回收页（需实测验证）

**fcall 预算**：
- Init: ~164 fcall
- Spray 50 sockets × 4: 200 fcall
- 搜索空间: 4MB (1 chunk, 1 mach_vm_map = 1 fcall)
- tcall 线程创建: ~16 fcall/次
- 剩余: ~586 - 17 = ~569 fcall
- VFS race 迭代: ~569 / 17 ≈ 33 次
- 每次扫描 1 页 (4KB)
- 总扫描: 33 × 4KB = 132KB

**预期命中率**：
- 50 sockets → ~4 页含 PCB（假设每页 16 个 PCB 结构）
- 4MB 搜索空间 = 1024 页
- 每页命中概率: 4/1024 ≈ 0.4%
- 33 次迭代期望命中: 33 × 0.004 ≈ 0.13 次
- **命中率很低，但值得一试**

**决策点**：
- 如果 VFS race 在 iOS 18.6.1 上读到非 marker 数据 → 内核不归零回收页，继续优化
- 如果 33 次迭代全读到 marker → iOS 18 归零回收页，或命中率太低 → 切换路线 D

**实施步骤**：
1. 恢复 `physical_oob_read_mo` 的 VFS race 机制（tcall + pwritev race）
2. 搜索空间缩小到 4MB
3. Spray 50 sockets
4. 用 VFS race 逐页扫描 4MB 空间
5. 检查每页是否包含非 marker 数据

### 路线 D：其他方法（如果 VFS race 失败）

1. **增大 spray 数量**：200+ sockets 但需要减少其他 fcall 消耗
2. **不同的内存读取原语**：如 vm_remap、mach_vm_remap_new_user_pages
3. **内核地址泄漏**：通过其他机制获取内核堆地址，直接定位 PCB
4. **完全不同的 exploit 路径**：不通过物理扫描找 PCB

## 关键文件

- `pe_main.js.bak` — 主编辑文件（8850 行）
- `pe_stage_1.js` — uread64/uwrite64/fcall/tcall 定义
- `split_pe_main.js` — 分片生成器
- `test_records/` — 所有测试记录

## 验证方法

1. 修改代码 → `node split_pe_main.js`
2. 刷新手机 → 观察 `/tmp/worker_log.txt`
3. 关键 marker：0x3F08 (阶段), 0x3F48 (进度), 0x3F10 (读取结果)
4. 成功标志：读到非 random_marker 的数据 → "RDOK" + 实际值
