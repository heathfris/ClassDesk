// @vitest-environment node
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { expect, it } from "vitest";

it("constructs all provider requests in the actual Workers runtime without following redirects", async () => {
  const bundle = await build({ entryPoints: ["worker/feedback/api.ts"], bundle: true, write: false, format: "esm", platform: "browser" });
  const script = bundle.outputFiles[0].text + `
export default { async fetch(incoming) {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    const request = new Request(url, init);
    requests.push(request.redirect);
    if (new URL(incoming.url).pathname === '/redirect') return new Response(null, {status: 302, headers: {Location: 'https://untrusted.example.test'}});
    if (String(url).includes('bigmodel.cn')) return Response.json({choices: [{finish_reason: 'stop', message: {content: JSON.stringify({decision: 'candidate', kind: 'improvement', title: '任务分类筛选', observed: '', steps: [], expected: '支持分类筛选', missing: [], reason: '功能建议', duplicateNumber: null})}}], usage: {total_tokens: 500}});
    return request.method === 'POST' ? Response.json({number: 1}, {status: 201}) : Response.json([]);
  };
  const env = {FEEDBACK_GITHUB_REPOSITORY: 'synthetic/repo', FEEDBACK_GITHUB_TOKEN: 'synthetic-token', GLM_API_KEY: 'synthetic-key', GLM_MODEL: 'glm-4.5-air'};
  try {
    await listIssues(env, 'open');
    await postIssue(env, '合成标题', '合成正文');
    await screenFeedback(env, modelPayload(env, '希望增加分类筛选', '任务', [], []), [], []);
    return Response.json({requests});
  } catch(error) { return Response.json({error: error.message}, {status: 500}); }
}};`;
  const runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script, compatibilityDate: "2026-09-14" }));
  try {
    const response = await runtime.dispatchFetch("http://synthetic.test");
    const result = await response.json();
    expect(result).toEqual({ requests: ["manual", "manual", "manual"] });
    expect(response.status).toBe(200);
    const redirected = await runtime.dispatchFetch("http://synthetic.test/redirect");
    expect(await redirected.json()).toEqual({ error: "github_read_302" });
  } finally { await runtime.dispose(); }
});
