---
branch: fix/loader-segmented-eval
commit: 35d1fe4
strategy: 分段 eval + IOSurface 地址注入诊断
result: 待设备测试
---

## 上次测试 (bb3f4ec)

function 包装方案（759KB）仍然 hang：
```
pe_main preprocessed: 777622 chars (759KB)
EVAL: pe_main_full 777622B cfstr=0x7f6868000 len=777622
mpd_fcall waiting for return, elapsed=30014ms ← hang
```

结论：JSC parser 在 iPhone 13 Pro 上对 ~778KB 脚本有硬限制，function 包装无效。

## 本次修改 (35d1fe4)

回退到分段 eval（17×50KB），关键改进：
1. 注入 surface_address 十六进制字面量 `0x...` 到 start() 调用前
2. 在 `try { start(); }` 前写入 `uwrite64(surface_addr + 0x3F00n, 0x5354415254000000n)` = "START"
3. 如果 IOSurface[0x3F00] 变为非零，确认 start() 执行了
4. poll 循环会读取这个 marker
