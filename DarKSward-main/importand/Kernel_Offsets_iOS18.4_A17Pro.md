# DarkSword Kernel Exploit — iOS 18.4 Offset Update

> 来源: https://github.com/Kev1nLevin/darksword-kexploit-ios18
> 说明: Forked from the original darksword kexploit (Objective-C reimplementation). Updated with verified kernel struct offsets for iOS 18.4 / iPhone 15 Pro (A17 Pro, xnu-11417.102.9)

## iOS 18.4 offset changes

All offsets verified via kernelcache disassembly (capstone + IDA Hex-Rays) and XNU source (xnu-11215 through xnu-11417).

| Define | iOS 15.x | iOS 18.4 | Verification |
|--------|----------|----------|-------------|
| `OFFSET_PCB_SOCKET` | `0x40` | `0x40` | Disasm + source |
| `OFFSET_SOCKET_SO_COUNT` | `0x228` | `0x254` | Disasm (sorele) |
| `OFFSET_ICMP6FILT` | `0x150` | `0x138` | Disasm + source |
| `OFFSET_SO_PROTO` | `0x18` | `0x20` | Disasm (soclose) |
| `OFFSET_PR_INPUT` | `0x28` | `0x20` | Disasm (ip6_input) |
| `OFFSET_INP_GENCNT` | `0x78` | `0x78` | IDA + source |
| `OFFSET_INP_LIST` | `0x20/0x28` | `0x20/0x28` | XNU source |

Kernel: `xnu-11417.102.9` (Darwin 24.4.0, `RELEASE_ARM64_T8122`)

## 关键偏移说明

这些偏移用于 ICMPv6 socket 的 setsockopt/getsockopt 内核 R/W:

- **OFFSET_PCB_SOCKET** (0x40): 从 inpcb 到 socket 结构的偏移
- **OFFSET_SOCKET_SO_COUNT** (0x254): socket 引用计数偏移
- **OFFSET_ICMP6FILT** (0x138): ICMP6 filter 结构偏移
- **OFFSET_SO_PROTO** (0x20): socket 到 protocol 结构的偏移
- **OFFSET_PR_INPUT** (0x20): protocol input 函数指针偏移
- **OFFSET_INP_GENCNT** (0x78): inpcb generation count 偏移
- **OFFSET_INP_LIST** (0x20/0x28): inpcb 链表偏移

## 注意事项

- 此仓库声称是 "verified" 偏移，但来源是第三方，非原始 DarkSword 代码
- 这些偏移是 iPhone 15 Pro (A17 Pro) 的，我们的设备是 iPhone 14,3 (A15)，偏移可能不同
- 但**偏移的结构和使用方式**有参考价值
