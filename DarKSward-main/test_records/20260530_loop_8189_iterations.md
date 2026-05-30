---
branch: fix/loader-segmented-eval
commit: 7c4d6fb
strategy: PurpleGfxMem + while 循环 + iter_count 诊断
result: 循环跑 8189/8192 次迭代后卡住
---

## 日志分析

新 run markers:
- 0x3F30 = 0x1c18 (7192) at 2000ms
- 0x3F30 = 0x1ffd (8189) at 8008ms
- 0x3F18 = -1 (race 持续成功)
- 0x3F40 = RAC2 (pwritev stage)
- 0x3F60 = FNOT (PCB 未找到)
- 之后 markers 冻结

## 进展

- 循环跑了 8189 次迭代（~128MB search_mapping 的 99.96%）
- 每次迭代 ~6ms（166 iter/sec）
- JSC 控制流完全正常（if/while/break 全工作）
- VFS race 持续成功（pwritev=-1）

## 阻塞点

循环在第 8189 次迭代卡住（差 3 次完成）。
卡在 pwritev 阶段（RAC2 marker）。
可能原因：大量 VFS race 后内核/文件状态退化。

## 下一步

1. 限制迭代次数（如 8000），避免卡在末尾
2. 或尝试多个 search_mappings（如果第一个没找到 PCB）
3. 或诊断为什么最后几次迭代卡住
