// Calendar: month grid, week columns and a year of mini-months, with a day panel.
import { html, useEffect, useRef } from '../vendor/preact-htm.js';
import { call } from '../api.js';
import * as Day from '../day.js';
import { S, set, run, navigate, openSheet, openMenu, duplicateToToday, CATS, CAT_LABEL, CAT_COLOR, modalityIcon } from '../store.js';
import { Icon, Chip, Seg, Select, useLoad, useWidth, confirmPlanned } from '../components.js';
import { ConfirmRow } from './log.js';

const ls = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
function cal() {
  if (!S.cal) S.cal = { mode: ls('calendarMode', 'month'), weekends: ls('calendarShowWeekends', true), anchor: Day.today(), selected: Day.today(),
    detail: true, hidden: [], who: '' };
  return S.cal;
}
function put(p) {
  const c = { ...cal(), ...p };
  if ('mode' in p) localStorage.setItem('calendarMode', JSON.stringify(c.mode));
  if ('weekends' in p) localStorage.setItem('calendarShowWeekends', JSON.stringify(c.weekends));
  set({ cal: c });
}

function range(c) {
  if (c.mode === 'month') { const f = Day.startOfMonth(c.anchor); const gs = Day.add(f, -Day.weekday(f)); return [gs, Day.add(gs, 41)]; }
  if (c.mode === 'week') { const ws = Day.monday(c.anchor); return [ws, Day.add(ws, 6)]; }
  const y = Day.year(c.anchor);
  return [`${y}-01-01`, `${y}-12-31`];
}
function title(c) {
  if (c.mode === 'month') return Day.monthTitle(c.anchor);
  if (c.mode === 'week') { const [a, b] = range(c); return `${Day.medium(a)} – ${Day.medium(b)}`; }
  return String(Day.year(c.anchor));
}
function step(n) {
  const c = cal();
  if (c.mode === 'month') put({ anchor: Day.addMonths(c.anchor, n) });
  else if (c.mode === 'week') put({ anchor: Day.add(c.anchor, 7 * n) });
  else {
    const y = Day.year(c.anchor) + n, md = c.anchor.slice(5);
    put({ anchor: md === '02-29' ? `${y}-02-28` : `${y}-${md}` });
  }
}
const whoKeyOf = x => (x.clientId != null ? `c${x.clientId}` : x.groupId != null ? `g${x.groupId}` : '');
const shortDur = m => (m < 60 ? `${m}m` : `${Day.hrs(m)}h`);
const lbl = e => e.who || e.activity;
const openEdit = async id => { const r = await call('entry', { id }); if (r.entry) openSheet('editEntry', { entry: r.entry, instrumentIds: r.instrumentIds }); };

export function CalendarPage() {
  const c = cal();
  const [from, to] = range(c);
  const raw = useLoad(() => call('entries', { filter: { since: from, until: to } }), [from, to]) || [];
  const keep = (cat, wk) => !c.hidden.includes(cat) && (!c.who || c.who === wk);
  const entries = raw.filter(e => keep(e.category, whoKeyOf(e)));
  const pending = S.data.pending.filter(o => keep(o.slot.category, whoKeyOf(o.slot)));
  const byDay = {}, pByDay = {};
  for (const e of entries) (byDay[e.date] || (byDay[e.date] = [])).push(e);
  for (const o of pending) (pByDay[o.date] || (pByDay[o.date] = [])).push(o);
  for (const k in byDay) byDay[k].sort((a, b) => a.id - b.id);

  useEffect(() => {
    const k = ev => {
      if ((ev.metaKey || ev.ctrlKey) && !S.sheet && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && !ev.target.closest('input,textarea')) {
        ev.preventDefault(); step(ev.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const pick = iso => put({ selected: iso, detail: true });
  return html`<div class="row top" style="gap:16px;min-height:100%;align-items:stretch">
    <div class="col grow" style="gap:14px;min-height:0">
      <${Header} c=${c} entries=${entries}/>
      ${c.mode === 'month' ? html`<${MonthGrid} c=${c} from=${from} byDay=${byDay} pByDay=${pByDay} pick=${pick}/>`
        : c.mode === 'week' ? html`<${WeekCols} c=${c} from=${from} byDay=${byDay} pByDay=${pByDay} pick=${pick}/>`
        : html`<${YearView} c=${c} byDay=${byDay}/>`}
    </div>
    ${c.detail ? html`<div class="card" style="width:300px;flex:none;overflow:auto;max-height:calc(100vh - 110px);position:sticky;top:0">
      <${DayPanel} date=${c.selected} entries=${byDay[c.selected] || []} pending=${pByDay[c.selected] || []}/></div>` : null}
  </div>`;
}

function Header({ c, entries }) {
  const inPeriod = e => c.mode !== 'month' || Day.startOfMonth(e.date) === Day.startOfMonth(c.anchor);
  const counted = entries.filter(e => !e.planned && inPeriod(e));
  const planned = entries.filter(e => e.planned && inPeriod(e)).length;
  const total = counted.reduce((a, e) => a + e.minutes, 0);
  const weekendHidden = c.weekends ? 0 : entries.filter(e => inPeriod(e) && Day.weekday(e.date) >= 5).length;
  const whoOpts = [['', 'Everyone'], { group: 'Clients', items: S.data.clients.map(x => [`c${x.id}`, x.code]) },
    { group: 'Groups, families & couples', items: S.data.groups.map(g => [`g${g.id}`, g.name]) }];
  return html`<div class="col" style="gap:10px">
    <div class="row base wrap" style="gap:12px"><span style="font:700 24px var(--font-round)">${title(c)}</span>
      <span class="muted">${counted.length} sessions · ${Day.hrs(total)} h${planned > 0 ? ` · ${planned} planned` : ''}</span>
      ${weekendHidden > 0 ? html`<button class="btn link" title="Totals include them — click to show weekends" onClick=${() => put({ weekends: true })}>${Icon('x')}${weekendHidden} on weekends (hidden)</button>` : null}</div>
    <div class="row wrap" style="gap:8px">
      <div class="chips">${CATS.map(k => {
        const m = counted.filter(e => e.category === k).reduce((a, e) => a + e.minutes, 0);
        const off = c.hidden.includes(k);
        return html`<${Chip} key=${k} text=${`${CAT_LABEL[k]} ${Day.hrs(m)}h`} on=${!off} color=${CAT_COLOR[k]}
          title=${off ? `Show ${CAT_LABEL[k].toLowerCase()} sessions` : `Hide ${CAT_LABEL[k].toLowerCase()} sessions`}
          onClick=${() => put({ hidden: off ? c.hidden.filter(x => x !== k) : [...c.hidden, k] })}/>`;
      })}</div>
      <span title="Show one client's sessions"><${Select} value=${c.who} onChange=${v => put({ who: v || '' })} options=${whoOpts}/></span>
    </div>
  </div>`;
}

function SessionChip({ e }) {
  const col = CAT_COLOR[e.category];
  return html`<div class="row" title=${`${CAT_LABEL[e.category]} · ${e.activity} · ${Day.hrs(e.minutes)} h${e.planned ? ' · planned' : ''}`}
    style=${`gap:4px;font-size:11px;height:16px;flex:none;padding-right:4px;border-radius:4px;overflow:hidden;
      background:color-mix(in srgb, ${col} ${e.planned ? 6 : 14}%, transparent);${e.planned ? `outline:1px dashed color-mix(in srgb, ${col} 60%, transparent);outline-offset:-1px;` : ''}`}>
    <span style=${`width:3px;align-self:stretch;background:${col};border-radius:1.5px`}></span>
    ${e.planned ? html`<span style="color:var(--orange);display:inline-flex">${Icon('clock', 'tiny-ic')}</span>` : null}
    <span class="grow ellipsis" style="font-weight:550">${lbl(e)}</span><span class="muted num">${shortDur(e.minutes)}</span></div>`;
}

function PendingChip({ o, large }) {
  return html`<div class="row" title="Recurring session — confirm it on the Log page or in the day panel"
    style=${`gap:4px;font-size:${large ? 12 : 11}px;${large ? 'padding:6px 4px' : 'height:16px;padding:0 4px'};flex:none;border:1px dashed color-mix(in srgb, var(--orange) 70%, transparent);border-radius:${large ? 8 : 4}px`}>
    <span style="color:var(--orange);display:inline-flex">${Icon('recurring')}</span>
    <span class="grow ellipsis" style="font-weight:550">${o.slot.who}</span><span class="num" style="color:var(--orange)">${shortDur(o.slot.minutes)}</span></div>`;
}

function SessionCard({ e, onClick }) {
  const col = CAT_COLOR[e.category];
  const extra = e.note || e.specify || e.instruments;
  return html`<div class="row top" title="Double-click to edit · right-click for more" onClick=${onClick} onDblClick=${() => openEdit(e.id)}
      onContextMenu=${ev => openMenu(ev, [
        e.planned && e.date <= Day.today() ? { label: 'Confirm — It Happened', icon: 'checkCircle', action: () => confirmPlanned(e) } : null,
        { label: 'Edit…', icon: 'pencil', action: () => openEdit(e.id) },
        { label: 'Duplicate to Today', icon: 'copy', action: () => duplicateToToday(e.id) }, '-',
        { label: 'Delete', icon: 'trash', danger: true, action: () => run('deleteEntries', { ids: [e.id] }) }])}
      style=${`gap:8px;padding:8px;border-radius:8px;background:color-mix(in srgb, ${col} ${e.planned ? 5 : 10}%, transparent);${e.planned ? `outline:1px dashed color-mix(in srgb, ${col} 50%, transparent);outline-offset:-1px;` : ''}`}>
    <span style=${`width:4px;align-self:stretch;background:${col};border-radius:2px`}></span>
    <div class="col grow" style="gap:3px;min-width:0">
      <span class="row" style="gap:4px;font-weight:650;font-size:13px;min-width:0"><span class="ellipsis">${lbl(e)}</span>
        ${e.planned ? html`<span title="Planned" style="color:var(--orange)">${Icon('clock')}</span>` : null}
        ${e.batchSize > 1 ? html`<span title="Batch-added" style=${`color:${col}`}>${Icon('stack')}</span>` : null}</span>
      <span class="small muted ellipsis" title=${e.activity}>${e.activity}</span>
      <span class="row tiny" style="gap:5px"><span class="num bold" style=${e.planned ? 'color:var(--text-2)' : ''}>${Day.hrs(e.minutes)} h</span>
        <span class="faint">${Icon(modalityIcon(e.modality))}</span>${extra ? html`<span class="faint ellipsis">${extra}</span>` : null}</span>
    </div></div>`;
}

function MonthGrid({ c, from, byDay, pByDay, pick }) {
  const n = c.weekends ? 7 : 5;
  const month = Day.startOfMonth(c.anchor);
  const today = Day.today();
  const ref = useRef();
  const [w] = [useWidth(ref, 800)];
  const cellH = Math.max(78, Math.min(140, (window.innerHeight - 300) / 6));
  const maxChips = Math.max(1, Math.floor((cellH - 30) / 19));
  const rows = [];
  for (let r = 0; r < 6; r++) {
    const cells = [];
    for (let d = 0; d < n; d++) {
      const iso = Day.add(from, r * 7 + d);
      const es = byDay[iso] || [], ps = pByDay[iso] || [];
      const counted = es.filter(e => !e.planned).reduce((a, e) => a + e.minutes, 0);
      const items = [...es.map(e => html`<${SessionChip} key=${'e' + e.id} e=${e}/>`), ...ps.map(o => html`<${PendingChip} key=${'p' + o.id} o=${o}/>`)];
      const show = items.length > maxChips ? items.slice(0, maxChips - 1) : items;
      const isToday = iso === today, inP = Day.startOfMonth(iso) === month;
      cells.push(html`<div key=${iso} class=${'cal-day' + (inP ? '' : ' out') + (iso === c.selected ? ' sel' : '')} onClick=${() => pick(iso)}
          style=${`height:${cellH}px;${Day.weekday(iso) >= 5 ? 'background:color-mix(in srgb, var(--card) 97%, var(--text))' : ''}`}>
        <div class="row base"><span class="num" style=${`min-width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;font-weight:${isToday ? 700 : 500};${isToday ? 'background:var(--accent);color:#fff' : inP ? '' : 'color:var(--text-2)'}`}>${Day.dom(iso)}</span>
          <span class="spacer"></span>${counted > 0 ? html`<span class="tiny muted num bold">${Day.hrs(counted)}h</span>` : null}</div>
        ${show}${items.length > maxChips ? html`<span class="tiny muted" style="padding-left:4px">+${items.length - maxChips + 1} more</span>` : null}
      </div>`);
    }
    rows.push(html`<div key=${r} style=${`display:grid;grid-template-columns:repeat(${n},minmax(0,1fr));gap:6px`}>${cells}</div>`);
  }
  return html`<div class="col" style="gap:6px" ref=${ref}>
    <div style=${`display:grid;grid-template-columns:repeat(${n},minmax(0,1fr));gap:6px`}>${S.vocab.weekdays.slice(0, n).map(d => html`<span key=${d} class="small muted bold" style="padding-left:6px">${d.slice(0, 3)}</span>`)}</div>
    ${rows}</div>`;
}

function WeekCols({ c, from, byDay, pByDay, pick }) {
  const n = c.weekends ? 7 : 5;
  const today = Day.today();
  return html`<div style=${`display:grid;grid-template-columns:repeat(${n},minmax(0,1fr));gap:8px;min-height:420px`}>${Array.from({ length: n }, (_, d) => {
    const iso = Day.add(from, d);
    const es = byDay[iso] || [], ps = pByDay[iso] || [];
    const mins = es.filter(e => !e.planned).reduce((a, e) => a + e.minutes, 0);
    return html`<div key=${iso} class="col" style=${`gap:8px;padding:8px;min-width:0;border-radius:12px;background:var(--card);border:${iso === c.selected ? '2px solid var(--accent)' : '1px solid var(--line-2)'}`}>
      <div class="row base" onClick=${() => pick(iso)}><div class="col" style="gap:0"><span class="tiny muted bold">${S.vocab.weekdays[d].slice(0, 3).toUpperCase()}</span>
        <span style=${`font-size:20px;font-weight:650;${iso === today ? 'color:var(--accent)' : ''}`}>${Day.dom(iso)}</span></div><span class="spacer"></span>
        ${mins > 0 ? html`<span class="small muted num">${Day.hrs(mins)} h</span>` : null}</div>
      <div class="col" style="gap:6px;overflow:auto">
        ${es.map(e => html`<${SessionCard} key=${e.id} e=${e} onClick=${() => pick(iso)}/>`)}
        ${ps.map(o => html`<${PendingChip} key=${o.id} o=${o} large/>`)}
        ${!es.length && !ps.length ? html`<span class="faint" style="text-align:center;padding-top:8px">—</span>` : null}
      </div></div>`;
  })}</div>`;
}

const heat = h => (h < 0.01 ? 'var(--hover)' : `color-mix(in srgb, var(--accent) ${h < 1 ? 30 : h < 2 ? 50 : h < 4 ? 75 : 100}%, transparent)`);

function YearView({ c, byDay }) {
  const y = Day.year(c.anchor);
  const today = Day.today();
  const hours = {};
  for (const k in byDay) hours[k] = byDay[k].filter(e => !e.planned).reduce((a, e) => a + e.minutes, 0) / 60;
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const first = `${y}-${String(m).padStart(2, '0')}-01`;
    const days = Day.daysInMonth(first);
    const all = Array.from({ length: days }, (_, i) => `${first.slice(0, 8)}${String(i + 1).padStart(2, '0')}`);
    const visible = all.filter(d => c.weekends || Day.weekday(d) < 5);
    const offset = visible.length ? Day.weekday(visible[0]) : 0;
    const total = all.reduce((a, d) => a + (hours[d] || 0), 0);
    months.push(html`<div key=${m} class="card col" style="gap:6px;padding:12px">
      <div class="row"><span class="bold" style="font-size:14px">${Day.monthLong(m)}</span><span class="spacer"></span>${total > 0 ? html`<span class="small muted num">${Day.fmt(total)} h</span>` : null}</div>
      <div style=${`display:grid;grid-template-columns:repeat(${c.weekends ? 7 : 5},22px);gap:4px`}>
        ${Array.from({ length: offset }, (_, i) => html`<span key=${'o' + i}></span>`)}
        ${visible.map(d => html`<span key=${d} title=${`${Day.medium(d)} · ${Day.fmt(hours[d] || 0)} h`} onClick=${() => put({ selected: d, anchor: d, mode: 'month' })}
          style=${`width:22px;height:22px;border-radius:5px;background:${heat(hours[d] || 0)};${d === today ? 'box-shadow:inset 0 0 0 1.5px var(--text)' : d === c.selected ? 'box-shadow:inset 0 0 0 1.5px var(--accent)' : ''}`}></span>`)}
      </div></div>`);
  }
  return html`<div class="col" style="gap:16px">
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:18px">${months}</div>
    <div class="row" style="gap:6px"><span class="small muted">Less</span>${[0, 0.5, 1.5, 3, 5].map(h => html`<span key=${h} style=${`width:14px;height:14px;border-radius:3px;background:${heat(h)}`}></span>`)}
      <span class="small muted">More hours</span><span class="spacer"></span><span class="small muted">Click a day to open it in the month view</span></div>
  </div>`;
}

function DayPanel({ date, entries, pending }) {
  const counted = entries.filter(e => !e.planned).reduce((a, e) => a + e.minutes, 0);
  const due = entries.filter(e => e.planned && e.date <= Day.today());
  const wd = Day.parse(date).toLocaleDateString(undefined, { weekday: 'long' });
  return html`<div class="col" style="gap:14px">
    <div class="col" style="gap:2px"><span class="small muted bold" style="text-transform:uppercase">${wd}</span>
      <span style="font-size:20px;font-weight:700">${Day.medium(date)}</span>
      <span class="muted">${Day.plural(entries.length, 'session')} · ${Day.hrs(counted)} h</span></div>
    <button class="btn primary lg" style="width:100%" onClick=${() => { set({ logDraft: { ...S.logDraft, date } }); navigate('log'); }}>${Icon('plus')}Log Session on This Day</button>
    ${pending.length ? html`<div class="col" style="gap:4px"><span class="small bold" style="color:var(--orange)">Recurring — did these happen?</span>
      ${pending.map(o => html`<${ConfirmRow} key=${o.id} item=${{ kind: 'slot', id: 's' + o.id, date: o.date, o }}/>`)}</div>` : null}
    ${due.length ? html`<div class="col" style="gap:4px"><span class="small bold" style="color:var(--orange)">Planned — did these happen?</span>
      ${due.map(e => html`<${ConfirmRow} key=${e.id} item=${{ kind: 'planned', id: 'p' + e.id, date: e.date, e }}/>`)}</div>` : null}
    ${!entries.length && !pending.length ? html`<div class="col" style="align-items:center;gap:6px;padding-top:30px"><span class="faint">${Icon('calendar')}</span><span class="muted">No sessions</span></div>`
      : html`<div class="col" style="gap:8px">${entries.map(e => html`<${SessionCard} key=${e.id} e=${e}/>`)}</div>`}
  </div>`;
}

export const calendarToolbar = () => {
  const c = cal();
  return html`<div class="row" style="gap:6px">
    <button class="btn icon" title=${`Previous ${c.mode} (Ctrl/⌘ ←)`} onClick=${() => step(-1)}>${Icon('left')}</button>
    <button class="btn" title="Jump to today" onClick=${() => put({ anchor: Day.today(), selected: Day.today() })}>Today</button>
    <button class="btn icon" title=${`Next ${c.mode} (Ctrl/⌘ →)`} onClick=${() => step(1)}>${Icon('right')}</button>
    <${Seg} value=${c.mode} onChange=${m => put({ mode: m })} options=${[['month', 'Month'], ['week', 'Week'], ['year', 'Year']]}/>
    <button class="btn" title=${c.weekends ? 'Hide Saturdays and Sundays' : 'Show Saturdays and Sundays'}
      onClick=${() => put({ weekends: !c.weekends })}><input type="checkbox" checked=${c.weekends} tabindex="-1" style="pointer-events:none"/>Weekends</button>
    <button class="btn icon" title="Show or hide the day panel" onClick=${() => put({ detail: !c.detail })}>${Icon('window')}</button></div>`;
};
export const calendarSubtitle = () => title(cal());
