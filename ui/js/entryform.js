// The session form (log / quick / edit / recurring slot / batch template), plus Edit and Bulk Edit sheets.
import { html, useState, useEffect, useRef } from './vendor/preact-htm.js';
import { call, errText } from './api.js';
import * as Day from './day.js';
import {
  S, set, run, SHEETS, closeSheet, showToast, CATS, CAT_LABEL, CAT_COLOR, PRESETS, shortModality, modalityIcon,
  activitiesFor, normalizeActivity, applyWhoDefaults, applySupervisorDefaults, draftFromEntry, draftInput,
  sameWho, whoKey, label, isClosed, openClients, openGroups, activeSupervisors, activeInstruments, activeSites, recentOpen,
} from './store.js';
import { Icon, CAT_ICON, Field, Seg, Chip, Stepper, Select, Sheet, TextInput, DateInput } from './components.js';

export function CategoryTabs({ value, onChange, compact }) {
  return html`<div class="cat-tabs">${CATS.map(c => html`
    <button key=${c} class=${'cat-tab' + (compact ? ' compact' : '') + (c === value ? ' on' : '')} style=${`--c:${CAT_COLOR[c]}`}
      onClick=${() => onChange(c)}>${Icon(CAT_ICON[c])}${CAT_LABEL[c]}</button>`)}</div>`;
}

/** Picker options for "who": closed current pick, clients (by kind), groups (intervention only). */
export function whoOptions(d, { all = false } = {}) {
  const opts = [[null, '— No client —']];
  if (d.who && isClosed(d.who)) opts.push([d.who, `${label(d.who)}  (closed)`]);
  const clients = all ? S.data.clients : openClients();
  const kinds = d.category === 'assessment' ? ['assessment', 'therapy'] : ['therapy', 'assessment'];
  for (const k of kinds) {
    const list = clients.filter(c => c.kind === k);
    if (list.length) opts.push({ group: k === 'therapy' ? 'Therapy clients' : 'Assessment clients',
      items: list.map(c => [{ kind: 'client', id: c.id }, all ? c.code : `${c.code}   ·  ${c.siteName}`]) });
  }
  const groups = all ? S.data.groups : openGroups();
  if (groups.length && d.category === 'intervention')
    opts.push({ group: 'Groups, families & couples', items: groups.map(g => [{ kind: 'group', id: g.id }, all ? g.name : `${g.name}   ·  ${g.shortType}`]) });
  return opts;
}

/** The pick object identity must match an option for <Select>; find the equal one. */
const canonWho = w => (w ? { kind: w.kind, id: w.id } : null);

export function EntryForm({ draft: d, onChange, mode = 'log', lockCategory = false }) {
  const V = S.vocab;
  const compact = mode === 'quick';
  const showDate = mode === 'log' || mode === 'quick' || mode === 'edit';
  const showNote = showDate;
  const latest = useRef(d);
  latest.current = d;
  const [adding, setAdding] = useState(false);
  const [newInst, setNewInst] = useState('');

  // first show: valid activity, a site
  useEffect(() => {
    let x = normalizeActivity(d);
    if (x.siteId == null && activeSites(S.data)[0]) x = { ...x, siteId: activeSites(S.data)[0].id };
    if (x.activity !== d.activity || x.siteId !== d.siteId) onChange(x);
  }, []);

  const put = patch => onChange({ ...latest.current, ...patch });
  const setCategory = c => onChange(normalizeActivity({ ...latest.current, category: c }));
  async function setWho(w) {
    const x = { ...latest.current, who: canonWho(w) };
    if (mode === 'edit') { onChange(normalizeActivity(x)); return; }
    onChange(x);
    const y = await applyWhoDefaults(x);
    if (sameWho(latest.current.who, x.who)) onChange({ ...latest.current, ...pick(y, ['category', 'activity', 'minutes', 'modality', 'siteId', 'purpose']) });
  }
  async function setSupervisor(id) {
    const x = { ...latest.current, supervisorId: id };
    onChange(x);
    if (mode === 'edit') return;
    const y = await applySupervisorDefaults(x);
    if (latest.current.supervisorId === id) onChange({ ...latest.current, ...pick(y, ['activity', 'minutes', 'modality', 'siteId']) });
  }
  async function addInstrument() {
    const name = newInst.trim();
    if (!name) return;
    const id = await run('addInstrument', { name });
    if (typeof id === 'number') put({ instrumentIds: [...latest.current.instrumentIds, id] });
    setNewInst(''); setAdding(false);
  }

  const color = CAT_COLOR[d.category];
  const today = Day.today(), yest = Day.add(today, -1);
  const usesWho = d.category !== 'supervision';
  const recents = (mode === 'log' || mode === 'quick') ? recentOpen(compact ? 4 : 8) : [];
  const acts = activitiesFor(d);
  const sites = S.data.sites.filter(s => s.active || s.id === d.siteId);

  return html`<div class=${'form' + (compact ? ' compact' : '')}>
    ${lockCategory ? null : html`<${CategoryTabs} value=${d.category} onChange=${setCategory} compact=${compact}/>`}

    ${mode === 'slot' ? [
      html`<${Field} key="every" label="Every">
        <${Select} value=${d.weekday} onChange=${v => put({ weekday: v })} options=${V.weekdays.map((w, i) => [i, w])}/>
        <span class="muted">at</span>
        <input type="time" value=${d.time} onChange=${ev => ev.target.value && put({ time: ev.target.value })}/>
      </${Field}>`,
      html`<${Field} key="start" label="Starting"><${DateInput} value=${d.startDate} onChange=${v => put({ startDate: v })}/></${Field}>`,
    ] : null}

    ${showDate ? html`<${Field} label="Date">
      <${DateInput} value=${d.date} onChange=${v => put({ date: v })}/>
      <${Chip} text="Today" on=${d.date === today} color=${color} onClick=${() => put({ date: today })}/>
      <${Chip} text="Yesterday" on=${d.date === yest} color=${color} onClick=${() => put({ date: yest })}/>
    </${Field}>` : null}

    ${usesWho ? html`<${Field} label=${d.category === 'support' ? 'Client' : 'Client / group'} top>
      <div class="col grow" style="gap:8px">
        <${Select} cls="full" value=${canonWho(d.who)} onChange=${setWho} options=${whoOptions(d)}/>
        ${recents.length ? html`<div class="chips">${recents.map(w => html`
          <${Chip} key=${whoKey(w)} text=${label(w)} on=${sameWho(d.who, w)} color=${color} icon=${w.kind === 'group' ? 'people3' : null}
            onClick=${() => setWho(sameWho(d.who, w) ? null : w)}/>`)}</div>` : null}
      </div></${Field}>`
    : html`<${Field} label="Supervisor">
      <${Select} cls="full" value=${d.supervisorId} onChange=${setSupervisor}
        options=${[[null, 'Choose a supervisor'], ...activeSupervisors().map(s => [s.id, `${s.name}  ·  ${s.shortType}`]),
          ...(d.supervisorId != null && !activeSupervisors().some(s => s.id === d.supervisorId)
            ? S.data.supervisors.filter(s => s.id === d.supervisorId).map(s => [s.id, `${s.name}  ·  ${s.shortType}`]) : [])]}/>
    </${Field}>`}

    <${Field} label="Activity">
      <${Select} cls="full" value=${d.activity} onChange=${v => put({ activity: v })} options=${acts.map(a => [a, a])}/>
    </${Field}>

    ${compact ? null : html`<${Field} label="Site">
      <${Select} cls="full" value=${d.siteId} onChange=${v => put({ siteId: v })}
        options=${[...(d.siteId == null ? [[null, 'Choose a site']] : []), ...sites.map(s => [s.id, s.name])]}/>
    </${Field}>`}

    <${Field} label="Duration" top>
      <div class="col" style="gap:7px">
        <div class="chips">${PRESETS.slice(0, compact ? 5 : 7).map(([m, l]) =>
          html`<${Chip} key=${m} text=${l} on=${d.minutes === m} color=${color} onClick=${() => put({ minutes: m })}/>`)}</div>
        <${Stepper} value=${d.minutes} min=${5} max=${1440} step=${5} onChange=${v => put({ minutes: v })}>
          <span class="muted num">${d.minutes} min  ·  ${Day.hrs(d.minutes)} h</span></${Stepper}>
      </div>
    </${Field}>

    <${Field} label="Modality">
      <${Seg} value=${d.modality} onChange=${v => put({ modality: v })} options=${V.modalities.map(m => [m, shortModality(m), modalityIcon(m)])}/>
    </${Field}>

    ${d.category === 'assessment' && mode !== 'slot' ? [
      html`<${Field} key="purpose" label="Purpose">
        <${Seg} value=${d.purpose} onChange=${v => put({ purpose: v })} options=${V.assessmentPurposes.map(p => [p, p])}/>
      </${Field}>`,
      html`<${Field} key="inst" label="Instruments" top>
        <div class="chips">
          ${activeInstruments().map(i => html`<${Chip} key=${i.id} text=${i.name} on=${d.instrumentIds.includes(i.id)} color=${CAT_COLOR.assessment}
            onClick=${() => put({ instrumentIds: d.instrumentIds.includes(i.id) ? d.instrumentIds.filter(x => x !== i.id) : [...d.instrumentIds, i.id] })}/>`)}
          ${adding ? html`<span class="row" style="gap:6px">
              <${TextInput} cls="" style="width:200px" value=${newInst} onInput=${setNewInst} placeholder="Instrument name, e.g. WAIS-IV" autofocus onEnter=${addInstrument}/>
              <button class="btn sm primary" onClick=${addInstrument}>Add</button>
              <button class="btn sm plain" onClick=${() => { setAdding(false); setNewInst(''); }}>Cancel</button></span>`
            : html`<button class="btn link small" onClick=${() => setAdding(true)}>${Icon('plus')}Add</button>`}
        </div>
      </${Field}>`,
    ] : null}

    ${d.activity && d.activity.includes('(specify)') && mode !== 'slot' ? html`<${Field} label="Specify">
      <${TextInput} value=${d.specify} onInput=${v => put({ specify: v })} placeholder="Required for “(specify)” categories"/>
    </${Field}>` : null}

    ${showNote ? html`<${Field} label="Note">
      <${TextInput} value=${d.note} onInput=${v => put({ note: v })} placeholder="Optional — no identifying details"/>
    </${Field}>` : null}
  </div>`;
}

function pick(o, keys) { const r = {}; for (const k of keys) r[k] = o[k]; return r; }

// ---------- Edit one session ----------
function EditEntrySheet({ entry, instrumentIds }) {
  const [d, setD] = useState(() => draftFromEntry(entry, instrumentIds));
  const save = async () => { if (await run('updateEntry', { id: entry.id, input: draftInput(d) }) !== undefined) closeSheet(); };
  const del = async () => { if (await run('deleteEntries', { ids: [entry.id] }) !== undefined) { closeSheet(); showToast('Deleted 1 session'); } };
  return html`<${Sheet} title="Edit Session" width=${620} onClose=${closeSheet} footer=${[
      html`<button key="d" class="btn danger" onClick=${del}>Delete</button>`, html`<span key="s" class="spacer"></span>`,
      html`<button key="c" class="btn" onClick=${closeSheet}>Cancel</button>`,
      html`<button key="v" class="btn primary" data-default onClick=${save}>Save</button>`]}>
    <${EntryForm} draft=${d} onChange=${setD} mode="edit"/>
  </${Sheet}>`;
}
SHEETS.editEntry = EditEntrySheet;

// ---------- Bulk edit ----------
function ChangeRow({ title, on, setOn, now, children }) {
  return html`<div class="gr" style="align-items:flex-start">
    <input type="checkbox" checked=${on} onChange=${ev => setOn(ev.target.checked)} style="margin-top:3px"/>
    <div class="col grow" style="gap:6px">
      <div class="row base"><span style=${on ? 'font-weight:600' : ''}>${title}</span><span class="spacer"></span>
        <span class="small muted ellipsis" style="max-width:60%">${now}</span></div>
      <div style=${on ? '' : 'opacity:.55'} onInput=${() => setOn(true)}>${children}</div>
    </div></div>`;
}

function BulkEditSheet({ ids }) {
  const [entries, setEntries] = useState(null);
  const [v, setV] = useState({});
  const [on, setOnState] = useState({});
  useEffect(() => {
    (async () => {
      const es = [];
      for (const id of ids) { try { const r = await call('entry', { id }); if (r.entry) es.push(r.entry); } catch { /* gone */ } }
      const f = es[0];
      if (!f) { closeSheet(); return; }
      const common = k => (new Set(es.map(e => JSON.stringify(e[k]))).size === 1 ? f[k] : undefined);
      setV({ minutes: common('minutes') ?? f.minutes, activity: common('activity') ?? f.activity, who: commonWho(es),
        siteId: common('siteId') ?? f.siteId, modality: common('modality') ?? f.modality,
        purpose: (common('purpose') ?? f.purpose) || 'Clinical', note: es.every(e => (e.note || '') === (f.note || '')) ? (f.note || '') : '', shift: 0 });
      setEntries(es);
    })();
  }, []);
  if (!entries) return html`<${Sheet} width=${720} onClose=${closeSheet}><div class="muted">Loading…</div></${Sheet}>`;

  const flag = k => b => setOnState(o => ({ ...o, [k]: b }));
  const val = (k, x, autoOn = true) => { setV(o => ({ ...o, [k]: x })); if (autoOn) flag(k)(true); };
  const cats = new Set(entries.map(e => e.category));
  const category = cats.size === 1 ? entries[0].category : null;
  const now = (fn) => {
    const seen = [];
    for (const e of entries) { const s = fn(e); if (!seen.includes(s)) seen.push(s); }
    return seen.length === 1 ? `Now: ${seen[0]}` : `Now: mixed (${seen.slice(0, 3).join(', ')}${seen.length > 3 ? '…' : ''})`;
  };
  const ds = entries.map(e => e.date).sort();
  const range = ds[0] === ds[ds.length - 1] ? Day.medium(ds[0]) : `${Day.medium(ds[0])} – ${Day.medium(ds[ds.length - 1])}`;
  const cw = commonWho(entries);
  const mins = entries.reduce((a, e) => a + e.minutes, 0);
  const header = `${cw ? label(cw) : `${new Set(entries.map(e => e.who)).size} clients/groups`} · ${range} · ${Day.hrs(mins)} h total`;
  const anyChange = on.minutes || on.activity || on.who || on.siteId || on.modality || on.purpose || on.note || (on.shift && v.shift !== 0);
  const color = category ? CAT_COLOR[category] : 'var(--accent)';
  const acts = () => {
    const opts = category ? activitiesFor({ category, who: on.who ? v.who : cw }) : [];
    return opts.includes(v.activity) || !v.activity ? opts : [v.activity, ...opts];
  };

  async function save() {
    const ch = {};
    if (on.minutes) ch.minutes = v.minutes;
    if (on.activity) ch.activity = v.activity;
    if (on.who) ch.who = v.who;
    if (on.siteId) ch.siteId = v.siteId;
    if (on.modality) ch.modality = v.modality;
    if (on.purpose) ch.purpose = v.purpose;
    if (on.note) ch.note = v.note ? v.note : null;
    if (on.shift && v.shift) ch.shiftDays = v.shift;
    const before = await run('updateEntries', { ids, changes: ch });
    if (before !== undefined) {
      closeSheet();
      showToast(`Updated ${Day.plural(ids.length, 'session')}`, { restore: Array.isArray(before) ? before : [] });
    }
  }

  return html`<${Sheet} title=${`Edit ${ids.length} Sessions`} width=${720} height=${640} onClose=${closeSheet}
    footer=${[html`<span key="s" class="spacer"></span>`, html`<button key="c" class="btn" onClick=${closeSheet}>Cancel</button>`,
      html`<button key="u" class="btn primary" data-default disabled=${!anyChange} onClick=${save}>Update ${Day.plural(ids.length, 'Session')}</button>`]}>
    <div class="muted" style="margin:-10px 0 4px">${header}</div>
    <div class="small muted" style="margin-bottom:14px">Tick what to change — everything else stays as it is.</div>
    <div class="group-box">
      <${ChangeRow} title="Duration" on=${on.minutes} setOn=${flag('minutes')} now=${now(e => `${Day.hrs(e.minutes)} h`)}>
        <div class="col" style="gap:6px"><div class="chips">${PRESETS.map(([m, l]) => html`<${Chip} key=${m} text=${l} on=${v.minutes === m} color=${color} onClick=${() => val('minutes', m)}/>`)}</div>
          <${Stepper} value=${v.minutes} min=${5} max=${1440} step=${5} onChange=${x => val('minutes', x)}><span class="muted num">${v.minutes} min · ${Day.hrs(v.minutes)} h</span></${Stepper}></div>
      </${ChangeRow}>
      ${category ? html`<${ChangeRow} title="Activity" on=${on.activity} setOn=${flag('activity')} now=${now(e => e.activity)}>
        <${Select} cls="full" value=${v.activity} onChange=${x => val('activity', x)} options=${acts().map(a => [a, a])}/></${ChangeRow}>` : null}
      ${category && category !== 'supervision' ? html`<${ChangeRow} title="Client / group" on=${on.who} setOn=${flag('who')} now=${now(e => e.who || 'none')}>
        <${Select} cls="full" value=${v.who} onChange=${x => val('who', x)} options=${whoOptions({ category, who: v.who }, { all: true })}/></${ChangeRow}>` : null}
      <${ChangeRow} title="Site" on=${on.siteId} setOn=${flag('siteId')} now=${now(e => e.siteName)}>
        <${Select} cls="full" value=${v.siteId} onChange=${x => val('siteId', x)} options=${S.data.sites.map(s => [s.id, s.name])}/></${ChangeRow}>
      <${ChangeRow} title="Modality" on=${on.modality} setOn=${flag('modality')} now=${now(e => e.modality)}>
        <${Seg} value=${v.modality} onChange=${x => val('modality', x)} options=${S.vocab.modalities.map(m => [m, m])}/></${ChangeRow}>
      ${category === 'assessment' ? html`<${ChangeRow} title="Purpose" on=${on.purpose} setOn=${flag('purpose')} now=${now(e => e.purpose || '—')}>
        <${Seg} value=${v.purpose} onChange=${x => val('purpose', x)} options=${S.vocab.assessmentPurposes.map(p => [p, p])}/></${ChangeRow}>` : null}
      <${ChangeRow} title="Move dates" on=${on.shift} setOn=${flag('shift')} now=${`Now: ${range}`}>
        <${Stepper} value=${v.shift} min=${-60} max=${60} onChange=${x => val('shift', x)}>
          <span class="num">${v.shift === 0 ? 'No change' : `${v.shift > 0 ? '+' : ''}${v.shift} day${Math.abs(v.shift) === 1 ? '' : 's'} each`}</span></${Stepper}></${ChangeRow}>
      <${ChangeRow} title="Note" on=${on.note} setOn=${flag('note')} now=${now(e => e.note || 'none')}>
        <${TextInput} value=${v.note} onInput=${x => val('note', x)} placeholder="New note for all — leave empty to clear"/></${ChangeRow}>
    </div>
  </${Sheet}>`;
}
SHEETS.bulkEdit = BulkEditSheet;

function commonWho(es) {
  const keys = new Set(es.map(e => (e.clientId != null ? `c${e.clientId}` : e.groupId != null ? `g${e.groupId}` : '-')));
  if (keys.size !== 1 || !es[0]) return null;
  const e = es[0];
  return e.clientId != null ? { kind: 'client', id: e.clientId } : e.groupId != null ? { kind: 'group', id: e.groupId } : null;
}
