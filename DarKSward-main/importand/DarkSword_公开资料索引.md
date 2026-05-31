# DarkSword 公开资料索引

> 整理日期: 2026-05-31
> 来源: 公开安全研究博客、GitHub 仓库

## 一、官方/一手分析

| 资料 | 来源 | 日期 | 关键内容 |
|------|------|------|----------|
| [GTIG 原始博客](https://cloud.google.com/blog/topics/threat-intelligence/darksword-ios-exploit-chain) | Google Threat Intelligence Group | 2026-03-18 | 最权威的技术分析，完整覆盖 6 CVE、3 个 threat actor、3 个 payload 家族 |
| [iVerify 深度分析](https://iverify.io/blog/darksword-ios-exploit-kit-explained) | iVerify (Matthias Frielingsdorf) | 2026-03-19 | 补充了 HTTP 请求链、基础设施细节、IOC、crypto wallet 扫描列表 |
| [Lookout 分析](https://www.lookout.com/blog/darksword) | Lookout | 2026-03-19 | 基础设施关联分析（cdncounter[.]net 域名），但 403 无法直接访问 |

**本地备份:** `importand/The Proliferation of DarkSword_ iOS Exploit Chain Adopted by Multiple Threat Actors _ Google Cloud Blog.html`

## 二、二手解读/媒体报道

| 资料 | 来源 | 重点 |
|------|------|------|
| [HelpNetSecurity 报道](https://www.helpnetsecurity.com/2026/03/19/darksword-ios-exploit-iphone/) | Help Net Security | CVE 补丁时间线、受影响设备数量估算 |
| [CyberScoop 报道](https://cyberscoop.com/second-ios-exploit-kit-emerges-from-suspected-russian-hackers-using-possible-u-s-government-developed-tools/) | CyberScoop | 归因分析、与 Coruna 的关系、商业监控市场分析 |
| [Cryptika 报道](https://www.cryptika.com/new-ios-exploit-with-advanced-iphone-hacking-tools-attacking-users-to-steal-personal-data/) | Cryptika | 概述性报道（403 无法访问） |

## 三、GitHub 代码/分析仓库

| 资料 | 说明 | 可信度 |
|------|------|--------|
| [DarkSword-Analysis](https://github.com/AntonioCiolino/DarkSword-Analysis) | 深度技术分析文档，含 exploit chain 每阶段的技术细节、代码片段、Kill Chain 表 | 高（有代码引用） |
| [darksword-kexploit-ios18](https://github.com/Kev1nLevin/darksword-kexploit-ios18) | iOS 18.4 / iPhone 15 Pro (A17 Pro) 的 kernel struct 偏移，Objective-C 重实现 | 中（需验证偏移） |

## 四、相关 CVE 和补丁

| CVE | 类型 | 补丁版本 | Apple Commit |
|-----|------|---------|-------------|
| CVE-2025-31277 | JSC JIT type confusion (iOS <18.6) | iOS 18.6 | — |
| CVE-2025-43529 | JSC DFG GC bug (iOS 18.6-18.7) | iOS 18.7.3, 26.2 | — |
| CVE-2026-20700 | dyld PAC bypass via interpose hijack | iOS 26.3 | [dyld@9b3c6bd](https://github.com/apple-oss-distributions/dyld/commit/9b3c6bde0c6d1cb4a13ce7646aed6f74597bcc84) |
| CVE-2025-14174 | ANGLE WebGL OOB write (GPU process) | iOS 18.7.3, 26.2 | — |
| CVE-2025-43510 | XNU COW bug (AppleM2ScalerCSCDriver) | iOS 18.7.2, 26.1 | — |
| CVE-2025-43520 | XNU VFS race condition | iOS 18.7.2, 26.1 | — |

## 五、相关参考（非 DarkSword 直接相关但有技术参考价值）

| 资料 | 来源 | 关联 |
|------|------|------|
| [Project Zero: iOS Safari Sandbox Escape 分析](https://projectzero.google/2023/10/an-analysis-of-an-in-the-wild-ios-safari-sandbox-escape.html) | Ian Beer (Google Project Zero) | WebContent → GPU Process sandbox escape 的经典分析，DarkSword 的 sbx0 使用类似技术路径 |
| [Coruna iOS Exploit Kit](https://www.helpnetsecurity.com/2026/03/03/coruna-ios-exploit-kit/) | Help Net Security | UNC6353 同时使用 Coruna 和 DarkSword |
