# 三向对比: Google Cloud Blog vs 原版备份 vs 当前实现 (fix/loader-segmented-eval)

> 分析日期: 2026-05-30
> 当前分支: `fix/loader-segmented-eval`
> 设备: iPhone 14,3 (A15) / iOS 18.6.1

---

## 概述

当前分支的工作方向与 Blog 描述的 DarkSword 架构**完全一致**（相同 CVE chain、相同阶段划分、相同原语构建路径）。

原版备份与当前版本的核心差异在于：
- **pe_main 瘦身**（760KB → 189KB）：移除所有 payload/GHOSTBLADE 功能，专注 Stage 9 调试
- **工程加固**：tcall 替代 fcall 防死锁、健康检查、超时保护、IOSurface 诊断标记
- **sbx1 扩展**（+55KB）：分段加载、IIFE 剥离、诊断增强

最关键的阻塞在于：Stage 9 physical OOB read 在 iOS 18.6.1 上不工作，且**原版备份在同一环境也有相同问题**（pwritev/read 挂死）。

---

## 全链路三向对比表

| 阶段 | Blog 描述 | 原版备份 (backup/DarKSward-main) | 当前实现 (fix/loader-segmented-eval) | 差异说明 |
|------|-----------|--------------------------------|-------------------------------------|----------|
| **1. JSC RCE** | CVE-2025-43529 (DFG GC bug) → fakeobj/addrof → 任意 R/W → dyld interpose PAC bypass → JOP fcall → Web Worker | `rce_worker_18.6.js` 513.7KB / 10206 行 | **99.9% 一致**，仅 URL 拼接加 `?t=Date.now()` 缓存破坏 | 无实质差异 |
| **2. RCE Loader** | 加载 jsc/sbx/sbx1/pe 等模块 | `rce_loader.js` 7.1KB, `localHost`=CDN 地址 | `localHost`=`window.location.origin` | Infrastructure 改动（本地开发） |
| **3. sbx0 (GPU逃逸)** | CVE-2025-14174 (ANGLE WebGL OOB) → GPU RCE | `sbx0_main_18.4.js` 414.9KB, 8424 行 | +9 行：加 `gpu_read_timeout_ms` + `_check_timeout` 超时保护 | 工程加固 |
| **4. sbx1 (MPD逃逸)** | CVE-2025-43510 (COW bug) → JSC 加载到 MPD | `sbx1_main.js` 310.5KB, 253 个函数 | **+55KB, 273 个函数 (+20)** | ⚠️ **显著扩展**（详见下文） |
| **5. pe_main 代码加载** | MPD 内 evaluateScript 加载 `pe_main.js` | 760KB 单次 evaluateScript | **分段加载**：header(177KB) + modules(464KB) + entry(16KB) | 🔴 **结构差异** (MPD 大小限制) |
| **6. pe() 进入 + 初始化** | Blog 未具体描述 | `pe()` → `pe_init()` 流程 | 同原版，加 spawn_pe() step 0-10 + 健康检查 | 无架构差异 |
| **7. fcall 机制** | JOP chain 实现任意签名函数调用 | 原版 fcall | **tcall** (thin call via pthread+JOP) 新增 62 处引用 | 🔴 **新机制**（规避 950 死锁） |
| **8. physical OOB read** | "VFS race condition in XNU's VFS → physical/virtual R/W primitives" | pwritev+pread+free_thread+race_sync | **相同算法**，但 pwritev 返回文件长度不返回 -1，pread 挂死 | ⚠️ **行为不一致**（18.6.1 环境变化） |
| **9. 诊断标记** | Blog 未提及 | 少量 LOG() | 大量 IOSurface markers (pe_main 中 103 处) | 🟡 **增强** |
| **10. 健康检查** | Blog 未提及 | 无 | mpd_is_alive / mpd_quick_ping / mpd_fcall_health_check | 🟡 **新增** |
| **11. Post-Exploitation 库** | Chain/Driver/TaskRop/RemoteCall/VM 等全套 | `src/` 目录完整 | `src/` 目录相同但未使用（卡在 Stage 9） | ⏳ 未验证 |
| **12. Payload** | GHOSTBLADE/GHOSTKNIFE/GHOSTSABER | 完整 (760KB pe_main + payload) | **全部移除**（40 个 payload 函数） | 🔴 **范围缩减** |

---

## sbx1_main.js 详细变更

| 项目 | 原版备份 | 当前版本 | 变化量 |
|------|---------|---------|--------|
| 文件大小 | 310.5KB | 365.7KB | **+55KB (+18%)** |
| pe_main 引用 | 8 处 | 76 处 | ×9.5 |
| evaluateScript 引用 | 12 处 | 28 处 | ×2.3 |
| LOG() 调用 | 68 处 | 265 处 | ×3.9 |
| IOSurface 引用 | 37 处 | 52 处 | +15 |
| `_marker_` 诊断写入 | 0 处 | 61 处 | 新增 |
| spawn_pe 引用 | 2 处 | 25 处 | ×12.5 |
| 函数总数 | 253 | 273 | +20 |

### 新增函数 (原版备份不存在)

| 函数名 | 用途 |
|--------|------|
| `split_module_segments` | 大文件分段切割 |
| `strip_iife` | IIFE wrapper 剥离（防 evaluateScript 嵌套溢出） |
| `eval_code_on_mpd` | MPD 内代码执行 |
| `mpd_evaluateScript_long` | 大代码分段 evaluateScript |
| `mpd_fcall_health_check` | fcall 健康检查（防死锁） |
| `mpd_is_alive`, `mpd_quick_ping` | MPD 存活检测 |
| `kread`, `kwrite` | 早期弱内核 R/W 原语 |
| `is_kernel_addr` | 地址类型判断 |
| `sbx_escape`, `sbx_patch*`, `sbx_ucredbyproc` | 沙箱逃逸辅助工具 |
| `xpac_full`, `xpac_kc` | PAC 签名辅助 |
| `pe_log_marker` | IOSurface 诊断标记写入 |

---

## pe_stage_1.js 详细变更

| 项目 | 原版备份 | 当前版本 | 变化量 |
|------|---------|---------|--------|
| 文件大小 | 6.7KB | 7.9KB | **+1.2KB (+18%)** |
| uread64 及相关 | 21 处 | 28 处 | +7 |
| uwrite64 | 5 处 | 5 处 | 不变 |
| fcall | 34 处 | 34 处 | **完全一致** |
| 函数定义 | 0 个 (内联) | 0 个 (内联) | 不变 |

**新增**: `uread64_i8`, `uread64_u16`, `read_i8`, `read_u16`, `read_i32`, `read_u32`, `read_u64` — 类型安全原语，底层仍用 `uread64(nw)`

fcall 的 34 个定义与备份完全相同 → **原语层未修改**

---

## pe_main.js 详细变更

| 项目 | 原版备份 | 当前版本 | 变化量 |
|------|---------|---------|--------|
| 文件大小 | 760.4KB | 189.3KB | **-571KB (-75%)** |
| 函数定义 | 193 个 | 153 个 | -40 |
| `_marker_` 诊断 | 0 | 103 处 | 新增 |
| tcall 引用 | 0 | 62 处 | 新增 |
| cmp8_wait 引用 | 2 | 3 | +1 |
| pwritev | 3 | 4 | +1 |
| fcall | 134 | 134 | **完全一致** |

### 新增函数 (原版备份不存在)

**tcall 子系统**（替代部分 fcall，避免 950 次累积死锁上限）：
| 函数名 | 用途 |
|--------|------|
| `tcall_create_stack` | 创建 tcall 线程栈 |
| `tcall_setup_control_stack` | 设置 control stack |
| `tcall_setup_data_stack` | 设置 data stack |
| `tcall_init_call` | 初始化 tcall 调用 |
| `tcall_insert_call` | 插入 tcall 调用链 |
| `tcall_create_thread` | 创建 tcall 线程 |
| `tcall_adjust_control_stack` | 调整 control stack |

**同步/线程工具**:
| `spawn_overwrite_thread` | free_thread 创建包装 |
| `wait_race_sync` | cmp8_wait_for_change 的可靠封装 |
| `pthread_attr_init / setstackaddr / setstacksize` | 线程属性管理 |
| `mprotect` | 内存权限管理 |

### 移除的 payload 函数 (原版有、当前无)

移除的函数均属于 GHOSTBLADE 数据采集/外泄功能，因当前专注于 Stage 9 调试而暂不包含：

- `extractWiFiPasswords`, `sendFileViaHTTP`, `sendFileViaHTTPS`, `sendWiFiPasswordsViaHTTP`,
  `sendWiFiPasswordsViaHTTPS`, `writePasswordsToFile` — WiFi 密码采集外泄
- `queryPhotosDatabase`, `getHiddenPhotos`, `getScreenshots` — 照片/截图
- `getiCloudDriveFiles` — iCloud 文件
- `findTelegramDataPaths`, `findWalletGroupContainers`, `getCryptoWalletFiles`,
  `getMessengerDatabases`, `getInstalledAppsList` — 应用数据采集
- `extractBundleIdFromBytes`, `getContainerPathsForBundleIds` — 容器路径
- `listFilesRecursive`, `readFileAsBase64`, `readDirentName`, `readInfoPlist` — 文件枚举
- `cfDataToString`, `cfStringToJS`, `createCFString`, `base64Encode` — 工具函数

共移除约 **40 个函数**，对应 ~571KB 代码（主要是嵌入的 payload 资源）

---

## 核心架构差异定位

### 1. 无偏差 — RCE 原语层

`rce_worker_18.6.js`、`rce_worker.js`、`rce_module.js`、`pe_stage_1.js` 的 fcall 定义层——原版与当前基本相同。改动仅限于 cache-busting 和 host 配置。

### 2. 工程偏差 — 健康检查、超时、诊断

sbx0 的 `gpu_read_timeout_ms`、sbx1 的 `mpd_is_alive/mpd_quick_ping`、全链路的 IOSurface `_marker_` 诊断——Blog 和原版均无。这些是当前分支为了调试和稳定性添加的。

### 3. 🔴 结构性偏差 — pe_main 分段加载

原版 760KB `pe_main.js` 在 MPD 内单次 `evaluateScript()` 加载。当前分支拆为：
- `pe_main_header.js` (177KB) — webpack 模块注册
- `pe_main_modules_N.js` (464KB, 拆 3 块) — 模块定义
- `pe_main_entry.js` (16KB) — webpack 运行时 + 入口

原因：MPD 内 JSContext `evaluateScript()` 对大代码有大小限制，原版方案在 iOS 18.6.1 上失败。

### 4. 🔴 结构性偏差 — tcall 替代 fcall

原版纯用 fcall 创建线程（`js_thread_spawn`）。当前分支引入 tcall（thin call）：
- tcall 用 `pthread_attr_setstackaddr` + `pthread_create` 创建原生线程
- 但调用的函数仍需 JOP chain PAC 签名
- 优势：减少 fcall 消耗，避免 950 次累积死锁

### 5. ⚠️ 行为偏差 — Stage 9 VFS race 不工作

原版备份代码的 `physical_oob_read_mo` 算法和当前相同：

```
pwritev(文件, iov)                → 触发内核从空闲池分配物理页
cmp8_wait_for_change(race_sync)   → 等待 free_thread 完成工作
mach_vm_map(..., pc_object, ...)  → 重新映射 MO
if (pwritev == -1)                → race 命中
    pread(buffer, size)           → 读回数据
```

**在 iOS 18.6.1 上的观察行为**:
1. pwritev **不返回 -1**，而是成功写文件（返回文件长度 0xf00）
2. pwritev 成功后的 `pread` **挂起**（线程阻塞）
3. 有时 pwritev 本身也挂起

结论：VFS race 在 iOS 18.6.1 上的内核行为已变。原版备份在相同环境也存在相同问题。

### 6. 🔴 范围缩减 — Payload 全部移除

原版 760KB 中约 571KB 是 GHOSTBLADE payload 功能。为专注 Stage 9 调试，当前分支移除了所有外泄/采集函数。

---

## 文件对照总表

| 文件 | 原版备份 | 当前版本 | 变化 |
|------|---------|---------|------|
| `rce_worker_18.6.js` | 513.7KB | 513.7KB | ✅ 几乎一致 |
| `rce_worker.js` | 42.2KB | 42.2KB | ✅ 几乎一致 |
| `rce_loader.js` | 7.1KB | 7.2KB | ✅ 仅 host 配置 |
| `rce_module.js` | 169.0KB | 169.0KB | ✅ **完全一致** |
| `index.html` / `frame.html` | 0.7KB / 0.2KB | 基本相同 | ✅ |
| `sbx0_main_18.4.js` | 414.9KB | 415.5KB | ✅ +9 行超时保护 |
| `sbx1_main.js` | 310.5KB | 365.7KB | ⚠️ **+55KB** 大幅扩展 |
| `pe_stage_1.js` | 6.7KB | 7.9KB | ⚠️ +1.2KB 类型原语 |
| `pe_main.js` | 760.4KB | 189.3KB | 🔴 **-571KB** 移除 payload |
| `webpack.config.js` | 4.0KB | 4.0KB | ✅ 一致 |
| `MigFilterBypassThread_comp.js` | 99.4KB | 99.4KB | ✅ **完全一致** |
| `README.md` | 50.3KB | 50.3KB | ✅ 一致 |

---

## 关键结论

1. **RCE 原语层未修改** — JSC exploit、PAC bypass、JOP chain、fcall 定义与原版一致
2. **Stage 9 是唯一真正的阻塞** — physical OOB read 在 iOS 18.6.1 上不工作，且原版也有同样问题
3. **所有改动均为适配和调试** — 分段加载（MPD 限制）、tcall（fcall 死锁）、诊断增强（无日志环境）
4. **无架构性偏离** — 当前分支没有改变 Blog 描述的 DarkSword 攻击链架构
5. **需要新路线突破 Stage 9** — VFS race 在 iOS 18.6.1 内核中行为不同，需要新的物理内存读取策略
</｜DSML｜parameter>