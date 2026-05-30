---
branch: fix/loader-segmented-eval
commit: c8df6a4
strategy: PurpleGfxMem + while 循环扫描 + 无 random_marker
result: VFS race 成功，循环正常运行，但多次迭代后卡住
---

## 日志分析

新 run markers:
- 0x3F08 从 0x4fbc1731 变化到 0x53515731 → 循环在运行
- 0x3F18 = -1 (pwritev=-1, race won)
- 0x3F28 = 0x12b0b78d001e00b4 (非零内核数据)
- 0x3F60 = FNOT (PCB 未找到)
- 最终 markers 冻结 → 循环卡住

## 重大进展

PurpleGfxMem 方案验证：
1. VFS race 成功 (pwritev=-1)
2. JSC 控制流在 race 后正常 (while/if/break 全工作)
3. 循环能跑多次迭代
4. 不需要 random_marker 初始化

## 阻塞点

循环在多次 VFS race 后卡住。可能原因：
- free_thread 退化 (heartbeat 停止)
- JSC 状态在多次 race 后损坏
- 内核在多次 OVERWRITE 后状态异常

## 下一步

1. 加循环内心跳诊断，定位卡在哪次迭代
2. 增大 oob_size 减少迭代次数
3. 或检查 if (fac_result == 0n) 是否可靠
