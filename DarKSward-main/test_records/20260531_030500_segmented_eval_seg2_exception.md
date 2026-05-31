---
branch: fix/loader-segmented-eval
commit: 05bc5a3
strategy: 分段 eval + seg2 异常诊断
result: 分段 eval 通过，seg2 异常需要诊断
---

## 测试结果

### 分段 eval
- ✅ seg1 (265KB): 同步 eval 成功
- ❌ seg2 (494KB): eval 后有异常，所有 marker 为 0x0

### Sandbox escape
- [SBX] find_our_proc v5: 扫描 4567MB 内核堆
- 所有页面 TIMEOUT (unmapped) — 内核读原语不可用
- 不是偶发性问题，是一致性失败

## 关键问题

1. **seg2 异常**: 需要读取实际的异常消息（已添加诊断代码）
2. **IIFE 作用域**: `__webpack_modules__` 是 IIFE 内的局部变量，seg2 可能无法访问
3. **内核读原语**: VFS race 未建立，页面扫描全部失败

## 下一步

1. 刷新设备获取 seg2 异常的实际消息
2. 根据异常消息修复 IIFE 作用域问题
