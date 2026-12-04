// Batch Add Clients (a paste-friendly grid) and Batch Add Sessions (one template, many dates).
import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { call, errText } from '../api.js';
import * as Day from '../day.js';
import {
  S, set, run, SHEETS, closeSheet, showToast, reload, label, activeSites, newDraft, draftInput, applyWhoDefaults, applySupervisorDefaults,
  CAT_COLOR, sameWho,
} from '../store.js';
import { Icon, Pill, Seg, Select, Sheet, Stepper, DateInput, CardTitle, Empty, MenuButton, TextInput } from '../components.js';
import { EntryForm } from '../entryform.js';

const sheetW = ideal => Math.max(760, Math.min(ideal, innerWidth - 60));
const sheetH = ideal => Math.max(520, Math.min(ideal, innerHeight - 80));
let rid = 0;
const blankRow = () => ({ id: ++rid, v: Array(9).fill(''), kind: null, closed: false, closedOn: null });
const isBlank = r => r.v.every(x => !x.trim());

// ---------- clients ----------
SHEETS.batchClients = function BatchClientsSheet() {
  const V = S.vocab;
  const fields = V.batchFields;                 // [[key, header], …]
  const keys = fields.map(f => f[0]);
  const sites = activeSites(S.data);
  const [rows, setRows] = useState(() => Array.from({ length: 12 }, blankRow));
  const [defaultSite, setDefaultSite] = useState(sites.length === 1 ? sites[0].name : null);
  const [defaultKind, setDefaultKind] = useState('therapy');
  const [closedOn, setClosedOn] = useState(Day.today());
  const [note, setNote] = useState('');
  // row id → ParsedRow, plus the exact grid it was computed from: edits keep row ids, so a result
  // only counts as current while check.rows is this very rows array (and the same defaults)
  const [check, setCheck] = useState({ rows: null, site: null, kind: null, m: {} });
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const parsed = check.m;
  const choices = { age_group: V.clientAges, race: V.races, gender: V.genders, orientation: V.orientations, disabilities: V.disabilities,
    site: S.data.sites.map(s => s.name) };

  async function validate(filled) {
    if (!filled.length) return {};
    const p = await call('parseClientRows', { rows: filled.map(r => r.v), defaultSite, defaultKind, hasHeader: false });
    const m = {};
    filled.forEach((r, i) => { const x = p[i]; if (r.kind) x.values.kind = r.kind; m[r.id] = x; });
    return m;
  }

  // validate the filled rows (debounced); a slower, older answer never replaces a newer one
  useEffect(() => {
    const filled = rows.filter(r => !isBlank(r));
    const my = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const m = await validate(filled);
        if (my === seq.current) setCheck({ rows, site: defaultSite, kind: defaultKind, m });
      } catch (e) { set({ alert: errText(e) }); }
    }, 150);
    return () => clearTimeout(t);
  }, [rows, defaultSite, defaultKind]);

  const filled = rows.filter(r => !isBlank(r));
  const ready = check.rows === rows && check.site === defaultSite && check.kind === defaultKind;
  const bad = filled.filter(r => parsed[r.id] && !parsed[r.id].ok).length;
  const closedCount = filled.filter(r => r.closed).length;

  const setCell = (id, i, val) => setRows(rs => rs.map(r => (r.id === id ? { ...r, v: r.v.map((x, j) => (j === i ? val : x)) } : r)));
  function load(values, kinds = [], closed = []) {
    setRows(rs => {
      const out = [...rs];
      let start = (() => { for (let i = out.length - 1; i >= 0; i--) if (!isBlank(out[i])) return i + 1; return 0; })();
      values.forEach((v, n) => {
        const row = blankRow();
        v.slice(0, 9).forEach((s, i) => { row.v[i] = String(s ?? ''); });
        row.kind = kinds[n] || null;
        if (closed[n]) { row.closed = closed[n][0]; row.closedOn = closed[n][1]; }
        if (start >= out.length) out.push(row); else out[start] = row;
        start++;
      });
      while (out.length < start + 3) out.push(blankRow());
      return out;
    });
  }
  const loadParsed = ps => load(ps.map(p => keys.map(f => (p.errors[f] != null ? (p.raw[f] ?? p.values[f] ?? '') : (p.values[f] ?? '')))),
    ps.map(p => (p.raw.kind ? p.values.kind || null : null)),
    ps.map(p => [p.values.closed === '1', p.values.closed_on || null]));

  async function pasteText(text) {
    if (!text) return;
    try {
      const { table, header } = await call('csvTable', { text });
      if (header) loadParsed(await call('parseClientRows', { rows: table, defaultSite, defaultKind, hasHeader: true }));
      else load(table);
    } catch (e) { set({ alert: errText(e) }); }
  }
  async function paste() {
    try { await pasteText(await navigator.clipboard.readText()); }
    catch { set({ alert: 'Click a cell in the grid and press Ctrl+V (⌘V on a Mac) to paste.' }); }
  }
  async function importFile() {
    try {
      const path = await call('pickFile', { title: 'Import clients', extensions: ['csv', 'tsv', 'txt', 'xlsx'] });
      if (!path) return;
      loadParsed(await call('parseClientsFile', { path, defaultSite, defaultKind }));
    } catch (e) { set({ alert: `Couldn't read that file: ${errText(e)}` }); }
  }
  async function saveTemplate() {
    try {
      const path = await call('saveFile', { title: 'Save template', name: 'clients-template.csv', extensions: ['csv'] });
      if (path) await call('saveText', { path, text: await call('templateCsv') });
    } catch (e) { set({ alert: errText(e) }); }
  }
  const fillDown = col => setRows(rs => {
    let carry = '';
    let last = -1; rs.forEach((r, i) => { if (!isBlank(r)) last = i; });
    return rs.map((r, i) => { if (i > last) return r; if (!r.v[col]) return { ...r, v: r.v.map((x, j) => (j === col ? carry : x)) }; carry = r.v[col]; return r; });
  });
  const setAllClosed = on => setRows(rs => rs.map(r => (isBlank(r) ? r : { ...r, closed: on })));
  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      // check the grid exactly as it is now, so what's saved is what's on screen
      const m = await validate(filled);
      if (filled.some(r => !m[r.id].ok)) {
        seq.current++;
        setCheck({ rows, site: defaultSite, kind: defaultKind, m });
        set({ alert: 'Some rows need fixing — hover the red cells.' });
        return;
      }
      const payload = filled.map(r => ({ ...m[r.id], close: r.closed ? [r.closedOn || closedOn, note || null] : null }));
      const ids = await run('addClientsBulk', { rows: payload });
      if (Array.isArray(ids)) { closeSheet(); showToast(`Added ${Day.plural(ids.length, 'client')}` + (closedCount > 0 ? ` (${closedCount} closed)` : '')); }
    } catch (e) {
      set({ alert: errText(e) });
    } finally {
      setSaving(false);
    }
  }
  const onGridPaste = ev => {
    const text = ev.clipboardData && ev.clipboardData.getData('text');
    if (text && (text.includes('\t') || text.includes('\n'))) { ev.preventDefault(); pasteText(text); }
  };
  const widths = [110, 170, 130, 190, 100, 120, 190, 110, 140];

  return html`<${Sheet} title="Batch Add Clients" width=${sheetW(1240)} height=${sheetH(680)} onClose=${closeSheet}
    footer=${[
      !filled.length ? html`<span key="m" class="row muted" style="gap:6px">${Icon('info')}No rows yet</span>`
        : bad > 0 ? html`<span key="m" class="row" style="gap:6px;color:var(--orange)">${Icon('info')}${filled.length - bad} ready · ${bad} need fixing — hover the red cells</span>`
        : html`<span key="m" class="row" style="gap:6px;color:var(--green)">${Icon('checkCircle')}All ${filled.length} rows look good${closedCount > 0 ? ` · ${closedCount} will be added as closed` : ''}</span>`,
      html`<span key="s" class="spacer"></span>`, html`<button key="c" class="btn" onClick=${closeSheet}>Cancel</button>`,
      html`<button key="a" class="btn primary" data-default disabled=${!filled.length || bad > 0 || !ready || saving} onClick=${save}>Add ${Day.plural(filled.length, 'Client')}</button>`]}>
    <div class="col" style="gap:12px;height:100%">
      <span class="muted" style="margin-top:-12px">Type, paste rows from Excel or Google Sheets, or import a file. Values are matched loosely — “white”, “F”, “34”, “teen”, “SMI; learning”. Your old tracker’s Clients tab imports as-is.</span>
      <div class="row wrap" style="gap:8px">
        <button class="btn" onClick=${paste}>${Icon('copy')}Paste</button>
        <button class="btn" onClick=${importFile}>${Icon('import')}Import CSV / Excel…</button>
        <button class="btn" onClick=${saveTemplate}>${Icon('doc')}Template…</button>
        <${MenuButton} items=${fields.map(([, h], i) => ({ label: h, action: () => fillDown(i) }))}>${Icon('down')}Fill Down</${MenuButton}>
        <button class="btn" onClick=${() => setRows([...rows, ...Array.from({ length: 10 }, blankRow)])}>${Icon('plus')}10 Rows</button>
        <button class="btn danger" onClick=${() => setRows(Array.from({ length: 12 }, blankRow))}>${Icon('trash')}Clear</button>
      </div>
      <div class="row wrap" style="gap:14px">
        <span title="Client type for every row (a Type column in an imported file overrides it per row)">
          <${Seg} value=${defaultKind} onChange=${setDefaultKind} options=${[['therapy', 'Therapy'], ['assessment', 'Assessment']]}/></span>
        <label class="row" style="gap:6px">Site for blank rows<${Select} value=${defaultSite} onChange=${setDefaultSite} options=${[[null, 'None'], ...sites.map(s => [s.name, s.name])]}/></label>
        <${MenuButton} title="Clients you've already finished with can be added with their case closed — or use the lock on each row"
          items=${[{ label: 'Mark All as Closed', action: () => setAllClosed(true) }, { label: 'Mark All as Open', action: () => setAllClosed(false) }]}>${Icon('lock')}Case status</${MenuButton}>
        ${closedCount > 0 ? [html`<label key="d" class="row" style="gap:6px" title="Used for closed rows without their own date (a date in an imported file's Closed column wins)">Closed on<${DateInput} value=${closedOn} onChange=${setClosedOn}/></label>`,
          html`<${TextInput} key="n" cls="" style="width:220px" value=${note} onInput=${setNote} placeholder="Reason (optional)"/>`] : null}
      </div>
      <div class="table-wrap card p0" style="flex:1;min-height:300px" onPaste=${onGridPaste}>
        <table class="t" style="table-layout:fixed"><colgroup><col style="width:92px"/>${widths.map((w, i) => html`<col key=${i} style=${`width:${w}px`}/>`)}</colgroup>
          <thead><tr><th>#</th>${fields.map(([k, h]) => html`<th key=${k} title=${h}>${h}</th>`)}</tr></thead>
          <tbody>${rows.map((r, n) => html`<tr key=${r.id}>
            <td style="max-width:none"><span class="row" style="gap:4px">
              <button class="btn plain icon" style="width:20px;height:20px" title="Delete this row" onClick=${() => setRows(rows.length > 1 ? rows.filter(x => x.id !== r.id) : [blankRow()])}>${Icon('xCircle')}</button>
              <span class="faint num">${n + 1}</span>
              <button class="btn plain icon" style=${`width:20px;height:20px;${r.closed ? 'color:var(--red)' : ''}`}
                title=${r.closed ? `Will be added with the case closed${r.closedOn ? ` (${Day.medium(r.closedOn)})` : ''} — click to keep it open` : 'Click to add this client with their case already closed'}
                onClick=${() => setRows(rows.map(x => (x.id === r.id ? { ...x, closed: !x.closed } : x)))}>${Icon('lock')}</button>
              ${r.kind ? html`<span title=${`${r.kind === 'therapy' ? 'Therapy' : 'Assessment'} client (from the imported file)`} style=${`color:${r.kind === 'therapy' ? CAT_COLOR.intervention : CAT_COLOR.assessment}`}>${Icon(r.kind === 'therapy' ? 'intervention' : 'assessment')}</span>` : null}
            </span></td>
            ${keys.map((k, i) => {
              const err = parsed[r.id] && parsed[r.id].errors[k];
              const opts = choices[k];
              return html`<td key=${k} style=${`padding:2px 4px;${err ? 'background:color-mix(in srgb, var(--red) 16%, transparent)!important' : ''}`} title=${err || ''}>
                <span class="row" style="gap:2px"><input type="text" value=${r.v[i]} style="height:24px;border:none;background:transparent;width:100%;padding:0 4px;box-shadow:none"
                  onInput=${ev => setCell(r.id, i, ev.target.value)}/>
                ${opts ? html`<${MenuButton} cls="btn plain icon" items=${() => opts.map(o => ({ label: o, action: () => setCell(r.id, i, k === 'disabilities' && r.v[i] ? `${r.v[i]}; ${o}` : o) }))}>${Icon('down')}</${MenuButton}>` : null}</span></td>`;
            })}</tr>`)}</tbody></table>
      </div>
    </div>
  </${Sheet}>`;
};

// ---------- sessions ----------
let sid = 0;
SHEETS.batchSessions = function BatchSessionsSheet({ who: preset = null, supervisorId = null }) {
  const [d, setD] = useState(null);
  const [rows, setRows] = useState([]);
  const [panel, setPanel] = useState(null);                 // 'series' | 'paste' | null
  const [series, setSeries] = useState({ start: Day.today(), count: 10, every: 7 });
  const [pasteText, setPasteText] = useState('');
  const [pasteBad, setPasteBad] = useState([]);
  useEffect(() => {
    (async () => {
      let x = { ...S.logDraft, who: preset, note: '' };
      if (preset) x = await applyWhoDefaults(x);
      if (supervisorId != null) x = await applySupervisorDefaults({ ...x, category: 'supervision', who: null, supervisorId });
      if (x.siteId == null) x.siteId = (activeSites(S.data)[0] || {}).id ?? null;
      setD(x);
    })();
  }, []);
  const who = d && d.category !== 'supervision' ? d.who : null;
  const logged = useLoadDates(who);
  if (!d) return html`<${Sheet} width=${sheetW(1080)} onClose=${closeSheet}><span class="muted">Loading…</span></${Sheet}>`;

  const today = Day.today();
  const isos = rows.map(r => r.date);
  const totalMin = rows.reduce((a, r) => a + (r.minutes ?? d.minutes), 0);
  const future = isos.filter(x => x > today).length;
  const color = CAT_COLOR[d.category];
  const addRow = date => ({ id: ++sid, date, minutes: null, note: '' });
  function addOne() {
    let next = today;
    if (rows.length) {
      next = Day.add(rows[rows.length - 1].date, 7);
      if (next > today) next = Day.add([...isos].sort()[0], -7);
    }
    setRows([...rows, addRow(next)]);
  }
  async function addSeries() {
    const ds = await call('repeatingDates', { start: series.start, count: series.count, everyDays: series.every });
    setRows([...rows, ...ds.map(addRow)]); setPanel(null);
  }
  async function addPasted() {
    const r = await call('parseDateList', { text: pasteText });
    setRows([...rows, ...r.dates.map(addRow)]);
    setPasteBad(r.bad);
    if (!r.bad.length) { setPasteText(''); setPanel(null); }
  }
  const upd = (id, p) => setRows(rows.map(r => (r.id === id ? { ...r, ...p } : r)));
  async function save() {
    const inputs = rows.map(r => draftInput(d, { date: r.date, minutes: r.minutes ?? d.minutes, note: r.note ? r.note : null }));
    const ids = await run('addEntriesBulk', { inputs });
    if (Array.isArray(ids)) {
      const w = who ? ` for ${label(who)}` : '';
      closeSheet();
      showToast(`Added ${Day.plural(ids.length, 'session')}${w}`, { deleteIds: ids });
    }
  }

  return html`<${Sheet} title="Batch Add Sessions" sub="Set what's the same once, then list the dates. Everything is saved together — or not at all."
    width=${sheetW(1080)} height=${sheetH(720)} onClose=${closeSheet}
    footer=${[rows.length ? html`<span key="m" class="muted">${Day.plural(rows.length, 'session')} · ${Day.hrs(totalMin)} h · ${label(who)}${future ? ` · ${future} planned (future dates)` : ''}</span>` : null,
      html`<span key="s" class="spacer"></span>`, html`<button key="c" class="btn" onClick=${closeSheet}>Cancel</button>`,
      html`<button key="a" class="btn primary" data-default style=${`--tint:${color}`} disabled=${!rows.length} onClick=${save}>Add ${Day.plural(rows.length, 'Session')}</button>`]}>
    <div class="row top" style="gap:16px;height:100%;align-items:stretch">
      <div class="card col" style=${`gap:12px;width:${Math.min(520, sheetW(1080) * 0.48)}px;flex:none;overflow:auto`}>
        <${CardTitle} title="Every session" icon="stack"/>
        <${EntryForm} draft=${d} onChange=${setD} mode="batchTemplate"/>
      </div>
      <div class="card col grow" style="gap:12px;min-height:0">
        <div class="row"><${CardTitle} title="Dates" icon="calendar"/><${Pill} text=${rows.length} color=${color}/></div>
        <div class="row" style="gap:8px">
          <button class="btn" onClick=${addOne}>${Icon('plus')}Add Date</button>
          <button class="btn" onClick=${() => { setSeries({ ...series, start: Day.add(today, -series.every * (series.count - 1)) }); setPanel(panel === 'series' ? null : 'series'); }}>${Icon('recurring')}Weekly Series…</button>
          <button class="btn" onClick=${() => setPanel(panel === 'paste' ? null : 'paste')}>${Icon('copy')}Paste Dates…</button>
          <span class="spacer"></span>
          <${MenuButton} cls="btn icon" items=${[{ label: 'Sort by Date', action: () => setRows([...rows].sort((a, b) => (a.date < b.date ? -1 : 1))) },
            { label: 'Remove Duplicates', action: () => { const seen = new Set(); setRows(rows.filter(r => !seen.has(r.date) && seen.add(r.date))); } }, '-',
            { label: 'Clear All', danger: true, action: () => setRows([]) }]}>${Icon('more')}</${MenuButton}>
        </div>
        ${panel === 'series' ? html`<div class="group-box">
          <div class="gr"><label>First session</label><div class="v"><${DateInput} value=${series.start} onChange=${v => setSeries({ ...series, start: v })}/></div></div>
          <div class="gr"><label>${series.count} sessions</label><div class="v"><${Stepper} value=${series.count} min=${1} max=${60} onChange=${v => setSeries({ ...series, count: v })}/></div></div>
          <div class="gr"><label>Every</label><div class="v"><${Seg} value=${series.every} onChange=${v => setSeries({ ...series, every: v })} options=${[[7, 'Week'], [14, '2 weeks'], [1, 'Day']]}/></div></div>
          <div class="gr"><span class="spacer"></span><button class="btn primary" onClick=${addSeries}>Add ${series.count} Dates</button></div></div>` : null}
        ${panel === 'paste' ? html`<div class="group-box" style="padding:12px;display:flex;flex-direction:column;gap:10px">
          <span class="muted">One date per line, or separated by commas. Formats like 9/2/2026, 2026-09-02, Sep 2, 2026 — or 9/2 for this year.</span>
          <textarea rows="6" style="font-family:ui-monospace,Consolas,monospace" value=${pasteText} onInput=${ev => setPasteText(ev.target.value)}></textarea>
          ${pasteBad.length ? html`<span class="small" style="color:var(--red)">Couldn't read: ${pasteBad.join(', ')}</span>` : null}
          <div class="row"><button class="btn" onClick=${async () => { try { setPasteText(await navigator.clipboard.readText()); } catch { /* use Ctrl+V */ } }}>Paste Clipboard</button>
            <span class="spacer"></span><button class="btn primary" onClick=${addPasted}>Add Dates</button></div></div>` : null}
        <div style="overflow:auto;flex:1;min-height:0">
          ${!rows.length ? html`<${Empty} icon="calplus" title="No dates yet" text=${html`Add dates one by one, generate a weekly series, or paste a list like<br/>9/2, 9/9, 9/16`}/>`
            : rows.map((r, n) => {
              const dup = isos.filter(x => x === r.date).length > 1;
              const already = logged.has(r.date);
              const warn = dup ? 'This date is listed twice.' : already ? `${label(who)} already has a session on this date.` : null;
              const mins = r.minutes ?? d.minutes;
              return html`<div key=${r.id} class="row" style="gap:10px;padding:3px 0">
                <span class="faint num" style="width:22px;text-align:right">${n + 1}</span>
                <${DateInput} value=${r.date} onChange=${v => upd(r.id, { date: v })}/>
                <span class="muted" style="width:30px">${Day.short(r.date).slice(0, 3)}</span>
                <${Stepper} value=${mins} min=${5} max=${1440} step=${5} onChange=${v => upd(r.id, { minutes: v })}>
                  <span class="num" style=${r.minutes == null ? 'color:var(--text-2)' : ''}>${mins} min</span></${Stepper}>
                <input type="text" class="grow" placeholder="Note (optional)" value=${r.note} onInput=${ev => upd(r.id, { note: ev.target.value })}/>
                ${warn ? html`<span style="color:var(--orange)" title=${warn}>${Icon('info')}</span>` : null}
                ${r.date > today ? html`<span style="color:var(--blue)" title="Future date — saved as planned. It won't count until you confirm it on or after this date.">${Icon('clock')}</span>` : null}
                <button class="btn plain icon" style="width:24px;height:24px" onClick=${() => setRows(rows.filter(x => x.id !== r.id))}>${Icon('xCircle')}</button>
              </div>`;
            })}
        </div>
      </div>
    </div>
  </${Sheet}>`;
};

function useLoadDates(who) {
  const [s, setS] = useState(new Set());
  const key = who ? `${who.kind}${who.id}` : '';
  useEffect(() => {
    if (!who) { setS(new Set()); return; }
    call('loggedDates', who.kind === 'client' ? { clientId: who.id } : { groupId: who.id }).then(ds => setS(new Set(ds)), () => setS(new Set()));
  }, [key, S.revision]);
  return s;
}
