---
branch: fix/loader-segmented-eval
commit: $(git rev-parse --short HEAD)
strategy: PurpleGfxMem + mach_vm_map + VFS race
result: 卡在 CPM06 → memset_pattern8 在 PurpleGfxMem 映射上挂住
---

## 日志分析

IOSurface markers:
- 0x3F08 = CPM06 (create_physically_contiguous_mapping 完成)
- 0x3F20 = 0x3937f8000 (pc_address 已创建)
- 0x3F80 = JSSK (free_thread OK)
- 0x3F38 = TCLOK (tcall OK)
- 三次轮询不变 → 挂住

## 根因

PurpleGfxMem 页面在 MPD 中不能通过用户态写入（memset_pattern8/fcall 触发不可解决的页错误）。
但 mach_vm_write（内核级写入）可以成功写入（之前已验证）。

## 修复

用 mach_vm_write 替代 memset_pattern8 初始化 pc_address：
1. malloc 临时 buffer → memset_pattern8 填充 random_marker
2. mach_vm_write(mach_task_self(), pc_address, init_buf, pc_size) 内核级写入
3. physical_oob_read_mo 中的 uwrite64(pc_address+offset) 也改为 mach_vm_write
