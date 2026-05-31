# Exploit 各分支各阶段状态对比

> 更新时间: 2026-05-27

## 阶段状态表

| 阶段 | `lara-sbx` | `approach-iosurface` | `optionA` fcall超时 | `optionB` 极小桩 | `smaller-chunks` | `mpd-loader` | **`segmented-eval` (当前)** |
|---|---|---|---|---|---|---|---|
| **1. Sandbox escape** | PASS | PASS | PASS | PASS | PASS | PASS | **PASS** |
| **2. IOSurface 共享内存** | PASS | PASS | PASS | PASS | PASS | PASS | **PASS** |
| **3. fcall 机制** | PASS | PASS | PASS | PASS | PASS | PASS | **PASS** (health check) |
| **4. pe_main 代码加载** | FAIL→PASS | PASS | PASS | PASS (1.4KB桩) | PARTIAL | PARTIAL | **PASS** (764KB) |
| **5. evaluateScript** | PASS | PASS | FAIL | PASS | 部分chunk失败 | EERROR | **PASS** |
| **6. pe() 函数进入** | ? | PASS (pe_v2) | ? | 仅标记 | ? | ? | **PASS** (PPPP) |
| **7. pe_init()** | ? | PASS | ? | — | ? | ? | **PASS** |
| **8. physical_oob_read** | ? | PASS (direct uread64) | ? | — | ? | ? | **PASS** (SCN0) |
| **9. RCE race** | ? | STUCK (MPD崩溃) | ? | — | ? | ? | **STUCK** (RCE3/try0) |
| **10. 后渗透** | — | — | — | — | — | — | — |

## 阻塞原因对比

| 分支 | 阻塞阶段 | 阻塞原因 |
|---|---|---|
| `lara-sbx` | 代码加载 | UTF-16→UTF-8 编码截断（后修复） |
| `approach-iosurface` | RCE race | socket spray 导致 MPD 崩溃 |
| `optionA` | evaluateScript | fcall 超时后无法恢复 |
| `optionB` | 仅测试桩 | 不含完整 exploit 逻辑 |
| `smaller-chunks` | 代码加载 | 30KB chunk 多次 evaluateScript 累积损坏 |
| `mpd-loader` | 代码加载 | MPD 侧 eval() EERROR |
| **`segmented-eval`** | **RCE race** | **free thread 未响应 race_sync_ptr** |

## 关键技术选择对比

| 维度 | `approach-iosurface` | `segmented-eval` (当前) |
|---|---|---|
| 代码加载 | IIFE-strip + segmented eval | fcall health check + segmented eval |
| evaluateScript | nowait + busy-wait | nowait + poll |
| OOB read 方式 | direct uread64 (绕过 MO 挂起) | physical_oob_read_mo (VFS race) |
| RCE race 方式 | 主线程直接 OVERWRITE + memcpy | free thread (cmp8_wait_for_change) |
| 内存管理 | socket spray + wired 64MB | staging buffer + free thread memcpy |
| 崩溃风险 | socket spray 导致 MPD 崩溃 | free thread 同步死锁 |

## 分支继承关系

```
lara-sbx (UTF-8 修复 + 分块加载)
├── approach-iosurface (direct uread64 + 主线程 OVERWRITE)
│   └── approach-alt-exploit
├── fix/optionA-fcall-internal-timeout
├── fix/optionB-tiny-pe-main
├── fix/smaller-chunks-30kb
├── fix/mpd-loader-chunks
└── fix/loader-segmented-eval ← 当前分支 (fcall health check + staging buffer)
```
