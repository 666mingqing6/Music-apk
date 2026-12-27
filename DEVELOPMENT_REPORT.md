# HeoMusic Android 客户端开发报告

- 项目：HeoMusic for Android（`com.heomusic.player`）
- 上游：`666mingqing6/Music`（前端）、`666mingqing6/meting-api`（后端）
- 版本：1.3.0（versionCode 4）
- 日期：2026-12-27

---

## 一、背景与目标

上游是一个零构建的纯静态单页应用：`index.html` + `config.js` + `player.js`（2,400 行）+ `auth.js` + `playstats.js` + `modern.css`（1,907 行），共约 6,500 行、615 KB。音频由浏览器 `<audio>` 元素播放，状态全部存放在 localStorage，后端是独立的 Cloudflare Worker（909 行 ES Module + D1）。

迁移目标有两条硬性要求：

1. 交付可安装的 APK，界面与交互尽量 1:1 还原；
2. **音乐必须能够长时间后台播放，锁屏、切后台、界面被回收都不能中断**。

第二条直接决定了技术路线：纯 WebView 壳无法满足，因为 WebView 依附于 Activity，界面销毁后音频随之停止。

## 二、迁移路线评估

| 路线 | 改造量 | UI 保真 | 后台播放 | 结论 |
| --- | --- | --- | --- | --- |
| 在线 URL WebView 壳 | 极低 | 100% | 无 | 仅适合快速验证 |
| 本地 assets + 原生 WebView 壳 | 低 | 100% | 需原生服务 | 采用 |
| Capacitor / Ionic | 低 | 95%+ | 依赖插件 | 备选，引入 Node 工具链 |
| TWA / PWA | 低 | 100% | 无 | 排除：需 Chrome + Digital Asset Links，国内不可行 |
| Flutter / RN 重写 | 高 | 需重做 | 好 | 排除：1,907 行 CSS 与音效链复刻成本过高 |
| 原生 Kotlin + Media3 全量重写 | 最高 | 需重做 | 最好 | 暂不采用：2,400 行播放逻辑需整体移植 |

最终采用**路线 2 的混合形态**：WebView 承载全部界面，播放内核下沉到原生前台服务。这样既保留了已打磨成熟的 UI、歌词、加权洗牌、账户同步逻辑，又拿到了原生后台播放能力。后端零改动，Web 与 APK 共用同一套账号与播放计数。

## 三、客户端架构

```text
MainActivity
  ├── WebView（https://appassets.androidplatform.net/）
  │     ├── shouldInterceptRequest → assets/www 映射
  │     ├── bridge.js：把 <audio> 代理为原生播放器的镜像
  │     └── native-patch.js：接管 loadTrack / 音效 / MediaSession
  ├── JsBridge（@JavascriptInterface）：UI → 服务指令
  └── BridgeHub：服务 → UI 状态回推（WebView 为空时静默丢弃）

MusicService（前台服务）
  ├── MediaPlayer + 自持队列
  ├── MediaSession + MediaStyle 常驻通知
  ├── AudioFocus / PARTIAL_WAKE_LOCK / WifiLock
  ├── NetworkCallback + 指数退避重连
  └── SharedPreferences 状态持久化 + AlarmManager 重建
```

### 3.1 为什么用 `shouldInterceptRequest` 而不是 `WebViewAssetLoader`

`WebViewAssetLoader` 属于 AndroidX，而本项目刻意不引入任何 AndroidX/Maven 依赖（构建环境无 Gradle）。因此手写拦截器把 `appassets.androidplatform.net` 映射到 `assets/www`，效果等价，且可以精确控制 MIME 与 CORS 头。

不使用 `file://` 的原因：`file://` 页面的 origin 为 `null`，跨域 `fetch` 与 `Authorization` 预检会失败，账户同步不可用。

### 3.2 播放内核的接管方式

不修改 `player.js` 的业务逻辑，只在它之前注入 `bridge.js`，对真实 `<audio>` 元素做属性/方法遮蔽：

- `src` setter → `JsBridge.playTrack(url, title, artist, cover, index)`
- `play()` / `pause()` → 原生服务
- `currentTime` / `duration` / `volume` / `paused` / `buffered` / `error` → 由服务回推的状态驱动
- 服务每秒推送状态，`bridge.js` 派发 `timeupdate` / `progress` / `play` / `pause`，原有进度条、歌词、封面逻辑无需改动

这样 `player.js` 完全感知不到播放器已经被替换。

### 3.3 服务自持队列

`native-patch.js` 在每次 `loadTrack` 时把完整播放列表同步给服务。服务因此具备独立切歌能力：通知栏、锁屏、耳机按键触发的上一首/下一首不依赖 WebView。

曲目播完时：

1. 服务先向 WebView 发 `ended`，由 JS 按加权洗牌选出下一首；
2. 若 3 秒内没有新的 `playTrack`（界面已被回收），服务自行按队列续播。

这是「界面被杀仍能连续播放」的关键。

### 3.4 保活体系

| 层次 | 实现 |
| --- | --- |
| 前台服务 | `startForeground` + `foregroundServiceType="mediaPlayback"` + `START_STICKY` |
| 通知 | `MediaStyle`、`setOngoing(true)`、4 个动作按钮 |
| 系统控制 | `MediaSession`（锁屏 / 耳机 / 蓝牙 / 车机） |
| CPU | `PARTIAL_WAKE_LOCK`，播放期间持有 |
| 网络 | `WifiLock`（API 29+ 低延迟，以下高性能）+ `NetworkCallback` |
| 焦点 | 短暂丢失自动暂停，恢复后自动续播；永久丢失 2.5 秒后重新申请 |
| 恢复 | 状态每 10 秒落盘；`stopWithTask="false"`；`onTaskRemoved` + `AlarmManager` 重建 |
| 用户停止 | 通知栏「停止」写入持久化标记，之后不再自动复活 |

明确未采用：无声 `AudioTrack`、双进程互拉、1 像素 Activity、JobScheduler 轮询。这些手段在新版 Android 上失效，且违反应用商店政策。

## 四、问题与修复记录

### 4.1 首版构建阶段

| 问题 | 根因 | 修复 |
| --- | --- | --- |
| `aapt2 link` 报 `resource does not override` | 手动构建缺少 overlay 语义 | 增加 `--auto-add-overlay` |
| `WIFI_MODE_FULL_HIGH_PERF_LOCK` 编译失败 | 该常量已从 API 35 SDK 移除 | 按版本改用 `WIFI_MODE_FULL_LOW_LATENCY` / `WIFI_MODE_FULL_HIGH_PERF` |
| 未播放时抢占音频焦点 | `onCreate` 无条件 `requestFocus` | 仅在恢复播放或真正开始播放时申请 |

### 4.2 真机反馈阶段

| 问题 | 根因 | 修复 |
| --- | --- | --- |
| 图标残缺、播放按钮图标错误 | 首版用 Unicode 字符替代 Font Awesome，字形与语义均不正确 | 完整本地化 Font Awesome 6.5.1（CSS + 4 个 woff2），并补 `font/woff2` MIME |
| 应用图标粗糙 | 首版为手绘矢量音符 | Unsplash 音乐照片 + Font Awesome 字形合成 adaptive icon，主色对齐 `#3b82f6` |
| 未主动弹出授权窗口 | 只弹说明列表，让用户自行寻找设置 | 改为自动串行：通知权限系统弹窗 → 电池优化系统弹窗 → 厂商自启动设置页 |

### 4.3 二次审视阶段

| 隐患 | 后果 | 修复 |
| --- | --- | --- |
| Activity 重建后从第一首重播 | 回到 App 突然跳歌，与服务状态冲突 | 检测服务状态后拦截首曲，轮询歌单就绪后恢复 index 与原进度 |
| `initVolume()` 触发音量 setter | 打开 App 即启动空的前台服务 | 新增 `sendIfRunning()`，音量/暂停/seek/音效不再拉起服务 |
| 后台通知栏切歌后界面不同步 | 回 App 显示旧曲、歌词错位 | `onState` 检测 index 变化并跟随，带 1.5 秒用户操作保护窗口 |
| 停止后被 WebView 的 pause 重新拉起 | 通知栏「停止」失效 | `stopEverything()` 立即置空服务单例 |
| `START_STICKY` 重建不区分用户意图 | 用户停止后仍可能复活 | null intent 时检查持久化的停止标记 |
| 后台每秒注入 JS | 长时间播放额外耗电 | `onPause` 先同步冲刷计数再断开桥接 |
| 二进制资源编码错误 | 字体/图片可能解码异常 | 非文本 MIME 的 `encoding` 传 `null` |

## 五、验证方法与结果

| 项目 | 方法 | 结果 |
| --- | --- | --- |
| 资源编译与链接 | `aapt2 compile` / `aapt2 link` | 通过 |
| Java 编译 | `javac -source 8 -target 8` | 通过（仅弃用 API 警告） |
| dex 生成 | `d8 --min-api 26` | 通过，约 50 KB |
| 签名 | `apksigner verify` | v2 / v3 通过 |
| 清单 | `aapt2 dump badging` | `versionCode 4`、`versionName 1.3.0`、包名与权限均正确 |
| 图标 | badging + APK 条目 | adaptive icon 与 5 组密度齐全 |
| 桥接逻辑 | `node --check` + 最小 DOM 模拟 | `onState` / `src` / `play` / `pause` / `ended` 全部通过 |
| 资源引用 | 解析 HTML 本地引用 | 12 个引用全部存在 |
| 真机运行 | — | **未验证**（本机无 adb 设备） |

产物：`HeoMusic.apk`，约 440 KB，`resources.arsc` 保持未压缩。字体资源移除后，包体积较 1.2.0 明显下降。

## 六、风险与遗留

1. **合规风险**：音源为网易云非公开接口与未授权直链，仅适合个人自用；上架应用商店需先取得授权。
2. **未做真机验证**：WebView 对 `<audio>` 的属性遮蔽依赖运行时行为，需在真机确认进度、歌词、切歌、锁屏控制的完整链路。
3. **厂商 ROM 差异**：自启动与后台锁定入口因品牌而异，`openAutoStartSettings()` 已覆盖主流品牌，未覆盖的会回退到应用详情页。
4. **音效保真度**：原生 `Equalizer` / `BassBoost` / `Virtualizer` 只能近似还原 Web Audio 的 6 种效果。
5. **锁屏封面缺失**：`MediaMetadata` 暂未设置 `ALBUM_ART`，锁屏只显示标题与歌手。
6. **通知进度**：未在通知栏展示播放进度条，避免高频刷新通知带来的耗电。

## 七、版本记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| 1.0.0 | 2026-11-07 | 首个可安装版本：原生前台播放服务、全套保活、WebView 桥接 |
| 1.1.0 | 2026-11-07 | 恢复 Font Awesome 原生图标；替换应用图标；授权流程改为自动串行；修复 6 项运行时隐患 |
| 1.2.0 | 2026-12-25 | 修复播放模式与音效；新增手动刷新、远程本地音乐同步、播放次数显示 |
| 1.3.0 | 2026-12-27 | 内嵌 SVG 图标；移除 Font Awesome 字体；压缩默认封面；队列按需渲染；封面与列表图片懒加载；主封面限制为 `400y400` |

## 八、构建环境

- JDK 17（OpenJDK）
- Android SDK Platform 35
- Android Build-Tools 35.0.0
- 无 Gradle、无 Maven、无 AndroidX
- 构建命令：`bash build.sh`
## 九、1.2.0 修复与功能补全

### 9.1 播放模式失效

根因：`MusicService.onTrackCompleted()` 在曲目结束后设置 3 秒兜底定时器，无条件按队列顺序 `skip(1)`；单曲循环时 JS 的 `A_PLAY` 没有清除 `completionPending`，3 秒后仍被强制切歌；顺序/随机模式也会被服务端的顺序兜底覆盖。此外 `loadTrack` 在设置音频源前会 `await getHighQualityCover()` 做网络封面解析，慢网下超过 3 秒即触发兜底。

修复：

- 新增 `A_SET_MODE`，JS 的 `setPlayMode` 同步当前模式到服务，并持久化；
- `A_PLAY` 与 `startPlayback()` 清除 `completionPending` 与兜底定时器；
- 兜底等待时间延长到 8 秒，并按 `playMode` 执行（单曲循环 seek 0 重播、随机模式随机取曲、顺序模式下一首）；
- `native-patch.js` 覆盖 `getHighQualityCover()` 为非阻塞，切歌立即生效；
- `stateJson` 增加 `mode`，Activity 重建后由 `bridge.onState` 恢复模式与 UI。

### 9.2 音效无响应

根因：`attachEffects` 只创建单个 `AudioEffect`，部分设备不支持或返回未启用，异常被静默吞掉；用户只能看到 UI 切换。

修复：

- 每种音效改为多组件组合（如重低音 = `BassBoost` + 低频 `Equalizer` + `LoudnessEnhancer`；现场感 = `PresetReverb` + 中频 `Equalizer`），每个组件独立 try/catch；
- 通过 `BridgeHub` 回传 `effect` 事件，JS 显示「音效已应用」或「当前设备不支持音效」；
- 切歌后静默重新应用当前音效，不重复弹提示。

### 9.3 手动刷新与远程本地音乐

- `config.js` 新增 `remoteConfigUrls`（代理优先、直连回退）与 `remoteConfigRefreshMs`（默认 10 分钟）；
- `player.js` 新增 `refreshAll()`、`_fetchRemoteConfigText()`、`_parseLocalMusicFromConfig()`、`_applyRefreshedPlaylist()`；
- 远程 `config.js` 用括号匹配 + 字段正则解析，不执行远程代码；
- 代理请求失败时回退 `JsBridge.fetchText()` 原生 HTTP 拉取；
- 播放列表头部（桌面端与移动端）新增刷新按钮，刷新后按 `song_key` 保留当前播放曲目与搜索点播歌曲。

### 9.4 播放次数显示

- `_queueItemHtml` 增加 `data-key` 与 `.queue-item-count`，`renderSearchResults` 增加 `.search-result-count`；
- `updateCountBadge(key)` 在计数生效时局部更新 DOM，不重建列表；
- `auth.js` 在登录同步、手动同步、开页静默合并后调用 `renderQueue()` 刷新次数；
- 数据源固定为本地 `PlayStats.counts`（实时），云端同步只负责合并。

## 十、1.3.0 前端性能优化

APK 内嵌的静态前端同步音乐馆网站的性能优化，同时保留 `bridge.js`、`native-patch.js`、远程配置和原生播放服务的专用逻辑。

### 10.1 图标与资源

- `index.html` 内嵌 16 个 SVG symbol，播放、暂停、列表、搜索、账户、音效、歌词和刷新等图标不再依赖字体文件。
- 删除本地 Font Awesome CSS 与 4 个 `woff2` 文件，减少 WebView 首屏请求与包体积。
- 默认封面压缩为 480×480 WebP，约 23 KB。

### 10.2 图片与列表渲染

- 网易云主封面和背景使用 `400y400`，列表与搜索缩略图使用 `100y100`。
- 队列和搜索图片添加 `loading="lazy"`、`decoding="async"` 以及固定宽高。
- 桌面队列面板与移动端队列抽屉在打开时才构建列表 DOM，首屏不预先创建数百个隐藏节点。

### 10.3 播放首屏与原生桥接

- `loadTrack` 不再等待歌词请求完成，歌词异步更新，播放器与封面可以更早显示。
- `native-patch.js` 保留原生播放包装，并同步将封面 URL 限制到 `400y400`。
- 版本升级为 `versionCode 4`、`versionName 1.3.0`。

### 10.4 验证与边界

- 通过 JavaScript 语法检查、桥接测试、远程配置测试、资源编译、Java 编译、D8、APK 签名和版本清单校验。
- 真机覆盖安装、锁屏控制、后台播放和厂商电池策略仍需在目标设备确认。

## 十一、1.3.0 安全与构建加固续接

在性能优化基础上，源码补充了 HTTPS-only WebView、关闭 file URL 跨域能力、关闭应用备份、原生远程配置主机白名单、禁用自动重定向，以及 Activity 销毁时的 WebView 释放。构建脚本启用严格模式，版本号唯一读取 AndroidManifest，并在 APK 生成后执行版本一致性检查。Node 静态测试、资源编译、Java 编译、D8、zipalign、签名与 badging 校验已通过。当前环境没有 adb 真机，播放链路和厂商后台策略仍需设备确认。
