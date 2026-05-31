# 2026-05-21 进展记录

## 当前状态：pe_main 执行到 PV104，socket spray 循环超时（120s不够）

## 今天修复的问题

### 1. pe_main.js UTF-16→UTF-8 编码 ✅ (commit e2619a8)
- **问题**: `get_cstring(getJS('pe_main.js'))` 把 JS 字符串按 UTF-16 复制到 GPU 内存，但 `CFStringCreateWithCString(kCFStringEncodingUTF8)` 期望 UTF-8。strlen() 在第一个 0x00 截断，CFString 只包含 "("
- **修复**: 用 `TextEncoder().encode()` 转 UTF-8 Uint8Array，再 `gpuCopyBuffer` 到 GPU
- **文件**: `sbx1_main.js:7657`

### 2. pe_main_cfstring 生命周期 ✅
- **问题**: CFString 在 step 5 前创建，step 11 使用，中间可能被回收
- **修复**: 将 `mpd_create_cfstring(pe_main_js_data)` 移到 step 11 紧挨 evaluateScript 调用前
- **文件**: `sbx1_main.js:~7928`

### 3. vm_allocate 内存不可访问 → 改用 malloc ✅
- **问题**: `vm_allocate` + `mach_vm_map` 返回的地址 (如 0x104ba8000) 在 mediaplaybackd 中 uread64/fcall(memcpy) 都无法访问（page fault 挂住）
- **修复**: `create_physically_contiguous_mapping` 改用 `malloc(size)`，直接用 malloc 地址
- **文件**: `pe_main.js:701-715`
- **效果**: IPW01 挂起解决，pe_main 成功越过 initialize_physical_read_write

### 4. search_mapping vm_allocate → malloc ✅
- **问题**: PV104 处 search_mapping 用 mach_vm_allocate 分配，uwrite64 写入时挂住
- **修复**: 改用 `malloc(search_mapping_size)`
- **文件**: `pe_main.js:1123-1130`

### 5. socket spray 循环超时修复 (本次)
- **问题**: socket spray 循环最多 22528 次（OPEN_MAX=10240, maxfiles=30720, leeway=8192），每次 spray_socket ~40ms（5次 fcall），总计 ~900s，远超 120s 超时
- **日志证据**: 最新测试 marker 停在 PV104（`0x3F08=0x5056313034`），`0x3F20=0x6e03`（test_sock 有效），120s 内循环未完成
- **修复**:
  1. `pe_main.js:1144`: OPEN_MAX 从 10240n 降到 5120n → maxfiles=15360, loop 最多 7168 次 ≈ 287s
  2. `sbx1_main.js:7948`: mpd_fcall_internal timeout 从 120000n → 600000n (600s)
  3. `pe_main.js:1147-1155`: 添加进度 marker — 每 1000 个 socket 写 `SPRY` 到 `0x3F08` + count 到 `0x3F20`
  4. `pe_main.js:1295-1303`: 第二个 spray 循环也添加了 `SPR2` 进度 marker
- **测试结果**: spray 循环成功完成（~20s 内创建 7000 socket），进入 search 阶段，但 OOB read 扫描太慢（32 mappings × 8192 页），300s 不够
- **调整**: timeout 从 300s 加到 600s

## 诊断标记系统（更新）

`_marker_surface + 0x3F08` pe_main 执行进度：
- PPPP: pe() 进入
- PE01→PE02: get_device_machine
- PI01-PI07: pe_init
- PV101→PV104: pe_v1 各阶段
- CPM01-CPM05: create_physically_contiguous_mapping（malloc 版）
- CPM06: LOG 完成
- IPW01→IPW1a→IPW1b→IPW02→IPW03: initialize_physical_read_write
- SOCKFAI: socket 创建失败
- **SPRY: socket spray 循环进度（每 1000 个）**
- **SPR2: 第二个 socket spray 循环进度**

`_marker_surface + 0x3F20`: 诊断值（pc_address 地址、test_sock 返回值、**socket_ports_count 当前值**等）

## 下一步

### 步骤 1：部署并测试
- 重新运行 exploit，观察：
  1. marker 是否从 PV104 → SPRY（spray 循环开始）
  2. SPRY 对应的 0x3F20 值是否递增（1000, 2000, 3000...）
  3. 300s 内循环是否完成
  4. 循环完成后进入后续阶段

### 步骤 2：如果 300s 仍不够
- 进一步降低 OPEN_MAX（如 4096n → loop 4096 次 ≈ 164s）
- 或优化 spray_socket 减少 fcall 次数

### 步骤 3：如果 spray 完成但 exploit 失败
- 检查 socket_ports_count 是否足够覆盖目标 zone
- 可能需要调整 spray 策略
