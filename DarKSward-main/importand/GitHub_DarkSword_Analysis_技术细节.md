# DarkSword GitHub Analysis 技术细节

> 来源: https://github.com/AntonioCiolino/DarkSword-Analysis
> 说明: 深度技术分析文档，含 exploit chain 每阶段的技术细节和代码引用

## Kill Chain 总览

| 阶段 | 技术 | 绕过的缓解措施 |
|------|------|---------------|
| WebContent RCE | JSC type confusion → addrof/fakeobj → R/W | ASLR, W^X, PAC, JIT Cage |
| Kernel R/W | ICMPv6 socket setsockopt/getsockopt | KASLR, Zone protections |
| Sandbox Escape | Extension data corruption + launchd token issuance | App Sandbox |
| MIG Filter Bypass | Kernel lock manipulation + stack return value overwrite | MIG duplicate filtering (iOS 18.4+) |
| Cross-Process Injection | EXC_GUARD exception hijacking + NSInvocation chaining | Process isolation, PAC on thread states |
| Data Exfiltration | JS injection into SpringBoard, securityd, wifid, etc. | Keychain protection, file access controls |

## Stage 1: WebContent Process RCE

### 1.1 JSC Type Confusion → addrof/fakeobj

RCE worker (`rce_worker.js`) 在 Web Worker 中运行，通过 `postMessage` 从主页面接收 exploit 参数（设备型号、偏移、ASLR slide）。

Exploit 构造两个数组 — 一个 "unboxed"（存原始 double）和一个 "boxed"（存对象指针）— 利用 type confusion 使它们的 butterfly 重叠:

```javascript
// rce_worker.js
const no_cow = 1.1;
const unboxed_arr = [no_cow];
const boxed_arr = [{}];
```

重叠使得可以:
- 将对象指针当作 double 读取 → **addrof** (泄露地址)
- 将精心构造的 double 当作对象指针 → **fakeobj** (创建假对象)

### 1.2 任意 R/W 原语

基于 addrof/fakeobj 构建:
- 创建 ArrayBuffer → 获取 backing store 指针
- 通过 fakeobj 覆写 backing store → 任意地址读写

### 1.3 GC 禁用

获取 R/W 后，首先禁用 GC 以防止崩溃。

### 1.4 PAC Bypass via dyld Interposing (CVE-2026-20700)

这是 exploit 最精密的部分。在 ARM64e (A12+) 上，所有函数指针都有 PAC 签名，不能简单覆写函数指针。DarkSword 通过**劫持 dyld 的 interposing 机制**获取 PAC 签名 oracle。

**Step 1: 触发 Framework 加载**

Exploit 强制 WebContent 进程加载额外 framework (TextToSpeech, PerfPowerServicesReader)，方法是破坏 `CFBundle` 元数据并通过 `ImageBitmap.close()` 触发加载:

```javascript
// rce_worker.js:443-488
// 破坏 dyld_pseudoDylibDispose 的 dispatch_once 实现
p.write64(p.pseudoDylibDispose_implementationImplementation_onceToken, 0n);

// 重定向 CFBundle 的 bundlePath 到不同 framework
p.write64(offsets.CFNetwork__gConstantCFStringValueTable + 0x10n, offsets.libARI_cstring);
p.write64(TextToSpeech_CFBundle + 0x68n, offsets.CFNetwork__gConstantCFStringValueTable);
```

**Step 2: 劫持 dyld InterposeTupleAll**

在 `dlopen` 过程中，dyld 处理 interposing tuple 表 (`RuntimeState.InterposeTupleAll`)。Exploit 通过修改挂起的 dlopen worker 栈上的 `Loader` 元数据来破坏此表:

```javascript
// rce_worker.js:507-568
// 找到 dlopen 返回地址处的 loader 对象
// 将 loader 的 buffer/size 字段指向控制的缓冲区
p.write64(loader, p_InterposeTupleAll_buffer - 0x10n);
p.write64(loader + 8n, metadata_data_ptr + 0x10n);
```

**Step 3: Interpose 关键函数**

劫持后可以 interpose 任意函数 → 获得 PAC 签名能力 → 构建 JOP thread 实现 `fcall()`。

### 1.5 JIT Cage 和 SPRR 绕过

通过线程状态操控（读写 thread state 寄存器），完全绕过 SPRR 和 JIT Cage 缓解措施。

## Stage 2: Sandbox Escape

### WebContent → GPU Process (CVE-2025-14174)

ANGLE (Safari GPU 进程) 中 WebGL 操作参数验证不足 → GPU 进程越界内存操作 → 任意代码执行。

复用 Stage 1 的 PAC bypass 技术获取 GPU 进程中的任意函数调用原语。

### GPU → mediaplaybackd (CVE-2025-43510)

从 GPU 进程通过 XNU kernel:
- 目标: **AppleM2ScalerCSCDriver driver selector 1**
- 触发: Copy-On-Write 漏洞
- 结果: mediaplaybackd daemon 中建立任意 R/W 和任意函数调用原语（通过 XPC 接口）

## Stage 3: Kernel R/W (CVE-2025-43520)

**pe_main.js** 在 mediaplaybackd 中执行:

- XNU VFS 内核态竞态条件
- 构建物理和虚拟内存 R/W 原语
- 后渗透库在此基础上构建

### Kernel R/W 实现方式

使用 ICMPv6 socket 的 setsockopt/getsockopt 实现内核 R/W:
- 通过 setsockopt 写入内核内存
- 通过 getsockopt 读取内核内存
- 绕过 KASLR 和 Zone protections

## Post-Exploitation 库

| 模块 | 功能 |
|------|------|
| `Native.js` | 操作原始内存、调用原生函数（通过 NSInvocation） |
| `FileUtils.js` | POSIX 风格文件系统 API |
| `Chain.js` | 内核 R/W 封装（Driver + mutex） |
| `Driver.js` | ICMPv6 setsockopt/getsockopt 内核 R/W |
| `Task.js` | Mach port/task 操作 |
| `RemoteCall.js` | EXC_GUARD 劫持 + NSInvocation 跨进程调用 |
| `Sandbox.js` | 沙箱扩展损坏 + launchd token 发放 |
| `InjectJS.js` | JSContext 创建 + payload 注入 |

## MIG Filter Bypass (iOS 18.4+)

iOS 18.4 引入了 MIG duplicate 过滤。DarkSword 通过:
- 内核锁操控
- 栈返回值覆写
- 绕过 MIG 重复消息过滤

## Cross-Process Injection

- **EXC_GUARD exception hijacking:** 劫持 GUARD 类型异常处理
- **NSInvocation chaining:** 链式调用跨进程函数
- 注入目标: SpringBoard, securityd, wifid, configd, UserEventAgent
