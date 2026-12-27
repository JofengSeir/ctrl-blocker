# Ctrl Blocker

> 让网页游戏在窗口模式下也能正常使用 Ctrl 游戏按键，同时不破坏 Ctrl+C / Ctrl+V / F5 等日常快捷键。

Windows 上的 Microsoft Edge（Chromium）扩展 + 一个几十 KB 的本机辅助进程。**默认对所有网页都不拦截**；只有当前页面进入游戏模式后，才拦截常规游戏按键的 Ctrl 组合和 Ctrl+滚轮/点击。

## 为什么需要它

浏览器会优先占用 `Ctrl+W`（关标签）、`Ctrl+D`（收藏）、`Ctrl+S`（保存）、`Ctrl+R`（刷新）等组合。网页游戏把 Ctrl 当蹲下/冲刺时，这些快捷键会把游戏输入抢走。

直接全局拦截所有 Ctrl 组合又会让复制、粘贴、刷新、查找全部失效。Ctrl Blocker 的方案是：

- **默认不生效**，普通网页和日常快捷键完全不受影响；
- 只对**用户允许的当前页、当前文档**开启一次性「游戏模式」；
- **只拦常规游戏按键**，`Ctrl+C/V`、`F5`、`Ctrl+T/N` 等继续交给浏览器；
- 窗口模式用本机 helper 拦截浏览器保留的游戏热键；HTML 全屏用 Keyboard Lock；两者随游戏模式一起启用。

## 特性

- **按页面、一次性授权**：刷新、跳转、撤销或关闭标签后失效，不是站点白名单。
- **网页自动询问**：页面调用 `window.requestCtrlBlockerGameMode()` 后弹出扩展面板请求允许；页面本身没有授权按钮。
- **也可以主动开启**：没接入 API 的任意 http/https 游戏页面，点工具栏的 Ctrl Blocker 图标 →「开启游戏模式」即可。
- **游戏按键白名单**：只拦 `W A S D Q E R F G Z H`、空格、Tab、方向键、1–9（含 `Ctrl+Shift` 版本）。
- **保留日常快捷键**：游戏模式下 `Ctrl+C`、`Ctrl+V`、`F5` 仍然正常；其他非游戏字母组合也不拦。
- **全屏自动跟随**：没有额外的全屏开关。游戏模式页面进入 HTML 全屏后，自动用 Keyboard Lock 只锁游戏键。
- **松开不拖尾**：只合成首次缺少的 `keydown`；浏览器真实送达的 `keyup` 负责结束按键，不伪造 `keyup`，也不会因延迟把之后新按下的 W/D 清掉。
- **轻量**：不逐事件查存储、不转发系统按键重复事件、日志限 256 KB、helper 常驻占用很小。

## 运行要求

- Windows 10/11
- Microsoft Edge（Chromium）。页面层和 Keyboard Lock 对 Chromium 理论通用，但窗口模式的本机热键目前以 Edge 前台窗口为准。
- PowerShell 5.1+；.NET Framework 4.x 自带的 `csc.exe`（Windows 默认有，用于编译 helper）

## 安装

1. clone 或下载本仓库（解压后保持目录位置不变）：

   ```powershell
   git clone https://github.com/JofengSeir/ctrl-blocker.git
   cd ctrl-blocker
   ```

2. 在 Edge 打开 `edge://extensions/`，开启「开发人员模式」，点「加载解压缩的扩展」，选择本仓库根目录。
3. 在仓库根目录运行本机 helper 安装脚本：

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\native\install-native-host.ps1
   ```

   脚本会自动：用 `csc.exe` 编译 `CtrlBlockerHelper.exe`、根据当前文件夹路径算出未打包扩展的 ID、生成 native messaging 清单并注册到 Edge。
4. 回到 `edge://extensions/` 点 Ctrl Blocker 的「重新加载」，然后打开或刷新目标网页（旧标签页需要刷新，页面里的 content script 才会是最新版）。

> 如果把项目文件夹移动到新路径，未打包扩展的 ID 会变化，重新运行一次安装脚本即可；也可以用 `-ExtensionId <32位扩展ID>` 手动指定。

## 使用

### 网页主动申请

页面在进入游戏时调用一次：

```js
document.getElementById('play').addEventListener('click', () => {
  window.requestCtrlBlockerGameMode?.();
});
```

扩展会尝试自动打开授权面板（不支持自动打开时会显示 `?` 角标）。点扩展工具栏图标，在弹窗里点「允许」。

### 不接入 API，直接开启

在任意 http/https 页面点击 Ctrl Blocker 工具栏图标 →「开启游戏模式」。效果与网页申请后允许相同：只对当前标签页的当前文档生效。

### 关闭

- 弹窗点「关闭游戏模式」；
- 刷新、跳转到其他页面或关闭标签，许可自动失效；
- 弹窗的「游戏模式拦截」总开关（或快捷键 `Ctrl+Alt+Q`）可以统一暂停/恢复所有页面的游戏模式拦截。

## 拦截规则

### 仅在游戏模式开启且总开关打开时

| 输入 | 行为 |
| --- | --- |
| `Ctrl` / `Ctrl+Shift` + `W A S D Q E R F G Z H` | 拦截浏览器默认，页面仍收到 |
| `Ctrl` + 空格 / Tab / 方向键 / 1–9 | 拦截浏览器默认，页面仍收到 |
| 按住 `Ctrl` 滚轮、Ctrl+点击/双击 | 阻止缩放/新标签等默认动作，事件仍传给页面 |

窗口模式下，被 Windows 热键吞掉的按键会向页面补发一次带时间戳的 `keydown`；页面收到真实 `keyup` 后自然结束按键。系统重复消息只维护 helper 内部按住状态，不转发给页面。

### 始终保留

- **普通页面（未开启游戏模式）**：一切 Ctrl 快捷键、Ctrl+滚轮/点击都不拦。
- **游戏模式下也保留**：`Ctrl+C`、`Ctrl+V`、`F5`（包括 `Ctrl+F5`）、`Ctrl+T/N` 等非游戏键组合，以及输入框的复制粘贴。
- 注意 `Ctrl+F`、`Ctrl+R`、`Ctrl+A/S/D/W/Z` 等属于游戏按键，**在游戏模式页面里会被拦截**；离开游戏模式页面即恢复。

### 全屏

- HTML Fullscreen（游戏内全屏）且游戏模式开启时：调用 `navigator.keyboard.lock([...game keys])`，**只锁游戏键**，不锁 `Ctrl+C/V/F5`。
- helper 在 Edge 无标题栏且覆盖整个显示器的全屏窗口（包括 F11 浏览器全屏）会主动让位，避免吞掉真实长按/切键事件；这时游戏模式拦截由浏览器的全屏/Keyboard Lock 规则接管。
- 关闭总开关、撤销许可或退出 HTML 全屏会立即解锁。

## 安全与权限

- **无全局拦截**：脚本虽然注入所有页面，但默认 `gameActive=false`，只有当前文档获得一次性许可后才拦截。
- **只有扩展面板能授权**：网页只能发 `requestSite` 申请，页面 DOM 中没有任何允许/拒绝按钮，避免网页伪造授权。
- **一次性、内存许可**：许可和待处理申请只存在 `chrome.storage.session`，不写磁盘；每次 `requestSite` / `enableSite` 都用浏览器当前顶层 frame 的 `documentId` 与实际导航核对，旧文档的迟到消息会被拒绝。
- **权限**：`storage`（开关/临时许可）、`nativeMessaging`（连接窗口模式 helper）、`tabs`（当前页状态与消息）、`webNavigation`（按 `documentId` 清理许可）。
- **本机 helper**：只注册游戏键的 52 个热键，只在「已允许的标签页在 Edge 前台且非全屏」时保持注册；使用 `OpenProcess` + 进程映像名精确判断 `msedge.exe`。

## 常见问题

**Ctrl+W 还是关了标签，或者滚轮/移动没反应？**

先确认：当前页弹窗里显示「当前页已开启」，并且「游戏模式拦截」总开关是打开的。如果刚在 `edge://extensions/` 重载过扩展，必须刷新目标页面一次（旧 content script 会被浏览器作废）。

**更新后 helper 连不上 / Ctrl 组合没反应？**

重新运行 `native\install-native-host.ps1`。移动过项目文件夹、或扩展 ID 不是由仓库路径自动加载时，使用 `-ExtensionId` 指定扩展页中的 32 位 ID；然后到扩展开关重新加载一次扩展并刷新页面。

**为什么会有 `native/helper.log`？**

本机 helper 的日志在 `native/helper.log`，只记录启动/开关/状态切换和少量松开方式；超过 256 KB 自动清空。授权状态不写盘。

**会影响别的软件吗？**

本机热键只在目标网页已开启游戏模式、Edge 前台时注册；正常办公/聊天/浏览页面不会有内容脚本拦截。`Ctrl+Alt+Q` 是扩展自己的总开关热键。

## 开发

```powershell
# 单独重新编译 helper（先关闭正在运行它的浏览器窗口或结束 CtrlBlockerHelper 进程）
powershell -ExecutionPolicy Bypass -File .\native\build.ps1

# JavaScript 语法检查
node --check background.js
node --check content.js
node --check page-api.js
node --check popup.js
```

测试页：在本仓库运行 `python -m http.server 47822`，打开 `http://127.0.0.1:47822/test/`。先点「申请游戏模式」并在弹窗允许，或通过扩展面板直接「开启游戏模式」，再测试 Ctrl+游戏键、滚轮、点击和全屏。

### 文件结构

```text
ctrl-blocker/
├─ manifest.json          # Manifest V3 配置
├─ background.js          # 一次性许可、状态发布、native messaging、按 documentId 校验
├─ content.js             # 游戏键/滚轮/点击拦截、页面事件回传、Keyboard Lock
├─ page-api.js            # 页面侧 requestCtrlBlockerGameMode()
├─ popup.html/css/js      # 工具栏面板：总开关 + 当前页许可/主动开启
├─ native/
│  ├─ CtrlBlockerHelper.cs        # Windows 本机窗口热键 helper
│  ├─ build.ps1                   # csc 编译脚本
│  ├─ install-native-host.ps1     # 编译 + 自动算扩展 ID + 注册 native host
│  ├─ uninstall-native-host.ps1
│  └─ com.ctrlblocker.helper.template.json
└─ test/index.html        # 本地手动测试页
```

## 已知限制

- 正式测试平台是 Windows + Edge；Chrome 的窗口热键需要再适配前台进程判断。
- 只覆盖常见游戏键；没有列出的键（例如 `C`、`V`、`F5`）不会因开启游戏模式被拦截，这是为了保留日常快捷键。
- 浏览器 F11 全屏不是 HTML Fullscreen，Keyboard Lock 不适用；helper 会主动让位，此时不要依赖游戏模式保护浏览器快捷键，请使用游戏内的 HTML 全屏。
- 修改本机 helper 的按键表时，需要同步修改 `content.js` 的 `GAME_KEY_CODES`、`background.js` 的 `CODE_TO_VK` 和 `native/CtrlBlockerHelper.cs` 的 `BuildHotkeys()`。

## License

[MIT](LICENSE) © 2026 JofengSeir