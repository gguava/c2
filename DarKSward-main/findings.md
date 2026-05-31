# Findings

## 确认的约束

### 1. fcall 累积死锁
- 阈值：~950 次 fcall 后永久挂起
- 无法修复，只能规避
- Init + spray 50 sockets ≈ 364 fcall，剩余 ~586

### 2. MO 页面不含内核数据
- `mach_make_memory_entry_64` 创建的 MO 持有物理页的内核引用
- `surface_mlock`（IOSurface）也阻止页面回收
- 即使 `mach_vm_deallocate` 释放虚拟映射，MO 仍持有引用
- **结论**：search_mapping 的物理页永远不会被内核回收用于 PCB

### 3. pwritev 在 MPD 中不可用
- `pwritev(write_fd, iov, 1, 0)` — 写 8 字节到文件开头也挂起
- 无论 offset 和 size 如何，pwritev 都会阻塞
- **影响**：VFS race 路线完全不可行（pwritev 是核心操作）

### 4. IOSurface 偏移 0x3F20 静默失败
- 写入被丢弃，其他偏移（0x3F10, 0x3F18, 0x3F48）正常
- 原因不明，但不影响功能（用其他偏移替代）

## 可行的操作（0 fcall）
- `uread64`/`uwrite64` — 读写任意地址（通过 typed array backing store）
- IOSurface marker 写入（除 0x3F20）

## 可行的操作（1 fcall each）
- `mach_vm_map` — 映射内存对象
- `mach_vm_allocate` — 分配虚拟内存
- `mach_make_memory_entry_64` — 创建内存对象
- `mach_port_deallocate` — 释放端口
- `malloc`/`calloc`/`free`
- `socket`/`close`/`fileport_makeport`/`getpid`/`syscall`
- `mmap` — 映射文件到内存
- `fopen`/`fwrite`/`fclose`/`fread`

## 不可用的操作
- `pwritev` — 在 MPD 中挂起
- `preadv`/`pread`/`pwrite` — 未测试，可能也有问题

## 核心问题

**如何在 ~586 fcall 预算内找到内核 PCB 数据？**

已排除的方案：
- ❌ 直接 MO 映射（MO 页面不含内核数据）
- ❌ 页面回收 + MO 重新映射（MO 持有引用阻止回收）
- ❌ VFS race（pwritev 不可用）
- ❌ tcall socket（每 socket 20 fcall，太贵）

可能的方向：
1. **利用 mmap + 文件读取**：mmap 文件 → fread 读文件 → 检查页面内容
2. **增大 spray 数量**：用更多 socket 填充内核堆，但受 fcall 预算限制
3. **寻找其他内核信息泄漏**：不通过物理扫描，而是利用其他机制
4. **利用已有的内核读写原语**：如果 pe_stage_1 已经有某种内核读取能力
