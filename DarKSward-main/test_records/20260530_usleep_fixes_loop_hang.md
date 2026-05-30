---
branch: fix/loader-segmented-eval
commit: 0e7f49f
strategy: PurpleGfxMem + while 循环 + usleep(1n)
result: 循环完成 8000 次迭代不再卡住，但 PCB 未找到
---

## 日志分析

新 run:
- 0x3F30 = 0x19e7 (6631) at 2000ms — 循环在跑
- 0x3F30 = 0x1f3f (7999) at 8011ms — 循环完成
- 0x3F08 = DONE — pe_v1 返回
- 0x3F60 = FNOT — PCB 未找到

## 进展

- usleep(1n) 修复了循环卡住问题
- 循环正常完成 8000 次迭代
- pe_v1 正常返回
- 但 PCB 在搜索范围内未找到

## 下一步

1. 检查外层 for 循环是否扫描了所有 8 个 search_mappings
2. 或增大 max_iters（当前 8000，总 8192 页）
3. 或检查 executable_name 是否正确
4. 或检查 VFS race 是否真正读到了内核数据（不是 PurpleGfxMem 内容）
