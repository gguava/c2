---
branch: fix/loader-segmented-eval
commit: 059334a
strategy: 最小改动 - 只注释 remove/fcntl
result: 页面正常（不崩溃），但挂死在 uread64(read_target) — 与 git 原版行为一致
---

## 日志分析

- `[0x3F10]=DG01` — 代码到达 uread64(read_target) 并挂死
- `[0x3F48]=0x10516c100` — read_target = mo_read_addr + oob_offset（正确）
- `[0x3F50]=0x10516c000` — mo_read_addr
- `[0x3F20]=50` — socket spray 50 个

## 结论

注释掉 remove/fcntl 不影响 MO 读取。git 原版代码挂死在 `uread64(read_target)`。
必须改 `physical_oob_read_mo` 和 pe_v1 诊断扫描的 MO 读取方式。

22:46 测试已证明 VFS race 方案可行（DG04 出现 + pread 读到数据），但之后编辑破坏了代码。

## 下一步

恢复到 22:46 验证过的代码版本（VFS race 方案），只做必要改动：
1. physical_oob_read_mo 改用 spawn_overwrite_thread + pwritev + restore + pread
2. pe_v1 诊断扫描改用同样方案
3. physical_oob_write_mo 改用 spawn_overwrite_thread + preadv + restore
