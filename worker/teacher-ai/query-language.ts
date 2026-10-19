// Local, explicit read-language aliases only. Unknown residual text is still
// checked by the full privacy admission grammar; never delete a private tail.
export function normalizeReadPhrasing(text: string) {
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
