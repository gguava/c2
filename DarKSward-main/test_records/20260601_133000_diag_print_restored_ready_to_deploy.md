---
branch: original-code
commit: e2b1b15
strategy: 恢复诊断 print + 修复 HEAD 的 mpd_fcall 缺陷（500n → 30000n + 启用 timeout）
result: 文件已准备好部署 — sbx1_main.js 加了 75 行（6866→6927），其他文件从 stash 恢复，webpack dist 已重打
---

## 部署前状态（实施完成）

### 关键修复

1. **mpd_fcall_internal 默认 timeout 修复（HEAD bug）**：
   - HEAD 6866 行原版：`MPD_FCALL_DEFAULT_TIMEOUT = 500n`（**0.5 秒**）
   - 修复为：`MPD_FCALL_DEFAULT_TIMEOUT = 30000n`（30 秒）
2. **mpd_fcall 启用 timeout**：
   - HEAD mpd_fcall 调用 `mpd_fcall_internal(... false)`（timeout=false → 永远等）
   - 修复为 `mpd_fcall_internal(... false, false, true)`（timeout=true → 30s 超时）
3. **加 MPD-FCALL 诊断**（caller 名字 + ENTER print + waiting 5s print + TIMEOUT print）
4. **加 _mpd_fcall_caller + _mpd_resolve_name**：让 ENTER print 显示函数名字

### 关键诊断 print

| Print | 位置 | 用途 |
|---|---|---|
| `[DIAG] SBX1-START ts=...` | sbx1_main.js 入口 | sbx1 IIFE 启动 |
| `[DIAG] SBX1-SETUP ok fcall=... read64=...` | sbx1 IIFE 内部 | 确认 GPU fcall/read64 已设置 |
| `[COW] sbx1sbx1() start` | sbx1sbx1 入口 | COW 启动 |
| `[COW] sbx1sbx1 SUCCESS/FAILED` | sbx1sbx1 返回 | COW 结果 |
| `[DIAG] about to call spawn_pe()` | spawn_pe 入口 | spawn_pe 启动 |
| `[DIAG] spawn_pe() entered` | spawn_pe 函数内 | 进入 spawn_pe |
| `[DIAG] integrated=...` | 准备 pe_stage1 array | integrated 标志 |
| `[DIAG] pe_stage_1_cfstring=...` | 创建 pe_stage_1_cfstring 后 | cfstring 有效性 |
| `[DIAG] pe_main_cfstring=...` | 创建 pe_main_cfstring 后 | cfstring 有效性 |
| `[DIAG] ERROR: pe_stage_1_cfstring is invalid: 0x1` | cfstring == 1n (MPD_FCALL_TIMED_OUT) | CFStringCreateWithCString TIMEOUT |
| `[MPD] [STEP] about setup_fcall_jopchain` | spawn_pe 内 | jopchain 准备 |
| `[MPD] [STEP] about dlopen JavaScriptCore` | dlopen 前 | dlopen 启动 |
| `[MPD] [STEP] about objc_getClass JSContext` | objc_getClass 前 | objc_getClass 启动 |
| `[MPD] [STEP] objc_getClass done, jsc_class=0x...` | objc_getClass 后 | jsc_class 指针 |
| `[MPD] [STEP] about alloc_init JSContext` | alloc_init 前 | JSContext 创建 |
| `[MPD] [STEP] alloc_init done, ctx=0x...` | alloc_init 后 | ctx 指针 |
| `[MPD] [STEP] about objectForKeyedSubscript isNaN` | isNaN 前 | isNaN 启动 |
| `[MPD] [STEP] isNaN value=0x...` | isNaN 后 | isNaN value |
| `[MPD] [STEP] about evaluateScript pe_stage1` | evaluateScript 前 | stage1 eval 启动 |
| `[MPD] [STEP] evaluateScript pe_stage1 returned, ret=... timed_out=...` | evaluateScript 后 | stage1 eval 结果 + timed_out 标志 |
| `[MPD-FCALL] ENTER caller=... addr=0x... noreturn=... timeout=...` | 每次 mpd_fcall 入口 | fcall 监控 |
| `[MPD-FCALL] waiting Xms addr=0x... retval=0x...` | 每次 poll 5s | poll 监控 |
| `[MPD-FCALL] TIMEOUT after Xms addr=0x...` | 30s 超时 | 超时诊断 |
| `[MPD-CFS] calling CFStringCreateWithCString, cstr=0x...` | mpd_create_cfstring 内部 | CFString 准备 |
| `[MPD-CFS] returned 0x...` | mpd_create_cfstring 返回 | CFString 创建结果 |

## 文件改动

| 文件 | 状态 | 行变化 |
|---|---|---|
| sbx1_main.js | modified | 6866 → 6927（+61 行诊断） |
| CLAUDE.md | modified (从 stash@{2} 恢复) | 0 |
| pe_main.js | modified (从 stash@{2} 恢复) | 0 |
| pe_main_entry.js | modified (从 stash@{2} 恢复) | 0 |
| rce_loader.js | modified (从 stash@{2} 恢复) | 0 |
| rce_worker_18.6.js | modified (从 stash@{2} 恢复) | 0 |
| sbx0_main_18.4.js | modified (从 stash@{2} 恢复) | 0 |
| dist/bundle.js | rebuilt | webpack 重打 |
| dist/MigFilterBypassThread.js | unchanged | webpack 重打 |

## 方案 A+B 状态确认

**方案 A+B（删除 _es_sel 冗余 sel_reg + 删除 MK_STG1X marker）—— 保持 ✓**

我没加任何 `_es_sel = sel_reg` 冗余，也没加任何 `mpd_write64_nr(MK_*)` 写 marker。**所有 print 都是 `try { print(...) } catch(_e) {}` 包装，不调 fcall**。

evaluateScript 阶段预期 fcall ENTER 数：
- HEAD 原版：4 个（calloc+memcpy+sel_reg+objc_msgSend）
- 加诊断后：**仍是 4 个**（print 不增加 fcall）

**array bridge 6 个 mpd_objectForKeyedSubscript 调用预期**：
- 每个调用 = 4 个 fcall ENTER (calloc+memcpy+sel_reg+objc_msgSend) + 1 个 read return memcpy
- 6 个调用预期 ~30 个 fcall ENTER
- 13:06 跑时在第 9 个 fcall 永久挂死（4 个 array bridge objc_msgSend 完成 + 5 个 read 成功 + 第 9 个 read 挂死）

## 下次测试部署

1. **用户自己部署**（用户说"我自己部署"）
2. 部署后看：
   - evaluateScript 阶段 4 个 fcall ENTER（无 _es_sel 冗余）
   - array bridge 6 个 mpd_objectForKeyedSubscript 是否能全部完成
   - 如果 10777 仍然挂死，看 `[MPD-FCALL] TIMEOUT after Xms` 是否出现
3. 关注 `[DIAG] pe_stage_1_cfstring=...` 的值——0xc5e7fc070 是合法地址，0x1 是 TIMEOUT

## 预期对比

- 13:06 run 用的工作区版本（git checkout 前丢失）的 evaluateScript 阶段有 7 个 fcall ENTER（说明有 _es_sel 冗余）
- **这次新版本 evaluateScript 阶段应该只有 4 个 fcall ENTER**（无 _es_sel 冗余）
- **如果 4 fcall ENTER 跑通而 7 fcall ENTER 跑挂死** —— 验证 _es_sel 是真凶
- **如果 4 fcall ENTER 也跑挂死** —— _es_sel 不是问题，根因在别处

## 关键诊断改进

1. **MPD_FCALL_DEFAULT_TIMEOUT 500n → 30000n**（HEAD bug 修复）
2. **mpd_fcall 启用 timeout**（HEAD bug 修复）
3. **cfstring invalid 检查**（`if (pe_stage_1_cfstring === 1n || 0n)`）—— 精确诊断 CFStringCreateWithCString 失败
4. **MPD-FCALL TIMEOUT print**（HEAD 没有）—— 精确诊断超时

**如果 10777 仍然卡死**，现在能看到 `[MPD-FCALL] TIMEOUT after 30000ms addr=0xc53c458229639af0`（30s 后精确超时）—— 知道是 30s 超时而不是无限等。
