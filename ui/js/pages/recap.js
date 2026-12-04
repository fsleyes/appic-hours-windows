// "Week in review": opens by itself the first time the app comes up after a week ends (Friday).
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { call } from '../api.js';
import * as Day from '../day.js';
import { S, SHEETS, closeSheet, openSheet, semesterContaining, CATS, CAT_LABEL, CAT_COLOR } from '../store.js';
import { Icon, CAT_ICON, Pill, HoursTicker, useLoad } from '../components.js';

const listJoin = xs => (xs.length <= 1 ? xs.join('') : xs.length === 2 ? `${xs[0]} and ${xs[1]}` : `${xs.slice(0, -1).join(', ')}, and ${xs[xs.length - 1]}`);

SHEETS.recap = function RecapSheet({ friday: start }) {
  const [friday, setFriday] = useState(start);
  const x = useLoad(() => call('recap', { friday }), [friday]);
  const [shown, setShown] = useState({ m: 0, t: 0, grown: false });
  useEffect(() => {
    if (!x) return;
    setShown({ m: 0, t: x.totalBefore, grown: false });
    const a = setTimeout(() => setShown(s => ({ ...s, m: x.minutes, grown: true })), 350);
    const b = setTimeout(() => setShown(s => ({ ...s, t: x.totalAfter })), 1050);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [x]);
  const latest = S.data.lastCompletedFriday;
  const first = S.data.firstRecapFriday || latest;
  const sem = semesterContaining(friday);

  const comparison = () => {
    const avg = x.averageMinutes;
    if (avg == null || avg <= 0) return null;
    const diff = x.minutes - avg;
    if (Math.abs(diff) < 30) return html`<${Pill} text="Right around your usual week" color="var(--blue)" icon="target"/>`;
    if (diff > 0) return html`<${Pill} text=${`+${Day.hrs(diff)} h above your recent average`} color="var(--green)" icon="chart"/>`;
    return html`<${Pill} text=${`A lighter week than your recent ${Day.hrs(avg)} h average`} icon="info"/>`;
  };
  const highlights = () => {
    const h = [];
    for (const n of x.totalMilestones) h.push(['seal', 'var(--orange)', `You passed ${n} total hours`]);
    for (const n of x.directMilestones) h.push(['sparkles', 'var(--yellow)', `You passed ${n} direct-contact hours`]);
    if (x.newPeople.length) h.push(['person', 'var(--blue)', `First session with ${listJoin(x.newPeople)}`]);
    if (x.instruments.length) h.push(['assessment', CAT_COLOR.assessment, `Administered ${listJoin(x.instruments.map(i => (i.count > 1 ? `${i.name} ×${i.count}` : i.name)))}`]);
    const days = Object.entries(x.byDay).filter(([, m]) => m > 0);
    if (days.length > 1) {
      const [d, m] = days.reduce((a, b) => (b[1] > a[1] ? b : a));
      h.push(['bolt', '#e5487f', `Busiest day: ${Day.parse(d).toLocaleDateString(undefined, { weekday: 'long' })} · ${Day.hrs(m)} h`]);
    }
    return h;
  };

  const peak = x ? Math.max(1, ...Object.values(x.byDay)) : 1;
  return html`<div class="scrim" onMouseDown=${ev => { if (ev.target === ev.currentTarget) closeSheet(); }}>
    <div class="sheet" style="width:560px;overflow:hidden">
      <div class="row" style="gap:12px;padding:18px 22px;color:#fff;background:linear-gradient(135deg,#4073f2,#7347db)">
        <span style="display:inline-flex">${Icon('sparkles')}</span>
        <div class="col grow" style="gap:2px"><span style="font-size:20px;font-weight:700">Week in review</span>
          <span style="opacity:.85">${[sem ? sem.name : null, `${Day.short(Day.add(friday, -6))} – ${Day.short(friday)}`].filter(Boolean).join(' · ')}</span></div>
        <button class="btn round" style="background:rgba(255,255,255,.2);color:#fff;border-color:transparent" title="Previous week" disabled=${friday <= first} onClick=${() => setFriday(Day.add(friday, -7))}>${Icon('left')}</button>
        <button class="btn round" style="background:rgba(255,255,255,.2);color:#fff;border-color:transparent" title="Next week" disabled=${friday >= latest} onClick=${() => setFriday(Day.add(friday, 7))}>${Icon('right')}</button>
      </div>
      ${x ? [html`<div key="b" class="sh-body col" style="gap:18px;padding:22px;max-height:calc(100vh - 240px)">
        ${x.sessions === 0 ? html`<div class="col" style="align-items:center;gap:12px;padding:40px 0 20px;text-align:center">
            <span style="color:var(--green)">${Icon('sparkles')}</span><span style="font-size:17px;font-weight:650">Nothing logged this week</span>
            <span class="muted">If it was a break, enjoy it. If you had sessions, you can add them now.</span>
            <button class="btn" onClick=${() => { closeSheet(); setTimeout(() => openSheet('batchSessions', { who: null }), 50); }}>Add Sessions…</button></div>`
        : [html`<div key="h" class="col" style="gap:6px"><${HoursTicker} minutes=${shown.m} size=${46}/>
            <span class="muted">${Day.plural(x.sessions, 'session')} · ${Day.plural(x.people, 'client')} & groups · ${Object.values(x.byDay).filter(m => m > 0).length} days</span>
            <div>${comparison()}</div></div>`,
          html`<div key="d" class="row" style="gap:10px;align-items:flex-end;height:110px">${x.days.map(d => {
            const m = x.byDay[d] || 0;
            return html`<div key=${d} class="col grow" style="gap:5px;align-items:center" title=${`${Day.medium(d)} · ${Day.hrs(m)} h`}>
              <span class="tiny muted num">${m > 0 ? Day.hrs(m) : ''}</span>
              <div style=${`width:100%;border-radius:5px;transition:height .7s cubic-bezier(.3,1.3,.5,1);height:${Math.max(4, (shown.grown ? m / peak : 0) * 70)}px;
                background:${m === peak && m > 0 ? 'var(--accent)' : `color-mix(in srgb, var(--accent) ${m > 0 ? 45 : 10}%, transparent)`}`}></div>
              <span class="small muted">${Day.short(d).slice(0, 3)}</span></div>`;
          })}</div>`,
          html`<div key="c" class="col" style="gap:8px">${CATS.map(c => {
            const m = x.byCategory[c] || 0;
            return html`<div key=${c} class="row" style="gap:8px"><span style=${`color:${CAT_COLOR[c]};width:20px;display:inline-flex`}>${Icon(CAT_ICON[c])}</span>
              <span style="width:96px">${CAT_LABEL[c]}</span>
              <div class="grow" style="height:8px;border-radius:999px;background:var(--hover);overflow:hidden"><div style=${`height:100%;border-radius:999px;background:${CAT_COLOR[c]};transition:width .7s ease;width:${shown.grown && m > 0 ? Math.max(2, (m / Math.max(x.minutes, 1)) * 100) : 0}%`}></div></div>
              <span class="num" style=${`width:54px;text-align:right;${m > 0 ? '' : 'color:var(--text-2)'}`}>${Day.hrs(m)} h</span></div>`;
          })}</div>`,
          (() => { const h = highlights(); return h.length ? html`<div key="hl" class="col" style="gap:10px;padding:14px;border-radius:12px;background:var(--hover)">
            <span class="small muted bold">HIGHLIGHTS</span>${h.map(([ic, col, t], i) => html`<div key=${i} class="row" style="gap:10px"><span style=${`color:${col};width:22px;display:inline-flex`}>${Icon(ic)}</span>${t}</div>`)}</div>` : null; })()]}
      </div>`,
      html`<div key="f" class="sh-foot">
        <div class="col" style="gap:1px"><span class="tiny muted bold">ALL TIME</span><${HoursTicker} minutes=${shown.t} size=${18}/></div>
        <span class="muted">· ${Day.hrs(x.directAfter)} h direct contact</span><span class="spacer"></span>
        <button class="btn primary lg" data-default onClick=${closeSheet}>Done</button></div>`] : html`<div class="sh-body muted">Loading…</div>`}
    </div></div>`;
};
