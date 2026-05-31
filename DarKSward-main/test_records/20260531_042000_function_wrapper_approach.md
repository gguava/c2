---
branch: fix/loader-segmented-eval
commit: bb3f4ec
strategy: function 包装单次 eval
result: 待设备测试
---

## 整体进度

| 阶段 | 状态 | 说明 |
|------|------|------|
| RCE (Stage 1) | ✅ | JSC exploit + fcall |
| GPU Sandbox Escape | ✅ | sbx0 + sbx1 |
| pe_stage_1 | ✅ | uread64/uwrite64/fcall 全局函数 |
| JSC Parser Hang | 🔧 | 778KB → function 包装 (759KB) |
| 分段 eval 机制 | ✅ | 17×50KB 块全部 OK |
| 作用域共享 | ✅ | 裸赋值 + function 声明跨 eval 持久化 |
| start() 可调用 | ✅ | __start_entered=true |
| IOSurface marker | ❌ | 分段 eval 时 marker 全 0x0 |
| VFS race | ❌ | start() 内部静默失败 |
| 内核 R/W | ❌ | 依赖 VFS race |
| 后渗透 | ❌ | 依赖内核 R/W |

## 本次修改

去掉分段 eval，改为 function 包装单次 eval：
- `function __pe_main() { ... } __pe_main();`
- 759KB 函数体，利用 JSC 惰性编译
- 如果仍然 hang，回退到分段 eval
