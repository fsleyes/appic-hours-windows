// Recurring: weekly sessions confirmed with one click on the Log page.
import { html, useState } from '../vendor/preact-htm.js';
import * as Day from '../day.js';
import { S, run, SHEETS, openSheet, closeSheet, openMenu, newDraft, draftInput, activeSites, client, group } from '../store.js';
import { Icon, Avatar, Pill, CatDot, Empty, Sheet, SheetFoot } from '../components.js';
import { EntryForm } from '../entryform.js';

/** A closed case ends its slots; any other inactive slot is paused (since its end date). */
const slotEnded = s => !!((client(s.clientId) || {}).closedOn || (group(s.groupId) || {}).closedOn);

export function RecurringPage() {
  const [sel, setSel] = useState(null);
  const slots = S.data.slots;
  const V = S.vocab;
  const menu = (ev, s) => {
    setSel(s.id);
    openMenu(ev, [{ label: s.active ? 'Pause' : 'Resume', icon: s.active ? 'clock' : 'recurring', action: () => run('setSlotActive', { id: s.id, active: !s.active }) }, '-',
      { label: 'Delete', icon: 'trash', danger: true, action: () => run('deleteSlot', { id: s.id }) }]);
  };
  return html`<div class="col" style="gap:16px;flex:1;min-height:0">
    <div class="card row" style="gap:12px">
      <span style="color:var(--blue)">${Icon('recurring', '')}</span>
      <div class="col" style="gap:2px"><span class="bold" style="font-size:14px">Weekly sessions you see regularly</span>
        <span class="muted">Each occurrence shows up on the Log page to confirm ✓ or skip ✗ — no retyping. Closing a client's case ends their slots.</span></div>
    </div>
    <div class="card p0 col" style="flex:1;min-height:240px">
      ${slots.length ? html`<div class="table-wrap" style="flex:1"><table class="t">
        <colgroup><col style="width:150px"/><col style="width:150px"/><col style="width:110px"/><col/><col style="width:70px"/><col style="width:140px"/><col style="width:110px"/><col style="width:130px"/></colgroup>
        <thead><tr><th>When</th><th>Client / group</th><th>Type</th><th>Activity</th><th>Duration</th><th>Site</th><th>Since</th><th>Status</th></tr></thead>
        <tbody>${slots.map(s => html`<tr key=${s.id} class=${sel === s.id ? 'sel' : ''} onMouseDown=${() => setSel(s.id)} onContextMenu=${ev => menu(ev, s)}>
          <td style="font-weight:550">${V.weekdays[s.weekday]}${s.time ? ` · ${Day.time12(s.time)}` : ''}</td>
          <td><span class="row" style="gap:8px"><${Avatar} name=${s.who} size=${22} group=${s.groupId != null}/>${s.who}</span></td>
          <td><${CatDot} category=${s.category}/></td><td title=${s.activity}>${s.activity}</td>
          <td class="num">${Day.hrs(s.minutes)} h</td><td class="muted">${s.siteName}</td><td class="muted">${Day.medium(s.startDate)}</td>
          <td>${s.active ? html`<${Pill} text="Active" color="var(--green)"/>` : html`<${Pill} text=${slotEnded(s) ? (s.endDate ? `Ended ${Day.medium(s.endDate)}` : 'Ended') : (s.endDate ? `Paused ${Day.medium(s.endDate)}` : 'Paused')}/>`}</td>
        </tr>`)}</tbody></table></div>`
      : html`<${Empty} icon="recurring" title="No recurring sessions" text="Set up a weekly client once, then confirm each week with one click.">
          <button class="btn primary" style="margin-top:8px" disabled=${!S.data.sites.length} onClick=${() => openSheet('slot', {})}>New Recurring Session</button></${Empty}>`}
    </div>
  </div>`;
}

SHEETS.slot = function SlotSheet() {
  const [d, setD] = useState(() => ({ ...newDraft(), siteId: (activeSites(S.data)[0] || {}).id ?? null }));
  async function add() {
    const i = draftInput(d);
    const ok = await run('addSlot', { weekday: d.weekday, siteId: i.siteId, activity: i.activity, minutes: i.minutes, category: i.category,
      modality: i.modality, clientId: i.clientId, groupId: i.groupId, supervisorId: i.supervisorId, time: d.time, startDate: d.startDate });
    if (ok !== undefined) closeSheet();
  }
  return html`<${Sheet} title="New Recurring Session" sub="A weekly session you can confirm with one click on the Log page." width=${620} onClose=${closeSheet}
    footer=${SheetFoot({ confirm: 'Add', onConfirm: add })}>
    <${EntryForm} draft=${d} onChange=${setD} mode="slot"/></${Sheet}>`;
};

export const recurringToolbar = () => html`<button class="btn" disabled=${!S.data.sites.length} onClick=${() => openSheet('slot', {})}>${Icon('plus')}New Recurring Session</button>`;
export const recurringSubtitle = null;
