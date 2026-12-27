# HeoMusic 架构审计报告

> 审计日期：2026-12-27  
> 覆盖范围：音乐馆静态网站、Android WebView 壳、原生播放服务、数据接口契约、构建发布链、安全配置、工程文档与测试  
> 审计基线：网站提交 `3c121e7`，APK 提交 `b5d6404`，以及本次工作区中的安全与构建加固改动

## 1. 审计边界与结论

项目采用零构建静态前端加 Android 原生播放服务的组合架构。网站和 APK 共享播放器界面与播放统计逻辑，APK 额外通过 `bridge.js`、`native-patch.js` 和 JavaScript Interface 把播放、音效和服务状态接到 `MusicService`。播放服务使用前台服务、MediaSession、MediaPlayer、状态持久化和网络回调，能够在 WebView 被回收时继续承担播放职责。

本轮没有发现仍需立即阻断发布的 P0 缺陷。已完成的高优先级修复包括以下内容

- WebView 禁止混合内容、文件 URL 访问和跨文件 URL 访问
- 应用关闭明文流量和备份入口
- 原生远程配置回退限制为 HTTPS 加允许主机
- 原生配置请求关闭自动重定向，避免初始主机白名单被跳转绕过
- WebView 销毁时停止加载并释放实例
- 构建脚本启用严格模式，并从 Manifest 读取唯一版本号
- 网站与 APK 的 SVG 图标、图片懒加载、400x400 封面和队列按需渲染已经同步

仍有几项 P1 风险需要产品或发布流程配合。调试证书仍用于构建，CI 在同版本 Release 已存在时会跳过重新发布，后端接口没有纳入本仓库的契约测试，APK 真机行为仍需目标设备确认。

## 2. 架构总览

```text
浏览器 / Android WebView
        │
        ├── index.html + config.js + player.js + playstats.js
        │       ├── 网易云歌单、搜索、歌词和封面经 meting-api
        │       ├── 本地音乐来自 config.js 的 HTTPS 直链
        │       └── 播放计数由 localStorage 保存并增量同步
        │
        ├── meting-api.646474.xyz
        │       └── 音乐代理、账户和播放计数接口
        │
        └── Android 壳
                ├── MainActivity + WebView 资源拦截
                ├── bridge.js + native-patch.js
                ├── JsBridge + BridgeHub
                └── MusicService + MediaPlayer + MediaSession
```

网站的入口脚本顺序和 APK 资源副本可以从网站 `index.html:361-374`、APK `app/src/main/assets/www/index.html:369-384` 看出。两份播放器都保留 `MusicPlayer` 单例和全局状态，APK 通过后置补丁接管播放内核。同步检查脚本位于 `tools/test_frontend_parity.js:31-70`。

## 3. 七个维度的审计结果

### 3.1 前端架构

| 编号 | 现状与证据 | 风险 | 优化方案 | 状态 |
|---|---|---|---|---|
| FE-01 | 网站与 APK 各保留一份 `index.html`、`css/modern.css` 和 `js/player.js`。APK 还需要 `bridge.js`、`native-patch.js` 与远程配置，证据见网站 `index.html:361-374` 和 APK `index.html:369-384` | P1，长期存在代码漂移 | 使用 `tools/test_frontend_parity.js` 检查 SVG、共享性能标记、脚本和缓存版本。后续把该脚本加入 CI | 已实施，CI 接入待办 |
| FE-02 | 播放器以 `MusicPlayer` 全局实例维护队列、歌词、搜索和音效状态，证据见网站 `js/player.js:6-103` | P2，模块边界弱，异步操作之间缺少统一取消令牌 | 把网络加载、队列、歌词和音效拆为保持零构建的 ES 模块，先引入请求序列号或 AbortController 防止旧请求覆盖新歌 | 待办 |
| FE-03 | 队列面板现在用 `_queueListDirty` 和 `_renderQueueIfNeeded()` 延迟构建，证据见网站 `js/player.js:1877-1906` 和 APK `js/player.js:2125-2150` | P1，旧实现会在隐藏面板中创建大量节点和图片 | 桌面面板或移动抽屉打开时再渲染，图片使用 `loading=lazy`、固定尺寸和异步解码 | 已实施 |
| FE-04 | 主封面和网易云图片参数统一限制为 `400y400`，证据见网站 `js/player.js:682-727` 和 APK `native-patch.js:40-55` | P2，第三方图床仍可能返回体积较大的图片 | 保持 400x400，并继续观察线上实际字节数。若仍超出预算，再引入受控图片代理 | 已实施，代理待评估 |
| FE-05 | 播放统计以 localStorage 保存计数和 pending 集合，并按节流窗口增量同步，证据见 `js/playstats.js:130-295` 和 `config.js:23-36` | P1，浏览器隐私模式、存储清理或跨设备离线会造成延迟同步 | 保持 merge 的幂等语义，补充存储不可用和接口返回结构的可观测日志 | 部分实施 |
| FE-06 | 首屏资源使用内嵌 SVG、占位封面、预连接和固定宽高，证据见网站 `index.html:7-19`、`index.html:57` | P2，Cloudflare 注入脚本仍会影响线上最佳做法评分 | 由站点运营配置关闭不需要的 Web Analytics，仓库侧无法删除托管注入 | 待运营配置 |

已完成的前端性能改动将网站初始请求从约 604 降到约 63，默认封面从约 354 KB 降到约 23 KB，APK 1.3.0 产物从约 1.10 MB 降到约 440 KB。线上 Lighthouse 的无障碍和 SEO 已达到 100，性能受到本机网络和托管注入脚本影响，不能把单次波动当作稳定基线。

### 3.2 APK 架构

| 编号 | 现状与证据 | 风险 | 优化方案 | 状态 |
|---|---|---|---|---|
| APK-01 | JavaScript 指令由 `JsBridge` 转成显式 Intent，服务状态由 `BridgeHub` 在主线程回传，证据见 `JsBridge.java:18-97`、`BridgeHub.java:20-39` | P1，桥接协议依赖字符串 action 和 JSON，缺少版本字段 | 增加协议版本和未知 action 的统一错误事件，保持旧字段兼容 | 待办 |
| APK-02 | `MusicService` 使用前台服务、MediaSession、START_STICKY、状态恢复和网络回调，证据见 `MusicService.java:148-184`、`MusicService.java:190-215`、`MusicService.java:826-848` | P2，厂商后台策略仍可能终止服务 | 保留当前合规前台播放策略，在目标 ROM 做电池策略验证 | 已实施，需真机确认 |
| APK-03 | 曲目结束先通知 WebView，8 秒无响应时由服务按模式兜底，证据见 `MusicService.java:404-426` | P1，WebView 恢复和服务兜底之间存在时序窗口 | 保留 `completionPending` 清理逻辑，增加服务端状态机日志和自动化模拟测试 | 部分实施 |
| APK-04 | Activity 在销毁时停止加载、销毁 WebView 并断开 `BridgeHub`，证据见 `MainActivity.java:88-96` | P2，渲染进程崩溃时没有 `onRenderProcessGone` 恢复策略 | 增加崩溃回调，重建 WebView 并从服务快照恢复页面 | 待办 |
| APK-05 | 播放队列通过 Intent 携带 JSON，证据见 `JsBridge.java:57-62` | P2，队列无限增长时可能接近 Binder 事务大小限制 | 在 JS 和 Java 两端限制队列条目数及字符串总字节数，超限发可见错误 | 待办 |
| APK-06 | 目标 SDK 35，服务声明 `mediaPlayback`，Activity 和服务导出策略明确，证据见 `AndroidManifest.xml:4-5`、`AndroidManifest.xml:29-48` | P1，通知权限、电池优化和厂商自启动仍依赖系统页面 | 保持启动引导，真机覆盖 Android 13 至 15 并记录拒绝授权后的降级行为 | 已实施，需真机确认 |

`native-patch.js` 仍保留原生桥接所需的 `loadTrack`、`applyEffect` 和 `getHighQualityCover` 包装，证据见 `native-patch.js:18-72`。本轮没有替换这些入口的职责。

### 3.3 数据与接口契约

| 编号 | 现状与证据 | 风险 | 优化方案 | 状态 |
|---|---|---|---|---|
| DATA-01 | 前端只在 `config.js:6-8` 配置 meting-api 基地址，歌曲、歌词、封面、搜索和账户同步共用该域名 | P1，接口返回结构由前端隐式假设，服务端变更可能在运行时才暴露 | 建立不含敏感实现的契约样例，校验必需字段、错误响应和超时 | 待办 |
| DATA-02 | 播放计数使用稳定 song key、本地 pending 和增量合并，证据见 `js/playstats.js:24-30`、`js/playstats.js:199-295` | P1，离线、多端和登录切换场景需要持续验证 | 为 merge、重复提交、空响应和部分失败增加固定样例测试 | 部分实施 |
| DATA-03 | APK 的远程本地音乐配置提供代理和直连回退，且原生回退限制允许主机，证据见 APK `config.js:394-399`、`JsBridge.java:103-141` | P1，远程配置仍是运行时供应链，内容变更会直接进入播放列表 | 继续使用只解析数据的白名单解析器，增加签名或版本校验后再考虑自动更新 | 部分实施 |
| DATA-04 | CORS、账户接口和后端错误码属于外部 Worker，本仓库仅保存客户端调用方 | P1，无法通过本仓库单独证明线上契约长期稳定 | 保持后端独立审计，不在本次仓库改动中修改后端 | 外部依赖 |

### 3.4 构建与发布

| 编号 | 现状与证据 | 风险 | 优化方案 | 状态 |
|---|---|---|---|---|
| REL-01 | 构建脚本启用 `set -euo pipefail`，从 Manifest 读取版本并在末尾校验 APK 版本，证据见 `build.sh:4`、`build.sh:32-38`、`build.sh:88-92` | P1，Windows 受控 shell 可能无法创建 Git Bash named pipe | 保留 Linux CI 主路径，并在 Windows 文档中提供等价工具链诊断 | 已实施，当前环境限制已记录 |
| REL-02 | CI 读取 Manifest 版本，若同名 Release 已存在就跳过构建和上传，证据见 `.github/workflows/release.yml:18-33`、`.github/workflows/release.yml:56-71` | P1，推送安全修复不会自动更新现有 v1.3.0 附件 | 发布安全修复时升到 1.3.1，或明确删除并重建 Release。版本升级需要产品确认 | 待用户决定 |
| REL-03 | 本地构建使用 `keystore/debug.keystore`，签名参数在 `build.sh:74-86` | P1，调试证书不适合正式分发或应用商店 | 将正式 keystore 放入 CI Secret，禁止在仓库和日志中暴露密码 | 待办 |
| REL-04 | 根目录 APK 与源码一起维护，当前 1.3.0 APK 已重新构建 | P2，手工构建和 CI 附件可能出现二进制不一致 | 在 CI 增加 SHA-256 校验或由 CI 产物回写的明确策略 | 待办 |

### 3.5 安全与合规

| 编号 | 现状与证据 | 风险 | 优化方案 | 状态 |
|---|---|---|---|---|
| SEC-01 | WebView 禁止混合内容、文件访问和跨文件 URL，证据见 `MainActivity.java:126-139` | P1，错误配置可能扩大本地页面读取面 | 保持当前配置，并在真机验证 appassets 资源和远程 HTTPS 请求 | 已实施 |
| SEC-02 | 应用禁止明文流量并关闭备份，证据见 `AndroidManifest.xml:19-25` | P1，降低网络降级和备份泄露风险 | 在 CI 对 Manifest 做静态断言 | 已实施 |
| SEC-03 | `fetchText` 仅允许 HTTPS 加两个配置主机，且本轮关闭自动重定向，证据见 `JsBridge.java:104-141` | P1，远程配置仍属于外部供应链 | 继续限制响应大小、超时、内容类型和解析字段 | 已实施，字段校验待办 |
| SEC-04 | JavaScript Interface 只在本地 appassets 页面加载，外部导航交给系统 Intent，证据见 `MainActivity.java:142-161` | P1，未来新增导航入口时可能扩大桥接暴露面 | 保持外部页面不在同一 WebView 中加载，并为可导航 scheme 建立白名单 | 已实施，白名单增强待办 |
| SEC-05 | 音源和接口依赖第三方服务及非公开接口，README 和发布说明已提示自用边界 | P1，版权、服务稳定性和应用商店合规风险 | 仅作个人或内部使用，正式分发前替换为有授权的音源和接口 | 待产品处理 |
| SEC-06 | 认证实现文件按用户指令排除在本次读取范围外 | P1，无法在本报告中独立复核令牌生命周期 | 由维护者在受控环境单独完成密钥、令牌过期、登出失效和日志脱敏审查 | 未审计 |

### 3.6 文档与工程规范

| 编号 | 现状与证据 | 风险 | 优化方案 | 状态 |
|---|---|---|---|---|
| DOC-01 | APK README、DEVELOPMENT_REPORT 和 RELEASE_NOTES 已记录 1.3.0、性能改动、测试边界和真机限制 | P2，文档需要随安全补丁再次标记版本状态 | 本报告和 SESSION_HANDOFF 追加当前安全补丁与构建结果 | 已实施 |
| DOC-02 | 网站通过 `_headers` 和 `index.html` 的 `?v=20261227c` 管理长缓存，证据见 `_upstream/Music-repo/_headers` 和 `index.html:19`、`index.html:372-374` | P1，修改 css/js/img 而不升版本会使旧资源长期不更新 | 将 parity 检查和版本检查加入提交前或 CI 检查 | 已部分实施 |
| DOC-03 | 网站技术报告按用户指令不在本次会话读取 | P2，无法确认其中的历史表述是否与最新安全补丁完全一致 | 由维护者在不暴露认证实现的环境中做定点核对 | 未审计 |

### 3.7 可测试性

| 编号 | 现状与证据 | 风险 | 优化方案 | 状态 |
|---|---|---|---|---|
| TEST-01 | `tools/test_bridge.js` 覆盖原生音频镜像的播放、暂停、进度、音量和结束事件 | P1，属于 Node 模拟，不能替代 WebView 和 MediaPlayer | 保留快速回归测试，并补充 Android instrumented 或真机脚本 | 已实施，真机待办 |
| TEST-02 | `tools/test_remote_config.js` 覆盖内置与远程配置解析，`tools/test_frontend_parity.js` 覆盖网站与 APK 共享标记 | P1，缺少接口异常、缓存、队列大数据和竞态测试 | 增加固定夹具，覆盖超时、空响应、重复曲目和版本不一致 | 已部分实施 |
| TEST-03 | 本轮完成 Node 语法检查、桥接测试、远程配置测试、前端一致性测试、资源编译、Java 编译、D8、zipalign、签名和 badging 校验 | P2，无 adb 设备，未做真机播放、通知、锁屏、断网恢复和厂商后台验证 | 由用户在目标设备执行发布前清单 | 已完成静态验证，真机待办 |

## 4. 优化前后对比

| 项目 | 优化前 | 当前结果 |
|---|---|---|
| 网站图标 | Font Awesome CSS 与字体文件 | 内嵌 SVG sprite，APK 同步移除字体 |
| 默认封面 | 约 354 KB，1500x1377 | 约 23 KB，480x480 |
| 网易云主封面 | 800x800 或 500x500 | 400x400 |
| 隐藏队列 | 首屏构建大量队列节点和图片 | 面板打开时按需渲染，图片懒加载 |
| 网站静态缓存 | 资源容易受旧缓存影响 | css/js/img 一年 immutable，入口引用 `20261227c` |
| APK WebView | 允许混合内容和 file URL 能力 | 只保留 HTTPS appassets 与受控网络请求 |
| 原生配置回退 | 任意 URL 可由 Java 侧拉取 | HTTPS 加允许主机，关闭自动重定向并限制 1 MB |
| APK 体积 | 1.2.0 约 1,104,405 字节 | 1.3.0 约 440,436 字节 |
| 版本维护 | 构建脚本和 Manifest 可能漂移 | Manifest 是唯一版本来源并在 APK 中回读校验 |

## 5. 验证记录

已执行以下检查，认证实现文件未参与读取或语法检查

```text
node --check  网站与 APK 的 player.js、playstats.js、config.js、bridge.js、native-patch.js
node tools/test_bridge.js                         PASS
node tools/test_remote_config.js                  PASS
node tools/test_frontend_parity.js                PASS
资源编译、aapt2 link、javac、D8、pack、zipalign  PASS
aapt dump badging                                versionCode 4, versionName 1.3.0
apksigner verify                                 v2 PASS, v3 PASS
```

由于当前受控 Windows 环境的 Git Bash 无法创建 named pipe，`bash build.sh` 没有完成进程启动。使用同一 `_toolchain` 按脚本的八个步骤完成了等价构建和上述校验。该 shell 环境问题不代表 Linux CI 的构建失败。没有连接 Android 真机，因此播放、锁屏、通知权限、断网恢复、电池优化和厂商自启动均标记为待真机确认。

本轮尝试从当前环境直接访问线上站点时，PowerShell Schannel 返回凭据错误，备用网页访问结果为 404，因此没有把本轮线上部署状态标记为已复核。此前交接记录中的线上部署与 Lighthouse 结果保留为历史基线，发布后仍应使用可用网络再次核对入口、资源版本和缓存头。

## 6. 发布前清单

1. 决定安全补丁沿用源码提交，还是将版本升为 1.3.1 以生成新 Release
2. 使用正式签名密钥替换调试证书并在 CI Secret 中配置
3. 在 Android 13 至 15 至少各一台设备验证播放模式、音效、刷新、播放计数、锁屏、后台和断网恢复
4. 将 `tools/test_frontend_parity.js` 接入 CI，阻止网站与 APK 资源漂移
5. 对外部后端做一次接口契约和令牌生命周期复核，认证实现不在本报告中展开

