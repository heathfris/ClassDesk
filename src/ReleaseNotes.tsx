import { useEffect, useRef, useState } from "react";
import { version } from "../package.json";

const releases = [
  {
    version,
    date: "2026-11-30",
    title: "解决了已知的问题",
  },
  {
    version: "0.3.6",
    date: "2026-10-13",
    title: "新增学生完成详情",
    changes: [
      "班长和教师可查看学生的作业、练习、测试及共计完成情况，展开任务明细与提交名单。",
      "支持折线图、柱状图和面积图，按人数、份数或完成率查看趋势。",
      "补齐历史台账结果，任务按日期倒序展示；预览账号继续保护身份信息。",
    ],
    note: "台账历史保留勾选结果，没有真实提交时间；同日同类型已有任务时不重复计入。",
  },
  {
    version: "0.3.4",
    date: "2026-10-13",
    title: "新增考勤码签到",
    changes: [
      "管理员创建考勤时，可选择地理位置签到或考勤码签到。",
      "系统自动生成两位考勤码，学生输入正确码即可签到，无需定位。",
    ],
    note: "两种方式均保留开放与截止时间，请在签到时间内完成。",
  },
  {
    version: "0.3.3",
    date: "2026-10-12",
    title: "签到定位优化",
    changes: ["优化签到定位"],
  },
  {
    version: "0.3.2",
    date: "2026-10-10",
    title: "作业提交与更新公告",
    changes: [
      "压缩包上传上限提高至 200 MiB，继续支持 ZIP、RAR、7Z。",
      "任务截止后移入回收站，从实际移入起保留 36 小时；期满后自动清理任务及关联文件，请及时下载。",
      "新增更新公告入口。有未读公告时，喇叭右上角显示蓝点，打开后消失。",
    ],
    note: "已在回收站的任务保留原删除时间；提交结果、完成率台账与操作记录继续保留。",
  },
  {
    version: "0.3.1",
    date: "2026-10-08",
    title: "考勤使用优化",
    changes: ["调整默认教室签到中心。", "定位签到截止后自动归档。", "修复完成点名后再次保存报错的问题。"],
  },
  {
    version: "0.3.0",
    date: "2026-10-07",
    title: "反馈处理优化",
    changes: ["完善问题反馈记录与处理通知。", "优化反馈处理速度，需确认的建议通过邮件确认。"],
  },
];

function ReleaseDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current!;
    const previous = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  return <dialog ref={dialogRef} className="feedback-backdrop release-backdrop" aria-labelledby="release-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="login-panel release-panel">
      <button type="button" className="feedback-close" aria-label="关闭更新公告" onClick={onClose}>×</button>
      <h2 id="release-title">更新公告</h2>
      <p className="release-intro">近期的功能调整与使用提醒</p>
      <div className="release-list">{releases.map((release, index) => <article className="release-entry" key={release.version}>
        <header><span className={`release-version${index === 0 ? " latest" : ""}`}>v{release.version}</span><time dateTime={release.date}>{release.date}</time></header>
        <h3>{release.title}</h3>
        {release.changes && <ul>{release.changes.map((change) => <li key={change}>{change}</li>)}</ul>}
        {release.note && <p className="release-note">{release.note}</p>}
      </article>)}</div>
    </section>
  </dialog>;
}

export default function ReleaseNotes({ accountId }: { accountId: string }) {
  const storageKey = `classdesk:release-notes:${accountId}`;
  const [readVersion, setReadVersion] = useState(() => {
    try { return localStorage.getItem(storageKey); } catch { return null; }
  });
  const [open, setOpen] = useState(false);
  function show() {
    setOpen(true);
    setReadVersion(version);
    try { localStorage.setItem(storageKey, version); } catch { /* Keep the current view usable when storage is unavailable. */ }
  }

  return <>
    <button type="button" className="release-button" aria-label="更新公告" title="更新公告" aria-haspopup="dialog" onClick={show}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 9h5l9-5v16l-9-5H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z" />
        <path d="m6 15 1 5h3l-1-5M21 9v6" />
      </svg>
      {readVersion !== version && <i className="release-unread" role="status" aria-label="有未读更新公告" />}
    </button>
    {open && <ReleaseDialog onClose={() => setOpen(false)} />}
  </>;
}
