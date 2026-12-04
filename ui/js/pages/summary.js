// AAPI Summary: totals, hours-per-week chart, AAPI tables, goals, and the Excel export.
import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { call, errText } from '../api.js';
import * as Day from '../day.js';
import { S, set, run, ask, CATS, CAT_LABEL, CAT_COLOR } from '../store.js';
import { Icon, CAT_ICON, Seg, Select, Pill, CardTitle, StatCard, Progress, DateInput, Empty, useLoad, useWidth, usePersist } from '../components.js';

const RANGES = [['w4', '4 weeks', 4], ['w8', '8 weeks', 8], ['w12', '12 weeks', 12], ['w16', '16 weeks', 16], ['m6', '6 months', 26],
  ['y1', '1 year', 52], ['all', 'All time'], ['custom', 'Custom…']];
const METRIC_COLOR = { intervention: 'var(--blue)', assessment: 'var(--purple)', direct: '#e5487f', supervision: 'var(--orange)', support: 'var(--teal)', total: 'var(--indigo)' };
const METRIC_ICON = { intervention: 'intervention', assessment: 'assessment', direct: 'person', supervision: 'supervision', support: 'support', total: 'stack' };

function st() {
  if (!S.sum) S.sum = { asOf: Day.today(), tab: 'aapi', byDegree: null, customFrom: Day.addMonths(Day.today(), -3), customTo: Day.today() };
  return S.sum;
}
const put = p => set({ sum: { ...st(), ...p } });
const hasTM = () => S.data.sites.some(s => s.degreeProgram === 'Terminal Masters');
const showDegrees = () => (st().byDegree != null ? st().byDegree : hasTM());
const sentenceCase = s => { const l = s.toLowerCase().replace(/aapi/g, 'AAPI'); return l.charAt(0).toUpperCase() + l.slice(1); };

export function SummaryPage() {
  const sm = st();
  const [scope, setScope] = usePersist('summaryScope', 'everything');
  const [range, setRange] = usePersist('chartRange', 'w16');
  const s = useLoad(() => call('summary', { asOf: sm.asOf }), [sm.asOf]);
  const cats = scope === 'direct' ? ['intervention', 'assessment'] : CATS;
  if (!s) return html`<div class="muted">Loading…</div>`;
  const t = k => Day.fmt(s.totals[k] || 0);
  const tabs = [['aapi', 'AAPI Categories'], ['goals', 'Goals'], ['demographics', 'Demographics'], ['instruments', 'Instruments'], ['sites', 'Sites'], ['anticipated', 'Anticipated']];
  return html`<div class="col" style="gap:16px">
    <div class="row" style="gap:14px;padding:6px 10px;border-radius:999px;background:var(--glass);border:1px solid var(--glass-line);box-shadow:var(--shadow);position:sticky;top:0;z-index:4;backdrop-filter:blur(20px)">
      <span title="Direct clinical = intervention + assessment (face-to-face) hours only">
        <${Seg} value=${scope} onChange=${setScope} options=${[['direct', 'Direct clinical', 'person'], ['everything', 'Everything', 'grid']]}/></span>
      <span class="spacer"></span><span class="muted row" style="gap:5px">${Icon('chart')}Chart</span>
      <span title="Time frame for the hours-per-week chart"><${Select} value=${range} onChange=${setRange} options=${RANGES.map(([v, l]) => [v, l])}/></span>
    </div>
    <div class="row" style="gap:12px;align-items:stretch">
      <${StatCard} title="Intervention" value=${t('intervention')} icon=${CAT_ICON.intervention} color=${CAT_COLOR.intervention}/>
      <${StatCard} title="Assessment" value=${t('assessment')} icon=${CAT_ICON.assessment} color=${CAT_COLOR.assessment}/>
      <${StatCard} title="Direct contact" value=${Day.fmt((s.totals.intervention || 0) + (s.totals.assessment || 0))} icon="person" color="#e5487f"/>
      ${scope === 'everything' ? [
        html`<${StatCard} key="sv" title="Supervision" value=${t('supervision')} icon=${CAT_ICON.supervision} color=${CAT_COLOR.supervision}/>`,
        html`<${StatCard} key="su" title="Support" value=${t('support')} icon=${CAT_ICON.support} color=${CAT_COLOR.support}/>`,
        html`<${StatCard} key="t" title="Total" value=${t('total')} icon="stack" color="var(--indigo)"/>`] : null}
    </div>
    <${WeeklyChart} range=${range} cats=${cats}/>
    <div><${Seg} value=${sm.tab} onChange=${v => put({ tab: v })} options=${tabs}/></div>
    ${sm.tab === 'aapi' ? scoped(s.sections, scope).map(sec => html`<${SectionCard} key=${sec.title} section=${sec}/>`)
      : sm.tab === 'goals' ? html`<${GoalsTab} asOf=${sm.asOf} directOnly=${scope === 'direct'}/>`
      : sm.tab === 'demographics' ? html`<${SectionCard} section=${s.demographics}/>`
      : sm.tab === 'instruments' ? html`<${KVTable} title="Assessment instruments" table=${s.instruments} empty="Instruments you tick when logging assessments appear here."/>`
      : sm.tab === 'sites' ? html`<${KVTable} title="Practicum sites" table=${s.sites} empty="Add sites in Setup."/>`
      : html`<div class="col" style="gap:8px"><div class="row top muted" style="gap:8px">${Icon('info')}<span>Projection to internship start ${Day.medium(s.anticipated.internshipStart)} (${Day.fmt(s.anticipated.weeksLeft)} weeks away), from your average over the last ${Day.fmt(s.anticipated.windowWeeks)} weeks. Adjust for breaks; change the start date in Setup.</span></div>
          <${KVTable} title="Anticipated hours" table=${scopedTable(s.anticipated.table, scope)} empty=""/></div>`}
  </div>`;
}

function scoped(sections, scope) {
  if (scope !== 'direct') return sections;
  return sections.filter(sec => !sec.title.startsWith('SUPERVISION') && !sec.title.startsWith('SUPPORT')).map(sec => {
    if (sec.title === 'TOTALS') return { ...sec, lines: sec.lines.filter(l => ['Intervention', 'Assessment'].includes(l.label) || l.label.startsWith('Direct contact')) };
    if (sec.title.startsWith('MODALITY')) {
      let keep = false;
      return { ...sec, lines: sec.lines.filter(l => { if (l.level === 0) keep = ['Intervention', 'Assessment'].includes(l.label); return keep; }) };
    }
    return sec;
  });
}
function scopedTable(t, scope) {
  if (scope !== 'direct') return t;
  return { ...t, rows: t.rows.filter(r => typeof r[0] !== 'string' || r[0] === 'Intervention' || r[0] === 'Assessment') };
}

function SectionCard({ section }) {
  const deg = showDegrees();
  const cols = deg ? ['Doctoral', 'Terminal Masters', 'Total'] : ['Total'];
  const showCount = !!section.countLabel;
  const span = 1 + cols.length * (showCount ? 2 : 1);
  const num = (v, bold) => (v == null ? html`<td class="n"></td>`
    : html`<td class=${'n num' + (bold ? ' bold' : '')} style=${v === 0 ? 'color:var(--text-3)' : ''}>${Day.fmt(v)}</td>`);
  return html`<div class="card col" style="gap:10px">
    <span class="bold" style="font-size:14.5px">${sentenceCase(section.title)}</span>
    <table class="t summary-table"><thead><tr><th></th>${cols.map(c => [html`<th key=${c} class="n">${deg ? `${c} h` : 'Hours'}</th>`,
      showCount ? html`<th key=${c + '#'} class="n">${deg ? '#' : section.countLabel}</th>` : null])}</tr></thead>
      <tbody>${section.lines.map((l, i) => l.level === 0
        ? html`<tr key=${i} class="h0"><td class="lbl" colspan=${span}>${l.label}</td></tr>`
        : html`<tr key=${i} class=${l.isTotal ? 'tot' : ''}><td class="lbl" style=${`padding-left:${l.level === 2 ? 24 : 10}px;white-space:normal`}>${l.label}</td>
          ${cols.map(c => { const cell = l.cells[c] || {}; return [num(l.showHours ? cell.hours : null, l.isTotal), showCount ? num(l.showCount ? cell.count : null, l.isTotal) : null]; })}</tr>`)}
      </tbody></table></div>`;
}

function KVTable({ title, table, empty }) {
  const numeric = i => table.rows[0] && typeof table.rows[0][i] === 'number';
  return html`<div class="card col" style="gap:10px"><span class="bold" style="font-size:14.5px">${title}</span>
    ${!table.rows.length ? html`<span class="muted" style="padding:8px 0">${empty}</span>` : html`<div style="overflow-x:auto"><table class="t summary-table">
      <thead><tr>${table.headers.map((h, i) => html`<th key=${i} class=${numeric(i) ? 'n' : ''}>${h}</th>`)}</tr></thead>
      <tbody>${table.rows.map((r, j) => html`<tr key=${j}>${r.map((v, i) => html`<td key=${i} class=${(typeof v === 'number' ? 'n num' : 'lbl') + (i === 0 ? ' bold' : '')}
        style=${v === 0 ? 'color:var(--text-3)' : (i === 0 ? 'font-weight:550' : '')}>${typeof v === 'number' ? Day.fmt(v) : v}</td>`)}</tr>`)}</tbody></table></div>`}
  </div>`;
}

// ---------- hours-per-week chart ----------
function WeeklyChart({ range, cats }) {
  const sm = st();
  const first = useLoad(() => (range === 'all' ? call('firstEntryDate') : null), [range]);
  let from, to;
  if (range === 'custom') { from = sm.customFrom < sm.customTo ? sm.customFrom : sm.customTo; to = sm.customFrom < sm.customTo ? sm.customTo : sm.customFrom; }
  else if (range === 'all') { from = first || sm.asOf; to = sm.asOf; }
  else { const w = RANGES.find(r => r[0] === range)[2]; from = Day.add(Day.monday(sm.asOf), -7 * (w - 1)); to = sm.asOf; }
  const data = useLoad(() => call('weekly', { from, to, categories: ['intervention'] }), [from, to]);
  const ref = useRef();
  const width = useWidth(ref, 800);
  const pts = data ? data.points.filter(p => cats.includes(p.category)) : [];
  const weeks = data ? [...new Set(data.points.map(p => p.weekStart).concat(data.running.map(a => a.weekStart)))].sort() : [];
  const byWeek = {};
  for (const p of pts) (byWeek[p.weekStart] || (byWeek[p.weekStart] = {}))[p.category] = p.hours;
  const H = 220, padL = 34, padB = 22, padT = 8;
  const maxStack = Math.max(1, ...weeks.map(w => cats.reduce((a, c) => a + ((byWeek[w] || {})[c] || 0), 0)), ...(data ? data.running.map(a => a.average) : []));
  const niceMax = (() => { const step = maxStack <= 5 ? 1 : maxStack <= 10 ? 2 : maxStack <= 25 ? 5 : maxStack <= 50 ? 10 : 20; return { top: Math.ceil(maxStack / step) * step, step }; })();
  const innerW = Math.max(10, width - padL - 8), innerH = H - padB - padT;
  const bw = weeks.length ? innerW / weeks.length : innerW;
  const y = v => padT + innerH - (v / niceMax.top) * innerH;
  const stride = Math.max(1, Math.floor(weeks.length / 8));
  const empty = !pts.some(p => p.hours > 0);
  const [tip, setTip] = useState(null);
  const run = data ? data.running : [];
  const xMid = w => padL + weeks.indexOf(w) * bw + bw / 2;

  return html`<div class="card col" style="gap:12px">
    <${CardTitle} title="Hours per week" icon="chart" sub=${`${Day.medium(from)} – ${Day.medium(to)}`}/>
    ${range === 'custom' ? html`<div class="row" style="gap:8px"><span class="muted">From</span><${DateInput} value=${sm.customFrom} onChange=${v => put({ customFrom: v })}/>
      <span class="muted">To</span><${DateInput} value=${sm.customTo} onChange=${v => put({ customTo: v })}/>
      <span class="small muted">(the as-of date doesn't apply to a custom range)</span></div>` : null}
    <div class="row" style="gap:18px"><div class="col" style="gap:1px"><span class="num bold" style="font-size:17px">${Day.fmt(data ? data.overall : 0)} h</span>
      <span class="small muted">Avg intervention / week</span></div>
      <span class="row small muted" style="gap:6px"><span style="width:18px;height:2px;background:var(--text);display:inline-block"></span>Running average of intervention hours/week</span></div>
    <div class="row small" style="gap:12px">${cats.map(c => html`<span key=${c} class="row" style="gap:5px"><span class="dot" style=${`--c:${CAT_COLOR[c]}`}></span>${CAT_LABEL[c]}</span>`)}</div>
    <div ref=${ref} style="position:relative">
      <svg class="chart" width=${width} height=${H} onMouseLeave=${() => setTip(null)}>
        ${Array.from({ length: niceMax.top / niceMax.step + 1 }, (_, i) => i * niceMax.step).map(v => html`<g key=${v}>
          <line class="grid" x1=${padL} x2=${width - 8} y1=${y(v)} y2=${y(v)}/><text x=${padL - 6} y=${y(v) + 3.5} text-anchor="end">${v}</text></g>`)}
        ${weeks.map((w, i) => {
          let acc = 0;
          const x = padL + i * bw + Math.min(3, bw * 0.12);
          const barW = Math.max(1, bw - 2 * Math.min(3, bw * 0.12));
          return html`<g key=${w} onMouseMove=${ev => setTip({ x: ev.offsetX, y: ev.offsetY, w })}>
            <rect x=${padL + i * bw} y=${padT} width=${bw} height=${innerH} fill="transparent"/>
            ${cats.map(c => { const v = (byWeek[w] || {})[c] || 0; if (!v) return null; const y0 = y(acc), y1 = y(acc + v); acc += v;
              return html`<rect key=${c} x=${x} y=${y1} width=${barW} height=${Math.max(0, y0 - y1)} rx="2" fill=${CAT_COLOR[c]} opacity="0.9"/>`; })}
            ${i % stride === 0 ? html`<text x=${padL + i * bw + bw / 2} y=${H - 6} text-anchor="middle">${Day.monthShort(Day.month(w))} ${Day.dom(w)}</text>` : null}
          </g>`;
        })}
        ${run.length > 1 ? html`<polyline fill="none" stroke="var(--text)" stroke-width="2" stroke-linejoin="round" points=${run.filter(a => weeks.includes(a.weekStart)).map(a => `${xMid(a.weekStart)},${y(a.average)}`).join(' ')}/>` : null}
        ${weeks.length <= 30 ? run.filter(a => weeks.includes(a.weekStart)).map(a => html`<circle key=${a.weekStart} cx=${xMid(a.weekStart)} cy=${y(a.average)} r="2.5" fill="var(--text)"/>`) : null}
      </svg>
      ${empty && data ? html`<div class="muted" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none">No hours in this range</div>` : null}
      ${tip ? html`<div class="tip" style=${`left:${Math.min(tip.x + 14, width - 200)}px;top:${tip.y + 8}px;position:absolute`}>
        <div class="bold">Week of ${Day.medium(tip.w)}</div>
        ${cats.map(c => html`<div key=${c} class="row" style="gap:6px"><span class="dot" style=${`--c:${CAT_COLOR[c]}`}></span>${CAT_LABEL[c]}<span class="spacer"></span><span class="num">${Day.fmt((byWeek[tip.w] || {})[c] || 0)} h</span></div>`)}
        ${(() => { const a = run.find(r => r.weekStart === tip.w); return a ? html`<div class="muted">Running avg ${Day.fmt(a.average)} h</div>` : null; })()}
      </div>` : null}
    </div>
  </div>`;
}

// ---------- goals ----------
function GoalsTab({ asOf, directOnly }) {
  const g = useLoad(() => call('goals', { asOf }), [asOf]);
  const [text, setText] = useState(null);
  useEffect(() => {
    if (g && text == null) { const t = {}; for (const m of S.vocab.metrics) t[m.id] = g.goals[m.id] != null ? Day.fmt(g.goals[m.id]) : ''; setText(t); }
  }, [g]);
  if (!g || !text) return null;
  const metrics = S.vocab.metrics.filter(m => !directOnly || ['intervention', 'assessment', 'direct'].includes(m.id));
  const projections = g.projections.filter(p => metrics.some(m => m.id === p.metric));
  const weeks = Math.max(0, Day.between(asOf, g.deadline) / 7);
  const save = (m, t) => {
    setText({ ...text, [m]: t });
    const v = t.trim();
    if (!v) { run('setGoal', { metric: m, hours: null }); return; }
    const n = Number(v);
    if (!isNaN(n) && n >= 0) run('setGoal', { metric: m, hours: n });
  };
  return html`<div class="col" style="gap:16px">
    <div class="card col" style="gap:14px">
      <${CardTitle} title="Goals for the APPIC deadline" icon="target"/>
      <div class="row wrap" style="gap:20px">
        <label class="row" style="gap:8px">Application deadline<${DateInput} value=${g.deadline} onChange=${v => run('setDeadline', { date: v })}/></label>
        <span style=${weeks > 0 ? 'color:var(--text-2)' : 'color:var(--orange)'}>${weeks > 0 ? `${Day.fmt(Math.round(weeks * 10) / 10)} weeks away` : 'Deadline has passed'}</span>
        <span class="spacer"></span>
        <label class="row" style="gap:8px" title="Your current pace is your average hours per week over this window">Pace from the last
          <${Select} value=${g.paceWeeks} onChange=${v => run('setPaceWeeks', { weeks: v })} options=${[4, 8, 12, 26].map(n => [n, `${n} weeks`])}/></label>
      </div>
      <hr class="divider"/>
      <span class="muted">Target hours by the deadline — leave blank for no goal</span>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px 12px">${metrics.map(m => html`<div key=${m.id} class="row" style="gap:8px">
        <span style=${`color:${METRIC_COLOR[m.id]};width:18px;display:inline-flex`}>${Icon(METRIC_ICON[m.id])}</span><span style="width:104px">${m.label}</span>
        <input type="text" inputmode="decimal" placeholder="—" style="width:70px;text-align:right" value=${text[m.id]} onInput=${ev => save(m.id, ev.target.value)}/><span class="muted">h</span></div>`)}</div>
    </div>
    ${projections.length ? projections.map(p => html`<${GoalCard} key=${p.metric} p=${p}/>`)
      : html`<div class="card"><${Empty} icon="target" title="No goals yet" text="Enter a goal above — for example your target intervention hours — to see how many hours a week you need before the deadline."/></div>`}
  </div>`;
}

function GoalCard({ p }) {
  const col = METRIC_COLOR[p.metric];
  const stat = (lbl, v, hi) => html`<div class="col" style="gap:2px"><span class="num" style=${`font-size:17px;font-weight:650;${hi ? 'color:var(--orange)' : ''}`}>${v}</span><span class="small muted">${lbl}</span></div>`;
  const status = p.isMet ? html`<${Pill} text="Goal met" color="var(--green)" icon="seal"/>`
    : p.weeksLeft === 0 ? html`<${Pill} text=${`Deadline passed · ${Day.fmt(p.remaining)} h short`} color="var(--red)" icon="info"/>`
    : p.onTrack ? html`<${Pill} text="On track" color="var(--green)" icon="checkCircle"/>`
    : html`<${Pill} text=${`Behind · ${Day.fmt(p.shortfall)} h short at this pace`} color="var(--orange)" icon="info"/>`;
  return html`<div class="card col" style="gap:14px">
    <div class="row base" style="gap:10px"><span style=${`color:${col}`}>${Icon(METRIC_ICON[p.metric])}</span><span class="bold" style="font-size:14.5px">${p.label}</span>
      <span class="muted">Goal ${Day.fmt(p.goal)} h by ${Day.medium(p.deadline)}</span><span class="spacer"></span>${status}</div>
    <div class="col" style="gap:6px"><${Progress} value=${p.progress} color=${col}/>
      <span class="small muted num">${Day.fmt(p.current)} of ${Day.fmt(p.goal)} h · ${Math.round(p.progress * 100)}%</span></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px">
      ${stat('To date', `${Day.fmt(p.current)} h`)}
      ${stat('Still needed', p.isMet ? '—' : `${Day.fmt(p.remaining)} h`)}
      ${stat('Weeks left', Day.fmt(p.weeksLeft))}
      ${stat('Needed per week', p.neededPerWeek != null ? `${Day.fmt(p.neededPerWeek)} h` : '—', !p.onTrack)}
      ${stat(`Your pace (last ${p.paceWeeks} wks)`, `${Day.fmt(p.pacePerWeek)} h / wk`)}
      ${stat('Projected by deadline', `${Day.fmt(p.projected)} h`)}
      ${stat('Goal reached at this pace', p.isMet ? 'Already met' : (p.projectedHitDate ? Day.medium(p.projectedHitDate) : 'Not at current pace'))}
      ${p.plannedBeforeDeadline > 0 ? stat('Planned before deadline', `${Day.fmt(p.plannedBeforeDeadline)} h`) : null}
    </div>
    <${GoalChart} p=${p} color=${col}/>
  </div>`;
}

function GoalChart({ p, color }) {
  const ref = useRef();
  const width = useWidth(ref, 800);
  const H = 200, padL = 40, padR = 12, padT = 16, padB = 40;
  const dates = p.points.map(x => x.date).concat([p.deadline]).sort();
  const d0 = Day.parse(dates[0]).getTime(), d1 = Math.max(d0 + 86400000, Day.parse(dates[dates.length - 1]).getTime());
  const vmax = Math.max(p.goal, ...p.points.map(x => x.hours)) * 1.08 || 1;
  const x = d => padL + ((Day.parse(d).getTime() - d0) / (d1 - d0)) * (width - padL - padR);
  const y = v => padT + (1 - v / vmax) * (H - padT - padB);
  const series = [['actual', 'Actual', color, ''], ['projected', 'At current pace', `color-mix(in srgb, ${color} 55%, transparent)`, '5 4'], ['needed', 'Needed to hit goal', 'var(--text-2)', '5 4']];
  const ticks = 6, tickDates = Array.from({ length: ticks }, (_, i) => Day.iso(new Date(d0 + (i / (ticks - 1)) * (d1 - d0))));
  const yt = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(vmax * f));
  return html`<div ref=${ref}><svg class="chart" width=${width} height=${H}>
    ${yt.map(v => html`<g key=${v}><line class="grid" x1=${padL} x2=${width - padR} y1=${y(v)} y2=${y(v)}/><text x=${padL - 6} y=${y(v) + 3.5} text-anchor="end">${v}</text></g>`)}
    ${tickDates.map(d => html`<text key=${d} x=${x(d)} y=${H - padB + 14} text-anchor="middle">${Day.monthShort(Day.month(d))} ${Day.dom(d)}</text>`)}
    <line x1=${padL} x2=${width - padR} y1=${y(p.goal)} y2=${y(p.goal)} stroke="var(--green)" stroke-opacity="0.7" stroke-dasharray="2 3"/>
    <text x=${padL + 4} y=${y(p.goal) - 4} style="fill:var(--green)">Goal ${Day.fmt(p.goal)} h</text>
    <line x1=${x(p.deadline)} x2=${x(p.deadline)} y1=${padT} y2=${H - padB} stroke="var(--text-2)" stroke-opacity="0.6" stroke-dasharray="2 3"/>
    <text x=${x(p.deadline) - 4} y=${padT - 4} text-anchor="end">Deadline</text>
    ${series.map(([k, , c, dash]) => { const pts = p.points.filter(q => q.kind === k); return pts.length > 1
      ? html`<polyline key=${k} fill="none" stroke=${c} stroke-width=${k === 'actual' ? 2.5 : 2} stroke-dasharray=${dash} points=${pts.map(q => `${x(q.date)},${y(q.hours)}`).join(' ')}/>` : null; })}
    ${series.map(([k, l, c], i) => html`<g key=${'l' + k} transform=${`translate(${padL + i * 150},${H - 8})`}><line x1="0" x2="16" y1="-4" y2="-4" stroke=${c} stroke-width="2.5"/><text x="22" y="0">${l}</text></g>`)}
  </svg></div>`;
}

// ---------- export ----------
export async function exportExcel() {
  const iso = st().asOf;
  try {
    const name = await call('defaultExportName', { asOf: iso });
    const path = await call('saveFile', { title: 'Export to Excel', name, start: S.status.exportDir, extensions: ['xlsx'] });
    if (!path) return;
    const out = await call('export', { asOf: iso, path });
    const file = String(out || path);
    const parts = file.split(/[\\/]/);
    ask(`Exported ${parts.pop()}`, parts.join(S.status.platform === 'windows' ? '\\' : '/'), [
      { label: 'Open', action: () => call('openPath', { path: file }).catch(e => set({ alert: errText(e) })) },
      { label: S.status.platform === 'macos' ? 'Show in Finder' : 'Show in Folder', action: () => call('reveal', { path: file }).catch(e => set({ alert: errText(e) })) },
      { label: 'Done', role: 'cancel' }]);
  } catch (e) { set({ alert: `Export failed: ${errText(e)}` }); }
}

export const summaryToolbar = () => {
  const sm = st();
  return html`<div class="row" style="gap:8px">
    <span title="Hours are counted up to and including this date" class="row" style="gap:6px"><span class="muted">As of</span><${DateInput} value=${sm.asOf} onChange=${v => put({ asOf: v })}/></span>
    <button class="btn" title="APPIC counts practicum hours accrued through September 30 of the year you apply" onClick=${() => put({ asOf: `${Day.year(Day.today())}-09-30` })}>Sept 30 Cutoff</button>
    <button class="btn" title="Show Doctoral and Terminal Masters columns separately" onClick=${() => put({ byDegree: !showDegrees() })}>
      <input type="checkbox" checked=${showDegrees()} tabindex="-1" style="pointer-events:none"/>Doctoral / Masters</button>
    <button class="btn primary" title="Save every sheet as an .xlsx workbook (Ctrl/⌘ E)" onClick=${exportExcel}>${Icon('export')}Export to Excel</button></div>`;
};
export const summarySubtitle = () => `as of ${Day.medium(st().asOf)}`;
