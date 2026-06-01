# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

DarKSward is a reconstructed iOS full-chain exploit (discovered in-the-wild, attributed to Russian-linked actors). It achieves RCE from a webpage → kernel R/W → sandbox escape → cross-process injection → data exfiltration against iOS 17.x–18.x on A12+ devices. This repository is used for **security research and exploit development**, primarily targeting an iPhone 14,3 (A15) running iOS 18.6.1.

The detailed technical analysis lives in `README.md` (58K words, covers JSC type confusion → PAC bypass → kernel ICMPv6 R/W → sandbox escape → EXC_GUARD hijacking → JS injection into system processes). Prefer that document for deep architecture context.

## Original code

原版代码（未经修改的备份）位于：`/home/guava/Projects/c3/backup/DarKSward-main`

## Build

```bash
npx webpack --config webpack.config.js
```

Webpack bundles `src/` with two configs:
- **mig** (`src/MigFilterBypassThread.js` → `dist/MigFilterBypassThread.js`) — standalone MIG filter bypass thread, raw-loaded into `main.js`
- **main** (`src/main.js` → `dist/bundle.js`) — post-exploitation entry, wrapped with `src/header.js` and `finally { exit(0) }`

Key webpack settings: `minimize: false` (code must remain readable/executable in JSC), `concatenateModules: false`. Custom plugin strips the `MODULE_NOT_FOUND` guard from the runtime and unwraps `unused pure expression` dead code.

No test framework or type checking exists. The "test" is running the exploit against a real iOS device.

## Architecture: three exploit stages

### Stage 1 — JSC exploit (RCE in WebContent)
Files: `exploit.html` → `frame.html` → `rce_loader.js` → `rce_worker.js`/`rce_worker_18.6.js` + `rce_module.js`/`rce_module_18.6.js`

JSC type confusion creates `addrof`/`fakeobj` → arbitrary R/W primitives → GC disable → dyld interpose hijack for PAC signing oracle → JOP thread for `fcall()`. Produces a Web Worker with the ability to call arbitrary signed functions.

### Stage 2 — MPD sandbox escape + kernel exploit
Files: `sbx0_main_18.4.js`, `sbx1_main.js`, `pe_main.js`, `pe_stage_1.js`

`sandworm`/`mediaplaybackd` escape via COW vulnerability → `pe_main.js` loads inside MPD process. `pe_main.js` is too large for single `evaluateScript()`, so it's split via `split_pe_main.js` into:
- `pe_main.js` — header + `__webpack_modules__ = {}` + module chunk 0
- `pe_main_modules_N.js` — additional module chunks (appended to `globalThis.__webpack_modules__`)
- `pe_main_entry.js` — webpack runtime + entry point (reads from `globalThis.__webpack_modules__`)

`pe_stage_1.js` provides the `uread64`/`uwrite64` primitives, `fcall()`, `pacia()`/`pacib()` (PAC signing), and `fcall_init()` that reads gadget addresses from a shared `func_offsets_buffer`.

Physical memory read uses a "batch staging" approach with a free thread: main thread maps memory objects → signals free thread → free thread memcpy to staging buffer → main thread scans.

### Stage 3 — Post-exploitation (kernel R/W, cross-process injection)
Source: `src/` (webpack entry: `src/main.js`)

Library modules:
- **`libs/Chain/`** — `Chain.js` (kernel R/W wrapper around Driver with mutex), `Native.js` (dlsym + native function calling via NSInvocation), `OffsetsStruct.js`
- **`libs/Driver/`** — `Driver.js` (kernel R/W via ICMPv6 `setsockopt`/`getsockopt`), `DriverNewThread.js`, `Offsets.js`/`OffsetsTable.js` (per-device/per-iOS-version offset tables)
- **`libs/TaskRop/`** — `Task.js` (Mach port/task manipulation), `RemoteCall.js` (cross-process function calling via EXC_GUARD exception hijacking + NSInvocation chaining), `Sandbox.js` (sandbox extension corruption + launchd token issuance), `InjectJS.js` (JSContext creation + payload injection), `PortRightInserter.js`, `PAC.js`, `VM.js` (cross-process memory via VM object manipulation), `Thread.js`, `Exception.js`
- **`libs/JSUtils/`** — `Utils.js`, `Logger.js`, `FileUtils.js`

Payload modules (injected via `InjectJS.js`):
- `loader.js` + `file_downloader.js` → SpringBoard agent, forensics exfil
- `keychain_copier.js` → configd, copies keychain/keybag to `/tmp`
- `wifi_password_dump.js` → wifid, WiFi passwords via `SecItemCopyMatching`
- `wifi_password_securityd.js` → securityd fallback
- `icloud_dumper.js` → UserEventAgent, iCloud Drive files

## Diagnostic mechanism: IOSurface markers

The exploit writes marker values to an IOSurface at specific offsets for crash-side diagnosis when logs aren't available (JSC JSContext can't output to device console):

| Offset | Purpose |
|--------|---------|
| `0x3F00` | Overall status (DIAG_OK, ERROR markers) |
| `0x3F08` | Stage markers (PV101-PV104, IPW01-03, etc.) |
| `0x3F10` | Diagnostic data (RDOK for read success) |
| `0x3F18` | Counter/iteration data |
| `0x3F20` | Address/fd values |
| `0x3F30` | pwritev return value |
| `0x3F40` | Race read marker |

## Testing pipeline

```bash
# Terminal 1: Start log server (receives XHR-based logs from device)
npx ts-node server_log.ts

# Terminal 2: Tail device logs
tail -f /tmp/worker_log.txt
```

Then navigate the iOS device to `http://<server-ip>:8000/exploit.html`. Logs are written to `/tmp/worker_log.txt` via the server. The device is an iPhone 14,3 on iOS 18.6.1 — no local access (no syslog, no shell, no file access). All diagnostics come through XHR-based `LOG()` calls or IOSurface markers.

Test records are stored in `test_records/` with frontmatter containing branch/commit/strategy/result.

## 日志记录规则

每次查看 `/tmp/worker_log.txt` 或设备日志后，**必须**在 `test_records/` 目录下写一条测试记录。

### 记录格式

文件名：`YYYYMMDD_HHMMSS_策略名.md`

```markdown
---
branch: <当前分支名>
commit: <当前 commit hash>
strategy: <使用的策略/方向>
result: <结果摘要，如：socket spray 卡在 SOCK4 proc_pidfdinfo>
---

## 日志分析

<日志关键 marker 值解读>

## 进展

<相比上次测试的新进展>

## 阻塞点

<当前卡住的原因>
```

### 重要提示

- 不要等「完成测试」再写 —— 只要看了日志、有了结论，就立即写一条
- 记录写完后 `git add test_records/`，让记录随代码一起 commit
- 如果日志显示没有任何新进展（和上次完全一样），也写一条「无变化」，方便追溯

## Current branch: `fix/loader-segmented-eval`

Working on fixing the segmented eval loader. The current blocker is the physical OOB read (stage 9): `search_mapping(malloc)` doesn't contain kernel data, and MO page reads all fail. Progress tracked in `important.md`, `all.md`, and `status_table.md`.

Key ongoing work:
- Batch staging approach replacing VFS race (free thread memcpy instead of pwritev/race)
- `tcall` mechanism (thin call via pthread + JOP chain) replaced the old `js_thread_spawn` for thread creation

## Google Cloud Blog: DarkSword 技术架构总纲

> 来源: `importand/The Proliferation of DarkSword_ iOS Exploit Chain Adopted by Multiple Threat Actors _ Google Cloud Blog.html` (GTIG, 2026-03-19)
> 当需要更详细的技术细节时，直接阅读该 HTML 原文。

### 其他公开资料（均保存在 `importand/` 目录）

| 文件 | 来源 | 内容 |
|------|------|------|
| `iVerify_DarkSword_原始博客.html` | iVerify | 最详细的 HTTP 请求链分析、基础设施、IOCs、crypto wallet 扫描列表 |
| `GitHub_DarkSword_Analysis_README.md` | GitHub | 代码级技术分析：JSC type confusion 代码片段、dyld PAC bypass 步骤、Zone allocator bypass |
| `Apple_dyld_CVE-2026-20700_fix.patch` | Apple OSS | CVE-2026-20700 dyld PAC bypass 修复补丁 |
| `Kernel_Offsets_iOS18.4_A17Pro.md` | GitHub kexploit | ICMPv6 socket 内核 R/W 偏移（A17 Pro, xnu-11417.102.9） |
| `DarkSword_CVE_详细分析.md` | 综合整理 | 6 个 CVE 的逐项技术分析、补丁时间线 |
| `ProjectZero_iOS_Safari_Sandbox_Escape.html` | Ian Beer/P0 | WebContent → GPU Process sandbox escape 经典分析（技术路径相关） |
| `CyberScoop_DarkSword_报道.html` | CyberScoop | 归因分析、与 Coruna 关系 |
| `HelpNetSecurity_DarkSword_报道.html` | Help Net Security | CVE 补丁时间线汇总 |
| `DarkSword_公开资料索引.md` | 综合整理 | 所有公开资料的分类索引 |

**注意:** GitHub 仓库（`AntonioCiolino/DarkSword-Analysis`、`Kev1nLevin/darksword-kexploit-ios18`）是二手整理/分析，偏移信息需通过 kernelcache disassembly 验证后才能使用。

### 分支版本索引

项目有多个分支解决不同的 exploit 阶段问题。详细索引、特点、适用场景见 `branch_index.md`。**当前 `original-code` 分支在共同祖先 `3e6eb54` 之前，缺少所有后续改进**。

快速参考（需要更详细信息查 `branch_index.md`）：

| 当前症状 | 推荐版本 | 关键 commit |
|---------|---------|------------|
| fcall 阻塞、BigInt timeout 不触发 | `JSC-原语` | `f5551a5` |
| evaluateScript 后 stage1 状态未知 | `JSC-原语` | `3e6eb54`（10s 轮询） |
| CFString buffer 为 NULL | `fix/optionC` | `bee53af` |
| evaluateScript 卡死 fcall | `fix/optionD` | `f89f093` |
| VFS race 失败率高 | `lara-sbx` | `9f19110` |
| PurpleGfxMem 不可用（13 Pro） | `approach-A` | `384c4cb` |

### 概述

DarkSword 是一个纯 JavaScript 实现的 iOS 全链 exploit，支持 iOS 18.4–18.7，使用 **6 个 CVE** 完成从网页到内核权限的完整攻击链。由 GTIG 发现并归因，被多个商业监控厂商和国家背景威胁 actor 使用（UNC6748、PARS Defense、UNC6353）。

**关键架构决策：全 JavaScript 实现。** 与 Coruna 不同，DarkSword 所有阶段（exploit + payload）均使用纯 JavaScript，无需绕过 PPL（Page Protection Layer）或 SPTM（Secure Page Table Monitor），因为不需要执行未签名二进制代码。

### 完整攻击链（6 个漏洞）

```
exploit.html → frame.html → rce_loader.js
  ├─ Stage 1 (RCE): rce_worker.js + rce_module.js → Web Worker
  ├─ Stage 2 (SBX0): sbx0_main.js → GPU process escape
  ├─ Stage 3 (SBX1): sbx1_main.js → mediaplaybackd escape
  └─ Stage 4 (LPE): pe_main.js → kernel R/W → final payload
```

#### Stage 1 — 远程代码执行（WebContent → Web Worker）

| 文件 | CVE | 描述 | 补丁版本 |
|------|-----|------|---------|
| `rce_worker_18.4.js` | CVE-2025-31277 | JSC JIT 优化/type confusion（iOS <18.6） | iOS 18.6 |
| `rce_worker_18.6.js` / `18.7.js` | CVE-2025-43529 | JSC DFG JIT 垃圾回收 bug（iOS 18.6–18.7） | iOS 18.7.3, 26.2 |
| 两者共用 | CVE-2026-20700 | dyld 用户态 PAC bypass，用于执行任意代码 | iOS 26.3 |

**技术路线：** JSC type confusion → `fakeobj`/`addrof` 原语 → 任意 R/W 原语 → GC 禁用 → dyld interpose 劫持获取 PAC 签名 oracle → JOP 线程实现 `fcall()` → 产出可调用任意签名函数的 Web Worker。

iOS 18.4 版本将逻辑拆分在 Worker 和主模块之间（通过 `postMessage` 通信），iOS 18.6/18.7 版本将所有逻辑放在 Worker 中。

#### Stage 2 — WebContent 沙箱逃逸（→ GPU 进程）

| 文件 | CVE | 描述 | 补丁版本 |
|------|-----|------|---------|
| `sbx0_main_18.4.js` / `sbx0_main.js` | CVE-2025-14174 | ANGLE 中 WebGL 操作参数验证不足，导致 GPU 进程越界内存操作 | iOS 18.7.3, 26.2 |

**技术路线：** 利用 ANGLE（Safari GPU 进程）中的参数验证缺陷 → 越界内存操作 → 在 GPU 进程中执行任意代码。

#### Stage 3 — GPU 沙箱逃逸（→ mediaplaybackd）

| 文件 | CVE | 描述 | 补丁版本 |
|------|-----|------|---------|
| `sbx1_main.js` | CVE-2025-43510 | XNU 内核内存管理漏洞（COW bug） | iOS 18.7.2, 26.1 |

**技术路线：** Copy-on-Write 漏洞 → 构建任意函数调用原语 → 在 `mediaplaybackd`（权限更大的系统服务）中加载 JSC 运行时 → 执行下一阶段 exploit。

#### Stage 4 — 本地提权 + 内核 R/W

| 文件 | CVE | 描述 | 补丁版本 |
|------|-----|------|---------|
| `pe_main.js` | CVE-2025-43520 | XNU VFS 内核态竞态条件 → 物理/虚拟内存 R/W | iOS 18.7.2, 26.1 |

**技术路线：** VFS 竞态条件 → 物理内存读写原语 + 虚拟内存读写原语 → 在此基础上构建完整的后渗透库。

### 来源文件结构（从 GHOSTBLADE Webpack artifact 提取）

```
src/
├── main.js                          # webpack 入口
├── InjectJS.js                      # JSContext 创建 + payload 注入
├── loader.js                        # SpringBoard agent
├── MigFilterBypassThread.js         # MIG 过滤器绕过
├── libs/
│   ├── Chain/
│   │   ├── Chain.js                 # 内核 R/W 封装（Driver + mutex）
│   │   ├── Native.js                # dlsym + NSInvocation 原生函数调用
│   │   └── OffsetsStruct.js
│   ├── Driver/
│   │   ├── Driver.js                # ICMPv6 setsockopt/getsockopt 内核 R/W
│   │   ├── DriverNewThread.js
│   │   ├── Offsets.js
│   │   └── OffsetsTable.js          # 按设备/iOS 版本的偏移表
│   ├── JSUtils/
│   │   ├── Utils.js
│   │   ├── Logger.js
│   │   └── FileUtils.js             # POSIX 风格文件系统 API
│   └── TaskRop/
│       ├── Task.js                  # Mach port/task 操作
│       ├── RemoteCall.js            # EXC_GUARD 劫持 + NSInvocation 跨进程调用
│       ├── Sandbox.js               # 沙箱扩展损坏 + launchd token 发放
│       ├── InjectJS.js
│       ├── PAC.js                   # PAC 签名/验签
│       ├── VM.js                    # VM 对象操作跨进程内存
│       ├── Thread.js
│       ├── Exception.js
│       ├── PortRightInserter.js
│       ├── VMObject.js
│       ├── VMShmem.js
│       ├── VmMapEntry.js
│       ├── VmPackingParams.js
│       ├── ExceptionMessageStruct.js
│       ├── ExceptionReplyStruct.js
│       ├── MachMsgHeaderStruct.js
│       ├── RegistersStruct.js
│       ├── SelfTaskStruct.js
│       ├── ThreadState.js
│       └── TaskRop.js
```

### 三个最终 Payload 家族

| 名称 | 使用 actor | 类型 | 能力 |
|------|-----------|------|------|
| **GHOSTBLADE** | UNC6353（俄） | 数据采集器（dataminer） | 一次性运行，采集 iMessage/Telegram/WhatsApp/通讯录/照片/钥匙串/浏览器历史/健康数据/加密货币钱包等，无后门功能。有调试日志和注释，代码风格与 exploit 库一致（推测由 DarkSword 开发者编写）。 |
| **GHOSTKNIFE** | UNC6748（沙特） | 后门 | ECDH+AES 加密 C2 通信，模块化（账号/消息/浏览器/位置/录音/截图/文件下载），持续运行，自动清理 crash log（`/var/mobile/Library/Logs/CrashReporter/`）。 |
| **GHOSTSABER** | PARS Defense（土耳其/马来西亚） | 后门 | HTTP(S) C2 通信，设备/账号枚举、文件列表、数据外泄、执行任意 JS。部分命令（录音、定位）引用 `send_command_to_upper_process` 写入共享内存但未实现，推测由后续二进制模块支持。 |

### 不同 Threat Actor 的变体差异

- **UNC6748：** iOS 18.4–18.7 支持（但 loader 有 bug，版本判断逻辑错误）。`uid` sessionStorage 检查防重复感染。后加入反调试和混淆。Chrome 用户通过 `x-safari-https` 协议处理器跳转 Safari。
- **PARS Defense：** 更强的 OPSEC（混淆 + ECDH/AES 加密传输 exploit）。额外设备指纹检测。正确实现了版本判断逻辑。
- **UNC6353：** 水坑攻击（入侵乌克兰网站注入恶意 script 标签）。仅支持 iOS 18.4–18.6（不含 18.7）。`uid` key 直接设置不检查（含俄语注释"如果 uid 还需要，就直接设置"）。

### 关键代码引用

- `startSandworm()` — GHOSTBLADE 库中引用的未实现函数，推测为另一个 exploit 的代号
- `MigFilterBypass` — iOS 18.4+ 条件启用，绕过 autobox 限制
- `pthread_mutex_init` — GHOSTBLADE 中条件执行（`ver.major == 24 && ver.minor >= 4`）

## 计划制定原则

制定计划或方案时，**必须坚定沿着上述 Google Cloud Blog 所描述的 DarkSword 技术方向和架构推进**，不要偏离原始 exploit chain 的设计思路。该 Blog 是整个 exploit 的入口和总纲，所有阶段的实现都应以其为准。需要更详细的技术细节时，直接阅读 `importand/The Proliferation of DarkSword_ iOS Exploit Chain Adopted by Multiple Threat Actors _ Google Cloud Blog.html` 原文。

### 方案合规自检

在提出任何解决方案、解决方向或方法之前，**必须**先进行以下自检：

1. **对照原版架构**：该方案是否符合 Google Cloud Blog 描述的 DarkSword 攻击链技术路线？是否偏离了原版的漏洞利用方式或原语构建路径？
2. **对照原版代码**：该方案是否与 `/home/guava/Projects/c3/backup/DarKSward-main` 中的原版代码实现一致？如果原版代码中有对应实现，应以原版为准，而非自行发明新方法。
3. **标记偏离**：如果方案与原版思路不同（即使是必要的适配或修改），**必须**在方案中明确标注偏离点，说明原因和预期影响。

不符合原版 DarkSword 思路的方案不应被默认采纳，除非有充分的技术理由说明原版方法在当前环境不可行。

## Commit style

- Commit messages are in Chinese, format: `<type>: <description>` (e.g., `fix:`, `feat:`, `diag:`, `wip:`)
- Only commit on significant milestones (not every small change)
- Use `git log --oneline` for recent context
- **有重大发现或重大进步时，必须先做 git 提交**，再继续下一步工作。避免因后续改动失败或设备崩溃导致丢失关键进展
