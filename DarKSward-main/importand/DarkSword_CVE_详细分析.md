# DarkSword CVE 详细分析

> 综合来源: GTIG 博客、iVerify、HelpNetSecurity、GitHub Analysis、Apple dyld commit

## 完整 CVE 列表与补丁时间线

### CVE-2025-31277 — JSC JIT Type Confusion (iOS <18.6)

| 项目 | 内容 |
|------|------|
| **类型** | WebKit/JSC JIT 优化 bug |
| **影响版本** | iOS 18.4-18.5 |
| **补丁版本** | iOS 18.6 (2025年7月) |
| **技术描述** | JIT RegExp match vulnerability 导致 type confusion |
| **利用方式** | 构造 unboxed/boxed 数组 butterfly 重叠 → addrof/fakeobj |
| **Patch 方式** | JIT 优化阶段的 RegExp match 修正 |

### CVE-2025-43529 — JSC DFG GC Bug (iOS 18.6-18.7)

| 项目 | 内容 |
|------|------|
| **类型** | JSC Data Flow Graph JIT 垃圾回收 bug |
| **影响版本** | iOS 18.6-18.7 |
| **补丁版本** | iOS 18.7.3, 26.2 (2025年12月) |
| **报告者** | GTIG |
| **技术描述** | DFG JIT layer 中的 GC bug → use-after-free + type confusion |
| **利用方式** | JIT StoreBarrierInsertionPhase vulnerability → 与 CVE-2025-31277 相同的原语构建路径 |
| **Patch 方式** | DFG JIT StoreBarrierInsertionPhase 修正 |

### CVE-2026-20700 — dyld PAC Bypass

| 项目 | 内容 |
|------|------|
| **类型** | dyld 动态链接器 PAC 绕过 |
| **影响版本** | 所有受影响 iOS 版本（两个 RCE exploit 共用） |
| **补丁版本** | iOS 26.3 (2026年2月) |
| **报告者** | GTIG |
| **技术描述** | dyld interposing 机制中的漏洞，允许用户态 PAC bypass |
| **利用方式** | 劫持 `RuntimeState.InterposeTupleAll` 表 → 获取 PAC 签名 oracle |
| **补丁 commit** | [apple-oss-distributions/dyld@9b3c6bd](https://github.com/apple-oss-distributions/dyld/commit/9b3c6bde0c6d1cb4a13ce7646aed6f74597bcc84) |
| **补丁文件** | `dyld/DyldAPIs.cpp` — `dlopen_from()` 函数 (+35/-5 行) |
| **补丁思路** | 在 dlopen 中增加栈保护变量 (`newlyNotDelayedResult`, `pseudoDylibSymbolsToMaterializeResult`)，在 write lock 内进行 loader 操作 |

**dyld commit 详情:**
```cpp
// dyld/DyldAPIs.cpp
// @@ -1368,8 +1368,12 @@ void* APIs::dlopen_from(...)
void* result = nullptr;
// + UniquePtr<LoaderVector> newlyNotDelayedResult;
// + UniquePtr<PseudoDylibSymbolsVector> pseudoDylibSymbolsToMaterializeResult;

locks.withLoadersWriteLockAndProtectedStack([&] {
    // since we have the dyld lock, any appends to state.loaded will be from this dlopen
    // so record the length now, and cut it back to that point if dlopen fails
```

### CVE-2025-14174 — ANGLE WebGL OOB Write

| 项目 | 内容 |
|------|------|
| **类型** | ANGLE (Safari GPU 进程) WebGL 操作参数验证不足 |
| **影响版本** | iOS 18.4-18.7 |
| **补丁版本** | iOS 18.7.3, 26.2 (2025年12月) |
| **报告者** | Apple + GTIG (报告给 Google/ANGLE 团队) |
| **技术描述** | 特定 WebGL 操作中参数验证不足 → GPU 进程越界内存操作 |
| **利用方式** | OOB write → GPU 进程任意代码执行 |
| **sbx0 文件** | `sbox0_main_18.4.js` 或 `sbx0_main.js` |

### CVE-2025-43510 — XNU COW Bug

| 项目 | 内容 |
|------|------|
| **类型** | XNU 内核内存管理 Copy-on-Write 漏洞 |
| **影响版本** | iOS 18.4-18.7 |
| **补丁版本** | iOS 18.7.2, 26.1 (2025年11月) |
| **技术描述** | AppleM2ScalerCSCDriver driver selector 1 中的 COW 漏洞 |
| **利用方式** | 从 GPU 进程通过内核 → 触发 COW → mediaplaybackd 中任意 R/W + 函数调用 |
| **sbx1 文件** | `sbx1_main.js` |

**关键路径:**
```
GPU Process → XNU kernel (AppleM2ScalerCSCDriver sel:1)
  → COW vulnerability → mediaplaybackd arbitrary R/W
  → XPC interfaces → arbitrary function call
```

### CVE-2025-43520 — XNU VFS Race Condition

| 项目 | 内容 |
|------|------|
| **类型** | XNU 虚拟文件系统内核态竞态条件 |
| **影响版本** | iOS 18.4-18.7 |
| **补丁版本** | iOS 18.7.2, 26.1 (2025年11月) |
| **技术描述** | VFS 实现中的竞态条件，可构建物理和虚拟内存 R/W 原语 |
| **利用方式** | 在 mediaplaybackd 中加载 JSC → 执行 pe_main.js → 内核提权 |
| **pe_main 文件** | `pe_main.js` |

## Exploit Chain 中的 CVE 使用顺序

```
[Stage 1: RCE]
  CVE-2025-31277 (JSC, iOS <18.6)
  或 CVE-2025-43529 (JSC, iOS 18.6-18.7)
     ↓
  CVE-2026-20700 (dyld PAC bypass, 共用)

[Stage 2: Sandbox Escape]
  CVE-2025-14174 (ANGLE → GPU process)
     ↓
  CVE-2025-43510 (COW → mediaplaybackd)

[Stage 3: Kernel LPE]
  CVE-2025-43520 (VFS race → kernel R/W)
```

## 补丁版本安全建议

- **iOS 18.7.6** 或 **iOS 26.3.1** — 修补所有 6 个 CVE
- 无法更新的用户建议启用 **Lockdown Mode**
- 受影响设备估算: ~2.2-2.7 亿台 iPhone
