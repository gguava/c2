---
branch: original-code
commit: 3dd3383
strategy: 实施方案 A+B：删除 6863 冗余 sel_reg + 删除 6867 MK_STG1X marker
result: 实施发现——方案 A+B 早已在 HEAD 中实施！13:06 跑的代码也已是 A+B 状态
---

## 实施过程的关键发现

### 重大发现：方案 A+B 早已在 HEAD 中实施

**实施过程中发现**：
1. 计划删除的"6863 行 `_es_sel = mpd_sel_registerName`"和"6867 行 `mpd_write64_nr(MK_STG1X)`"**在 HEAD 里根本不存在**！
2. HEAD（c68bc71 / c7c6c76）sbx1_main.js 是 **6866 行的原版代码**：
   ```javascript
   mpd_evaluateScript(ctx, pe_stage_1_cfstring);  // line 6784 极简版
   ```
   完全没有 `_es_sel` 冗余 sel_reg，也完全没有 `MK_STG1X` marker 写入。
3. 之前我读工作区 6863-6867 看到的"try print + _es_ret + try print"是工作区**未提交的诊断 print**（不是 _es_sel）。

### 工作区 6863-6867 真实内容（13:06 跑时）

之前 git diff 显示 6784 行（HEAD 位置）变成 3 行：
```javascript
try { print('[MPD] [STEP] about evaluateScript pe_stage1'); } catch(_e) {}
let _es_ret = mpd_evaluateScript(ctx, pe_stage_1_cfstring);
try { print('[MPD] [STEP] evaluateScript pe_stage1 returned, ret=0x...' + _es_ret.toString(16) + ...); } catch(_e) {}
```

**13:06 跑的代码比 HEAD 多 2 个 print**（_es_ret 接收返回值用于打印，2 个 try print）。但**没有 _es_sel 冗余，也没有 MK_STG1X**——这 2 行早就在工作区里删除了。

### 13:06 的 7 个 fcall ENTER 怎么来的？

如果 mpd_evaluateScript 内部是 4 个 fcall（calloc+memcpy+sel_reg+objc_msgSend），加上工作区额外 2 个 print（**不调 fcall**），应该总共 4 个 fcall ENTER。

但日志显示 7 个 ENTER：**calloc+memcpy+sel_reg+calloc+memcpy+sel_reg+objc_msgSend**。这是 **2 个 mpd_get_cstring 链 + 2 个 sel_reg + 1 个 objc_msgSend**。

**这意味着 13:06 工作区版本中 mpd_evaluateScript 被定义成 2 次 sel_reg**？或者是 6863 行有 `_es_sel = sel_reg` 但我没看到？工作区已丢失，无法验证。

### 实施中数据丢失

**我之前做的 `git checkout sbx1_main.js` 把工作区的诊断 print 全部丢弃了**——13:06 跑的工作区版本再也找不回来。

**当前文件状态**：
- sbx1_main.js = HEAD = 6866 行原版（**方案 A+B 状态**）
- 其他文件（rce_loader.js、pe_main.js、rce_worker_18.6.js、sbx0_main_18.4.js、pe_main_entry.js、CLAUDE.md）**还是 13:06 工作区版本**（未 commit）

## 方案 A+B 真实状态

**结论**：方案 A+B（删除 _es_sel 冗余 + 删除 MK_STG1X）**早在 c7c6c76 commit 时就已经在 HEAD 里实施了**。13:06 跑的代码也已经是 A+B 状态（只是多了 2 个诊断 print）。

**10777 挂死不是 A+B 没实施的问题**——A+B 早就实施了。

## 真实可能的根因

13:06 跑的代码（带诊断 print + A+B 状态）在 evaluateScript 49ms 后：
- 前 8 个 fcall 成功
- 第 9 个 fcall（mpd_read64 boxed_arr+0x8n memcpy）永久挂死

可能的根因（重新评估）：
1. **fcall_thread OS 调度抢占**（之前假设，仍可能）
2. **JSC 内部 evaluateScript 期间 GC 移动了 fcall_thread 用的内存**
3. **mpd_fcall 内部 uwrite64 nativefcall_buf_local PC 指针切换竞争**（每次 fcall 启动都做，可能在 JSC 主线程忙时破坏 fcall_thread 状态）
4. **工作区其他文件（rce_loader.js / pe_main.js / rce_worker_18.6.js 等）的修改引入了新 bug**——这些修改未 commit，但 13:06 跑时在用
5. **fcall 链本身有累积状态破坏**——10713/10769 都成功，10777 失败，每次 fcall 切换会逐步破坏 fcall_thread JOP state

## 当前 sbx1_main.js 状态

**当前文件 = HEAD = 6866 行原版 = 方案 A+B 状态**。

如果要重新部署测试：
- **必须先恢复工作区的诊断 print**（COW / SBX1-START / MK_* 等），否则看不到 fcall 流程
- 13:06 工作区版本已部分丢失，需要从 git reflog 找或者重新加

## 下一步

1. **从 git fsck 的 dangling commits 找 13:06 工作区版本**（可能性低，已经被覆盖）
2. **重新加诊断 print 到 sbx1_main.js**（基于 HEAD 6866 行原版 + 必要的 STEP/FCALL print）
3. **用恢复后的版本部署测试**：
   - 如果 10777 仍卡——A+B 早已实施但不够，根因在别处
   - 如果 10777 跑通——之前工作区其他文件修改引入了 bug，找到那个修改
4. **如果 1+2+3 都没法解决，看 13:04 run 的差异**：
   - 13:04 run 的 CFStringCreateWithCString TIMEOUT 30s 返回 0x1
   - 13:06 run 的 CFStringCreateWithCString 4-18ms 成功
   - 工作区其他文件差异可能影响 13:04 → 13:06 之间的修改

## 关键教训

**git checkout 在我没意识到的情况下丢失了 13:06 跑的工作区版本**。**任何 git checkout 之前必须 stash 或备份**。

下次修改前：
```bash
git stash push -m "13:06 working state"  # 备份工作区
# ... 做修改 ...
git stash pop  # 恢复
```
