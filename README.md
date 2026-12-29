# Ctrl Blocker

> 让 Windows 上的 Edge 网页游戏正常使用 Ctrl 游戏键，同时保留 Ctrl+C / Ctrl+V、F5 等日常快捷键。

Ctrl Blocker 由 Manifest V3 扩展和本机 helper 组成。**默认不拦截任何页面**；只有当前文档获得一次性游戏模式许可后，才拦截常规游戏键的 Ctrl 组合及 Ctrl+滚轮/点击。

## 快速开始

### 运行环境

- Windows 10 / 11
- Microsoft Edge（Chromium）
- PowerShell 5.1+
- .NET Framework 4.x 自带的 `csc.exe`，用于编译本机 helper

### 安装

1. 下载仓库，并保持解压后的目录位置不变：

   ```powershell
   git clone https://github.com/JofengSeir/ctrl-blocker.git
   cd ctrl-blocker
   ```

2. 打开 `edge://extensions/`，开启「开发人员模式」，选择「加载解压缩的扩展」，加载仓库根目录。
3. 在仓库根目录安装本机 helper：

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\native\install-native-host.ps1
   ```

   安装脚本会编译 helper、计算未打包扩展 ID、生成 native messaging 清单并注册到 Edge。

4. 回到扩展页面重新加载 Ctrl Blocker，再刷新目标网页。

> 移动项目目录后，扩展 ID 可能变化。重新运行安装脚本，或使用 `-ExtensionId <32位扩展ID>` 手动指定。

### 开启游戏模式

| 方式 | 操作 |
| --- | --- |
| 网页申请 | 页面调用 `window.requestCtrlBlockerGameMode()`，然后在扩展弹窗中点「允许」 |
| 主动开启 | 在 HTTP、HTTPS 或已允许访问的本地 HTML 页面点扩展图标，再点「开启游戏模式」 |

双击本地游戏时，在 Edge 扩展详情中开启「允许访问文件 URL」，重新加载扩展并刷新游戏页。仅支持本机盘符下的 .html 和 .htm 文件。网络共享目录和其他文件类型不参与。每次打开或刷新仍需单独授权，按标签页、路径与浏览器文档编号核对。

网页接入示例：

```js
document.getElementById('play').addEventListener('click', () => {
  window.requestCtrlBlockerGameMode?.();
});
```

扩展会尝试自动打开授权面板；无法自动打开时，会显示 `?` 角标或使用独立授权窗口。**授权只能在扩展 UI 内完成，网页不能自行允许。**

### 关闭或暂停

- 点扩展弹窗中的「关闭游戏模式」。
- 刷新、跳转或关闭标签页，许可自动失效。
- 关闭「游戏模式拦截」总开关，或按 `Ctrl+Alt+Q`，可统一暂停或恢复所有页面。

## 拦截规则

游戏模式只覆盖下列输入：

| 类别 | 按键或操作 |
| --- | --- |
| 字母键 | `W A S D Q E R F G Z H` |
| 控制键 | `Space`、`Tab`、方向键、`1–9` |
| 键盘组合 | `Ctrl` 或 `Ctrl+Shift` 加上述按键 |
| 指针操作 | 按住 Ctrl 滚轮、点击或双击 |

具体行为：

| 场景 | 行为 |
| --- | --- |
| 未开启游戏模式 | 所有快捷键、滚轮和点击保持浏览器默认 |
| 已开启，按游戏键组合 | 仅调用 `preventDefault()`，页面仍能收到事件，不阻止传播 |
| 已开启，按 `Ctrl+C/V`、F5、`Ctrl+T/N` 等非游戏键 | 保持浏览器默认 |
| `Ctrl+Alt`、`Ctrl+Meta` 组合 | 不按普通游戏组合拦截 |

注意：`Ctrl+F`、`Ctrl+R`、`Ctrl+A/S/D/W/Z` 等属于游戏键组合，在游戏模式下会被拦截；离开游戏模式即恢复。

## 窗口与全屏

| 模式 | 工作方式 |
| --- | --- |
| 窗口模式 | 网页层阻止可拦截的默认行为；本机 helper 接管浏览器保留的游戏热键 |
| HTML Fullscreen | 调用 `navigator.keyboard.lock()`，只锁游戏键；helper 在全屏下主动让位 |
| F11 浏览器全屏 | Keyboard Lock 不适用，helper 会主动让位；建议使用游戏内的 HTML 全屏 |

本机 helper 吞掉热键后，只向页面补发**首次缺失的 keydown**。浏览器送达的真实 keyup 负责结束按键；不会合成 keyup，也不会转发系统重复 keydown。

helper 仅在以下条件同时满足时注册游戏热键：

- 总开关已开启；
- 当前标签页的当前文档已获许可；
- Edge 位于前台；
- 当前不是全屏窗口，且 Keyboard Lock 未接管。

## 授权、隐私与权限

- **一次性许可**：授权和待处理申请只保存在 `chrome.storage.session`，不写盘，也不建立站点白名单。
- **按文档绑定**：许可绑定顶层页面的 `documentId`；通过 `webNavigation` 核对并清理，刷新或跳转后失效。
- **扩展独立授权**：网页只能申请，不能通过页面 DOM、Shadow DOM 或合成点击完成授权。
- **日志克制**：`native/helper.log` 只用于诊断，不记录网页 URL；写入前检查并按 256 KiB 上限轮转。

扩展使用的权限：

| 权限 | 用途 |
| --- | --- |
| `storage` | 保存总开关和一次性会话许可 |
| `nativeMessaging` | 连接 Windows 本机 helper |
| `tabs` | 获取当前页状态并转发游戏模式消息 |
| `webNavigation` | 核对 `documentId` 并清理失效许可 |

## 故障排查

| 问题 | 处理方法 |
| --- | --- |
| Ctrl+W 仍关闭标签，或游戏没有收到按键 | 确认弹窗显示「当前页已开启」且总开关已开启；重载扩展后必须刷新目标页面 |
| helper 连不上，窗口模式组合键无效 | 重新运行 `native\install-native-host.ps1`，然后重载扩展并刷新页面 |
| 移动目录或手动指定扩展后无法连接 | 重新运行安装脚本；必要时使用 `-ExtensionId` 指定扩展页面中的 32 位 ID |
| 全屏下表现不一致 | 优先使用游戏内的 HTML Fullscreen，不要依赖 F11 浏览器全屏 |

## 开发与验证

### 常用命令

```powershell
# 重新编译 helper；若文件被占用，先关闭浏览器或结束 CtrlBlockerHelper 进程
powershell -ExecutionPolicy Bypass -File .\native\build.ps1

# JavaScript 语法检查
node --check background.js
node --check content.js
node --check page-api.js
node --check popup.js

# 启动本地测试页
python -m http.server 47822
```

测试页地址：`http://127.0.0.1:47822/test/`。先申请或直接开启游戏模式，再测试游戏键、滚轮、点击和全屏。

### 核心文件

| 文件 | 职责 |
| --- | --- |
| `background.js` | 一次性许可、状态发布、native messaging 和文档校验 |
| `content.js` | 网页事件拦截、Keyboard Lock 和按键回传 |
| `page-api.js` | 页面侧游戏模式申请 API |
| `popup.html/css/js` | 总开关、当前页授权和主动开启 |
| `native/CtrlBlockerHelper.cs` | Windows 热键、全屏检测和 native messaging |
| `native/install-native-host.ps1` | 编译并注册本机 helper |
| `test/index.html` | 本地手动测试页 |

修改按键表时，必须同步更新以下三处，避免网页层与本机热键不一致：

1. `content.js` 的 `GAME_KEY_CODES`
2. `background.js` 的 `CODE_TO_VK`
3. `native/CtrlBlockerHelper.cs` 的 `BuildHotkeys()`

## 当前限制

- 正式支持平台是 Windows + Edge。页面层理论兼容其他 Chromium 浏览器，但本机 helper 目前只识别 `msedge.exe`。
- 只覆盖常见游戏键；未列出的按键不会因游戏模式而被拦截。
- F11 不是 HTML Fullscreen，不能使用 Keyboard Lock。

## License

[MIT](LICENSE) © 2026 JofengSeir
