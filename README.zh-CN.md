> [!IMPORTANT]
> [**Godbot Android 已迁入主仓**](https://github.com/renjiegod/godbot/blob/main/app/README.zh-CN.md)。电脑端、Web 和 Android 现在共用 [renjiegod/godbot](https://github.com/renjiegod/godbot)。
> [下载稳定版 APK](https://123.57.160.164/download/latest) · [开发指南](https://github.com/renjiegod/godbot/blob/main/CONTRIBUTING.md#中文) · [反馈问题](https://github.com/renjiegod/godbot/issues) · [历史版本](https://github.com/renjiegod/godbot-app/releases)
>
> 原有安装可继续通过配对中继检查更新，无需重新配对。下文保留为旧版参考。

<div align="center">

<img src="assets/godbot-icon.svg" width="80" alt="">

<h1>Godbot Android</h1>

<p><strong>出门前让 Codex 跑测试，路上看结果。</strong></p>

<p>Godbot 是运行在 Mac 或 Linux 上的 AI 编程工作台。
用手机继续对话、审批命令，或请 Claude Code 复核失败记录。</p>

<p>
  <a href="https://123.57.160.164/download/latest"><img alt="最新 APK 版本" src="https://img.shields.io/badge/APK-stable-007782"></a>
  <a href="#安装与配对"><img alt="Android 7.0+，ARM64" src="https://img.shields.io/badge/Android-7.0%2B%20%C2%B7%20ARM64-28764e"></a>
  <a href="LICENSE"><img alt="Apache License 2.0" src="https://img.shields.io/badge/License-Apache%202.0-385b88"></a>
</p>

<p><strong><a href="https://123.57.160.164/download/latest">下载 APK</a></strong> · <a href="#安装与配对">配对</a> · <a href="https://github.com/renjiegod/godbot#快速开始">电脑端</a> · <a href="README.md">English</a></p>

<p>
  <a href="docs/screenshots/team-zh.png"><img src="docs/screenshots/team-zh.png" width="30%" alt="团队侧栏显示正在工作的 Bot 和等待回复的请求"></a>
  <a href="docs/screenshots/approval-zh.png"><img src="docs/screenshots/approval-zh.png" width="30%" alt="Coder 请求在测试环境执行数据库迁移，可选择拒绝或允许一次"></a>
  <a href="docs/screenshots/chat-zh.png"><img src="docs/screenshots/chat-zh.png" width="30%" alt="发布前的交互图表，拖动滑块可调整剩余天数并查看每天需要完成的审查数"></a>
</p>

<p>Android 模拟器 · 演示团队 · 点图放大</p>

</div>

## 安装与配对

1. **准备电脑。** [安装 Godbot 工作台][workbench]，在这台电脑上安装并登录要用的本地 Agent。运行任务时请让电脑保持在线。
2. **安装手机端。** [下载稳定版 APK][apk]。打开文件，按系统提示允许从该来源安装。正式包适用于 Android 7.0 及以上的 ARM64 设备。
3. **登录同一账号。** 在电脑网页侧栏底部打开 **账户 → 中继账号**，注册或登录。手机欢迎页点 **登录中继账号**，使用同一中继的同一账号。如果中继支持 **使用 GitHub 登录**，两端请选择同一个 GitHub 账号。
4. **新建 Bot。** 在 **手机工作台** 点 **新建 Bot**，输入名字，选择运行电脑和本地 Agent。可以使用 CLI 默认模型，也可以选择该 Agent 的具体模型。电脑执行权限默认选择「工作区内修改」，也可以在首次运行前选择「仅可查看」或「完全权限」。实际限制取决于本地 Agent 的权限支持。创建成功后直接进入私聊。

**也可以直接扫码配对。** 跳过账号登录，在电脑端 **设置 → 手机** 核对中继地址，开启 **手机访问**。连接成功后，在 **配对手机** 下显示一次性二维码。手机点 **配对电脑 → 使用相机** 扫码，或粘贴配对链接并点 **配对**。同页 **手机 App** 下的二维码用于下载 APK。

## 手机工作台

**我的 Bot** 将这部手机在不同电脑上创建的 Bot 列在一起。比如用笔记本的 Codex CLI 创建「开发」，再用台式机的 Claude Code 创建「审查」。点 Bot 即可切换工作，电脑名称和 Agent 显示在名字下方。点 **刷新** 可逐台核对列表。

- 每台电脑按已认证的手机身份分别保存 Bot、工作目录和聊天记录。手机只缓存列表摘要。登录身份变更或重新配对可能打开不同的工作台。电脑离线时可以看列表，恢复连接后打开原会话。任务不会自动转移到其他电脑。
- 选择 Agent 需要团队配对或同账号的工作台连接。仅配对了远程桌面或终端的设备不会出现在列表中。旧宿主需要升级。部分 Agent 无法关闭自身记忆，创建前请核对提示。
- 如需继续已有的电脑团队对话，在 **电脑工作台** 下点电脑名。打开团队侧栏，点 **手机工作台** 即可返回。App 记住最近使用的工作台。手机工作台中的 Bot 不会出现在电脑原团队内。

## 在手机上跟进一次测试

选一个你信任的项目，在手机上打开电脑端用过的 Bot 对话，试着发这条消息。

> 请运行这个项目的测试，告诉我用了哪条命令。如果有失败，贴出第一条报错，给出修复建议，先别改代码。

- **临时补充要求。** 在支持插话的单聊里点 **插话**，补一句「先跑 Android 测试」。想等这一轮结束再发就点 **排队**。带附件的消息会排队发送。
- **核对命令。** 有待办时，侧栏会出现 **需要处理**。打开审批，核对命令和执行环境，再选 **允许一次** 或 **拒绝**。部分请求需要在电脑上确认。
- **请另一位 Bot 复核。** 在它的单聊里输入 `@`，点 **对话**，选中刚才的测试会话，问「这几个失败应该先排查哪个？」每条消息最多引用当前工作台的 3 个会话，只分享最近的可见消息。
- **跟进修复。** 长按消息创建工作项，选择 **派给 Bot**。在手机或网页端打开 **工作看板**，核对修复结果和测试记录，再选 **验收通过** 或 **退回修改**。

## 更多用法

- **阅读 Mermaid 图表。** 标为 `mermaid` 的代码块在手机本地渲染。点图可放大、滚动查看，点 **源代码** 可切回原文，点 **复制** 可复制源码。
- **多个 Agent 一起工作。** 在聊天里发附件，在群聊中查看成员实时调用的工具，必要时停止该成员的当前任务。单聊里输入 `@`，还能按电脑名、分组或 Bot 名查找已连接工作台上的 Bot。
- **查看用量。** 点 Bot 聊天顶部的仪表盘，查看这个 Bot 的用量和本地 Agent 明细。团队侧栏底部的仪表盘显示团队总量。点聊天顶部的 **聊天工具**（…）可打开浏览器、电脑、查看 Bot 工作或复制会话 ID。
- **查找工作历史。** 打开 **Bot 详情 → 工作历史**，按编号、标题或交付内容查询，点结果查看原卡。历史按需从已配对的宿主读取，独立于长期记忆。旧宿主需升级后才能查询。

- **定时跟进。** 打开 **自动化**，定时发送消息、查看执行记录或暂停周期任务。也可以在手机上管理 Bot 和群聊，查看用量、记忆和团队设置。
- **跨设备传文件。** 打开 **文件传输助手**，选中同一中继账号下的另一台设备，发送文字、链接或原文件。对方可以稍后领取。双击图片放大，长按可复制或保存。文件默认保留 7 天，可在 **文件传输助手 → 设置** 调整。

## 手机操控

使用远程 Agent 聊天不需要开启手机操控。如需让 Bot 查看或操作指定的前台应用，先设置系统锁屏。

在**手机工作台**创建的 Bot，打开私聊的 **聊天工具 → 手机操控**，查看说明后按需启用无障碍服务。选择应用、权限和可选的窗口图片与 OCR，解锁确认后回到私聊发出新指令。整个流程都在手机上完成。

对于**电脑团队已有的 Bot**，继续使用原来的授权流程。

1. 先在 **设置 → 手机操控** 查看无障碍权限说明，在系统设置里自行开启服务。
2. 到电脑 Web 的 **Bot 详情 → 手机**，核对设备，保存仅查看或允许操控的权限上限。
3. 回到手机刷新，选择 Bot 和本次允许的应用。默认仅查看文字。按需单独开启操控或窗口图片与 OCR，核对授权清单并解锁确认。
4. 在当前 Bot 私聊里发出新指令。悬浮条支持暂停、继续和停止，点名称可移动位置。继续后请重新发指令。Web 也可停止。

授权最长 10 分钟，断线、锁屏、切换会话或停用服务后需重新授权。文字和图片可能发送给模型提供商，文字可能进入会话记录。请选择不含敏感信息的应用，遇到登录、验证码、支付或系统确认时请亲自接管。Android 14 起支持单窗口截图和本机 OCR。**验证独立虚拟屏** 只检查自有测试窗口和系统启动限制。其他应用仍使用手机前台。

## 远程访问

先在目标电脑开启远程访问，再从团队侧栏或手机工作台进入 **远程访问**。如果电脑开启了[无人值守访问][remote]，同一中继账号下的设备连接时可以免去逐次审批。请只对可信设备开启。独立运行的 [Godbot Computer Host][computer] 也可以生成配对邀请。

- **查看桌面** 默认只读。点 **请求控制** 申请键鼠操作。双指滚动，打开 **键盘** 发送快捷键，在 **显示器设置** 里调整缩放或切换显示器。
- **打开终端** 需要单独的 Shell 权限，也支持没有图形桌面的 Linux。连接前请核对目标账号。

App 进入后台时，远程桌面或终端会话会结束。电脑上的 Bot 继续运行。

## 连接与更新

<details>
<summary><strong>连接、后台重连与设备管理</strong></summary>

手机和电脑各自通过 WebSocket 主动连接中继。[Godbot 链路](godbot/link/noise.ts)使用 Noise IK 对配对设备间的工作台通信进行端到端加密。模型请求仍会发给电脑上配置的服务商。

- 开启 **设置 → 后台保持连接**，Android 前台服务会在工作台断线时重连。如果服务被系统停止，请检查 **电池优化** 和 **自启动与锁定**。扫码配对且 App 和中继均已配置 Firebase 时，还可以接收加密推送。
- 要移除账号中的其他设备，在 **中继账号** 里选 **撤销**。扫码配对的手机可在电脑端 **设置 → 手机** 管理。

</details>

<details>
<summary><strong>更新 App 或电脑上的 Godbot</strong></summary>

- **更新手机端。** 打开 **设置 → 关于 Godbot → 检查 App 更新**。App 按中继的更新清单核对 APK 大小和 SHA-256 后，打开系统安装器。手动下载时，把 APK 和对应的校验文件放在同一目录，将版本号替换为实际值后运行 `sha256sum -c godbot-<version>.apk.sha256`。如果旧测试包签名不同，需要先卸载，卸载会清除本地设置和配对记录。
- **更新电脑端。** 若提示工作台版本过旧，请在电脑上更新 Godbot 后重连。支持远程更新时，在手机侧栏底部的电脑卡片点 **更新与重启 → 检查更新**。签名包校验完成后，点 **立即重启更新**，核对电脑名称并解锁手机。也可在托管服务空闲时单独重启。旧版升级后，可能需要先在电脑上执行一次 `godbot restart`。

</details>

## 从源码构建

项目使用 React Native、Expo 和 TypeScript。准备好 Node.js 24、JDK 17 和 Android SDK 平台 36，将 `ANDROID_HOME` 指向 SDK 目录。连接 Android 设备或启动模拟器后运行以下命令。

```sh
npm ci
npm run android
```

[开发指南](https://github.com/renjiegod/godbot/blob/main/app/docs/development.md)介绍了演示构建、测试、签名和共享文件同步。[反馈问题][issues]时，请附上 Android 系统、App 和电脑端的版本，隐去配对链接和凭据。

## 许可证与来源

Godbot Android 基于 DS Bot 手机端开发，采用 [Apache 2.0](LICENSE) 许可证。第三方许可和来源见 [NOTICE](NOTICE)。早期文档参考了 [DSH Go](https://github.com/ccch1mneyyy/dsh-Go)。

[apk]: https://123.57.160.164/download/latest
[workbench]: https://github.com/renjiegod/godbot#快速开始
[remote]: https://github.com/renjiegod/godbot/blob/main/docs/go-rewrite/computer-cluster.md#request-a-terminal-or-desktop-from-a-workbench
[computer]: https://github.com/renjiegod/godbot/tree/main/computer-host
[issues]: https://github.com/renjiegod/godbot/issues
