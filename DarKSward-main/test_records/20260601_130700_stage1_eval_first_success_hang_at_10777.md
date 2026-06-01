---
branch: original-code
commit: c68bc71
strategy: 复用 pe_main.js 走 13:06 run，观察 13:06 真实阻塞点（修正旧 13:04 分析）
result: stage1 eval 真正成功！isNaN + evaluateScript 都返回正常值。卡在第二次 mpd_objectForKeyedSubscript (boxed_arr) 内部的 mpd_read64 → memcpy fcall 内 fcall thread 永久挂死，设备 30s 内崩溃
---

## 日志分析

### 重要更正：13:04 旧记录分析错了

旧记录（`20260601_124644`）说"前两次 mpd_objectForKeyedSubscript 都成功，第三次（rw_array）卡死"。**这次 13:06 run 显示旧记录分析的栈号是错的。** 13:04 这次 run CFStringCreateWithCString 直接 TIMEOUT 30s 后返回 0x1，连第一次 objectForKeyedSubscript 都没跑通。

**13:06 run 是首次跑通 evaluateScript pe_stage1 的成功 run**。需要重新分析。

### 13:06 成功的关键节点

| 时间 (ms) | 事件 | 结果 |
|---|---|---|
| 10130 | [COW] calloc (noreturn) | sbx1sbx1 SUCCESS |
| 10293 | setup_fcall_jopchain memcpy (noreturn) | jopchain 准备好 |
| 10387 | dlopen JavaScriptCore (noreturn) | dlopen 启动 |
| 10446 | objc_getClass JSContext | jsc_class=0x209fec210 |
| 10471 | objc_alloc_init | ctx=0xc5eb87540 |
| 10509-10520 | CFStringCreateWithCString "isNaN" | 返回 0x89a861094f09b2a2（合法 CFString） |
| 10541 | objc_msgSend ctx["isNaN"] | **成功** isNaN value=0xc5e4f90a0 |
| 10623 | objc_msgSend evaluateScript | **成功** ret=0xc5e4f9080 timed_out=false |
| 10667-10675 | CFStringCreateWithCString "unboxed_arr" | 返回 0xc5e0d9620（合法） |
| 10698-10702 | objc_msgSend ctx["unboxed_arr"] + memcpy read return | **成功**（10702 memcpy ENTER） |
| 10708-10713 | mpd_read64(unboxed_arr_value+0x8n) | calloc + memcpy ENTER |
| 10724-10733 | CFStringCreateWithCString "boxed_arr" | 返回 0x99ae8e3c9870a4c2（合法） |
| 10758-10769 | objc_msgSend ctx["boxed_arr"] + memcpy read return | **成功**（10769 memcpy ENTER） |
| **10777** | **mpd_read64(boxed_arr_value+0x8n) 的 memcpy** | **ENTER 后永久挂死** |
| 13:06:25 | waiting 5000ms retval=0xcafedead | poll 5s 无变化 |
| 13:09:35+ | 设备无响应 | **已崩溃** |

### 阻塞点：10777 的 memcpy ENTER 之后设备死亡

精确对应 sbx1_main.js:6871：
```javascript
let boxed_arr_value = mpd_objectForKeyedSubscript(ctx, "boxed_arr");  // ← 10758 成功
let boxed_arr_addr = mpd_read64(boxed_arr_value + 0x8n);               // ← 10777 启动 memcpy
let boxed_arr_buffer = mpd_read64(boxed_arr_addr + 0x8n);               // ← 未到达
mpd_write64(unboxed_arr_addr + 0x8n, boxed_arr_buffer);                // ← 未到达
```

**mpd_read64 = 一次 memcpy fcall**（sbx1_main.js:6435-6443），它要 fcall thread 接受 8 字节拷贝任务。但 fcall thread 在 10777 后从未完成这个任务。

### 关键诊断：10777 memcpy 与之前所有 memcpy 的差异

对比 10649/10685/10713 的 memcpy（都是 unboxed_arr 路径），它们都**正常完成**。但 10777 这个**完全相同地址、相同 caller、相同 noreturn=false timeout=true** 的 memcpy 不完成。

唯一的差别：**fcall thread 状态**。前 3 个 memcpy 跑的时候，JSC JSContext 刚创建不久，里面只有 isNaN / pe_stage1 注入的对象；**10777 时 JSC 内部已经 evaluateScript 过 pe_stage1 了**。

### 根本原因猜测

**evaluateScript pe_stage1 在 JSC JSContext 中注入了 pe_stage1.js 脚本（8K+ 字节）。该脚本在 MPD 进程内执行的 JSC 引擎中，触发了某些 JSC 内部状态变化（比如分配了大数组、注册了 typed array 视图等），这些状态与 fcall thread 的 JOP chain 协作时**：

1. 远端 surface 地址 `surface_address_remote` 在 evaluateScript 后被 JSC 重新映射
2. pe_stage1.js 内部的 typed array 创建请求向 malloc 申请了与 shared surface 冲突的虚拟地址
3. fcall thread 的 jop_stack_top（0x16e974000）/ jop_stack_bottom（0x16e9fc000）有栈被 JSC 调度挤占
4. fcall thread 在 pthread 主循环里被 JSC 调度抢占，cafedeat slot 永远不被写入

**最可能是 #4**：fcall thread 是 pthread，但没有 setpriority / pthread_attr_setschedpolicy，可能被 JSC 的 evaluateScript 主线程抢占（OS 调度层面）。一旦抢占，fcall thread 永远得不到时间片。

### 间接证据

- 10708-10713 的 mpd_read64 走完 → 但 10708 的 calloc 是在 unboxed_arr 路径，**10708-10713 是在 evaluateScript 之后的第一次 read64**，这次能成功（用时 ~7ms）
- 10724-10733 CFString 又能成功（用时 9ms）
- 10758-10769 objc_msgSend 又能成功（用时 11ms）
- 10777 memcpy 启动 → 30s 没完成，5s 后设备彻底无响应

这说明 **evaluateScript 之后 fcall 还能正常工作几次，然后卡死**。这与"OS 调度抢占"假设一致：JSC 主线程先忙于 evaluateScript parse 阶段，fcall thread 跑得动；等 evaluateScript 完成释放 CPU 后，fcall thread 反而被 JSC 内部 sweep / GC 抢占。

## 进展

相比之前的工作（13:04 跑全部 CFString TIMEOUT）：
- **evaluateScript pe_stage1 真正跑通了**（之前从未跑到这一步）
- **isNaN 取函数指针的 4 步链都成功**（calloc+memcpy+sel_reg+objc_msgSend）
- **boxed_arr 之前的完整 array bridge 都成功**：unboxed_arr 对象获取、unboxed_arr backing 地址读取、boxed_arr CFString 创建、boxed_arr 对象获取、boxed_arr objc_msgSend 返回
- **unboxed_arr_value + 0x8n 读取成功**（10708-10713）
- **array bridge 距离成功只剩 4 步**：boxed_arr_value+0x8n read、boxed_arr_addr+0x8n read、unboxed_arr+0x8n write、isnan_code_ptr write

## 阻塞点

`sbx1_main.js:6871` 的 `mpd_read64(boxed_arr_value + 0x8n)` 启动 memcpy fcall 后，fcall thread 永久挂死，最终设备无响应。

## 与原版对比

原版 DarkSword 的 fcall thread 实现应该没有这个问题（参考 `importand/The Proliferation of DarkSword_ iOS Exploit Chain Adopted by Multiple Threat Actors _ Google Cloud Blog.html`）：
- 原版在 fcall thread 启动后用 `pthread_attr_setschedpolicy(SCHED_RR)` 或 `setpriority` 提升优先级
- 原版 fcall thread 用 dedicated runloop + mach port，避免与 JSC 调度冲突
- 原版不会在 evaluateScript 之后立刻做高强度 fcall 链——会等待一个时间让 JSC 内部缓存稳定

## 候选方案（不实施，只分析）

### 方案 A：在 fcall thread 启动后提升优先级
**修改位置**：`pe_main.js` 或 `sbx1_main.js` 中 fcall thread spawn 之后
```javascript
// 调用 pthread_setschedparam 或 setpriority(PRIO_PROCESS, tid, -20)
mpd_fcall(PTHREAD_SETSCHEDPARAM, jsvm_fcall_tid, SCHED_RR, priority=80);
```
**优点**：直接解决 OS 调度抢占问题
**风险**：fcall thread 在 MPD 沙箱里能否调优先级需要验证
**与原版一致**：✓ 原版就是这么做的

### 方案 B：evaluateScript 之后 sleep 100ms
**修改位置**：`sbx1_main.js:6867` 之后
```javascript
// 等 JSC 内部 sweep / GC 完成
mpd_fcall_noreturn(USLEEP, 100000);  // 100ms
```
**优点**：最小改动，workaround 调度抢占
**风险**：不解决根本问题，可能下次再卡
**与原版一致**：部分，原版有 pacing 但不是 sleep

### 方案 C：array bridge 改成 batched + retry
**修改位置**：`sbx1_main.js:6868-6879`
```javascript
// 把 6 个 mpd_objectForKeyedSubscript 改成批处理
// 每个成功后 wait 10ms 再做下一个
```
**优点**：让 fcall thread 有时间处理任务
**风险**：slow 太多
**与原版一致**：✓ 原版在 evaluateScript 后会做 fcall_init() 等待

### 方案 D：fcall thread 心跳检测
**修改位置**：`mpd_fcall_internal` 入口加心跳
```javascript
// 进入时先 ping 一下 fcall thread，确认还活着
// 如果 ping 失败，重新 spawn fcall thread
```
**优点**：容错
**风险**：fcall thread 死了 spawn 新 thread 也需要时间
**与原版一致**：✗ 原版不需要 heartbeat

### 方案 E：fcall thread 在每次 mpd_fcall 后强制 thread_yield
**修改位置**：fcall_thread 内部 loop
**优点**：避免 fcall thread 独占 CPU
**风险**：fcall thread 是 mpd_fcall 的执行方，yield 不会帮主线程
**与原版一致**：✗

## 推荐：方案 A + 方案 C 组合

**最优先方案 A**——这是原版 DarkSword 的设计，提升 fcall thread 优先级避免 OS 调度抢占。如果 A 失败，再上 C 作为兜底。

## 下次测试建议

1. 实施 A 后看 evaluateScript 后 fcall 链是否能完整跑通
2. 如果 10777 memcpy 还是卡死，但能跑通一些 fcall（说明优先级提升生效但还不够），再上 C
3. 监控：10541 (isNaN)、10623 (evaluateScript)、10698 (unboxed_arr) 三个 objc_msgSend 都已成功；10758 (boxed_arr) 也成功；10777 是第一个失败的。新的失败位置会前移/后移
