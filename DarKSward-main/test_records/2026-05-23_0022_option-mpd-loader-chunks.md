---
date: 2026-05-23 00:22
branch: fix/mpd-loader-chunks
base: lara-sbx-WebContentRace
commit: d52b420
strategy: MPD 侧 loader + eval() 分段加载 pe_main
result: PARTIAL (EERROR)
---

## 表现
- XPC OOL race: 838ms 赢，6.7s 总时间
- pe_diag: DIAG_OK
- loader CFString 创建成功 (1034 字节)
- pe_main 数据写入 IOSurface 成功 (790537 bytes)
- loader evaluateScript 返回正常 (746ms)
- **IOSurface[0x3F00] = EERROR** — eval() 抛出异常
- 没有 LOADER1/LOADER2/LOADER3 标记出现
- FCALLEND 正常写入

## 关键发现
- **loader 机制本身工作了！** evaluateScript 不再挂死，746ms 返回
- 但 eval() 执行 pe_main 代码时抛出异常
- LOADER1/LOADER2/LOADER3 标记没出现，说明 loader 脚本本身可能在获取 IOSurface 地址时失败
- EERROR 是 pe_main 的 catch 块写出的，还是 loader 的 catch 写出的？需要确认
- 可能原因：
  1. loader 读取 IOSurface 数据的方式有问题（uread8 逐字节读太慢或不可靠）
  2. 从 IOSurface 读取的 790KB 数据组装成字符串时出错（二进制/编码问题）
  3. eval() 的代码有语法错误（数据传输损坏）

## 下一步
- 测试 Option 3 (new Function) — 它用模板字符串分段拼接，避免了 IOSurface 逐字节读取
- 或改进 loader：读回错误信息字符串，看具体是什么异常
