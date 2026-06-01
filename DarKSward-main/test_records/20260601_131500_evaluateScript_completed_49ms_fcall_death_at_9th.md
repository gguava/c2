---
branch: original-code
commit: c68bc71
strategy: 对 13:06 run evaluateScript 期间做精确分析 + 验证 fcall_thread 在 evaluateScript 之前/之后的健康度
result: evaluateScript 真的完成了（49ms timed_out=false ret=0xc5e4f9080），不是 evaluateScript 挂死。但 fcall_thread 在 evaluateScript 之后能跑 3-4 个 fcall 然后永久挂死
---

## 用户反馈的关键纠正

**用户指出**："日志中完全没有 evaluateScript pe_stage1 returned 的输出"

**实际日志有** `[10629ms] [MPD] [STEP] evaluateScript pe_stage1 returned, ret=0xc5e4f9080 timed_out=false`——evaluateScript 真的 49ms 内跑完并返回（不是挂死）。

但用户其他观察完全有效：fcall_thread 在 evaluateScript 之后挂死——这是真实问题。

## evaluateScript 精确时序（13:06 run）

| 时间 (ms) | fcall | 说明 |
|---|---|---|
| 10580 | STEP about evaluateScript | 主线程启动 |
| 10590 | calloc ENTER | mpd_evaluateScript 内部 mpd_get_cstring("evaluateScript:") 的 calloc |
| 10596 | memcpy ENTER | 写 cstring 到临时 buffer |
| 10600 | sel_registerName ENTER | **6863 额外的 sel_reg**（冗余，mpd_evaluateScript 内部还会再 sel_reg 一次） |
| 10606 | calloc ENTER | mpd_evaluateScript 内部 mpd_get_cstring 又一次 calloc |
| 10610 | memcpy ENTER | 第二次 memcpy 写 cstring |
| 10618 | sel_registerName ENTER | mpd_evaluateScript 内部真正的 sel_reg |
| 10623 | objc_msgSend ENTER | **真正的 evaluateScript**（pe_stage1 解析+执行） |
| **10629** | **returned ret=0xc5e4f9080 timed_out=false** | **fcall_thread 完成 evaluateScript，49ms** |

**evaluateScript 实际只用了 43ms (10586→10629)**——这对于 5531 字节的 pe_stage1 评估**异常快**。JSC 评估 5531 字节 JS 文本至少需要 parse + compile + execute，43ms 太短。

**可能解释**：
1. pe_stage1 在 evaluate 时**没有真正执行**（JSC 异常吞掉，ret 是错误值）
2. pe_stage1 执行了但**部分失败**（某些 typed array 分配失败）

## fcall_thread 在 evaluateScript 之后的衰退过程

evaluateScript 之后的 fcall 链：

| 时间 (ms) | 操作 | 结果 | 间隔 |
|---|---|---|---|
| 10629 | returned | 主线程 print | — |
| 10636 | memcpy (noreturn) | MK_STG1X 写 marker | 7ms |
| 10643-10649 | unboxed_arr cfstring 准备 | calloc+memcpy 成功 | 7-6ms |
| 10653-10675 | unboxed_arr cfstring 创建 | CFString 0xc5e0d9620 | 18ms (CFStringCreateWithCString 本身) |
| 10680-10702 | unboxed_arr objc_msgSend 5 步链 | **成功** | 各步 5-13ms |
| 10708-10713 | mpd_read64(unboxed_arr+0x8n) | **成功** | calloc+memcpy 6+5ms |
| 10720-10733 | boxed_arr cfstring | CFString 0x99ae8e3c9870a4c2 | 11+9ms |
| 10737-10769 | boxed_arr objc_msgSend 5 步链 | **成功** | 各步 5-13ms |
| 10769 | memcpy read return | **成功** | — |
| **10777** | **memcpy ENTER (read64 boxed_arr+0x8n)** | **永久挂死** | — |

**前 8 个 fcall 全部成功，10777 第 9 个 fcall 永久挂死。**

## 三个关键观察

### 观察 1：evaluateScript 49ms 内做了什么

evaluateScript 在 fcall_thread 上跑 objc_msgSend，**期间 fcall_thread 占据了 pthread CPU 时间**。JSC 内部在 49ms 内需要：
- 解析 5531 字节 JS 文本（parse）
- 编译成 bytecode（JIT 或者 interpreter）
- 执行顶层语句：定义 unboxed_arr/boxed_arr/func_offsets_array/control_array/rw_array/control_array_8/rw_array_8（**8 个 typed array + 1 个普通数组 + 1 个 Uint8Array 0x4000 字节**）
- 注册 mem 对象的 addrof/fakeobj/read64/write64 方法
- 注册 fcall/pacia/pacib/paciza/pacizb 工具

**这些操作期间**：
- JSC 内部 GC 可能被触发（大量 typed array 分配）
- JSC 内部 typed array 的 backing store 在 MPD 进程虚拟内存中分配
- 某些 JSC 内部 heap 分配可能与 fcall_thread 用的 shared surface 区域冲突

**如果 GC 触发了且移动了 fcall_thread 使用的内存**——fcall_thread 状态就被破坏。

### 观察 2：10777 失败 vs 之前 8 个成功

**10777 与 10713/10769 是完全相同的 fcall 类型**（memcpy ENTER with noreturn=false timeout=true）。**唯一区别：evaluateScript 之后的第 8/9 个 fcall**。

**这说明 fcall_thread 状态在 evaluateScript 后是"接近正常"但"逐步恶化"**——前几个 fcall 还能跑，第 8/9 个 fcall 永久失败。

**类比 OS 调度抢占**：JSC 主线程 + fcall_thread 都在同一 pthread 池里。evaluateScript 期间 fcall_thread 跑 JSC 任务。**evaluateScript 完成后 JSC 主线程接管了 CPU**（因为 evaluateScript 内部可能在 JSC 主线程有 callback？或者 typed array 分配触发了 GC？）。**之后每次 mpd_fcall 启动都会 uwrite64 nativefcall_buf_local PC 指针，但 fcall_thread 被 JSC 主线程长期占住，得不到执行时间片**。

**前 8 个 fcall 之所以能成功**，是因为 JSC 主线程 evaluateScript 完成后还有"惯性"（可能 GC sweep 还在跑但竞争激烈，fcall_thread 偶尔抢到时间片）。**第 9 个 fcall 时 JSC 主线程完全掌控，fcall_thread 永远抢不到**。

### 观察 3：设备崩溃（无 TIMEOUT 出现）

13:06:25 之后 5 秒日志有 `waiting 5000ms retval=0xcafedead`，**30 秒后本应有 TIMEOUT 没出现**。这说明**设备本身已经崩溃或挂起**——fcall_thread 永久挂死，JS 引擎在 MPD 沙箱里无法继续执行，最终 watchdog kill 或者 panic。

## 与原版对比

**原版 sbx1_main.js line 6784**：
```javascript
mpd_evaluateScript(ctx, pe_stage_1_cfstring);  // 极简，无 print 无 ret
```

**当前 sbx1_main.js line 6863-6867**：
```javascript
let _es_sel = mpd_sel_registerName(mpd_get_cstring("evaluateScript:"));  // 额外 sel_reg
let _es_ret = mpd_evaluateScript(ctx, pe_stage_1_cfstring);
print('[MPD] [STEP] evaluateScript pe_stage1 returned, ret=0x' + _es_ret.toString(16) + ...);
mpd_write64_nr(surface_address_remote + 0x3F40n, 0x4d4b5f5354473158n);  // MK_STG1X marker
```

**原版 vs 当前 evaluateScript 阶段 fcall 数**：
- 原版 mpd_evaluateScript 内部 4 个 fcall (calloc+memcpy+sel_reg+objc_msgSend)
- 当前 mpd_evaluateScript 内部 4 个 + 6863 额外 3 个 (calloc+memcpy+sel_reg) = **7 个**

**每次 mpd_fcall 都会无条件 uwrite64 nativefcall_buf_local PC 指针**。**额外的 3 个 fcall 多 3 次 PC 指针切换**——这本身可能加剧 fcall_thread 状态破坏。

## 候选方案（不实施）

### 方案 A：去掉 6863 行冗余 sel_reg

```javascript
// 之前
let _es_sel = mpd_sel_registerName(mpd_get_cstring("evaluateScript:"));  // 删除
let _es_ret = mpd_evaluateScript(ctx, pe_stage_1_cfstring);
// 之后
let _es_ret = mpd_evaluateScript(ctx, pe_stage_1_cfstring);
```

**收益**：减少 3 个 mpd_fcall（calloc+memcpy+sel_reg），减少 evaluateScript 期间 3 次 PC 指针切换
**风险**：低，sel_reg 在 mpd_evaluateScript 内部还会做
**与原版一致**：✓ 原版就是这样

### 方案 B：去掉 evaluateScript 后的 MK_STG1X 写 marker

```javascript
mpd_write64_nr(surface_address_remote + 0x3F40n, 0x4d4b5f5354473158n);  // 删除
```

**收益**：减少 1 个 mpd_fcall_noreturn，避免在 fcall_thread 状态可能不稳定的时刻触发 fcall_thread
**风险**：低，只是诊断 marker
**与原版一致**：✓ 原版没有

### 方案 C：evaluateScript 之前做 fcall 健康检查

```javascript
// evaluateScript 之前
let _health = mpd_read64(surface_address + 0x100n);  // 简单 read 测试
mpd_evaluateScript(ctx, pe_stage_1_cfstring);
let _health2 = mpd_read64(surface_address + 0x100n);  // 再做一次
if (_health !== _health2) {
  // fcall_thread 状态异常
  throw new Error("fcall_thread unhealthy after evaluateScript");
}
```

**收益**：明确判定 fcall_thread 是否在 evaluateScript 后健康
**风险**：增加 fcall 次数
**与原版一致**：✗ 但能帮助诊断

### 方案 D：在 evaluateScript 之后用 mpd_evaluateScript_nowait 而非 mpd_evaluateScript

**原版 evaluateScript 是 `mpd_evaluateScript`（同步等返回）**。fcall_thread 跑 evaluateScript 期间 fcall_thread 是 busy 的，**同步等返回让主线程空等**，主线程空等期间 OS 调度可能将 fcall_thread 抢占走。**改用 `mpd_evaluateScript_nowait`**（noreturn）让主线程不等 fcall_thread，**主动出让 CPU**——但这违反原版设计。

### 方案 E：fcall_thread 优先级提升

与之前分析一致：`pthread_setschedpolicy(SCHED_RR, 80)` 或 `setpriority(-20)`。

## 推荐

**最优先：方案 A**——删除 6863 行的冗余 sel_reg。这与原版完全一致，能减少 3 次 fcall 切换。

**次优先：方案 B**——删除 evaluateScript 后的 MK_STG1X 写 marker。这与原版完全一致。

**两个改动综合：减少 4 个 mpd_fcall（calloc+memcpy+sel_reg+noreturn_memcpy）**——这能让 evaluateScript 阶段减少 4 次 fcall_thread PC 切换。如果根因是 fcall_thread 状态在 evaluateScript 期间被破坏，减少切换次数能延长 fcall_thread 的稳定窗口。

**A+B 不够则上 E**——如果减少切换后仍然在 10777 挂死，再加 fcall_thread 优先级。

## 下次测试

1. 删除 6863 行的 `let _es_sel = mpd_sel_registerName(mpd_get_cstring("evaluateScript:"));`
2. 删除 6867 行的 `mpd_write64_nr(surface_address_remote + 0x3F40n, 0x4d4b5f5354473158n);`
3. 重新打包部署
4. 观察 10777 memcpy 是否能完成
5. 如果 10777 完成后 array bridge 跑通，说明 fcall_thread 切换次数是关键
6. 如果 10777 仍然挂死，**新的失败点会前移或后移**，根据新失败点决定方案 E

## 监控指标

修复后关注：
- evaluateScript 阶段 fcall ENTER 数（应该从 7 个降到 4 个）
- 10777 memcpy（read64 boxed_arr+0x8n）是否完成
- 后续 array bridge 6 个 mpd_objectForKeyedSubscript 是否都能成功
- func_offsets_array 注入（6885 行）是否成功
- pe_main evaluateScript 是否能跑（6900+ 行）
