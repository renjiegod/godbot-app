<div align="center">

<img src="assets/godbot-icon.svg" width="104" alt="">

<h1>Godbot Android</h1>

<p><strong>用 Android 手机管理你的 Godbot 团队。</strong></p>

<p>接着聊、处理审批，或连接你自己的电脑。Bot 和工具仍在你的 Godbot 工作台运行。</p>

<p><strong><a href="https://github.com/renjiegod/godbot-app/releases/latest">下载 APK</a></strong> · <a href="#安装与配对">手机配对</a> · <a href="https://github.com/renjiegod/godbot#readme">电脑端</a> · <a href="README.md">English</a></p>

<p><sub>Android 7.0+ · ARM64 · Apache-2.0</sub></p>

<p>
  <img src="docs/screenshots/team.png" width="32%" alt="Godbot Android 的团队侧栏，显示 Bot、群聊和待处理入口">
  <img src="docs/screenshots/chat.png" width="32%" alt="Godbot Android 对话中的交互式发布检查卡片">
</p>

<p><sub>截图来自 App 内置的演示团队。</sub></p>

</div>

## 安装与配对

1. 从[最新发布](https://github.com/renjiegod/godbot-app/releases/latest)下载 `godbot-<version>.apk`，打开 APK。若系统提示，允许从该来源安装。
2. 在电脑和 Android 上登录同一个中继账号。Android 可在欢迎页选择**登录中继账号**，也可在**设置 → 连接 → 中继账号**登录。
3. 如果中继启用了 GitHub 登录，选择**使用 GitHub 登录**，在浏览器授权后返回 App。电脑也需使用同一个 GitHub 账号。
4. 账号中会显示设备列表。打开工作台即可使用其 Bot 和工作看板。在**中继账号**中选择**撤销**可移除其他设备。

如果中继暂不支持账号，在电脑打开 **Godbot → 设置 → 手机**，填写中继的 WebSocket 地址并显示配对二维码。在 Android 上选择**使用相机**扫码，或粘贴配对链接。若提示宿主版本过旧，先更新电脑上的 Godbot 再重连。

## 你可以做什么

- **继续对话。** 阅读 Bot 回复、发送消息与附件，跟进 Bot 私聊和群聊。在群里可以打开成员这一轮的工作过程，实时查看它调用的工具，也可以让它停下。在 Bot 私聊中输入 `@`，可按机器名、分组或 Bot 名查找已连接工作台上的 Bot。选中后，消息会包含该 Bot 的确切地址。
- **引用其他 Bot 的会话。** 在私聊中输入 `@`，点 **会话**，按 Bot 名或会话标题搜索当前工作台。最近的会话排在前面，每页最多 12 条。每条消息最多引用 3 个会话，发送前点标签即可移除。接收 Bot 只会看到所选会话中最近的可见消息。
- **在运行中补充消息。** 连接支持此功能的宿主后，可在 Bot 私聊中点 **插话** 将消息交给当前回合，或点 **排队** 等当前回合结束后发送。
- **处理待办。** 在 **等你处理** 中回答问题、处理审批。
- **管理团队。** 编辑 Bot 和群聊，检查记忆、定时任务、用量和团队设置。

## 远程访问

在侧栏、**设置 → 连接**或欢迎页打开**远程访问**。同一个中继账号下的电脑开启远程访问后，会自动出现在设备列表里。发起桌面或终端会话时仍由目标端审批。账号之外的电脑可通过 [Godbot Computer Host](https://github.com/renjiegod/godbot/tree/main/computer-host) 生成配对邀请。

- **查看桌面** 以只读方式显示桌面。在 **请求控制** 中向目标电脑申请鼠标与键盘控制权限。触控板支持相对移动、轻点、长按拖拽和双指滚动。打开**键盘**可输入文字或快捷键，在**显示器设置**中切换显示器、调整缩放或检查连接路径。
- **打开终端** 需要单独的 Shell 授权，并显示目标账号。无图形桌面的 Linux 也可使用。App 进入后台时结束这次电脑会话。
- **在自己的设备间传输文件和文字。** 打开「文件传输助手」，选择登录同一中继账号的另一台设备，即可直接发送消息、链接和原始文件。接收设备可以稍后打开助手领取。支持预览的图片会直接显示在对话中，双击可放大，长按可复制图片或保存原图。在「文件传输助手 → 设置」配置账号的保留时间，默认为七天。

## 连接与更新

手机和电脑各自向 Godbot Server 建立出站 WebSocket。[Godbot 链路](https://github.com/renjiegod/godbot/tree/main/src/link)使用 Noise IK 对配对设备之间的数据端到端加密。

开启 **设置 → 后台保持连接** 后，Android 前台服务会在断线时重连。若系统停止此服务，可检查设置中的**电池优化**与**自启动与锁定**。扫码配对的设备在 App 和服务器都配置 Firebase 时还可接收加密推送。

在手机工作台打开团队侧栏，在底部的当前电脑卡片中点 **更新与重启 → 检查更新**。签名包校验完成后点 **立即重启并更新**，核对电脑名称并解锁手机。电脑空闲时也可以选择单独重启 Godbot 服务。若更新后电脑仍在运行旧的服务管理进程，先在电脑上执行一次 `godbot restart` 即可启用单独重启。

在 **设置 → 关于 Godbot → 检查 App 更新** 从当前配对电脑使用的中继读取 `/app/latest.json`。App 核对 APK 的大小和 SHA-256 后打开系统安装器。手动从 GitHub 下载时，可用随附的 `.apk.sha256` 文件运行 `sha256sum -c`。签名相同的 APK 支持就地升级。切换签名不同的测试包前需要卸载旧包，卸载会清除本地设置和配对记录。

## 从源码构建

准备 Node.js 24、JDK 17 和 Android SDK 平台 36。将 `ANDROID_HOME` 指向 SDK，依次执行 `npm ci` 和 `npm run android`。

[英文开发指南](docs/development.md)包含签名、共享文件同步、演示构建、CI 和模拟器测试。

## 许可证与来源

Godbot Android 采用 [Apache License 2.0](LICENSE)。第三方许可证和出处见 [NOTICE](NOTICE)。README 参考了 [DSH Go](https://github.com/ccch1mneyyy/dsh-Go) 的文档。
