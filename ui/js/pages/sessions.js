// Sessions: every entry, by semester and hour type, with a year heatmap.
import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { call } from '../api.js';
import * as Day from '../day.js';
import { S, set, semesterFor, semContains, CATS, CAT_LABEL, CAT_COLOR } from '../store.js';
import { Icon, CAT_ICON, Chip, Pill, CardTitle, HoursTicker, EntryTable, Search, useLoad, useWidth, usePersist } from '../components.js';

const counted = es => es.filter(e => !e.planned).reduce((a, e) => a + e.minutes, 0);

export function matches(e, q) {
  q = q.trim().toLowerCase();
  if (!q) return true;
  return [e.who, e.activity, e.siteName, e.note || '', e.specify || '', e.instruments || '', e.modality].some(x => String(x).toLowerCase().includes(q));
}

let everythingCount = 0;

export function SessionsPage() {
  const everything = useLoad(() => call('entries', { filter: {} })) || [];
  everythingCount = everything.length;
  const [catRaw, setCat] = usePersist('sessionsCategory', '');
  const [semId, setSem] = usePersist('sessionsSemester', 0);
  const [shown, setShown] = usePersist('sessionsHeatmapShown', true);
  const [activity, setActivity] = useState(null);
  const [day, setDay] = useState(null);
  const q = S.sessionsSearch || '';
  const category = CATS.includes(catRaw) ? catRaw : null;
  const semester = S.data.semesters.find(s => s.id === semId) || null;
  useEffect(() => { setActivity(null); }, [catRaw]);
  useEffect(() => { setDay(null); setActivity(null); }, [semId]);

  const all = semester ? everything.filter(e => { const s = semesterFor(e); return s && s.id === semester.id; }) : everything;
  const ofType = category ? all.filter(e => e.category === category) : all;
  const list = ofType.filter(e => (activity == null || e.activity === activity) && (day == null || e.date === day) && matches(e, q));
  const color = category ? CAT_COLOR[category] : 'var(--accent)';

  const tile = c => {
    const es = c ? all.filter(e => e.category === c) : all;
    const on = category === c;
    const col = c ? CAT_COLOR[c] : 'var(--accent)';
    return html`<button key=${c || 'all'} class=${'tile' + (on ? ' on' : '')} style=${`--c:${col}`} onClick=${() => setCat(c || '')}
      title=${c ? `Show every ${CAT_LABEL[c].toLowerCase()} session` : 'Show every session'}>
      <span class="row" style="gap:6px"><span style=${`color:${col}`}>${Icon(c ? CAT_ICON[c] : 'stack')}</span><span style="font-weight:550">${c ? CAT_LABEL[c] : 'All types'}</span></span>
      <${HoursTicker} minutes=${counted(es)}/>
      <span class="small muted">${Day.plural(es.length, 'session')}</span></button>`;
  };

  return html`<div class="col" style="gap:14px;flex:1;min-height:0">
    ${S.data.semesters.length ? html`<${SemesterBar} selected=${semester} onPick=${setSem}/>` : null}
    <div class="row" style="gap:12px;align-items:stretch">${[null, ...CATS].map(tile)}</div>
    <${Heatmap} entries=${ofType} color=${color} day=${day} setDay=${setDay} shown=${shown} setShown=${setShown}
      anchor=${semester ? (semester.end || Day.today()) : null}/>
    ${category ? html`<${ActivityChips} es=${ofType} color=${color} value=${activity} onPick=${setActivity}/>` : null}
    <div class="card col" style="gap:4px;flex:1;min-height:260px">
      <${CardTitle} title=${category ? `${CAT_LABEL[category]} sessions` : 'All sessions'} icon=${category ? CAT_ICON[category] : 'list'}
        sub=${`${list.length} shown · ${Day.hrs(counted(list))} h · double-click to edit`}>
        ${day ? html`<button class="btn plain" style="padding:0" title="Show every day again" onClick=${() => setDay(null)}>
          <${Pill} text=${`Only ${Day.medium(day)}`} color="var(--accent)" icon="xCircle"/></button>` : null}
      </${CardTitle}>
      <${EntryTable} entries=${list}/>
    </div>
  </div>`;
}

export function SemesterBar({ selected, onPick }) {
  const today = Day.today();
  const list = S.data.semesters.filter(s => s.sessions > 0 || semContains(s, today));
  const direct = s => (s.byCategory.intervention || 0) + (s.byCategory.assessment || 0);
  return html`<div class="col" style="gap:6px">
    <div class="chips nowrap">
      <${Chip} text="All time" icon="infinity" on=${!selected} onClick=${() => onPick(0)}/>
      ${list.map(s => html`<${Chip} key=${s.id} text=${s.name + (semContains(s, today) ? ' · now' : '')} icon="grad" on=${selected && selected.id === s.id}
        title=${[s.rangeText, s.supervisorName ? `Supervisor: ${s.supervisorName}` : null].filter(Boolean).join(' · ')} onClick=${() => onPick(s.id)}/>`)}
    </div>
    ${selected ? html`<div class="row muted" style="gap:6px">${selected.rangeText}
      ${selected.supervisorName ? [html`<span key="d">·</span>`, html`<span key="i">${Icon('supervisors')}</span>`, html`<span key="n">${selected.supervisorName}</span>`] : null}
      <span>· ${Day.hrs(selected.minutes)} h · ${Day.hrs(direct(selected))} h direct contact</span></div>` : null}
  </div>`;
}

function ActivityChips({ es, color, value, onPick }) {
  const groups = {};
  for (const e of es) { const g = groups[e.activity] || (groups[e.activity] = { name: e.activity, n: 0, m: 0 }); g.n++; if (!e.planned) g.m += e.minutes; }
  const sorted = Object.values(groups).sort((a, b) => (b.m - a.m) || (b.n - a.n));
  return html`<div class="chips nowrap">
    <${Chip} text="All activities" on=${value == null} color=${color} onClick=${() => onPick(null)}/>
    ${sorted.map(g => html`<${Chip} key=${g.name} text=${`${g.name} · ${g.n} · ${Day.hrs(g.m)} h`} on=${value === g.name} color=${color}
      onClick=${() => onPick(value === g.name ? null : g.name)}/>`)}</div>`;
}

const level = m => (m < 60 ? 0.3 : m < 180 ? 0.5 : m < 300 ? 0.75 : 1);

/** 52 weeks of days (Monday at top), shaded by hours. Click a day to filter; ‹ › page by year. */
export function Heatmap({ entries, color, day, setDay, shown, setShown, anchor }) {
  const [page, setPage] = useState(0);
  const ref = useRef();
  const width = useWidth(ref);
  useEffect(() => setPage(0), [anchor]);
  const W = 52, gap = 3, labelW = 28;
  const today = Day.today();
  const last = anchor && anchor < today ? anchor : today;
  const sunday = Day.add(last, 6 - Day.weekday(last));
  const end = Day.add(sunday, -7 * W * page);
  const start = Day.add(end, -7 * W + 1);
  const byDay = {};
  let earliest = null;
  for (const e of entries) {
    if (e.planned) continue;
    const v = byDay[e.date] || (byDay[e.date] = { m: 0, n: 0 });
    v.m += e.minutes; v.n++;
    if (!earliest || e.date < earliest) earliest = e.date;
  }
  const inRange = Object.entries(byDay).filter(([d]) => d >= start && d <= end);
  const step = Math.max(9, Math.min(26, (width - labelW) / W));
  const cell = step - gap;

  const months = [];
  for (let w = 0; w < W; w++) {
    const mon = Day.add(start, 7 * w);
    const isNew = w === 0 ? Day.month(mon) === Day.month(Day.add(mon, 6)) && Day.dom(mon) <= 7 : Day.month(mon) !== Day.month(Day.add(mon, -7));
    months.push(html`<div key=${w} style=${`width:${cell}px;height:12px;position:relative`}>${isNew ? html`<span class="tiny muted" style="position:absolute;left:0;white-space:nowrap">${Day.monthShort(Day.month(mon))}</span>` : null}</div>`);
  }
  const cols = [];
  for (let w = 0; w < W; w++) {
    const cells = [];
    for (let r = 0; r < 7; r++) {
      const d = Day.add(start, 7 * w + r);
      const v = byDay[d];
      const m = v ? v.m : 0;
      const future = d > today, sel = day === d, isToday = d === today;
      const bg = future ? 'transparent' : m > 0 ? `color-mix(in srgb, ${color} ${level(m) * 100}%, transparent)` : 'var(--hover)';
      const border = sel ? '2px solid var(--text)' : isToday ? `1px solid ${color}` : 'none';
      cells.push(html`<div key=${r} class="cell" style=${`width:${cell}px;height:${cell}px;background:${bg};border:${border};border-radius:${Math.max(2, cell * 0.22)}px`}
        title=${future ? '' : `${Day.medium(d)} · ${m > 0 ? `${Day.hrs(m)} h · ${Day.plural(v.n, 'session')}` : 'nothing logged'}`}
        onClick=${() => { if (m > 0) setDay(sel ? null : d); }}></div>`);
    }
    cols.push(html`<div key=${w} class="col" style=${`gap:${gap}px`}>${cells}</div>`);
  }
  const total = inRange.reduce((a, [, v]) => a + v.m, 0);

  return html`<div class="card col" style="gap:10px">
    <div class="row" style="gap:8px">
      <button class="btn plain" style="padding:0;height:auto" onClick=${() => setShown(!shown)}>
        <span style=${`display:inline-flex;transform:rotate(${shown ? 90 : 0}deg);transition:transform .2s`}>${Icon('right')}</span>
        <span class="card-title" style="margin:0">${Icon('grid')}<span class="t" style="color:var(--text)">Activity</span>
          <span class="s">${Day.plural(inRange.length, 'day')} with sessions · ${Day.hrs(total)} h</span></span>
      </button>
      ${shown ? [html`<span key="r" class="small muted">${Day.medium(start)} – ${Day.medium(end < today ? end : today)}</span>`,
        html`<button key="p" class="btn plain icon" title="Previous year" disabled=${!earliest || earliest >= start} onClick=${() => setPage(page + 1)}>${Icon('left')}</button>`,
        html`<button key="n" class="btn plain icon" title="Next year" disabled=${page === 0} onClick=${() => setPage(page - 1)}>${Icon('right')}</button>`] : null}
    </div>
    ${shown ? [html`<div key="g" ref=${ref} class="col" style="gap:4px">
        <div class="row" style=${`gap:${gap}px`}><div style=${`width:${labelW - gap}px`}></div>${months}</div>
        <div class="row top" style=${`gap:${gap}px`}>
          <div class="col" style=${`gap:${gap}px;width:${labelW - gap}px`}>${[0, 1, 2, 3, 4, 5, 6].map(r => html`<div key=${r} class="muted" style=${`height:${cell}px;font-size:9px;line-height:${cell}px`}>${r === 0 ? 'Mon' : r === 2 ? 'Wed' : r === 4 ? 'Fri' : ''}</div>`)}</div>
          ${cols}
        </div></div>`,
      html`<div key="l" class="row" style="gap:4px"><span class="small muted">Click a day to see just its sessions</span><span class="spacer"></span>
        <span class="tiny muted">Less</span><span style="width:10px;height:10px;border-radius:2px;background:var(--hover)"></span>
        ${[0.3, 0.5, 0.75, 1].map(o => html`<span key=${o} style=${`width:10px;height:10px;border-radius:2px;background:color-mix(in srgb, ${color} ${o * 100}%, transparent)`}></span>`)}
        <span class="tiny muted" title="Under 1 h · 1–3 h · 3–5 h · 5 h+">More</span></div>`] : null}
  </div>`;
}

export const sessionsToolbar = () => html`<${Search} value=${S.sessionsSearch || ''} placeholder="Search client, activity, site, note" onInput=${v => set({ sessionsSearch: v })}/>`;
export const sessionsSubtitle = () => `${everythingCount || S.data.totalCount} entries · ${Day.hrs(S.data.totalMinutes)} h total`;
