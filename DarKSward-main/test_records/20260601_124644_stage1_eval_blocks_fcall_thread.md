---
branch: original-code
commit: c68bc71
strategy: 全面诊断 mpd_fcall 链 — 定位 evaluateScript pe_stage1 之后的卡死点
result: stage1 eval 触发后，array bridge (unboxed/boxed/rw_array) 的 mpd_objectForKeyedSubscript 链中第二次 mpd_objc_msgSend 永久挂死
---

## 日志分析

### 成功的关键节点

| 时间 (ms) | 事件 | 备注 |
|---|---|---|
| 16654 | STEP: about setup_fcall_jopchain | jopchain 准备 |
| 16741 | STEP: about dlopen JavaScriptCore | dlopen 成功 |
| 16793 | STEP: objc_getClass done, jsc_class=0x1f3f9c210 | |
| 16825 | STEP: alloc_init done, ctx=0x480125b60 | NSThread 成功 |
| 16885 | STEP: isNaN value=0x48035c940 | objectForKeyedSubscript 第一次成功 |
| 16941 | STEP: evaluateScript pe_stage1 fired (noreturn) | 注入 stage1 到新 ctx |

### 卡死点

**关键：最后一个成功的 fcall ENTER 是 17087ms（caller=memcpy，noreturn=false timeout=true，对应 `mpd_write64(unboxed_arr_addr + 0x8n, boxed_arr_buffer)`，即 sbx1_main.js:6873）。**

之后 30 秒内**没有任何 fcall ENTER**（直到 47108ms TIMEOUT 触发）。这意味着下一次 `mpd_objectForKeyedSubscript(ctx, "rw_array")` 进入后内部调用链全部阻塞。

### 阻塞的调用链

`sbx1_main.js:6868-6879` 的 array bridge 代码：
```javascript
// 6868 成功：
let unboxed_arr_value = mpd_objectForKeyedSubscript(ctx, "unboxed_arr");
let unboxed_arr_addr = mpd_read64(unboxed_arr_value + 0x8n);
// 6870 成功：
let boxed_arr_value = mpd_objectForKeyedSubscript(ctx, "boxed_arr");
let boxed_arr_addr = mpd_read64(boxed_arr_value + 0x8n);
let boxed_arr_buffer = mpd_read64(boxed_arr_addr + 0x8n);
// 6873 成功：
mpd_write64(unboxed_arr_addr + 0x8n, boxed_arr_buffer);
// 6874 ← 这里挂死：
let rw_array_addr = mpd_read64(mpd_objectForKeyedSubscript(ctx, "rw_array") + 0x8n);
```

`mpd_objectForKeyedSubscript` 内部（sbx1_main.js:6766）：
```javascript
let cfstr = mpd_create_cfstring(key);          // CFStringCreateWithCString fcall
let selector = mpd_sel_registerName(mpd_get_cstring("objectForKeyedSubscript:"));
return mpd_objc_msgSend(obj, selector, cfstr); // ← 最可能挂在这里
```

### 哪个 fcall 挂了？

- **calloc（0x5c7a6401998a4be8）→ memcpy 配对**：从未单独超时
- **CFStringCreateWithCString（0xc95fa48189218f08）**：前两次（用于 unboxed_arr、boxed_arr）都成功返回
- **sel_registerName（0xa33cf901867a2b98）**：从未超时
- **objc_msgSend（0x3003bd0186775c00）**：前两次成功，但这是唯一一个 noreturn 模式可能用错的地方

**但是 TIMEOUT 显示的地址是 `0x2c116602135e9af0`（memcpy），不是 objc_msgSend 地址 `0x3003bd0186775c00`。** 这有几种可能：

1. `mpd_objectForKeyedSubscript` 的第一次 `mpd_create_cfstring` → 内部 `mpd_memwrite` 触发的 memcpy
2. `mpd_fcall` 内部 `mpd_read64`（用 memcpy）做返回地址轮询
3. `mpd_fcall_internal` 写返回 slot 也用 memcpy → 它就是 poll 的代码

回看 `mpd_fcall_internal` (sbx1_main.js:6366)：
```javascript
let mpd_fcall_retval_ptr = final_fcall_buf_local + 0x28n;
uwrite64(mpd_fcall_retval_ptr, 0xcafedeadn);  // 写 cafedead
// 6865 mpd_fcall_noreturn → 走 noreturn 分支
// 6868-6879 都是 mpd_fcall（带 timeout 的）
while (uread64(mpd_fcall_retval_ptr) == 0xcafedeadn) {
  ...
}
```

**这个 `while` 循环内部的 `uread64` 会被翻译成对 shared surface 的 memcpy 读！** 所以 TIMEOUT 显示 `caller=memcpy addr=0x2c116602135e9af0` **就是 `mpd_fcall_internal` 内的轮询 memcpy**。

也就是说 **某次 mpd_fcall 没有完成**，fcall_thread 还在跑，cafedeat slot 一直不变，30s 超时后 retry。

### 哪个 mpd_fcall 没完成？

逻辑推理：
- 前两次 mpd_objectForKeyedSubscript（unboxed_arr、boxed_arr）都成功
- 这两次都涉及完整的 4 步链：calloc → memcpy → sel_registerName → objc_msgSend → memcpy(read)
- 第三次（rw_array）卡死

可能的失败点：
1. **`mpd_create_cfstring("rw_array")` 的 CFStringCreateWithCString fcall 没返回**
2. **objc_msgSend 之后 selector 缓存冲突** — `mpd_objectForKeyedSubscript` 每次都 `mpd_sel_registerName(mpd_get_cstring("objectForKeyedSubscript:"))`，fcall 内部可能复用 selector 缓存出错
3. **fcall thread 死锁/资源耗尽**

### TIMEOUT 后的 retry 行为

```
[47108ms] TIMEOUT after 30001ms addr=0x2c116602135e9af0  ← 第一次 mpd_fcall 内部 poll 失败
[47128ms] ENTER caller=memcpy addr=0x2c116602135e9af0 noreturn=false timeout=true  ← retry
[52149ms] waiting 5000ms
...
[77162ms] TIMEOUT after 30013ms  ← 第二次 mpd_fcall poll 失败
[77166ms] ENTER caller=calloc addr=0x5c7a6401998a4be8  ← 这次进入 calloc
[102171ms] waiting 25000ms  ← 第三次 calloc poll 失败
```

**retry 链：memcpy poll 失败 → retry memcpy → 又失败 → 进入 calloc → 也失败**。这说明：
- **fcall thread 已经死了/被卡住**（不可能是单次 fcall 内部 poll 问题，否则 retry 后应该成功）
- 整个 fcall 通道瘫痪

### 最可能的根本原因

**`mpd_fcall_noreturn(OBJC_MSGSEND, ctx, _es_sel, pe_stage_1_cfstring)` (sbx1_main.js:6865) — evaluateScript pe_stage1 是 noreturn，调用后该函数在 fcall thread 上执行 JS 直到 JSContext 被销毁**。

**问题：noreturn 的 objc_msgSend 实际上没有真的"消失"在另一个线程。它会阻塞 fcall thread 直到 evaluateScript 完成**。但是因为是 noreturn，调用方不再轮询 cafedead slot，fcall thread 此时被 stage1 JS 占用。

stage1 JS 执行完毕，evaluateScript 内部最终调用返回。但 **fcall thread 此时已经没法从 noreturn 中恢复**（因为 noreturn 模式下 control flow 不返回主 poll 循环）— 或者是 stage1 内部注册了 PAC signing 操作（`mpd_fcall_noreturn` 实际上是 `mpd_fcall_internal` 第三个参数 `noreturn=true`，看 sbx1_main.js:6411-6417：norethen 走 `mpd_fcall_noreturn` → `mpd_fcall_internal(..., noreturn=true, do_exit=false)`，**没有 timeout**）。

**stage1 JS 中可能调用了 fcall_init() 触发了 stage1 → stage2 转换**，但 stage2 永远不会被触发（因为 stage1 的脚本太长或 JSC 在 MPD 中解析 pe_stage1 失败但异常被吞）。

### 阻塞的 fcall 后续

看 `mpd_fcall_internal` 实现（6380-6405）：
```javascript
let mpd_fcall_retval_ptr = final_fcall_buf_local + 0x28n;
uwrite64(mpd_fcall_retval_ptr, 0xcafedeadn);  // 写 cafedead
// noreturn=true 路径：
mpd_fcall_thread.execute(...);  // 启动 fcall 线程
if (!noreturn) {
  // poll 循环...
}
return 0n; // noreturn 立即返回
```

**所以 noreturn 立即返回，不等结果**。这是 6865 行（`mpd_fcall_noreturn`）— 立即返回 0n 给调用方，**调用方**继续执行 6866 `STEP evaluateScript pe_stage1 fired`。

但是 **`mpd_fcall_thread` 此时正在执行 evaluateScript，该 thread 在 evaluateScript 完成前不能被复用**！下一行 6867 `mpd_write64_nr` 也是用 fcall thread 写 shared surface — 这会冲突！

但是 6867 写完没问题，6868 `mpd_objectForKeyedSubscript("unboxed_arr")` 也成功，这说明 fcall thread 在 6865 evaluateScript 完成后恢复了，stage1 评估完了。

**那么真正卡死的是 stage1 评估完成后，对象返回但 fcall thread 重新进入 poll 时出问题了**。

### 反复 retry 失败 = fcall thread 死了

retry 链：
1. memcpy TIMEOUT → retry memcpy
2. memcpy TIMEOUT → retry calloc
3. calloc TIMEOUT → retry memcpy

**整个 fcall_thread 不能响应任何请求**。这极有可能是 fcall_thread 在最后一次成功的 fcall（17087ms 的 memcpy）后，因为某种状态被破坏，再也无法执行任何函数。

## 阻塞点

**`mpd_objectForKeyedSubscript(ctx, "rw_array")` 的 fcall 链在第三次调用时永久阻塞；fcall thread 资源被 stage1 evaluateScript 污染后无法恢复；后续 mpd_fcall 全部失败，最终所有调用都进 30s timeout 死循环。**

## 进展

相比之前的工作：
- **stage1 评估已经触发**（之前卡在 `mpd_setup_fcall_jopchain` 或更早，现在 jopchain + dlopen + alloc_init + isNaN + evaluateScript 全部成功）
- **array bridge 的第一次和第二次 mpd_objectForKeyedSubscript 都成功**（unboxed_arr、boxed_arr）— array 类型注册逻辑工作
- **boxed_arr_buffer 已经成功替换 unboxed_arr 的 backing**（mpd_write64(0x8n) 成功）
- **卡在第三次 mpd_objectForKeyedSubscript（rw_array）** — 之后所有 mpd_fcall 都失败

## 待解问题

1. **fcall thread 为什么在 stage1 evaluateScript 后出问题？**
   - 可能：stage1 内部向 fcall thread 写入了共享 surface 但没清理
   - 可能：stage1 评估时 JSC VM 内部缓存了 unboxed_arr/boxed_arr 的 butterfly，污染 fcall thread 状态

2. **`mpd_objectForKeyedSubscript` 第一次和第二次为什么能成功，第三次失败？**
   - 第一次创建 `unboxed_arr` — 走的是类型转换
   - 第二次创建 `boxed_arr` — 走的是同一路径
   - 第三次创建 `rw_array` — 类型是 BigUint64Array（line 6807 中是 `new BigUint64Array(0x1000)`）
   - **关键差异：rw_array 是 BigUint64Array 类型**，可能触发了不同的 JSC 内部路径，导致 stage1 评估时分配的 typed array butterfly 干扰

3. **是否需要先用 evaluateScript 完成 pe_stage1 + pe_main 的注入，然后才做 array bridge？**
   - 当前代码在 evaluateScript pe_stage1 后立即做 array bridge — 但 stage1 可能还没把所有内置对象（`rw_array` 等）注册到 global 上
   - **如果 pe_stage1 脚本本身要注册这些对象，stage1 eval 必须先于 array bridge 完成**

## 后续方案（不立即实施）

- **方案 A**：把 evaluateScript pe_stage1 改为 noreturn=false（等待 stage1 完成）再进行 array bridge
- **方案 B**：把 pe_stage1 和 pe_main 合并到一次 evaluateScript（已分段 eval 方案）
- **方案 C**：fcall thread 健康检查 — 在每次 mpd_fcall 前轮询 surface 验证 fcall thread 还活着
- **方案 D**：每次 mpd_fcall 后强制 sleep 1ms 让 fcall thread 切换 — 但这违反设计
- **方案 E**：让 stage1 eval 后强制调用 fcall_init() 来"ping"一下 fcall thread
