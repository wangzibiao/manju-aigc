<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# manju-aigc

面向短剧 / 漫剧带货与电商内容生产的 AI 创作平台。项目基于 Next.js 16 + React 19 + Drizzle/PostgreSQL，包含 Web 工作台、管理后台、任务队列 / 独立 Worker 与 Electron 桌面端。

**许可**：PolyForm Noncommercial License 1.0.0，仅限个人学习、研究等非商业用途，禁止任何商业使用。

## Tech Stack

- **Framework:** Next.js 16 (App Router, React 19, TypeScript strict)
- **UI:** shadcn/ui (Base UI), Tailwind CSS v4, Lucide React
- **Data:** PostgreSQL + Drizzle ORM + postgres.js
- **Media:** ffmpeg / ffprobe, sharp
- **Tests:** Vitest
- **Desktop:** Electron

## Commands

- `npm run dev` — 启动开发服务
- `npm run build` — 生产构建（含 Worker 打包）
- `npm run start:prod` — 以 standalone 方式启动生产服务
- `npm run worker` — 启动独立任务 Worker
- `npm run desktop` — 启动 Electron 桌面端
- `npm run lint` — ESLint 检查
- `npm run typecheck` — TypeScript 检查
- `npm test` — 运行 Vitest 测试
- `npm run check` — lint + typecheck + build

## Code Style

- TypeScript strict mode，不使用 `any`
- 具名导出；组件使用 PascalCase，工具函数使用 camelCase
- Tailwind utilities 或局部 CSS；仅在行为需要动态值时使用内联样式
- 2 空格缩进，移动端优先

## Security & Data Rules

- 数据库连接串、上游 API Key、支付私钥等只能放在 `.env.local` 或管理后台配置，禁止硬编码、写入测试夹具或提交到仓库。
- 新增数据库变更需在 `drizzle/` 生成迁移并审查 SQL。
- 提交前确认不包含 `docs/`、`ht_api/`、`.data/`、`.backup/`、日志、本地缓存和真实商家数据。
- 新业务逻辑请补充 `tests/` 下的 Vitest 用例。
