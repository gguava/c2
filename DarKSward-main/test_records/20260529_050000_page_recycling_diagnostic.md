---
branch: fix/loader-segmented-eval
commit: 2a2b796 (modified: page recycling diagnostic + 50 socket spray)
strategy: 诊断物理页回收 — 释放 search_mapping 虚拟映射后检查 MO 页面是否被内核回收
result: 待测试
---

## 修改内容

1. **移除 `surface_mlock`**：不再用 IOSurface 锁定物理页
2. **添加 `mach_vm_deallocate`**：在 spray 前释放 search_mapping 虚拟映射
   - MO 仍持有物理页引用
   - 内核理论上可以回收虚拟映射对应的物理页
3. **Spray cap 降至 50**：减少 fcall 消耗（50 × 4 = 200 fcall）
4. **物理页回收检测**：
   - Map MO → 读第一页第一个 8 字节
   - 写实际读取值到 `0x3F48`
   - 如果 != random_marker → 写 "RDOK" 到 `0x3F10`（页面被回收！）
   - 如果 == random_marker → 写 "MRKR" 到 `0x3F10`（未回收）
5. **进度标记改用 0x3F48**：避免 0x3F20 静默失败问题

## 预期结果

- 如果 `0x3F10=RDOK`：物理页被内核回收用于 PCB → 路线 A 可行
- 如果 `0x3F10=MRKR`：物理页未被回收 → 需要路线 C（VFS race）

## 关键 marker

| 偏移 | 预期值 | 含义 |
|------|--------|------|
| 0x3F08 | SCN0 | 进入 scan loop |
| 0x3F10 | RDOK/MRKR | 物理页回收状态 |
| 0x3F18 | DEAL+kr | mach_vm_deallocate 返回码 |
| 0x3F28 | MAP2 | 4MB 映射成功 |
| 0x3F48 | 实际读取值 或 seeking_offset | 第一页数据 / 扫描进度 |
