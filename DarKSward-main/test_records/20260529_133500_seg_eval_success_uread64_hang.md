---
branch: fix/loader-segmented-eval
commit: 059334a
strategy: segmented eval (split pe_main 为 5 个文件，evaluateScript 分别执行)
result: 分段 eval 成功！pe_main.js 开始执行，但扫描循环中 uread64(read_target) 在 MPD 进程内挂死
---

## 日志分析

### 分段 eval — 全部成功
所有文件通过 evaluateScript 分段加载，无超时无崩溃：
- pe_main.js: 193153 chars → 193136 chars (IIFE stripped)，正常执行
- pe_main_modules_1.js: 178664 chars → 3 segments (136KB/30KB/11KB)，全部 done
- pe_main_modules_2.js: 175288 chars → 6 segments (36KB×2/28KB/32KB/28KB/12KB)，全部 done
- pe_main_modules_3.js: 122123 chars → 4 segments (49KB/32KB/28KB/11KB)，全部 done

### pe_main 执行流程
1. `pe()` 开始 → [0x3F00] = 0x5050505050505050 "PPPPPPPP"
2. 非 A18 设备 → pe_init() → pe_v1()
3. socket spray → 50 个 socket (0x3F20 = 0x32)
4. 扫描循环 s=0: mach_make_memory_entry_64 → surface_mlock → mach_vm_map(MAP2)
5. [0x3F08] = SCN(0) [0x3F10] = DG01 [0x3F28] = MAP2
6. **uread64(read_target=0x102c40100) 挂死**，[0x3F10] 停在 DG01 不到 DG02

### Poll marker（3 次完全一致）
- 0x3F00 = 0x5050505050505050 (PPPPPPPP)
- 0x3F08 = 0x53434e0000000000 (SCN, s=0)
- 0x3F10 = 0x4447303100000000 (DG01)
- 0x3F28 = 0x4d41503200000000 (MAP2)
- 0x3F48 = 0x102c40100 (read_target = mo_read_addr + 0x100)
- 0x3F50 = 0x102c40000 (mo_read_addr, VM_FLAGS_ANYWHERE 映射结果)

## 进展

- **分段 eval 完全成功！** 这是大突破，298KB pe_main 不再超时
- pe_main.js 开始完整执行，通过了 init、socket spray、进入物理内存扫描循环

## 阻塞点

uread64() 在 MPD 进程中读取 mach_vm_map 映射的 MO 地址时挂死。
可能原因：
1. MO 页面在 MPD 进程地址空间中不可直接读取（JSC 类型混淆原语对特定映射类型失效）
2. mach_vm_map 返回的地址虽然在 MPD 空间内，但 uread64 内部尝试解引用时触发不可处理的页错误
3. 需要改用 fcall(memcpy) 替代直接 uread64，将数据从 MO 映射复制到 calloc 分配的缓冲区再读取
