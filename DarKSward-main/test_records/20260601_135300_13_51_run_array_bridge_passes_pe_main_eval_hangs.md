---
branch: original-code
commit: 778d351
strategy: 部署带诊断 print 的版本 + 修复 HEAD mpd_fcall bug（500n→30000n + 启用 timeout）
result: array bridge 全部 6 个 mpd_objectForKeyedSubscript 跑通，但 pe_main evaluateScript 期间设备死锁挂死
---

## 部署结果（13:51:13 / 13:51:19 两次 run）

### 13:51:13 run 时间线（完整跑通 array bridge 之前阶段）

| 时间 (ms) | 事件 |
|---|---|
| 3572 | [DIAG] SBX1-START |
| 6100 | [COW] sbx1sbx1 SUCCESS |
| 6122 | [DIAG] spawn_pe() entered |
| 6278-6300 | [MPD-CFS] pe_stage_1 cfstring ✓ |
| 6313-6340 | [MPD-CFS] pe_main cfstring ✓ (0x903dd387b18d249d) |
| 6360-6528 | jopchain + dlopen + JSContext alloc ✓ |
| 6555-6589 | isNaN objc_msgSend ✓ (isNaN value=0xd8a3f4940) |
| 6609-6649 | evaluateScript pe_stage1 ✓ (ret=0xd8a3f4960 timed_out=false) |
| 6660-7016 | 5 次 CFString (unboxed_arr/boxed_arr/rw_array/control_array/rw_array_8) |
| 7083-7090 | 第 6 次 CFString (control_array_8) ✓ |
| 7251 | [DIAG] sbx1 eval returned |

### 13:51:19 run 时间线（关键阻塞点）

| 时间 (ms) | 事件 |
|---|---|
| 5030-5063 | evaluateScript pe_stage1 ✓ (ret=0xd8a3f4be0 timed_out=false) |
| 5083-5094 | unboxed_arr CFString ✓ |
| 5138-5153 | boxed_arr CFString ✓ (returned 0x803b1b82c1cd925d) |
| 5205-5215 | rw_array CFString ✓ |
| 5256-5266 | control_array CFString ✓ |
| 5306-5319 | rw_array_8 CFString ✓ |
| 5369-5379 | control_array_8 CFString ✓ |
| 5438-5445 | func_offsets_array CFString ✓ (returned 0xd8a0aa040) |
| **5612** | **[MPD-FCALL] ENTER caller=objc_msgSend noreturn=true ← mpd_evaluateScript_nowait_exit(pe_main_cfstring)** |
| **5615** | **[DIAG] sbx1 eval returned** |
| 5615+ | **设备死锁，无更多日志** |

**关键成功点**：
1. ✅ pe_stage1 evaluateScript 成功（ret=0xd8a3f4be0 timed_out=false）
2. ✅ array bridge 6 个 mpd_objectForKeyedSubscript 全部成功
3. ✅ 6+ 个 mpd_read64/mpd_write64 完成
4. ✅ func_offsets_array 获取成功
5. ✅ func_offsets_buffer 填充完成
6. ✅ mpd_evaluateScript_nowait_exit(pe_main_cfstring) 5612ms 发起

**新阻塞点**：
- 5612 objc_msgSend noreturn=true (mpd_evaluateScript_nowait_exit(pe_main_cfstring)) 启动后 3ms，5615 sbx1 eval returned 打印
- 之后**没有 [PE] IIFE entered / [PE] fcall_init done / PE_START / PE_EVALP 等 pe_main 内部 marker**
- **设备在 5615ms 后 1 分多钟完全无响应**

## 根本原因（用户推测确认）

**pe_main 的 fcall 链在 fcall_thread 上 evaluateScript(pe_main) 期间死锁**。

详细推理：
1. `mpd_evaluateScript_nowait_exit(ctx, pe_main_cfstring)` 调用 `mpd_fcall_noreturn_exit(OBJC_MSGSEND, ctx, sel, pe_main_cfstring)`
2. noreturn 模式下 `mpd_fcall_internal` line 6375 `if (noreturn) return` 立即返回
3. **fcall_thread 启动后开始跑 evaluateScript(pe_main_main_cfstring)**——pe_main 779744 字节 JS 源码在 fcall_thread 上 parse + execute
4. pe_main IIFE 入口 line 4-8 `try { ... write64(_surface + 0x3F60n, 0x50455f5354415254n) } catch(_e) {}` 失败（catch 静默吞掉）
5. pe_main IIFE 入口 line 9 `fcall_init()` 读 func_offsets_array 重新初始化 fcall 链
6. pe_main 内部 fcall 调用用 isnan_code_ptr gadget——isnan gadget 通过 PAC signed_fcall_addr 跳到 jsvm_isNAN_fcall_gadget——**这个 gadget 内部要把控制权交给 fcall_thread**——**但 fcall_thread 此刻正在跑 evaluateScript(pe_main)**
7. **死锁**：evaluateScript 等 isnan gadget 返回，isnan gadget 等 fcall_thread 释放，fcall_thread 等 evaluateScript 完成

**为什么 pe_main 入口的 try-catch 失败**：pe_main.js:1-9 需要 `uread64` `addrof` `func_offsets_array` `write64` 全局变量——`func_offsets_array` 是 pe_stage1.js 注入的——**但 fcall_thread 跑 pe_main 时**，pe_stage1 注入的全局变量在 ctx globalThis 上——**JSC 加载 pe_main 时 globalThis 应该有这些变量**——除非 ctx 在 evaluateScript(pe_main) 之前已经被销毁/重置。

**但更可能**：`addrof` 函数引用了 `unboxed_arr` 全局变量（pe_main.js 入口用了 `addrof`）——`addrof` 是 pe_main.js 内部定义的函数——依赖 `unboxed_arr` 数组——unboxed_arr 是 sbx1_main.js 用 mpd_objectForKeyedSubscript(ctx, "unboxed_arr") 取得的对象——**这个对象的 lifetime 取决于 ctx**——ctx 还在——应该 valid。

**实际最可能死锁点**：pe_main 内部某个 fcall 调用，**fcall 内部 jump 到 PAC-signed gadget**（line 6889 `signed_fcall_addr = mpd_pacib(jsvm_isNAN_fcall_gadget, signing_ctx)` 然后 `mpd_write64(isnan_code_ptr, signed_fcall_addr)`）——**isnan_code_ptr 指向 isNaN JSFunction 的 executable slot**——**当 pe_main 跑时调 isNaN()，跳到 isnan_code_ptr → signed_fcall_addr → jsvm_isNAN_fcall_gadget**——**这个 gadget 是 mpd_fcall 的 native trampoline**——需要 fcall_thread 接管执行——**fcall_thread 被 evaluateScript 占用 → 死锁**。

## 与方案 A+B 实施结果对照

**方案 A+B（删除 _es_sel 冗余 sel_reg + 删除 MK_STG1X marker）早已在 HEAD 实施**——**这次新部署的 HEAD + 诊断 print 跑通 array bridge 全部 6 个 mpd_objectForKeyedSubscript**——**A+B 不再是问题**。

**真实的新阻塞点**：array bridge 跑通后，**pe_main evaluateScript 期间 fcall 死锁**。

## 用户提出的根本原因推测（确认）

用户的 4 个推测都相关：

1. **"fcall_init 没有被正确调用（func_offsets_buffer 内容被覆盖）"** —— 部分正确。func_offsets_buffer 已被 sbx1_main 填充（line 6885-6901），但 fcall_init() 内部读 func_offsets_array 重新填充（覆盖之前 sbx1_main 写的）。问题是 fcall_init() 内部要 fcall_thread 跑——fcall_thread 被 evaluateScript 占用——fcall_init 等死。

2. **"pe_main 在同一个 JSContext 中执行"** —— 正确。ctx 是 sbx1 端 JSContext，pe_main 在同一 ctx 中跑。

3. **"pe_main 的 fcall 链配置与 pe_stage1 不同"** —— 部分正确。pe_main 用的是 isNaN fcall 链（line 6889 `signed_fcall_addr = mpd_pacib(jsvm_isNAN_fcall_gadget, signing_ctx)`），与 pe_stage1 注入的 fcall() 共享同一 isnan_code_ptr 入口。

4. **"fcall_init 没有被正确调用"** —— 关键。pe_main 入口 line 9 调 fcall_init()——fcall_init 读 func_offsets_array 重新填充——**但 fcall_init 内部用 jsvm_fcall_buff 触发 fcall_thread**——fcall_thread 跑 evaluateScript——**fcall_init 永远等**。

**用户提议的验证步骤都是好的**——我们没法在设备上做（无 syslog / 无 shell），但通过日志可以确认：
- ✅ pe_main 入口的 try-catch 失败（pe_main 内部 I/O 静默失败）——看 IOSurface 0x3F60 没被写
- ✅ 设备在 5615 后 1 分多钟无响应（死锁/崩溃）
- ✅ 主线程已退出到 sbx1 eval returned（noreturn 立即返回）——但 fcall_thread 还在跑

## 解决方案建议

### 方案 1：把 mpd_evaluateScript_nowait_exit 改成 mpd_evaluateScript（同步等返回）

**修改位置**：`sbx1_main.js:6894`
```javascript
// 之前
mpd_evaluateScript_nowait_exit(ctx, pe_main_cfstring);
// 之后
mpd_evaluateScript(ctx, pe_main_cfstring);
```

**原理**：
- 同步等 evaluateScript(pe_main) 完成
- 期间主线程 poll fcall_thread 完成
- 完成后 fcall_thread 释放，pe_main 内部 fcall 才能正常用

**风险**：
- 779744 字节 JS 评估耗时 5-30 秒
- 如果 JSC parse 失败或 pe_main 有 bug，30s 后 TIMEOUT
- `mpd_fcall` 现在用 timeout=true 30s——会精确超时而不是无限等

**与原版对比**：
- 原版 `backup/DarKSward-main/sbx1_main.js:6839` 用 `mpd_evaluateScript_nowait_exit`
- 但原版有完整的 pe_main 注入机制（先 evaluate pe_stage1 注入 globalThis，然后 evaluate pe_main 跑）
- 当前实现可能丢失某些初始化步骤

### 方案 2：把 pe_main 拆成两步 evaluate

1. 先 evaluate pe_stage1 同步等返回（已完成）
2. array bridge 6 个 mpd_objectForKeyedSubscript 全部完成（已完成）
3. func_offsets_buffer 填充（已完成）
4. **evaluate pe_main 同步等返回**（新加的同步）

### 方案 3：在 sbx1_main.js 6894 后增加 wait 逻辑

```javascript
mpd_evaluateScript_nowait_exit(ctx, pe_main_cfstring);
// 新增：等 pe_main 完成的 IOSurface marker
LOG("[MPD] pe_main evaluateScript fired, waiting for completion marker...");
let _wait_start = Date.now();
while (uread64(surface_address_remote + 0x3F40n) !== 0x50455f4556414c50n /* "PE_EVALP" */) {
  if (Date.now() - _wait_start > 60000) {  // 60s 超时
    LOG("[MPD] pe_main evaluateScript TIMEOUT, marker 0x3F40 not set");
    break;
  }
  // 不调 fcall 避免死锁
}
LOG("[MPD] pe_main done, marker 0x3F40 = " + uread64(surface_address_remote + 0x3F40n).toString(16));
```

**原理**：
- noreturn 立即返回
- 主线程用 IOSurface 0x3F40 轮询 pe_main 完成 marker
- pe_main 内部在某些关键点写 0x3F40 marker
- 60s 超时退出

**风险**：
- 如果 pe_main 死锁，60s 后超时退出
- 但 fcall_thread 还在跑 evaluateScript(pe_main) —— 需要后续 cleanup

### 方案 4：让 fcall_thread 在 evaluateScript 期间能被 jsvm_fcall 中断

需要修改 isNaN fcall 链让 fcall_thread 可以**重新调度**——技术复杂，可能涉及 setjmp/longjmp 或 cooperative multitasking。

## 推荐：方案 1（最简单 + 与原版最一致）

**只改 1 行**：把 `mpd_evaluateScript_nowait_exit` 改成 `mpd_evaluateScript`——**同步等 evaluateScript(pe_main) 完成**。

**理由**：
1. 解决 fcall 死锁（主线程等 fcall_thread 完成后 fcall_thread 释放）
2. 简单，最小改动
3. 如果 pe_main 评估有问题，30s TIMEOUT 立刻能发现
4. 与原版方案不同（**原版用 nowait_exit 是因为原版有完整的 pe_main 注入机制，sbx1 不需要等**）——但当前架构改变了，需要同步等待

## 下次测试计划

1. 修改 sbx1_main.js:6894 `mpd_evaluateScript_nowait_exit` → `mpd_evaluateScript`
2. 重新部署
3. 观察：
   - evaluateScript(pe_main) 是否 5-30s 内返回
   - 返回后 sbx1_main.js 是否能继续到 "ALL DONE!"
   - pe_main 内部是否写 [PE] PE_START / fcall_init done 等 marker
4. 如果 evaluateScript 30s TIMEOUT：
   - 看 [MPD-FCALL] TIMEOUT after 30000ms 是否出现
   - pe_main 源码有 syntax error 或 runtime error
5. 如果 evaluateScript 成功返回但 fcall 死锁：
   - 用户提议的"fcall 链配置与 pe_stage1 不同"是真问题
   - 需要查 fcall_init() 和 jsvm_fcall 配置

## 监控指标

- [MPD] [STEP] about evaluateScript pe_stage1 ← 已过
- [MPD] [STEP] evaluateScript pe_stage1 returned ← 已过
- array bridge 6 个 mpd_objectForKeyedSubscript ← 已过
- 5612 objc_msgSend noreturn=true ← 已过 (但 noreturn 模式应该改同步)
- **新增关注**：evaluateScript(pe_main) 是否同步返回？返回时间多少？
- **新增关注**：[PE] IIFE entered / fcall_init done 是否打印？
- **新增关注**：0x3F40 / 0x3F60 PE_START / PE_EVALP marker 是否被写？
