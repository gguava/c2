# pe_main 待解决问题

> 最后更新: 2026-05-22 03:28
> 设备: iPhone14,3 (A15) / iOS 18.6.1 / XNU 24.6
> 当前状态: SCN0 + OOBF，pwritev race 从未成功

## 问题 1: pwritev race 从未成功 (核心阻塞)

**现象**: physical_oob_read_mo 中 pwritev 始终返回 4 (期望 -1)，free thread 的 mach_vm_map 从未在 pwritev 执行期间抢到窗口。所有 500 次尝试全部失败。

**根因**: create_physically_contiguous_mapping 改用 malloc() 替代 vm_allocate()，
malloc 页面是 resident 的，pwritev 不会触发 page fault，无法为 free thread 创造竞态窗口。
vm_allocate 能工作是因为其页面在首次访问时才建立映射，pwritev 读取时发生 page fault，
内核在处理 fault 期间释放了锁，free thread 得以介入。

**已尝试的方案**:
- madvise(MADV_DONTNEED) + usleep(5n) — 无效，pwritev 仍然返回 4
- 500 次迭代 + 部分写入检测 — 未触发
- pe_v1 超时退出 — 未触发（卡在 physical_oob_read_mo 内部）

**可能方向**:
- 找到一种方式让 malloc 页面在 pwritev 之前被 deactivate（比 madvise 更强力）
- 换回 vm_allocate 但解决其可访问性问题
- 重新设计 race 机制，不使用 page fault 作为 yield 点
- 检查 F_NOCACHE (fcntl 48) 是否让 race 从根本机制上失效

## 问题 2: func_offsets 超时 (新问题)

**现象**: pe_main 初始化阶段，两个 mpd_fcall 调用各超时 15 秒（共 30 秒）。
最终 `[0x3F00]=0x0 [0x3F08]=0x0`，func_resolve 返回失败。

**影响**: 每次 exploit 尝试白白浪费 30 秒，但不阻塞后续流程（pe() 仍然执行）。

**待排查**:
- 哪些 func_resolve 调用在超时？
- 是 pe_main.js 新增的 madvise/mprotect resolve 导致的吗？
- 还是之前就存在但没被注意到？

## 问题 3: pe_v1 超时未触发

**现象**: pe_v1 添加了 180s 超时检查（写 TIME 到 0x3F18），但日志中从未出现 TIME 标记。
pe() 在 ~180s 后返回，走的是自然结束路径而非超时 break。

**可能原因**: 超时检查在 seeking 循环的 while 条件中，但代码可能卡在
physical_oob_read_mo 内部的 500 次循环中，seeking 循环本身没有机会检查超时。

**改进方向**: 把超时检查也放进 physical_oob_read_mo 内部循环中。

## 问题 4: pe() 返回后 sbx1 无法识别 SCN0

**现象**: pe() 返回后 sbx1 日志显示 `unknown 0x53434e0000000000`，
说明 sbx1 的 marker 解码 switch 没有处理 SCN0 case。

**影响**: 不阻塞功能，但丢失了状态诊断信息。如果 race 成功会走到其他 marker 分支。

## 已排除的问题

- ~~madvise 导致系统卡死~~ — 新运行中未出现，180s 后正常返回
- ~~新代码未加载~~ — 服务器已重启，确认新代码生效
- ~~free thread 未运行~~ — FT03 标记确认 free thread 在运行
- ~~pc_address 不可写~~ — IPW 标记确认 writable test 通过
- ~~SPLIT-CHUNK 机制~~ — 5 个 chunk 全部加载成功
