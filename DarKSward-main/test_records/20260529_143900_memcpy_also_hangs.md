---
branch: fix/loader-segmented-eval
commit: 059334a
strategy: segmented eval + fcall(memcpy) + read_target fix
result: read_target 修复确认有效，但 memcpy 也挂死 — MO 页面在 MPD 地址空间中不可直接读取
---

## 日志分析

14:39:44 pe_main poll 2000ms:
- [0x3F00]=PPPPPPPP — pe() 运行中
- [0x3F08]=SCN(0) — 扫描循环 iteration 0
- [0x3F10]=DG01 — **memcpy 之前 marker，说明代码已到达这里**
- [0x3F48]=0x1026d8100 — **read_target 正确！** = mo_read_addr(0x1026d8000) + oob_offset(0x100)
- [0x3F50]=0x1026d8000 — mo_read_addr
- [0x3F28]=MAP2 — mach_vm_map(VM_FLAGS_ANYWHERE) 成功
- [0x3F20]=50 — socket spray 50 个 socket

6 次 poll 全部相同标记，代码永久停在 DG01（memcpy 阶段）。

## 关键发现

memcpy(read_buffer, read_target=0x1026d8100, 8n) 通过 fcall 调用，也挂死。
结论：MO 页面通过 mach_vm_map(VM_FLAGS_ANYWHERE) 映射到 MPD 地址空间后，
既不能用 JSC uread64 读取，也不能用 native memcpy 读取。
fcall(memcpy) 的 JOP 线程在尝试访问 MO 页面时遇到不可解决的页错误，永久阻塞。

## 下一步

必须恢复 DarkSword 原始 VFS race 方案（pwritev + pread 通过文件描述符）。
需要调查 pwritev 在 MPD 中为何之前被标记为 "hang"。
