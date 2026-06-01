---
branch: original-code
commit: fa70b9d
strategy: 方案 1 — mpd_evaluateScript_nowait_exit → mpd_evaluateScript（同步等返回）
result: 实施完成，1 行修改 + 1 个 ret 诊断 print
---

## 实施内容

**修改位置**：`sbx1_main.js:6895`

**之前**：
```javascript
mpd_evaluateScript_nowait_exit(ctx, pe_main_cfstring);
LOG("[MPD] pe_main evaluateScript fired (nowait_exit), waiting for results...");
```

**之后**：
```javascript
let _pe_main_ret = mpd_evaluateScript(ctx, pe_main_cfstring);
LOG("[MPD] pe_main evaluateScript returned, ret=0x" + _pe_main_ret.toString(16) + " timed_out=" + (_pe_main_ret === MPD_FCALL_TIMED_OUT));
```

## 修复原理

**`mpd_evaluateScript` 是同步 mpd_fcall**（内部 4 个 fcall ENTER：calloc+memcpy+sel_reg+objc_msgSend），主线程 poll fcall_thread 完成。

之前用 `mpd_evaluateScript_nowait_exit`（noreturn 立即返回）导致：
- fcall_thread 启动后跑 evaluateScript(pe_main 779744 字节) 占用线程
- pe_main 内部 fcall_init() / 任何 fcall() 调用都需要 fcall_thread 接管
- fcall_thread 正在跑 evaluateScript → 死锁

同步等返回后：
- 主线程 poll fcall_thread 完成 evaluateScript(pe_main)
- evaluateScript 完成后 fcall_thread 释放
- pe_main 后续 fcall 可正常用 isNaN gadget

## 风险评估

- 779744 字节 JS 评估可能耗时 5-30 秒
- `mpd_fcall` 启用 timeout=true 30s（HEAD bug 已修复）
- 如果 pe_main 有 syntax error 或 runtime error，30s TIMEOUT 立即返回
- 主线程 poll 等 30s 是阻塞，但 rce_worker_18.6.js 端不会被影响

## 下次测试关注

1. **`[MPD] pe_main evaluateScript returned, ret=... timed_out=...`** 是否出现
2. evaluateScript 耗时多少（成功应该在 5-30s 内）
3. timed_out=false → pe_main 评估成功，sbx1_main.js 继续到 "ALL DONE!"
4. timed_out=true → pe_main 评估失败，需检查 pe_main.js 是否有 bug
5. 日志里是否出现 `[PE] IIFE entered` / `[PE] fcall_init done`（pe_main.js 入口的 print）
6. IOSurface 0x3F40 / 0x3F60 PE_START / PE_EVALP marker 是否被写

## 不变项

- 方案 A+B 状态保持 ✓（无 _es_sel 冗余、无 MK_STG1X 写 marker）
- 30s timeout 保持 ✓
- 诊断 print 保持 ✓（SBX1-START、COW、DIAG、MPD STEP、MPD-CFS、MPD-FCALL ENTER/waiting/TIMEOUT）
- 6 个 mpd_objectForKeyedSubscript array bridge 保持 ✓

## 备选方案（如方案 1 不够）

- 方案 2：把 pe_main 拆成两步 evaluate（先注入 ctx，再 array bridge，最后 evaluate）
- 方案 3：在 sbx1_main.js 6894 后增加轮询 IOSurface 0x3F40 marker
- 方案 4：让 fcall_thread 在 evaluateScript 期间能被 jsvm_fcall 中断（复杂）

## 部署状态

- sbx1_main.js 6927 → 6928 行（+1）
- dist/bundle.js unchanged（webpack 入口是 src/，sbx1_main.js 不在）
- 用户自行部署
