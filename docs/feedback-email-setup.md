# 问题反馈邮件配置

GLM 筛查与邮件确认的可选接线见 [feedback-triage-setup.md](feedback-triage-setup.md)。默认关闭，新增迁移/密钥/变量未配置时，现有发信流程保持原样。

## 当前状态

界面和后端已支持反馈邮件。用户于 2026-10-06 确认收件邮箱已验证；测试 Worker 已设置发件和收件地址 secret，并配置邮件绑定。未启用时接口返回 503，保留弹窗中的输入。

Email Routing 和收件地址验证由用户在控制台完成。本机 Wrangler 的邮件管理查询仍被拒绝，因此通过测试 Worker 的实际发送结果验收；不自动修改 DNS 或生产配置。

## 用户在控制台操作

1. 登录 Cloudflare，选择 `classdesk.date`。
2. 打开 Email / Email Routing，按向导启用。
3. 在 Destination addresses（目标地址）添加自己的收件邮箱。
4. 打开收到的 Cloudflare 验证邮件，点击验证链接。
5. 告知已验证，再配置以下 Worker 绑定并验收真实送达。

## 测试 Worker 接线

仅在收件地址验证、发件域名就绪后，为 `classdesk-test` 添加以下绑定；不要自动同步到生产。

```jsonc
"send_email": [
  {
    "name": "FEEDBACK_EMAIL",
    "allowed_sender_addresses": ["feedback@classdesk.date"]
  }
]
```

- `FEEDBACK_FROM`：发件地址，例如 `feedback@classdesk.date`，域名必须已启用 Email Routing。
- `FEEDBACK_TO`：用户确认并已验证的收件邮箱。
- 收件邮箱不放在前端资源、真实资料不写入仓库；可使用 Worker secret 保存地址。绑定限制发件地址；后端固定读取收件 secret，客户端不能指定收件人。Cloudflare 仅允许发送到账号内已验证的目标地址。
- 重新部署后，使用用户明确授权的测试反馈验证邮箱收件；Workers 邮件服务接受请求不等于最终收件箱送达。

## 数据与额度

- 动画、倾斜、反光及打开弹窗不请求服务器。
- 每次提交一次 Worker 请求；后端鉴权后，原子更新一个账号的节流状态，发送一封邮件，再写一条不含正文的审计记录。会话需要续期时沿用既有续期写入。
- 每账号每日至多 5 次提交尝试，两次至少间隔 1 分钟；邮件未配置时不写节流记录。
- 按用户新增反馈记录要求，正文和发送状态存入 D1（每账号最近 50 条）；不存入 R2 或应用日志，不调用 AI。D1 还保存每账号一条节流配置及不含正文的审计事件。邮件发送失败时返回错误，用户可稍后重试。
- 官方当前说明：发给已验证目标地址在免费计划也免费，不计邮件套餐额度；Workers Free 每天 100,000 次动态请求，D1 每天 5,000,000 行读、100,000 行写。100 次反馈约 100 次 Worker 请求，通常约 400 次业务行写（节流、记录插入、状态更新和审计，不含记录淘汰、索引维护及会话续期），不使用 R2。

来源：[Email Service pricing](https://developers.cloudflare.com/email-service/platform/pricing/)、[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)、[Send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/)。


## 主线配置声明与生产上线

`wrangler.jsonc` 已包含与测试相同的反馈邮件绑定声明，但没有收件 secret，也不复制测试 Worker 的 secrets。Cloudflare Workers Builds 会在 `main` 更新后自动部署。合并前需在生产 Worker 单独设置 `FEEDBACK_FROM` / `FEEDBACK_TO`，应用 `0014_feedback_records.sql`，按单独授权部署并验收。


2026-10-06 用户授权生产上线后：正式 Worker 已独立设置 `FEEDBACK_FROM` / `FEEDBACK_TO` secrets，正式 D1 已应用 0014。配置与结构已复核；未额外向真实收件人发送验证邮件，实际收件仍由用户提交反馈后确认。
