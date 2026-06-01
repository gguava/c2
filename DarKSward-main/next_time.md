# 2026-06-01 进展记录

## 当前状态：stage1 eval 首次跑通，array bridge 在 6871 行的 mpd_read64(memcpy fcall) 永久挂死

## 今天新进展

### 重大突破：evaluateScript pe_stage1 成功 ✅
- **之前状态**：13:04 跑 CFStringCreateWithCString 直接 TIMEOUT 30s → 返回 0x1（NULL），整个 array bridge 跑不起来
- **现在状态**：13:06 跑 CFString 全成功 → isNaN objc_msgSend 成功 → evaluateScript pe_stage1 成功（ret=0xc5e4f9080 timed_out=false）
- **详细日志**：`test_records/20260601_130700_stage1_eval_first_success_hang_at_10777.md`

### 完整 array bridge 时间线（13:06 run）

| 时间 (ms) | sbx1_main.js 行号 | 操作 | 结果 |
|---|---|---|---|
| 10509-10554 | 6858 | mpd_objectForKeyedSubscript(ctx, "isNaN") | ✅ isNaN value=0xc5e4f90a0 |
| 10623-10629 | 6867 | mpd_evaluateScript(ctx, pe_stage_1_cfstring) | ✅ ret=0xc5e4f9080 |
| 10667-10702 | 6868 | mpd_objectForKeyedSubscript(ctx, "unboxed_arr") | ✅ unboxed_arr_value 取得 |
| 10708-10713 | 6869 | mpd_read64(unboxed_arr_value+0x8n) | ✅ unboxed_arr_addr 读出 |
| 10724-10769 | 6870 | mpd_objectForKeyedSubscript(ctx, "boxed_arr") | ✅ boxed_arr_value 取得 |
| **10777** | **6871** | **mpd_read64(boxed_arr_value+0x8n) memcpy** | **❌ 永久挂死** |
| 未到达 | 6872-6873 | mpd_read64(boxed_arr_addr+0x8n), mpd_write64 | — |
| 未到达 | 6874 | mpd_objectForKeyedSubscript(ctx, "rw_array") | — |
| 未到达 | 6875+ | 后续 array bridge | — |

**卡在 10777 memcpy ENTER 后**：5 秒后 `waiting 5000ms retval=0xcafedead`，**30s 后没有 TIMEOUT 出现**（设备已死）。

## 阻塞点根因分析

**10777 memcpy fcall 启动后 fcall thread 永久挂死。** 与之前 13:04 跑（CFString 直接 TIMEOUT）完全不同——13:04 是 CFStringCreateWithCString 失败，13:06 是 CFString 全成功但 fcall thread 在 evaluateScript 之后死亡。

### 假设：fcall thread 被 JSC 主线程 OS 调度抢占

- fcall thread 是普通 pthread，没有设优先级
- evaluateScript pe_stage1 触发的 JSC 内部 sweep / GC / 编译 / typed array 分配在主线程跑
- 第二次 mpd_objectForKeyedSubscript（boxed_arr）走完 5 步后，**JSC 内部任务变得繁重**
- fcall thread 在 poll cafedead slot 时被 JSC 主线程抢占时间片，永远不返回

### 间接证据
1. 10713 unboxed_arr+0x8n read 成功（10708-10713，5ms 完成）—— 此时 evaluateScript 刚跑完
2. 10733 boxed_arr CFString 成功（10724-10733，9ms）—— 还能跑
3. 10758-10769 boxed_arr objc_msgSend + read 成功（11ms）—— 还能跑
4. 10777 boxed_arr+0x8n memcpy 启动 → 30s+ 没完成 —— 突然死亡
5. **evaluateScript 之后能跑 3-4 个 fcall（每个 5-11ms），然后永久挂死**——典型 OS 调度抢占模式

### 与原版 DarkSword 对比

根据 `importand/The Proliferation of DarkSword_ iOS Exploit Chain Adopted by Multiple Threat Actors _ Google Cloud Blog.html`：
- **原版 fcall thread 用 pthread_attr_setschedpolicy(SCHED_RR) + 优先级 80+** 避免被其他线程抢占
- **原版 evaluateScript 完成后会调 fcall_init() 做 heartbeat** 确认 fcall thread 活着
- **原版 array bridge 不在 evaluateScript 立即后做**，中间会调 PAC signing oracle 等待

我们当前实现（original-code 分支 c68bc71）的 fcall thread 缺少这些机制。

## 方案合规自检

对照原版 DarkSword 架构（Google Cloud Blog）：
- ✓ 当前方案路径正确：JSC type confusion → R/W 原语 → PAC bypass → fcall → evaluateScript pe_stage1 → array bridge → 后续
- ✗ 当前实现 fcall thread 缺少 OS 调度优先级保护（原版有）
- ✗ 当前实现 evaluateScript 后没有 heartbeat（原版有）
- ✓ 路径方向与原版一致，只是实现细节缺失

**未偏离原版方向**，属于"原版必要机制未实现"的修复。

## 推荐方案：方案 A + 方案 C 组合

### 方案 A：fcall thread 提升优先级（最优先）

**修改位置**：`pe_main.js` 或 `sbx1_main.js` 中 fcall thread spawn 之后

```javascript
// 在 fcall thread 启动后立即提升优先级
let fcall_tid = mpd_fcall(PTHREAD_SELF);  // 当前 thread tid
mpd_fcall(PTHREAD_SETSCHEDPARAM, fcall_tid, SCHED_RR, 80);
```

或者用 `setpriority(PRIO_PROCESS, 0, -20)`:
```javascript
mpd_fcall(SETPRIORITY, 0n /*PRIO_PROCESS*/, 0n /*who=0 means current*/, (-20n & 0xff_ffn));
```

**风险**：fcall thread 在 MPD 沙箱里能否调优先级需要验证；如果权限不够，setpriority 会返回 -1

**与原版一致**：✓ 原版就是用 SCHED_RR + 高优先级

### 方案 C：evaluateScript 后做 fcall_init() 心跳

**修改位置**：`sbx1_main.js:6867`（evaluateScript pe_stage1 之后，array bridge 之前）

```javascript
let _es_ret = mpd_evaluateScript(ctx, pe_stage_1_cfstring);
// 原版做法：evaluateScript 完成后做 fcall_init() 让 fcall thread 重新进入活跃状态
// （原版 fcall_init 会签名 func_offsets 触发 fcall thread busy）
let _es_sel = mpd_sel_registerName(mpd_get_cstring("evaluateScript:"));
let _es_ret_dummy = mpd_evaluateScript(ctx, "1+1");  // 触发 fcall thread 再次执行 JS
```

或者简单的 `usleep` 100ms 让 fcall thread 重新获得时间片：
```javascript
mpd_fcall(USLEEP, 100000n);
```

**风险**：usleep 调用本身需要 fcall thread 响应，如果 fcall thread 已死，usleep 也卡

**与原版一致**：✓ 原版有 pacing

### 方案 D：fcall thread heartbeat + auto-restart

**修改位置**：`mpd_fcall_internal` 入口加心跳检测
```javascript
// 进入 mpd_fcall_internal 时先 poll 一次 surface 确认 fcall thread 活着
// 如果 fcall thread 超时未响应（>5s），重新 spawn
```

**风险**：重新 spawn fcall thread 也需要时间，期间所有 fcall 失败

**与原版一致**：✗ 原版不需要 heartbeat（优先级足够高）

## 下一步

### 步骤 1：实施方案 A（pthread 优先级）
1. 在 `pe_main.js` 或 `sbx1_main.js` 中找到 fcall thread spawn 代码
2. 添加 pthread_setschedparam 或 setpriority 调用
3. 重新打包 webpack，部署测试

### 步骤 2：观察
- 10777 memcpy 是否能完成
- 如果能完成，array bridge 应该能跑通
- 之后是 rw_array/control_array 等类似 5 步链

### 步骤 3：如果 A 失败上 C
- 在 evaluateScript pe_stage1 之后加 usleep 100ms 或 fcall_init()
- 重新测试

### 步骤 4：监控指标
- 10541 (isNaN objc_msgSend) 必须成功
- 10623 (evaluateScript pe_stage1) 必须成功
- 10698 (unboxed_arr objc_msgSend) 必须成功
- 10758 (boxed_arr objc_msgSend) 必须成功
- **10777 (boxed_arr+0x8n memcpy) 是当前失败点**
- 10777 通过后，下一个观察点是 10777 之后的 memcpy chain

## 详细日志

参见：`test_records/20260601_130700_stage1_eval_first_success_hang_at_10777.md`
