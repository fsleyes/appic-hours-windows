// Supervisors: supervision organised by supervisor.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { call } from '../api.js';
import * as Day from '../day.js';
import { S, set, run, SHEETS, openSheet, closeSheet, openMenu, log, newDraft, applySupervisorDefaults, activeSites, CAT_COLOR } from '../store.js';
import { Icon, CAT_ICON, Avatar, Pill, Empty, EntryTable, Search, StatCard, Sheet, SheetFoot, useLoad } from '../components.js';
import { EntryForm } from '../entryform.js';

export function SupervisorsPage() {
  const q = (S.supervisorsSearch || '').trim().toLowerCase();
  const sups = S.data.supervisors.filter(s => !q || s.name.toLowerCase().includes(q) || (s.siteName || '').toLowerCase().includes(q));
  const active = sups.filter(s => s.active), hidden = sups.filter(s => !s.active);
  const [selId, setSel] = useState(() => S.supervisorSelection ?? (active[0] || sups[0] || {}).id ?? null);
  const pick = id => { setSel(id); S.supervisorSelection = id; };
  const cur = S.data.supervisors.find(s => s.id === selId);

  const row = s => html`<div key=${s.id} class=${'list-row' + (selId === s.id ? ' on' : '')} onClick=${() => pick(s.id)}
      onContextMenu=${ev => openMenu(ev, [
        { label: 'Add Supervision…', icon: 'plus', action: () => { pick(s.id); openSheet('newSupervision', { supervisorId: s.id }); } },
        { label: 'Add Several…', icon: 'calplus', action: () => openSheet('batchSessions', { who: null, supervisorId: s.id }) }])}>
    <span style=${s.active ? '' : 'opacity:.5'}><${Avatar} name=${s.name} size=${30}/></span>
    <div class="col grow" style="gap:1px"><span style="font-weight:550">${s.name}</span>
      <span class="small muted ellipsis">${s.shortType} · ${Day.plural(s.nSessions, 'session')} · ${Day.hrs(s.minutes)} h</span></div></div>`;

  return html`<div class="card p0 row top" style="flex:1;min-height:0;gap:0;align-items:stretch">
    <div class="col" style="width:320px;flex:none;gap:0;background:var(--card-2);border-right:1px solid var(--line-2);overflow:auto;padding:4px 6px 10px">
      ${active.length ? [html`<div key="a" class="section-head">Supervisors · ${active.length}</div>`, ...active.map(row)] : null}
      ${hidden.length ? [html`<div key="h" class="section-head">Hidden · ${hidden.length}</div>`, ...hidden.map(row)] : null}
      ${!sups.length ? (S.data.supervisors.length
        ? html`<${Empty} icon="search" title=${`No results for “${S.supervisorsSearch}”`} text="Check the spelling or try a new search."/>`
        : html`<${Empty} icon="supervisors" title="No supervisors yet" text="Add the people who supervise you, then log supervision with them here.">
            <button class="btn primary" style="margin-top:8px" onClick=${() => openSheet('supervisor', {})}>Add Supervisor</button></${Empty}>`) : null}
    </div>
    <div class="col grow" style="min-height:0">
      ${cur ? html`<${Detail} key=${cur.id} sup=${cur}/>`
        : html`<${Empty} icon="supervisors" title="No supervisor selected" text="Pick a supervisor to see your supervision with them and add more."/>`}
    </div>
  </div>`;
}

function Detail({ sup }) {
  const es = useLoad(() => call('entries', { filter: { supervisorId: sup.id } }), [sup.id]) || [];
  const sv = CAT_COLOR.supervision;
  return html`<div class="col" style="padding:24px;gap:16px;flex:1;min-height:0">
    <div class="row top" style="gap:16px">
      <span style=${sup.active ? '' : 'opacity:.55'}><${Avatar} name=${sup.name} size=${60}/></span>
      <div class="col grow" style="gap:8px">
        <div class="row" style="gap:10px"><span style="font:700 26px var(--font-round)">${sup.name}</span>${sup.active ? null : html`<${Pill} text="Hidden"/>`}</div>
        <div class="row wrap" style="gap:6px"><${Pill} text=${sup.shortType} color=${sv} icon="supervisors"/>
          ${sup.siteName ? html`<${Pill} text=${sup.siteName} icon="building"/>` : null}</div>
        <span class="muted">${Day.plural(sup.nSessions, 'session')}${sup.lastSeen ? ` · last ${Day.medium(sup.lastSeen)}` : ''}${sup.nPlanned > 0 ? ` · ${sup.nPlanned} planned` : ''}</span>
      </div>
    </div>
    <div class="row wrap" style="gap:8px">
      <button class="btn primary" style=${`--tint:${sv}`} title=${`Log a supervision session with ${sup.name}`}
        onClick=${() => openSheet('newSupervision', { supervisorId: sup.id })}>${Icon('plus')}Add Supervision</button>
      <button class="btn" title="Add several supervision sessions at once" onClick=${() => openSheet('batchSessions', { who: null, supervisorId: sup.id })}>${Icon('calplus')}Add Several…</button>
      <button class="btn" title="Edit name, type or site" onClick=${() => openSheet('supervisor', { sup })}>${Icon('pencil')}Edit Supervisor…</button>
    </div>
    <div class="row" style="gap:12px;align-items:stretch">
      <${StatCard} title="Total supervision" value=${Day.hrs(sup.minutes)} icon=${CAT_ICON.supervision} color=${sv}/>
      <${StatCard} title="Individual" value=${Day.hrs(sup.individualMinutes)} icon="person" color="var(--orange)"/>
      <${StatCard} title="Group" value=${Day.hrs(sup.groupMinutes)} icon="people3" color="#a2845e"/>
    </div>
    <div class="card p0 col" style="flex:1;min-height:200px">
      <${EntryTable} entries=${es} showWho=${false} emptyTitle="No supervision yet" emptyText=${`Add supervision with ${sup.name} using the buttons above.`}/>
    </div>
  </div>`;
}

SHEETS.newSupervision = function NewSupervisionSheet({ supervisorId }) {
  const sup = S.data.supervisors.find(s => s.id === supervisorId);
  const [d, setD] = useState(null);
  useEffect(() => {
    (async () => {
      let x = { ...newDraft(), category: 'supervision', supervisorId, activity: S.vocab.supervisionTypes[0],
        siteId: (sup && sup.siteId) ?? (activeSites(S.data)[0] || {}).id ?? null };
      setD(await applySupervisorDefaults(x));
    })();
  }, []);
  async function add() { if (d && await log(d)) closeSheet(); }
  return html`<${Sheet} title="Add Supervision" sub=${`with ${sup ? sup.name : 'Supervisor'}`} width=${600} onClose=${closeSheet}
    footer=${[html`<span key="s" class="spacer"></span>`, html`<button key="c" class="btn" onClick=${closeSheet}>Cancel</button>`,
      html`<button key="a" class="btn primary" data-default disabled=${S.logging} style=${`--tint:${CAT_COLOR.supervision}`} onClick=${add}>Add Supervision</button>`]}>
    ${d ? html`<${EntryForm} draft=${d} onChange=${setD} mode="log" lockCategory/>` : null}
  </${Sheet}>`;
};

export const supervisorsToolbar = () => html`<${Search} value=${S.supervisorsSearch || ''} placeholder="Search supervisors" onInput=${v => set({ supervisorsSearch: v })}/>
  <button class="btn" title="Add a supervisor" onClick=${() => openSheet('supervisor', {})}>${Icon('plus')}Add Supervisor</button>`;
export const supervisorsSubtitle = null;
