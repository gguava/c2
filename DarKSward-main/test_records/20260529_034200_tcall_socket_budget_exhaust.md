---
branch: fix/loader-segmented-eval
commit: 2a2b796
strategy: tcall_socket 替代 fcall(SOCKET) + search_mapping 仍用 malloc
result: 卡在 PV104（test_sock 阶段），tcall_socket 每次消耗 ~20 fcall，budget 瞬间耗尽
---

## 日志分析

- `[0x3F08]=0x5056313034000000` = PV104 — search_mapping 完成后
- `[0x3F38]=0x54434c4c4f4b0000` = TCLOK — tcall 已初始化
- `[0x3F28]=0x4943380000000000` = IC8 — tcall_insert_call 诊断标记（已有）
- `[0x3F18]=0x0` — PVH3c 计数器未写入（search_mapping loop 用 malloc，共 16 次）
- `[0x3F20]=0x0` — test_sock 从未返回（spray_socket 在第一调用就死锁）
- 4 次 poll 完全不变，确认卡死

## 根因分析

tcall_socket 每次调用消耗 **~16 fcall**（非 socket 本身的开销）：
- mmap × 2（tcall_create_stack 控制栈 + 数据栈）= 2
- mprotect × 4（两个栈的 guard pages）= 4
- calloc × 2（attr + new_uint64_t）= 2
- pthread_attr_init/setstacksize/setstackaddr = 3
- pthread_create = 1
- pthread_detach = 1
- usleep = 1
- munmap（清理 data_stack）= 1
- free（清理 attr）= 1

加上 spray_socket 外层的 fileport_makeport + close + getpid + syscall = 4 fcall

**总计 ~20 fcall/次 spray_socket**

对比纯 fcall 方案：~4 fcall/次，500 sockets 可以跑到 SPREND（~2154 fcall）。

## 进展

- 确认 tcall_socket 方案不可行：开销是纯 fcall 的 5 倍
- 之前纯 fcall + deferred free_thread + max_sockets=500 可以到 SPREND
- 死锁阈值约 ~2000-2200 fcall（500 sockets 到 SPREND，但 js_thread_spawn 死锁）

## 下一步

- 回退 spray_socket 到纯 fcall（去掉 tcall_socket）
- max_sockets 降到 200：总计 ~950 fcall（150 初始化 + 4×200 spray + 4 test_sock），留足余量给 js_thread_spawn
- 重新 split 生成分片文件
- 测试能否完成 spray + js_thread_spawn 全流程
