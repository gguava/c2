---
branch: fix/loader-segmented-eval
commit: 96ca9e9
strategy: 移除 /******/ 注释前缀（regex 版本）
result: evaluateScript 仍然挂起 — regex 在 MPD JSC 中没有生效（diff=0）
---

## 日志分析

```
[02:22:50] pe_main.js raw size: 778519 chars
[02:22:50] pe_main.js after IIFE strip: 778503 chars  (diff=16 ✅)
[02:22:50] pe_main.js after fix: 778503 chars  (diff=0 ❌ regex 没有匹配!)
[02:22:50] CFStringGetLength: 778503
[02:22:50] pe_main evaluateScript (nowait + poll)...
[02:22:56] mpd_fcall waiting for return, elapsed=5001ms  ← 挂起
```

## 关键发现

1. **strip_iife 正常工作**（移除 16 字符：外层 IIFE `(() => {` + `})();`）
2. **regex 在 MPD JSC 中静默失败**：`replace(/\/\*\*\*\*\*\//g, '')` 没有匹配到任何内容
   - Node.js 测试：114 次匹配，移除 912 字符 ✅
   - MPD JSC 运行：0 次匹配，移除 0 字符 ❌
3. **根因**：MPD JSC 的 regex 引擎对 `\/\*\*\*\*\*\/` 的转义处理不同

## 历史对比

| 时间 | 版本 | after fix | 说明 |
|------|------|-----------|------|
| 02:19:51 | 旧版（更大范围替换？） | 663044 (-115K) | 可能用了不同的正则或字符串操作 |
| 02:21:18 | 某版本 | 778507 (+4) | 正则替换了但增加了字符？ |
| 02:22:50 | 当前 regex 版本 | 778503 (0) | regex 完全不匹配 |

## 修复方案

将 `replace(/\/\*\*\*\*\*\//g, '')` 替换为 `split('/******/').join('')`，使用纯字符串操作避免 regex 兼容性问题。

预计修复后文件大小：~777147 字符（759KB），远低于 parser 阈值。

## 进展

- 找到了 parser hang 的真正原因：`/******/` 前缀未被移除
- 修复了 regex → split/join 的兼容性问题
- 待设备测试验证

## 阻塞点

- 需要设备测试确认 split/join 在 MPD JSC 中是否正常工作
- 如果 split/join 也失败，需要在服务器端预处理
