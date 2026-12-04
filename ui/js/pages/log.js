// Log: banner, the New Session form, To Confirm, This Week and Recent.
import { html } from '../vendor/preact-htm.js';
import * as Day from '../day.js';
import {
  S, set, log, rollDraftDates, navigate, openSheet, bannerMessages, toConfirm, confirmAll, confirmSlot, skipSlot, dropPlanned,
  showRecap, CATS, CAT_LABEL, CAT_COLOR,
} from '../store.js';
import { Icon, Avatar, Pill, CardTitle, HoursTicker, CatBar, EntryTable, confirmPlanned } from '../components.js';
import { EntryForm } from '../entryform.js';

export function Banner() {
  const msgs = bannerMessages();
  if (!msgs.length) return null;
  const noSites = !S.data.sites.length;
  return html`<div class="banner">${Icon(noSites ? 'sparkles' : 'bell')}<span>${msgs.join('   ')}</span><span class="spacer"></span>
    ${noSites ? html`<button class="btn" onClick=${() => navigate('setup')}>Open Setup</button>` : null}</div>`;
}

export async function logDraft(which = 'logDraft') {
  if (!S.data.sites.length || S.logging) return;
  rollDraftDates();                         // a submit just after midnight logs today, not yesterday
  if (await log(S[which])) {
    // keep date/category/site — likely the same next time; clear the rest (of the form as it is now)
    set({ [which]: { ...S[which], who: null, note: '', specify: '', instrumentIds: [] } });
  }
}

function NewSessionCard() {
  const d = S.logDraft;
  return html`<div class="card p20 col" style="gap:16px">
    <${CardTitle} title="New Session" icon="plusCircle"/>
    <${EntryForm} draft=${d} onChange=${x => set({ logDraft: x })} mode="log"/>
    <div class="row"><span class="tiny faint">⏎ to log</span><span class="spacer"></span>
      <button class="btn primary lg" style=${`--tint:${CAT_COLOR[d.category]}`} disabled=${!S.data.sites.length || S.logging}
        onClick=${() => logDraft()}>${Icon('check')}Log Session</button></div>
  </div>`;
}

export function ConfirmRow({ item }) {
  const isSlot = item.kind === 'slot';
  const who = isSlot ? item.o.slot.who : (item.e.who || item.e.activity);
  const minutes = isSlot ? item.o.slot.minutes : item.e.minutes;
  const activity = isSlot ? item.o.slot.activity : item.e.activity;
  const isGroup = isSlot ? item.o.slot.groupId != null : item.e.groupId != null;
  const avatarName = isSlot ? item.o.slot.who : (item.e.who || CAT_LABEL[item.e.category]);
  return html`<div class="row" style="padding:6px 0;gap:10px">
    <${Avatar} name=${avatarName} size=${26} group=${isGroup}/>
    <div class="col grow" style="gap:1px">
      <span class="row" style="gap:5px;font-weight:550">${who}${isSlot ? null : html`<span style="color:var(--orange)" title="Planned session">${Icon('clock')}</span>`}</span>
      <span class="small muted ellipsis">${Day.short(item.date)} · ${Day.hrs(minutes)} h · ${activity}</span>
    </div>
    <button class="btn round ok" title=${isSlot ? 'It happened — log it' : 'It happened — count it'}
      onClick=${() => (isSlot ? confirmSlot(item.o) : confirmPlanned(item.e))}>${Icon('check')}</button>
    <button class="btn round" title=${isSlot ? "Cancelled / no-show — don't ask again" : "Didn't happen — remove it"}
      onClick=${() => (isSlot ? skipSlot(item.o) : dropPlanned(item.e))}>${Icon('x')}</button>
  </div>`;
}

export function PendingCard() {
  const items = toConfirm();
  const up = S.data.upcomingPlanned;
  return html`<div class="card col" style="gap:12px">
    <div class="row"><${CardTitle} title="To Confirm" icon="list"/>${items.length ? html`<${Pill} text=${items.length} color="var(--orange)"/>` : null}</div>
    ${!items.length ? html`<div class="row" style="gap:10px;padding:4px 0">
        <span style="color:var(--green)">${Icon('seal', '')}</span>
        <div class="col" style="gap:2px"><span style="font-weight:550">All caught up</span>
          <span class="small muted">${up > 0 ? `${Day.plural(up, 'planned session')} coming up — they'll appear here on their date.`
            : 'Recurring and planned sessions appear here once their date arrives.'}</span></div></div>`
      : [html`<div key="rows">${items.slice(0, 8).map((it, i) => [i ? html`<hr key=${'h' + it.id} class="divider"/>` : null, html`<${ConfirmRow} key=${it.id} item=${it}/>`])}</div>`,
        items.length > 8 ? html`<div key="more" class="small muted">+ ${items.length - 8} more</div>` : null,
        html`<div key="foot" class="row"><span class="small muted">✓ counts it · ✗ didn't happen</span><span class="spacer"></span>
          ${items.length > 1 ? html`<button class="btn" onClick=${confirmAll}>All Happened</button>` : null}</div>`]}
  </div>`;
}

function WeekCard() {
  const today = Day.today(), mon = Day.monday(today);
  const week = S.data.recent.filter(e => !e.planned && e.date >= mon && e.date <= today);
  const by = {};
  for (const c of CATS) by[c] = week.filter(e => e.category === c).reduce((a, e) => a + e.minutes, 0);
  const total = week.reduce((a, e) => a + e.minutes, 0);
  return html`<div class="card col" style="gap:12px">
    <div class="row base"><${CardTitle} title="This Week" icon="calendar"/><span class="spacer"></span><${HoursTicker} minutes=${total} size=${19}/></div>
    ${CATS.map(c => html`<div key=${c} class="row"><span class="dot" style=${`--c:${CAT_COLOR[c]}`}></span><span class="muted">${CAT_LABEL[c]}</span>
      <span class="spacer"></span><span class="num">${Day.hrs(by[c])} h</span></div>`)}
    <${CatBar} parts=${by}/>
    <div><button class="btn link" style="padding:0" title="Open the recap of the last finished week (Saturday–Friday)" onClick=${showRecap}>${Icon('sparkles')}Last week's recap</button></div>
  </div>`;
}

export function LogPage() {
  return html`<div class="stack">
    <${Banner}/>
    <div class="grid2"><${NewSessionCard}/><div class="stack"><${PendingCard}/><${WeekCard}/></div></div>
    <div class="card col" style="gap:4px">
      <${CardTitle} title="Recent" icon="history" sub="double-click to edit · right-click for more"/>
      <${EntryTable} entries=${S.data.recent} height=${360}/>
    </div>
  </div>`;
}

export const logToolbar = () => html`<button class="btn" title="Add several sessions for one client at once"
  onClick=${() => openSheet('batchSessions', { who: S.logDraft.who })}>${Icon('calplus')}Batch Add Sessions</button>`;
export const logSubtitle = () => `${S.data.totalCount} entries · ${Day.hrs(S.data.totalMinutes)} h total`;
