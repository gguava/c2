# 分支方向分析报告 (2026-05-17)

## 分支概览

| 分支 | HEAD | Commits | 状态 |
|------|------|---------|------|
| **lara-sbx** (当前) | `3e6eb54` | 15 | 测试中，EXP memory 创建失败 |
| **JSC-原语** | `3e6eb54` (同 lara-sbx) | 6 | 与 lara-sbx 实质相同 |
| **pe-fix** | `a9c0822` | 45 | GPU 路径已暂停，转向 kernel slide 计算 |
| **master** | `195d829` | — | 原始代码 |

> **注意**: `lara-sbx` 和 `JSC-原语` 指向同一个 commit，是同一个分支的两个名字。

---

## 各分支核心思路

### 1. lara-sbx (当前活跃分支)

**利用链**: `RCE → sbx0 → sbx1 → spawn_pe → ALL DONE`

**两条路径**:
- **主路径 (sbx1_exp)**: XPC OOL race — 通过竞争条件在 Scaler 服务的 OOL 消息投递中截获内存写权限
- **备选路径 (GPU sbx)**: 使用 GPU 原语直接 patch 内核 proc 结构的 sandbox 扩展

**当前状态** (5/17 测试日志):
```
[+] RCE stage1/2 — 成功
[+] prims + dlopen + fcall — 成功
[+] kernel_base (PAC) — 成功 (0xfffffff18eeb8000)
[+] IOSurface 创建 — 成功 (0x13f488000)
[-] sbx1_exp 搜索循环 (2048次) — 失败: "Failed to create writable EXP memory!"
[-] GPU sandbox escape — 失败: "kernproc not found via data_page PAC pointers"
[-] 最终结果: sbx0 ALL DONE (未完成 pe 阶段)
```

**优点**:
- 唯一验证过完整链路能跑通的分支 (commit ef3de81)
- 拥有 marker 机制、轮询循环、诊断日志等基础设施
- RCE + sbx0 + 基础 sbx1 部分已经稳定

**问题**:
- XPC OOL race 成功率不确定（概率性），最新 2 次运行均失败
- GPU fallback 找不到 kernproc（data_page 扫到的 PAC 指针全部在 __TEXT 段或无效）
- 缺乏 kernel_slide 计算能力

---

### 2. pe-fix (GPU kernel r/w 方向)

**核心突破**:
- M5: 建立了 GPU kernel 原语 (`uread64` / `uwrite64`)
- 能读写 KC (Kernel Cache) **低半 VA** (`0x1_XXXX_XXXX` 范围)
- 发现 `mach_make_memory_entry_64` 物理内存映射路径
- ICMPv6 socket 创建成功，PE 日志通过 IOSurface 输出
- Phase 1: kernel slide 即时计算 (xpac_full + PAC 指针 + gpuDlsym 交叉验证)

**关键限制**:
- GPU IOMMU **无法访问高半 VA** (`0xFFFFFFF...`), 而内核核心结构 (allproc, kernel_pmap) 在高半
- ICMPv6 socket-based kernel r/w 失败 (PCB disconnect 问题)
- 最终 commit: `4e1cab1 checkpoint: GPU 路径暂时停止走下去`

**架构**:
```
GPU Primitives (uread64/uwrite64)
  → KC Data Pages (低半 VA 可读写)
  → gpuDlsym → PAC pointer → xpac → kernel VA
  → Kernel Slide 计算 (KASLR bypass)
  → allproc / kernel structures
  → AMFI patching (已实现 A2 版本)
```

**优点**:
- GPU 原语本身是稳定可靠的（已验证读写）
- kernel slide 计算方向正确（通过 PAC pointer 反推 kernel VA）
- 实现了 AMFI bypass (A2 版本)
- 代码量大（113K+ 行变更），包含丰富的中间探索成果

**问题**:
- 高半 VA 不可达是根本性障碍，GPU IOMMU 限制
- 纯 GPU 路径可能永远无法直接 patch 进程 sandbox
- 已暂停开发

---

### 3. master

原始代码，主要是 200+ 设备特定 offset 文件 + 基础 rce/sbx0/sbx1 框架。无任何我们添加的原语。

---

## 对比总结

| 维度 | lara-sbx | pe-fix |
|------|----------|--------|
| **核心原语** | JSC UAF + XPC OOL race | GPU IOMMU (uread64/uwrite64) |
| **稳定性** | 概率性（race 有时成功有时失败） | GPU 原语本身稳定 |
| **内核访问** | 有 kernel_base，但需 race 获得写权限 | 能读写低半 VA，但高半 VA 不可达 |
| **sandbox 逃逸** | XPC OOL race + GPU patch 备选 | 无（高半 VA 不可达） |
| **pe 传递** | 已验证 (mpd_fcall + evaluateScript) | 已验证 (mpd_fcall) |
| **AMFI bypass** | 未实现 | A2 版本已实现 |
| **完成度** | 高 — 基础链路已验证 | 中 — 有原语但卡在高半 VA |
| **代码质量** | 有诊断机制 | 有详细 plan.md 和里程碑记录 |

---

## 推荐方向

### 最靠谱: lara-sbx + pe-fix 成果合并

**核心理由**: 两个分支解决的是不同阶段的问题，可以互补。

1. **lara-sbx 已经解决了上半链路** (RCE → sbx0 → sbx1 基础部分稳定)
2. **pe-fix 的 GPU 原语可以作为 lara-sbx 的补充**，而不是替代：
   - pe-fix 的 GPU 原语能读写低半 VA 内存 → 可用于 **加速 kernproc 查找**
   - pe-fix 的 kernel_slide 计算 → 可用于 **消除 lara-sbx 对静态偏移的依赖**
   - pe-fix 的 AMFI bypass 实现 → 可直接复用到 lara-sbx

### 具体建议

**短期 (修复当前失败)**:
- lara-sbx 的 XPC OOL race 本身是概率性的，增加重试次数或调整线程调度可能提高成功率
- GPU fallback 的 kernproc 查找失败 → 借鉴 pe-fix 的 kernel_slide 计算方法，用 PAC pointer 动态计算而非依赖静态 data_page 扫描

**中期 (结合两个分支优势)**:
- 从 pe-fix 移植 `uread64/uwrite64` 原语到 lara-sbx
- 用 GPU 原语辅助 kernproc 定位（pe-fix 已验证可行）
- 复用 pe-fix 的 AMFI bypass 代码

**长期 (pe-fix 暂停方向的潜在价值)**:
- 如果 XPC OOL race 始终不够稳定，GPU 路径可能需要重启
- 但需要先解决高半 VA 访问问题（可能需要找到新的 IOMMU 原语或换一种内核内存访问方式）
