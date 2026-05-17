# 实施计划：修复 kernproc 查找 + 长期方向

## 当前修复 (已实施)

### 问题根因
`find_our_proc()` 通过 `data_page` PAC 指针扫描查找 kernproc，但：
1. 所有 9 个 PAC 指针经过 `xpac_full` 重构后落在 `__TEXT` 范围 (offset < 0x400000)
2. 原代码在 __TEXT 范围直接跳过 (skip)，不尝试解引用
3. 实际上 GPU 能读内核 VA（`kread` 函数已证明），应该尝试解引用

### 修复内容 (sbx1_main.js)

**1. 去掉 __TEXT skip，尝试解引用所有内核 VA 候选**
- 原代码：`if (kern_va < kernel_base + 0x400000n) { text_skipped++; continue; }`
- 新代码：所有候选都尝试 `uread64(kern_va)`，记录 derefOK/derefFAIL

**2. 更严格的内核 VA 范围检查**
- 原代码：`kern_va > kernel_base + 0x200000n` (2MB)
- 新代码：`offset_from_kb > 0x1000000n` (16MB)，避免误判用户空间 KC 指针

**3. 详细诊断日志**
- 输出每个指针的原始值、xpac_full 结果、偏移、解引用结果
- 计数器：derefOK / derefFAIL / out_of_range

**4. 多页 fallback 扫描**
- 如果主 data_page 扫描失败，扫描 proc_name 周围 ±4 页
- 从不同数据页中查找 kernproc

---

## 如果仍然失败的备选方案

### 方案 A: mpd_fcall + proc_listpids
- `mpd_fcall` 在 lara-sbx 上已可用 (line 6775)
- 用 `gpuDlsym` 解析 `proc_listpids` (libc 标准函数)
- 通过 `mpd_fcall` 在 MPD 进程上下文中调用
- 挑战：返回缓冲区在 MPD 地址空间，需要跨进程读回数据

### 方案 B: GPU 函数调用 + proc_info
- 使用 `gpu_fcall` (不同于 `mpd_fcall`) 直接通过 GPU 命令缓冲区调用内核函数
- 内核函数运行在内核上下文，可能有权限访问所有进程信息
- 挑战：缓冲区访问机制不明确

### 方案 C: 修复 XPC OOL race
- 当前 2048 次尝试均失败
- 可能原因：线程时序、IOSurface prefetch、scaler_transfer 参数
- 需要：更详细的 race 过程诊断日志

---

## pe-fix 分支可复用成果

| 成果 | 是否可复用 | 说明 |
|------|-----------|------|
| uread64/uwrite64 | 已存在 | lara-sbx 已有 |
| xpac_full/xpac_kc | 已存在 | lara-sbx 已有 |
| kernel_slide 计算 | 部分 | 用于改进内核地址验证 |
| GPU 原语 (gpu_fcall) | 已存在 | lara-sbx 已有 |
| AMFI bypass (A2) | 不可用 | COW 问题导致 GPU 写入无效 |
| proc_listpids 调用 | 可借鉴 | 但需解决缓冲区跨进程问题 |

---

## 测试验证

1. 部署修复后的 sbx1_main.js 到手机
2. 运行完整利用链
3. 查看日志：
   - `[SBX] data_page scan: X PAC ptrs, Y derefOK, Z derefFAIL`
   - 每个 PAC 指针的详细诊断
   - 是否输出 `>>> FOUND kernproc` 或 `kernproc found in fallback page`
4. 如果 kernproc 找到 → 自动进入 `sbx_escape()` → sandbox 逃逸
