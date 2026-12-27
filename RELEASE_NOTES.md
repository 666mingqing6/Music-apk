## HeoMusic Android 1.3.2

### 修复

- **真机播放无响应 / 进度条不走**：在 `usesCleartextTraffic=false` 安全策略下，`MediaPlayer` 原先的 `setDataSource(Context, Uri, headers)` 对普通 HTTPS 音频地址报 `No content provider`，且 meting-api → CDN 的重定向链末端为 HTTP 地址而被明文策略阻断。现改为异步解析受限 HTTPS 重定向链（最多 6 跳、HTTP Location 升级 HTTPS、用 `prepareGeneration` 丢弃过期解析）后调用 `setDataSource(String)`，不放松明文流量限制。
- 真机已验证：点击播放后音频正常出声、进度条连续前进，暂停/恢复/切歌均正常，`MediaSession` 处于 `PLAYING` 状态。

### 升级说明

- 与 v1.3.1 使用同一份持久化签名证书，可直接覆盖安装，无需卸载。

### 验证

- `node --check`、全部 Node 夹具测试与 `check_release_invariants.js` PASS；稳定签名构建通过 `aapt2 dump badging` 与 `apksigner verify`（v2/v3）。

---

## HeoMusic Android 1.3.1

### 签名与升级说明

- 本版本切换到持久化 APK 签名证书。由于 v1.3.0 使用的临时证书无法复用，已经安装 v1.3.0 的设备需要卸载一次，再安装 v1.3.1。
- 从 v1.3.1 起，本地构建与 GitHub Actions 使用同一份持久化签名证书，后续版本可以直接覆盖安装。
- 本地运行 `build.sh` 时，需让 `keystore/debug.keystore` 与 `SIGNING_STORE_PASS`、`SIGNING_KEY_ALIAS`、`SIGNING_KEY_PASS` 三个环境变量对应同一份签名材料。
- CI 需要配置 `SIGNING_KEYSTORE_BASE64`、`SIGNING_STORE_PASS`、`SIGNING_KEY_ALIAS` 和 `SIGNING_KEY_PASS` 四个 Actions Secrets。不要把 keystore 或密码提交到仓库。

### 性能优化

- 前端图标改为内嵌 SVG，移除 Font Awesome CSS 与字体资源。
- 默认占位封面压缩，网易云主封面限制为 `400y400`。
- 播放队列改为打开桌面面板或移动端抽屉时按需渲染，队列与搜索封面启用懒加载并声明尺寸。
- 保留原生前台播放、播放模式、音效、刷新、播放次数和后台保活功能。

### 验证

- 已通过 JavaScript 语法检查、APK 构建、`aapt2 dump badging` 与 `apksigner verify`。
- 真机播放、锁屏和厂商后台策略仍需在目标设备确认。

---

## HeoMusic Android 1.3.0

### 性能优化

- 前端图标改为内嵌 SVG，移除 Font Awesome CSS 与字体资源。
- 默认占位封面压缩，网易云主封面限制为 `400y400`。
- 播放队列改为打开桌面面板或移动端抽屉时按需渲染，队列与搜索封面启用懒加载并声明尺寸。
- 保留原生前台播放、播放模式、音效、刷新、播放次数和后台保活功能。

### 验证

- 已通过 JavaScript 语法检查、APK 构建、`aapt2 dump badging` 与 `apksigner verify`。
- 真机播放、锁屏和厂商后台策略仍需在目标设备确认。

---

## HeoMusic Android 1.2.0

### 修复

- **播放模式**：顺序播放、单曲循环现在正确生效。根因是服务端在曲目结束后 3 秒按队列顺序兜底切歌，且 `A_PLAY` 未清除兜底标记；现已按当前模式执行兜底，并把等待时间延长到 8 秒。
- **音效**：重写原生音效链路，改为 `Equalizer` / `BassBoost` / `Virtualizer` / `PresetReverb` / `LoudnessEnhancer` 组合，逐项容错并回传结果；不支持的设备会明确提示，不再静默失效。
- **切歌卡顿**：封面解析不再阻塞 `loadTrack`，自动下一首响应更快。
- 后台通知栏切歌后界面同步、Activity 重建恢复当前曲目等稳定性修复。

### 新增

- **播放列表手动刷新按钮**（桌面端与移动端各一个）：重新拉取云端网易云歌单与远程本地音乐，完成后提示刷新数量。
- **本地音乐随上游 `config.js` 自动更新**：代理优先、直连回退、原生 HTTP 兜底；启动时自动检查（10 分钟 TTL），也可手动强制刷新。
- **每首歌显示播放次数**（播放列表 + 搜索结果）：本地计数实时更新，手动同步云端后列表自动刷新；以本地数据为准。
- 播放模式与音效状态随服务持久化，界面重建后自动恢复。

### 安装

下载 `HeoMusic.apk` 安装。使用自签名调试证书，需要允许「未知来源」安装。

```bash
adb install -r HeoMusic.apk
```

### 首次启动

请依次完成三项授权，否则锁屏或长时间播放可能被系统中断：

1. 通知权限（常驻播放通知）
2. 忽略电池优化
3. 厂商设置中的「自启动 / 后台运行 / 锁定任务」

### 系统要求

Android 8.0（API 26）及以上，安装包约 1.1 MB。

### 已知限制

- 尚未进行真机自动化测试，运行时行为需在设备上确认
- 音源来自第三方接口，仅适合个人自用，不建议上架应用商店
- 音效为原生 AudioEffect 近似实现，听感与原网页版 Web Audio 不完全一致
- 使用调试签名，正式分发请替换为自己的 keystore

### 反馈

如遇播放中断、通知栏异常或界面不同步，请附上 `adb logcat -s HeoMusic` 日志提交 Issue。

### 源码安全加固

- WebView 禁止混合内容和 file URL 跨域访问，应用关闭明文流量与备份。
- 原生远程配置回退限制为 HTTPS 允许主机，并关闭自动重定向。
- 构建脚本从 Manifest 读取唯一版本号并校验 APK 版本。
- 本批补丁已完成静态构建和签名验证。现有 v1.3.0 Release 已存在，是否升为新版本发布需另行决定。
