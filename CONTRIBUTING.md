# 贡献指南

感谢你关注 **屾哥AIGC · manju-aigc**。在提交 Issue 或 Pull Request 前，请注意：

## 许可前提

本项目采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)，仅限个人学习、研究等非商业用途，禁止任何商业使用。提交贡献即表示你同意你的贡献按同一许可发布，并确认其不包含任何商业机密、真实密钥或个人敏感数据。

## 反馈问题

- 提交 Issue 前请先搜索是否已有相同问题。
- Bug 报告请包含：复现步骤、期望行为、实际行为、运行环境（Node 版本、操作系统、数据库类型）。
- 请勿在公开 Issue 中粘贴数据库连接串、API Key、支付密钥或用户隐私信息。

## 提交代码

1. Fork 仓库并从 `main` 创建分支，例如 `fix/xxx` 或 `feat/xxx`。
2. 安装依赖：`npm ci`。
3. 修改代码并补充或更新相关测试。
4. 提交前在本地执行：

```bash
npm run lint
npm run typecheck
npm test
```

5. 发起 Pull Request，清晰说明变更内容、原因与验证方式。

## 开发约定

- TypeScript strict，不使用 `any`。
- 新增业务逻辑优先补充到 `tests/` 下的 Vitest 用例。
- 模型供应商密钥、支付配置等敏感信息必须在管理后台配置，禁止写入代码、测试夹具或文档。
- 未经允许请勿提交真实商家数据、真实订单截图或内部规划文档。
