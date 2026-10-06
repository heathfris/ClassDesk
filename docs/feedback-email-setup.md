# 问题反馈邮件配置

## 当前状态

界面和后端已支持反馈邮件，但收件邮箱与 Cloudflare 邮件绑定尚未配置。未启用时接口返回 503，保留弹窗中的输入，不显示虚假的发送成功。

本次用户要求邮件配置留到最后，因此没有启用邮件服务、修改域名 DNS、添加收件人或发送真实邮件。当前 Wrangler OAuth 缺少 `email_routing:write` 和 `email_sending:write` 权限，只读查询被 Cloudflare 拒绝。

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
    "destination_address": "<verified-recipient>"
  }
]
```

- `FEEDBACK_FROM`：发件地址，例如 `feedback@classdesk.date`，域名必须已启用 Email Routing。
- `FEEDBACK_TO`：用户确认并已验证的收件邮箱。
- 收件邮箱不放在前端资源、真实资料不写入仓库；可使用 Worker secret 保存地址。绑定仅允许指定收件地址。
- 重新部署后，使用用户明确授权的测试反馈验证邮箱收件；Workers 邮件服务接受请求不等于最终收件箱送达。

## 数据与额度

- 动画、倾斜、反光及打开弹窗不请求服务器。
- 每次提交一次 Worker 请求；后端鉴权后，原子更新一个账号的节流状态，发送一封邮件，再写一条不含正文的审计记录。会话需要续期时沿用既有续期写入。
- 每账号每日至多 5 次提交尝试，两次至少间隔 1 分钟；邮件未配置时不写节流记录。
- 反馈正文只发送邮件，不存入 D1、R2 或应用日志，不调用 AI；D1 仅有每账号一条小配置及不含正文的审计事件。邮件发送失败时返回错误，用户可稍后重试。
- 官方当前说明：发给已验证目标地址在免费计划也免费，不计邮件套餐额度；Workers Free 每天 100,000 次动态请求，D1 每天 5,000,000 行读、100,000 行写。100 次反馈约 100 次 Worker 请求，通常 200 次业务行写（节流和审计，不含既有会话续期及索引开销），不使用 R2。

来源：[Email Service pricing](https://developers.cloudflare.com/email-service/platform/pricing/)、[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)、[Send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/)。
