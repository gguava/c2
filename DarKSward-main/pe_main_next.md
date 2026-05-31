# pe_main 竞态线程静默死亡 - 排查与修复方向

## 现象

- `0x3F18` marker 稳定卡在 `RCE5+99` 或 `RCE8+99`（try_idx=0x63=99）
- 日志中**没有** `mach_vm_map failed` 输出
- 竞态线程在第 99 次迭代后不再写 `race_sync_ptr=0`，主线程永远卡在 `cmp8_wait_for_change`

## 排查方向

### 方向1: pe_main 主 VM 的 GC 杀死了竞态线程

竞态线程在自己的 JSContext 中运行，开头有 `disable_gc()` + `disarm_gc()`，
但这只影响线程自己 VM 的 GC。pe_main 主线程的 JSC VM 的 GC 仍然能：
- 遍历 thread group → `tryCopyOtherThreadStacks`
- 调用 `thread_get_state`（iOS ≥18.4 被 autobox 拦截 → 崩溃）

**验证方法**: 在 pe_main 中（spawn 竞态线程之前）也调用 `disable_gc()` + `disarm_gc()`
**修复**: pe_main 在 `js_thread_spawn` 前后禁用 GC

### 方向2: mach_vm_map 内核异常导致线程静默崩溃

99 次 `mach_vm_map(VM_FLAGS_FIXED | VM_FLAGS_OVERWRITE)` 可能累积内核资源问题，
内核直接杀线程不返回用户态，所以没有 LOG 输出。

**验证方法**: 减少竞态循环次数，比如 `highiest_success_idx` 初始值从 0 改为 0 但加总次数限制
**修复**:
- 在每次 mach_vm_map 前先 `mach_vm_deallocate` 旧映射
- 或者加诊断：在竞态线程的 mach_vm_map 前后写 marker 到共享内存

## 关键代码位置

- 竞态线程代码: `pe_main.js:685` (Uint8Array 嵌入)
- 竞态线程循环: 解码后末尾 `free_thread()` 函数
- 主线程 race 循环: `pe_main.js:759-793` (`physical_oob_read_mo`)
- `cmp8_wait_for_change` 空桩: `sbx1_main.js:54-62`
- `disable_gc/disarm_gc` 定义: 嵌入代码末尾（竞态线程自己的 VM）
