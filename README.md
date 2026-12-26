# 屾哥AIGC · manju-aigc

面向短剧 / 漫剧带货与电商内容生产的 AI 创作平台：以商品与素材为起点，串联内容解析、文案与提示词生成、可视化工作流画布、图片 / 视频 / 配音生成、自动质检、成品导出与积分计费运营后台。

https://manju.shenge777.com/ 这个网站是我之前花钱买的一个漫剧带货平台，但是我没有完整的代码，无法进行个性化的调整，如果你不想部署，可以用这个。但是这个只是基础功能。跟我开源的这个比功能差了很多，但是方便不会编程的电商卖家应急使用。

> **许可声明**：本项目采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)，仅允许个人学习、研究等非商业用途，**禁止任何商业使用**。原模板部分的 MIT 声明保留在 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。

## 功能概览

- **商品与素材工作台**：商品建档、素材管理与多维度卖点提炼
- **内容解析与文案生成**：商品图 / 视频 / 链接解析，分镜、脚本、逐图提示词生成
- **可视化工作流画布**：22 节点画布与 6 套配方，支持 Run / Step 可恢复执行链
- **图片 / 视频 / 配音生产**：统一 `ai_tasks` 持久任务队列，支持多供应商主备渠道、轮询与成本归因
- **爆款复刻与漫剧生产线**：逐镜关键帧、图生视频、音轨处理、成片组装与导出包
- **质检与交付**：图片自动质检、渠道规格校验、成品交付与批量导出
- **积分与运营体系**：用户与代理体系、套餐 / 卡密 / 支付、计费矩阵、动态倍率、模型渠道配置与调用日志
- **多端形态**：Web 工作台、`/console` 创作台、管理后台，以及 Electron 桌面客户端

## 界面预览

![首页](./screenshots/home.jpg)

| 创作工作台 | 漫剧视频带货 |
| --- | --- |
| ![创作工作台](./screenshots/workbench.jpg) | ![漫剧视频带货](./screenshots/comic.jpg) |
| **场景工作台** | **电商主图视觉规划** |
| ![场景工作台](./screenshots/scenarios.jpg) | ![电商主图视觉规划](./screenshots/ecommerce.jpg) |

## 技术栈

- **框架**：Next.js 16（App Router）、React 19、TypeScript strict
- **样式**：Tailwind CSS v4 + shadcn/ui（Base UI）
- **数据**：PostgreSQL（Supabase 或任意 Postgres）+ Drizzle ORM + postgres.js
- **任务与构建**：内置任务 Worker（可独立进程）、esbuild 打包、sharp、ffmpeg / ffprobe
- **桌面端**：Electron
- **测试**：Vitest

## 快速开始

环境要求：Node.js 24+、PostgreSQL 数据库；视频处理相关功能需要安装 ffmpeg / ffprobe。

```bash
npm install

# 1. 配置环境变量
cp .env.example .env.local
# 编辑 .env.local，至少填写 DATABASE_URL 与 PAYMENT_CONFIG_SECRET

# 2. 初始化数据库（按 drizzle/ 迁移执行）
npx drizzle-kit migrate

# 3. 创建初始管理员（默认 admin / admin123456，可通过 ADMIN_USERNAME / ADMIN_PASSWORD 覆盖）
npm run seed:admin

# 4. 启动开发服务
npm run dev
```

启动桌面端（可选，另开终端）：

```bash
npm run desktop
```

生产模式：

```bash
npm run build
npm run start:prod

# 独立 Worker 模式：Web 进程设置 AI_TASK_WORKER=0，另起 worker 进程
npm run worker
```

> 模型供应商 Key、支付配置与渠道密钥均在管理后台配置并加密后写入数据库，请勿写入代码仓库。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 连接串（必填） |
| `PAYMENT_CONFIG_SECRET` | 支付私钥与上游密钥的加密密钥（32 字节 base64） |
| `MEDIA_DIR` | 媒体落盘目录，默认 `.data/uploads` |
| `AI_TASK_WORKER` | 设为 `0` 时关闭 Web 进程内 Worker |
| `DB_POOL_MAX` | 数据库连接池上限 |
| `PUBLIC_BASE_URL` | 对外访问地址 |
| `FFMPEG_PATH` / `FFPROBE_PATH` | ffmpeg / ffprobe 路径，留空使用 PATH |
| `SCENARIO_LEGACY_REDIRECT` | 旧入口跳转开关，设为 `0/false/off` 可回滚 |
| `TMPFILE_API_BASE` / `TMPFILE_USER_ID` / `TMPFILE_AUTH_TOKEN` | 临时文件托管配置（可选） |
| `STORAGE_LOCAL_ONLY` / `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | 对象存储相关配置（可选） |

完整示例见 [.env.example](./.env.example)。

## 常用脚本

```bash
npm run dev          # 开发模式
npm run build        # 生产构建（含独立 Worker 打包）
npm run start:prod   # 生产模式启动（standalone）
npm run worker       # 启动独立 Worker
npm run desktop      # 启动 Electron 桌面端
npm run lint         # ESLint
npm run typecheck    # TypeScript 类型检查
npm test             # Vitest 测试
npm run check        # lint + typecheck + build
```

## 目录结构

```text
src/
  app/              # 页面路由与 API 路由（含 /console、/admin、/api/*）
  components/       # 页面组件与 UI 基础组件
  server/           # 业务服务、数据库 schema、任务队列、供应商适配器
  lib/              # 工作流、配方、质检、导出等领域逻辑
  hooks/            # 自定义 React hooks
  types/            # TypeScript 类型定义
drizzle/            # 数据库迁移与快照
scripts/            # 构建、启动、Worker、种子数据脚本
tests/              # Vitest 自动化测试
desktop/            # Electron 桌面客户端
public/             # 静态资源
screenshots/        # README 界面预览截图
.agents/ .claude/   # 可选：Agent 辅助工作流
```

## 打赏&支持&交流群
<img width="300" height="411" alt="打赏支持" src="https://github.com/user-attachments/assets/ecb5ee00-7783-49c3-b6b6-d3057215b510" />
<img width="300" height="532" alt="QQ交流群" src="https://github.com/user-attachments/assets/ac795106-9a55-43c4-b615-1a59be5d7688" />



## 参与贡献

请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。安全漏洞请通过 [SECURITY.md](./SECURITY.md) 中的方式私下报告。

## 许可证

[PolyForm Noncommercial License 1.0.0](./LICENSE)

- 允许：个人学习、研究、实验、测试与非商业组织使用；可修改与再分发。
- 禁止：任何商业用途；不得用于商业产品、商业服务或预期商业应用。
- 再分发时须附带本许可条款与 `Required Notice` 声明。

原模板 MIT 许可见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
