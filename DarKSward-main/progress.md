# Progress Log

## 2026-05-29 Session

### Phase 1: DG01 修复 + 诊断增强 [完成]
- 根因：split_pe_main.js 从 .bak 恢复 → 需编辑 .bak 而非 pe_main.js
- 移除 pwritev 测试（已知 MPD 中挂起）→ PVSK 标记
- MO 映射改用 pc_address (VM_FLAGS_FIXED|VM_FLAGS_OVERWRITE) 替代 VM_FLAGS_ANYWHERE
- map_size 从 4MB 降到 PAGE_SIZE (16KB)，避免覆盖 pc_object 大范围
- 新增完整诊断链：PVSK → SMD1 → MAP1/MAPF/MAP2 → DG01→DG02→DG03→KFND/NOMK→DG04→RSTR
- 构建成功，所有文件语法OK
- 状态：等待设备测试

### Test 1: 2GB MO mapping
- Result: Deadlocked before scan loop (2GB too large for single mach_vm_map)
- Fix: Changed to 4MB chunks

### Test 2: 4MB chunk mapping + full copy
- Result: MAP2 observed, but first page full copy caused fcall deadlock
- Fix: Added first_val quick-check (only 1 uread64 per page, 0 fcall)

### Test 3: Quick-check optimization (latest)
- Result: MAP2 observed, but frozen at seeking_offset=0
- Analysis: Loop body never executes — stuck at first `uread64(mapped_base + chunk_offset + oob_offset)`
- Root cause: `VM_FLAGS_ANYWHERE` + `mapped_base` (BigInt indirect) → SIGBUS on uread64

### Fix: VM_FLAGS_FIXED at pc_address
- Changed: `VM_FLAGS_ANYWHERE` + `mapped_base` → `VM_FLAGS_FIXED | VM_FLAGS_OVERWRITE` at `pc_address`
- `pc_address` is known-accessible (memset_pattern8 used it successfully)
- Removed all `mapped_base` references, `new_bigint()` calls, `mach_vm_deallocate` calls
- Added pc_address → pc_object restore after scan loop
- Applied to both pe_v1 and pe_v2 scan loops
- Split files regenerated successfully
- Status: Ready for test 4

### Test 4-6: 4-step diagnostic
- Result: Code NOT crashing! All 4 uwrite64 calls executed
- 0x3F10=LP1+3 ✅, 0x3F18=LP1+2 ✅, 0x3F20=0 ❌ (silent write failure)
- Key insight: 0x3F20 IOSurface offset is silently dropped, other offsets work fine

### Root Cause Analysis
- MO pages contain random_marker (user-space data), NOT kernel data
- search_mapping is NEVER deallocated before spray → physical pages can't be recycled
- surface_mlock (IOSurface) pins physical pages → prevents kernel reuse
- fcall budget: ~1052 total >> 950 threshold

### Development Roadmap Created
- Route A (Batch Staging) → B (tcall batch) → C (small VFS race) → D (restructure)
- First step: verify if physical pages are recycled after dealloc

### Diagnostic: Page Recycling Verification
- Removed surface_mlock, added mach_vm_deallocate before scan
- Reduced spray to 50 sockets (200 fcall)
- Added diagnostic: read first MO page, check if != random_marker
- Key markers: 0x3F10=RDOK/MRKR, 0x3F48=read value
- Status: Ready for test 7
