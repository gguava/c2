---
branch: fix/loader-segmented-eval
commit: f143386
strategy: VFS race 诊断 — spawn_overwrite_thread + pwritev + pread
result: pwritev 成功(返回 0xf00)，但紧接着的 pread 挂死
---

## 日志分析

Poll markers (稳定冻结):
- [0x3F00] = PPPPPPPP — pe() 运行中
- [0x3F08] = SCN(0) — 扫描循环
- [0x3F10] = VFS2 — pwritev + restore 完成
- [0x3F48] = 0xf00 — pwritev 返回值 (oob_size = 3840，成功)
- [0x3F28] = SP6 — tcall 线程创建成功
- [0x3F20] = 50 — socket spray 完成

代码卡在 VFS2 之后的 pread 调用。

## 关键发现

1. **pwritev 工作**: 返回 0xf00（完整写入）
2. **pread 挂死**: 在 pwritev 之后调用 pread 就挂死
3. **pread 单独测试工作**: 之前单独测试 pread 返回 8 字节

可能原因:
- fcall 的 JOP 链在多次调用后状态损坏
- 文件描述符在 pwritev 后处于异常状态
- 内核页面缓存锁导致 pread 阻塞

## 下一步

1. 检查 fcall 状态: 在 pread 前加 fcall health check
2. 测试 read() 替代 pread()
3. 或: 不用 fcall，用 tcall 做 pread
