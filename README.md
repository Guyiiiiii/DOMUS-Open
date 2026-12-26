# DOMUS Open

把文件、照片、影音和家庭网络放进同一个自托管空间。可以先打开离线演示，再选择要连接的服务。

<p align="center">
  <a href="../../releases/download/v1.0.0/DOMUS.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/film.jpg">
      <img alt="DOMUS 原版界面短片。山湖首页、相册、影音、节点测速与移动端，均使用演示数据" src="docs/media/trailer.webp" width="100%">
    </picture>
  </a>
</p>

**[下载完整宣传片](../../releases/download/v1.0.0/DOMUS.mp4)**　·　**[下载离线演示](../../releases/download/v1.0.0/DOMUS-Open-demo.html)**　·　[版本与校验值](../../releases/tag/v1.0.0)　·　[配置指南](docs/configuration.md)

宣传片长 32.5 秒，1080p，60 fps，含原创配乐。镜头取自 DOMUS 原版前端在隔离环境中的操作，文件、账户、影视条目和延迟均为虚构数据。开源版独立构建，保留山湖首页和主要操作，部分布局、服务连接和移动导航有差异。

## 先试一遍

下载 `DOMUS-Open-demo.html`，保存后用现代浏览器打开。演示不需要登录或联网，刷新即复原。上传、下载和节点切换均已停用。

1. 在首页用左右箭头切换六张封面。手机可以轻扫，右上角的月亮可以切换外观。
2. 进入「文件 → 旅行手记」，搜索「清单」，打开文本预览。
3. 打开相册中的「湖边小屋」，点一下爱心，再去「我的收藏」里找它。
4. 打开「网络」，搜索「青岚」，点「筛选测速」。等进度到 4 / 4，比较四个延迟值。「当前」仍在青岚 01。

![开源版桌面首页和手机相册](docs/media/preview.jpg)

## 功能

| 入口 | 可以做什么 | 使用条件 |
| --- | --- | --- |
| 首页与家庭概览 | 切换风景和明暗外观，查看设备、流量趋势、存储与服务状态 | 概览由右上方折线图进入，真实指标需要相应采集源 |
| 文件 | 浏览目录、搜索、预览、上传和下载，同名上传会提示冲突 | 初始化后使用独立文件目录 |
| 相册 | 浏览照片、按名称搜索、收藏、创建相册和翻页 | 可直接浏览常用图片，缩略图与分析可按需配置 |
| 影音 | 浏览媒体库、查看播放进度、续播和选择字幕 | 连接自己的 Emby，任务和队列可选接 MoviePilot |
| 网络 | 查看策略组，测单个、全部或筛选出的节点，可中途停止 | 接入兼容的 Mihomo 控制器并明确授权 |
| 家庭 | 管理成员、角色、可用功能、配额和共享空间 | 由所有者配置，成员使用自己的身份 |
| 设置与运维 | 查看健康检查、任务和配置备份，设置服务连接 | 数据保存在本机，第三方服务单独启用 |
| 能源与助手 | 查看功率和告警、配置模型服务、跟踪用量与预算 | 需要经授权的传感器或模型服务 |

### 节点测速测的是什么

数字表示节点请求固定 HTTP 204 测试地址的延迟，单位为毫秒。它不能代表下载带宽。一次最多并发 4 个节点，超时和失败会单独标出。测速本身不会切换线路，切换需要另行确认。

<details>
<summary>查看四个节点的模拟测速结果</summary>

![四个模拟延迟结果，青岚 01 保持为当前节点](docs/media/network.jpg)

</details>

## 本机运行

使用 Node.js 24.24.0 或更高版本和 pnpm 11.25.0。在解压后的项目根目录执行以下命令。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
pnpm run init
pnpm start
```

初始化时在终端输入两次新密码。打开 [本机页面](http://127.0.0.1:4100/)，用 `owner` 和刚设的密码登录。已有数据目录只需构建和启动，初始化不会覆盖已有账号。

默认仅监听本机回环地址。普通文件、配置和备份的范围见[数据目录说明](docs/configuration.md)。仓库不含可直接连接的家庭设备、订阅、第三方账户或部署凭据。

## 开发与验证

| 命令 | 用途 |
| --- | --- |
| `pnpm run demo` | 在本机 4101 端口打开独立演示服务 |
| `node tools/demo.mjs --build-only` | 生成可单独分发的 `dist-demo/index.html` |
| `pnpm run type` | 检查 TypeScript |
| `pnpm run test` | 在临时目录测试账号、文件访问、节点权限、并发与传输逻辑 |
| `pnpm run check` | 对照发布清单检查文件、链接、媒体元数据和常见敏感信息 |

浏览器端使用 React 和 TypeScript，服务端使用 Node.js。入口分别为 [src/main.tsx](src/main.tsx) 和 [server.mjs](server.mjs)。[离线数据](src/sample.ts)与[节点延迟模块](backend/node-delay.mjs)分离。

## 许可

创作者 **guyi**。项目采用 [MIT 许可证](LICENSE)。第三方依赖保留各自的许可证。提交反馈前请阅读[隐私与安全说明](SECURITY.md)。
