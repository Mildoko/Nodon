/** 课程包共用的打印/排版样式（两门课共用，避免两处慢慢分叉） */
export const SHARED_CSS = `
  :root{ --ink:#1F2937; --line:#3B2A1A; --paper:#FFFDF6; }
  *{ box-sizing:border-box; }
  body{ margin:0; font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif; color:var(--ink); background:#F5F3EE; }
  main{ max-width:900px; margin:0 auto; padding:20px 18px 60px; }
  h1{ font-size:22px; margin:0 0 6px; }
  .meta{ display:flex; flex-wrap:wrap; gap:14px; font-size:13px; color:#5B4636; margin-bottom:6px; }
  .meta b{ color:var(--line); }
  .goal{ font-size:14px; background:#EAF6FF; border-left:4px solid #0EA5E9; padding:10px 12px; margin:12px 0 18px; }
  h2{ font-size:15px; letter-spacing:1px; text-transform:uppercase; color:var(--line); margin:24px 0 10px; }
  .seg{ border:3px solid var(--line); background:var(--paper); box-shadow:0 3px 0 var(--line); padding:12px 14px; margin-bottom:12px; }
  .seg-head{ display:flex; align-items:baseline; gap:10px; border-bottom:2px solid var(--line); padding-bottom:6px; margin-bottom:8px; }
  .seg-index{ background:var(--line); color:#fff; width:22px; height:22px; display:inline-flex; align-items:center; justify-content:center; font-size:13px; }
  .seg-title{ font-weight:700; font-size:15px; }
  .seg-time{ margin-left:auto; font-size:12px; background:#FDE68A; border:2px solid var(--line); padding:1px 7px; }
  dl{ margin:0; display:grid; grid-template-columns:6.5em 1fr; gap:6px 12px; font-size:13.5px; line-height:1.7; }
  dt{ color:#8A5A36; }
  dd{ margin:0; }
  .seg-ref{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; color:#6B7280; }
  .sheet{ border:4px solid var(--line); background:#fff; padding:18px 20px; margin-top:8px; }
  .sheet h3{ margin:0 0 4px; font-size:18px; }
  .sheet .sheet-meta{ display:flex; gap:18px; font-size:13px; color:#5B4636; margin-bottom:14px; }
  .wq{ margin-bottom:16px; }
  .wq-title{ font-weight:700; font-size:14px; }
  .wq-prompt{ font-size:13px; color:#374151; margin:2px 0 6px; }
  .wline{ border-bottom:1.5px dashed #9CA3AF; height:24px; }
  .wfields{ display:flex; flex-wrap:wrap; gap:18px; font-size:13px; margin:4px 0 8px; }
  .wfield b{ font-weight:600; color:#374151; }
  .toolbar{ display:flex; gap:10px; align-items:center; margin:16px 0; flex-wrap:wrap; }
  .toolbar button, .toolbar a.btn{ font:inherit; font-size:14px; padding:8px 14px; border:3px solid var(--line);
    background:#6BBF59; box-shadow:0 3px 0 var(--line); cursor:pointer; text-decoration:none; color:inherit; }
  .toolbar a.btn{ background:#fff; }
  .toolbar .hint{ font-size:12px; color:#6B7280; }
  table.schedule{ width:100%; border-collapse:collapse; background:#fff; font-size:13.5px; }
  table.schedule th, table.schedule td{ border:2px solid var(--line); padding:8px 10px; text-align:left; vertical-align:top; }
  table.schedule th{ background:#FDE68A; font-size:13px; }
  table.schedule td.num{ width:2.2em; text-align:center; font-weight:700; }
  .unitbox{ border:4px solid var(--line); background:var(--paper); box-shadow:0 4px 0 var(--line); padding:14px 16px; margin-bottom:16px; }
  .unitbox h2{ margin:0 0 8px; font-size:17px; text-transform:none; letter-spacing:0; }
  .coverage{ display:flex; flex-wrap:wrap; gap:6px; margin:6px 0 0; padding:0; list-style:none; }
  .coverage li{ font-size:12px; background:#DCFCE7; border:2px solid #16A34A; padding:2px 8px; }
  @media print{
    body{ background:#fff; }
    .toolbar, .seg, h2, .goal, .meta, h1, .unitbox, table.schedule { display:none !important; }
    main{ padding:0; max-width:none; }
    .sheet{ border:0; padding:0; }
    .wline{ border-bottom:1px solid #6B7280; }
  }
`;
