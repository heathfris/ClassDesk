export type PublicationKind = "作业" | "练习" | "测试" | "任务";
// A public read question, not authorization to publish anything. Full privacy
// admission still checks the entire residual input after this local rewrite.
export function normalizePublicationQuestion(text: string) {
  return text.replace(/(?:(?:一共|总共|总计|累计)\s*)?(?:发布了|发布过|发了|发过|布置了|布置过)\s*(?:几次|多少次|几份|多少份|几个|多少个)\s*(作业|练习|测试|任务)/g, "查询累计已发布$1次数");
}
export function publicationCountKind(text: string): PublicationKind | undefined {
  const matches = [...text.matchAll(/查询累计已发布(作业|练习|测试|任务)次数/g)];
  if (matches.length !== 1) return undefined;
  // Only a count question plus a date scope. Extra operations or time-of-day
  // filters must not disappear into this narrower query.
  const rest = text.replace(matches[0][0], "");
  if (!/^(?:请|帮我|麻烦|查询|统计|查一下|看看|看|一下|只|仅|本周|上周|这周|最近|近|过去|内|今天|昨天|前天|从|到|至|的|了|吗|呢|\d{4}-\d{2}-\d{2}|(?:\d+|[零一二三四五六七八九十两]+)(?:年|月|日|天|周)|[\s，,。；;：:？！?!])*$/.test(rest)) return undefined;
  return matches[0][1] as PublicationKind;
}
export function unboundedPublicationCount(text: string) {
  return !!publicationCountKind(text) && text
    .replace(/查询累计已发布(?:作业|练习|测试|任务)次数/g, "")
    .replace(/请|帮我|麻烦|一下|统计|查询|查一下|看看|看|的|了|吗|呢|[\s，,。；;：:？！?!]/g, "") === "";
}

// Local, explicit read-language aliases only. Unknown residual text is still
// checked by the full privacy admission grammar; never delete a private tail.
export function normalizeReadPhrasing(text: string) {
  text = normalizePublicationQuestion(text);
  if (/删除|销毁|清空|更改学生|创建|新增|添加|录入|新建|编辑|停用|恢复|重置|发布|改期|改到/.test(text)) return text;
  return text
    .replace(/瞅瞅|瞧瞧/g, "看")
    .replace(/收齐了吗|交齐了没/g, "是否全部已交")
    .replace(/怎么样|咋样|啥情况|情况如何/g, "情况")
    .replace(/捋一捋|捋捋/g, "整理")
    .replace(/说说|讲讲/g, "说明")
    .replace(/整一份|弄一份/g, "生成一份")
    .replace(/做个汇总/g, "生成汇总")
    .replace(/有啥/g, "有哪些")
    .replace(/不用导出/g, "不要导出")
    .replace(/别动数据/g, "不要修改数据");
}
