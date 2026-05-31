---
branch: fix/loader-segmented-eval
commit: d5345c2
strategy: 分段 eval + VFS race 确定性修复
result: 待设备测试
---

## 修改内容

### 1. 分段 evaluateScript (sbx1_main.js)
- strip IIFE + 移除 `/****  ****/` 注释（split/join 替代 regex，避免 JSC 兼容性问题）
- 在 `__webpack_modules__` 对象关闭 `});` 处切分
- seg1 (265KB): header + 模块定义 → 同步 eval
- seg2 (494KB): runtime + entry + exit → nowait + poll
- 解决 iPhone 13 Pro JSC parser 无法处理 778KB 脚本的问题

### 2. VFS race 确定性修复 (pe_main.js)
- 原版: signal → pwritev → wait → mach_vm_map (race: pwritev 内核 copyin 和 mach_vm_map 竞争)
- 修改: signal → wait → mach_vm_map → pwritev (确定性: 先完成页面替换，再读取)
- 两处修改: `physical_oob_read_mo` 和 `physical_oob_write_mo`

## 预期结果
- seg1 成功 eval → 192 个 webpack 模块 + runtime 定义完成
- seg2 成功 eval → entry point 执行 → kernel exploit 启动
- VFS race: pwritev 必然返回 -1 (EFAULT) → race won
