// Shared building blocks: pills, chips, pickers, sheets, menus, toasts and the sessions table.
import { html, useState, useEffect, useRef, useMemo } from './vendor/preact-htm.js';
import { Icon, CAT_ICON } from './icons.js';
import * as Day from './day.js';
import { call } from './api.js';
import { S, set, run, openSheet, closeSheet, openMenu, CAT_LABEL, CAT_COLOR, CATS, shortModality, modalityIcon, duplicateToToday, deleteEntries, showToast, undoToast } from './store.js';

// ---------- small pieces ----------
export const Pill = ({ text, color, icon, title }) =>
  html`<span class="pill" style=${color ? `--c:${color}` : ''} title=${title || ''}>${icon ? Icon(icon) : null}${text}</span>`;

export const CatDot = ({ category, label = true }) =>
  html`<span class="row" style="gap:6px"><span class="dot" style=${`--c:${CAT_COLOR[category]}`}></span>${label ? CAT_LABEL[category] : null}</span>`;

function hash(s) { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); }
export function initials(name) {
  const parts = String(name || '?').trim().split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}
export function Avatar({ name, size = 30, group = false, closed = false }) {
  const hue = hash(name) % 360;
  const bg = closed ? 'var(--text-3)' : `linear-gradient(140deg, hsl(${hue} 70% 60%), hsl(${(hue + 30) % 360} 65% 48%))`;
  return html`<span class="avatar" style=${`width:${size}px;height:${size}px;font-size:${Math.round(size * 0.38)}px;background:${bg}`}>
    ${group ? Icon('people3') : initials(name)}</span>`;
}

/** A number that pops and shows "+X" when it goes up. */
export function HoursTicker({ minutes, size = 22, suffix = 'h' }) {
  const prev = useRef(minutes);
  const born = useRef(Date.now());
  const [delta, setDelta] = useState(null);
  const [bump, setBump] = useState(false);
  useEffect(() => {
    const d = minutes - prev.current;
    prev.current = minutes;
    // the first figures a page loads aren't new hours — only celebrate changes after it settles
    if (d > 0 && Date.now() - born.current > 1500) {
      setDelta(d); setBump(true);
      const a = setTimeout(() => setBump(false), 350);
      const b = setTimeout(() => setDelta(null), 2600);
      return () => { clearTimeout(a); clearTimeout(b); };
    }
  }, [minutes]);
  return html`<span class="ticker">
    <span class=${'v' + (bump ? ' bump' : '')} style=${`font-size:${size}px`}>${Day.hrs(minutes)}</span>
    <span class="muted" style=${`font-size:${Math.max(11, size * 0.5)}px`}>${suffix}</span>
    ${delta ? html`<span class="delta" key=${minutes}>+${Day.hrs(delta)}</span>` : null}
  </span>`;
}

export const CardTitle = ({ title, sub, icon, children }) =>
  html`<div class="card-title">${icon ? Icon(icon) : null}<span class="t">${title}</span>${sub ? html`<span class="s">${sub}</span>` : null}
    ${children ? html`<span class="spacer"></span>${children}` : null}</div>`;

export const Field = ({ label, top, children }) =>
  html`<div class=${'field' + (top ? ' top' : '')}><label>${label}</label><div class="row wrap" style="min-width:0">${children}</div></div>`;

export const Empty = ({ icon = 'tray', title, text, children }) =>
  html`<div class="empty">${Icon(icon)}<h3>${title}</h3>${text ? html`<div>${text}</div>` : null}${children}</div>`;

/** options: [[value, label, icon?], …] */
export function Seg({ options, value, onChange, disabled }) {
  return html`<div class="seg">${options.map(([v, l, ic]) =>
    html`<button key=${String(v)} disabled=${disabled} class=${v === value ? 'on' : ''} onClick=${() => onChange(v)}>${ic ? Icon(ic) : null}${l}</button>`)}</div>`;
}

export function Chip({ text, on, color, icon, onClick, title }) {
  return html`<button class=${'chip' + (on ? ' on' : '')} style=${color ? `--c:${color}` : ''} title=${title || ''} onClick=${onClick}>${icon ? Icon(icon) : null}${text}</button>`;
}

export function Stepper({ value, onChange, min = -Infinity, max = Infinity, step = 1, children }) {
  const clamp = v => Math.min(max, Math.max(min, v));
  return html`<span class="stepper"><span class="pm">
    <button onClick=${() => onChange(clamp(value - step))}>−</button><button onClick=${() => onChange(clamp(value + step))}>+</button>
  </span>${children}</span>`;
}

/** A <select> over any values (numbers, null, objects); options: [[value, label]] or {group: label, items: [[v,l]]}. */
export function Select({ value, onChange, options, cls = '', style = '', disabled }) {
  const flat = [];
  for (const o of options) { if (Array.isArray(o)) flat.push(o); else flat.push(...o.items); }
  const key = v => JSON.stringify(v === undefined ? null : v);
  const cur = key(value);
  const opt = ([v, l]) => html`<option key=${key(v)} value=${key(v)}>${l}</option>`;
  return html`<select class=${cls} style=${style} disabled=${disabled} value=${cur} onChange=${ev => {
    const hit = flat.find(([v]) => key(v) === ev.target.value);
    onChange(hit ? hit[0] : null);
  }}>${options.map(o => Array.isArray(o) ? opt(o) : (o.items.length ? html`<optgroup key=${o.group} label=${o.group}>${o.items.map(opt)}</optgroup>` : null))}</select>`;
}

export function Toggle({ checked, onChange, label }) {
  return html`<label class="row" style="gap:7px"><input type="checkbox" checked=${checked} onChange=${ev => onChange(ev.target.checked)}/>${label}</label>`;
}

export function TextInput({ value, onInput, placeholder, cls = 'full', style = '', autofocus, onEnter, maxlength }) {
  const ref = useRef();
  useEffect(() => { if (autofocus && ref.current) ref.current.focus(); }, []);
  return html`<input ref=${ref} type="text" class=${cls} style=${style} value=${value || ''} placeholder=${placeholder || ''} maxlength=${maxlength}
    onInput=${ev => onInput(ev.target.value)} onKeyDown=${ev => { if (ev.key === 'Enter' && onEnter) { ev.preventDefault(); onEnter(); } }}/>`;
}

export function DateInput({ value, onChange, min, max, style = '' }) {
  return html`<input type="date" value=${value || ''} min=${min} max=${max} style=${style} onChange=${ev => ev.target.value && onChange(ev.target.value)}/>`;
}

export function Search({ value, onInput, placeholder = 'Search' }) {
  return html`<div class="search">${Icon('search')}<input type="search" placeholder=${placeholder} value=${value} onInput=${ev => onInput(ev.target.value)}/></div>`;
}

export function Progress({ value, color }) {
  return html`<div class="progress" style=${color ? `--c:${color}` : ''}><div style=${`width:${Math.max(0, Math.min(1, value)) * 100}%`}></div></div>`;
}

/** Stacked category bar. parts: {category: minutes} */
export function CatBar({ parts }) {
  const total = CATS.reduce((a, c) => a + (parts[c] || 0), 0);
  return html`<div class="bar">${total ? CATS.filter(c => parts[c]).map(c =>
    html`<div key=${c} title=${`${CAT_LABEL[c]}: ${Day.hrs(parts[c])} h`} style=${`flex:${parts[c]};background:${CAT_COLOR[c]}`}></div>`) : null}</div>`;
}

// ---------- sheets ----------
export function Sheet({ title, sub, width = 560, height, children, footer, onClose }) {
  return html`<div class="scrim" onMouseDown=${ev => { if (ev.target === ev.currentTarget && onClose) onClose(); }}>
    <div class="sheet" style=${`width:${width}px;${height ? `height:${height}px;` : ''}`} role="dialog">
      ${title ? html`<div class="sh-head"><h2>${title}</h2>${sub ? html`<div class="muted" style="margin-top:4px">${sub}</div>` : null}</div>` : null}
      <div class="sh-body">${children}</div>
      ${footer ? html`<div class="sh-foot">${footer}</div>` : null}
    </div></div>`;
}

export function ConfirmHost() {
  const c = S.confirm;
  if (!c) return null;
  const close = () => set({ confirm: null });
  return html`<div class="scrim" style="z-index:60" onMouseDown=${ev => { if (ev.target === ev.currentTarget) close(); }}>
    <div class="sheet alert-box"><div class="sh-head"><h2 style="font-size:17px">${c.title}</h2></div>
      ${c.message ? html`<div class="sh-body muted" style="white-space:pre-line">${c.message}</div>` : null}
      <div class="sh-foot" style="flex-direction:column;align-items:stretch">${c.buttons.map(b => html`
        <button class=${'btn ' + (b.role === 'destructive' ? 'primary danger' : b.role === 'cancel' ? '' : 'primary')}
          onClick=${() => { close(); b.action && b.action(); }}>${b.label}</button>`)}</div></div></div>`;
}

export function AlertHost() {
  if (!S.alert) return null;
  const close = () => set({ alert: null });
  return html`<div class="scrim" style="z-index:65"><div class="sheet alert-box">
    <div class="sh-head"><h2 style="font-size:17px">Couldn't save</h2></div>
    <div class="sh-body selectable" style="white-space:pre-line">${S.alert}</div>
    <div class="sh-foot"><span class="spacer"></span><button class="btn primary" onClick=${close}>OK</button></div></div></div>`;
}

export function MenuHost() {
  const m = S.menu;
  const ref = useRef();
  const [pos, setPos] = useState(null);
  useEffect(() => {
    if (!m) return;
    const close = () => set({ menu: null });
    const onKey = ev => { if (ev.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('blur', close); window.removeEventListener('keydown', onKey); };
  }, [m]);
  useEffect(() => {
    if (!m || !ref.current) { setPos(null); return; }
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.min(m.x, innerWidth - r.width - 6), y: m.y + r.height > innerHeight - 6 ? Math.max(6, m.y - r.height) : m.y });
  }, [m]);
  if (!m) return null;
  const p = pos || { x: m.x, y: m.y };
  return html`<div class="menu" ref=${ref} style=${`left:${p.x}px;top:${p.y}px;${pos ? '' : 'visibility:hidden'}`} onMouseDown=${ev => ev.stopPropagation()}>
    ${m.items.filter(Boolean).map((it, i) => it === '-' ? html`<hr key=${i}/>` :
      html`<button key=${i} disabled=${it.disabled} class=${it.danger ? 'danger' : ''} style=${it.disabled ? 'opacity:.4' : ''}
        onClick=${() => { set({ menu: null }); it.action(); }}>${it.icon ? Icon(it.icon) : null}${it.label}</button>`)}</div>`;
}

/** A ⋯ / dropdown button that opens a menu under itself. */
export function MenuButton({ items, children, cls = 'btn', title }) {
  return html`<button class=${cls} title=${title || ''} onClick=${ev => {
    const r = ev.currentTarget.getBoundingClientRect();
    ev.stopPropagation();
    set({ menu: { x: r.left, y: r.bottom + 4, items: typeof items === 'function' ? items() : items } });
  }} onMouseDown=${ev => ev.stopPropagation()}>${children}</button>`;
}

export function ToastHost({ quick = false }) {
  const t = S.toast;
  if (!t) return null;
  const canUndo = t.deleteIds.length || t.restore.length;
  return html`<div class="toast" key=${t.id} style=${quick ? 'bottom:12px;max-width:94vw' : ''}>
    ${Icon('checkCircle', 'ok')}<span class=${quick ? 'small' : ''}>${t.message}</span>
    ${canUndo ? html`<button class="btn sm capsule" onClick=${undoToast}>${Icon('undo')}Undo</button>` : null}
    <button class="btn plain icon" style="height:24px;width:24px" onClick=${() => set({ toast: null })}>${Icon('x')}</button></div>`;
}

// ---------- the sessions table ----------
function noteText(e) { return e.instruments ? `🧪 ${e.instruments}` : (e.specify || e.note || ''); }

/**
 * Sessions table with multi-select (click, ⌘/Ctrl-click, Shift-click), double-click to edit,
 * a context menu, and the floating selection / batch bars.
 */
export function EntryTable({ entries, showWho = true, height, emptyTitle = 'No sessions yet', emptyText = 'Sessions you log will show up here.' }) {
  const [sel, setSel] = useState(new Set());
  const anchor = useRef(null);
  const wrap = useRef(null);
  // a narrow table (a client's detail pane) drops Site and Note rather than squeezing every column
  const wide = useWidth(wrap, 1000) >= (showWho ? 960 : 820);
  // drop selected ids that vanished
  useEffect(() => {
    const ids = new Set(entries.map(e => e.id));
    if ([...sel].some(i => !ids.has(i))) setSel(new Set([...sel].filter(i => ids.has(i))));
  }, [entries]);

  const byId = useMemo(() => new Map(entries.map(e => [e.id, e])), [entries]);
  const today = Day.today();

  function click(ev, e, idx) {
    if (ev.shiftKey && anchor.current != null) {
      const a = entries.findIndex(x => x.id === anchor.current);
      const [lo, hi] = a < idx ? [a, idx] : [idx, a];
      setSel(new Set(entries.slice(lo, hi + 1).map(x => x.id)));
      return;
    }
    if (ev.metaKey || ev.ctrlKey) {
      const n = new Set(sel);
      n.has(e.id) ? n.delete(e.id) : n.add(e.id);
      setSel(n);
    } else setSel(new Set([e.id]));
    anchor.current = e.id;
  }
  const editOne = async id => {
    try { const r = await call('entry', { id }); if (r.entry) openSheet('editEntry', { entry: r.entry, instrumentIds: r.instrumentIds }); }
    catch (err) { set({ alert: String(err) }); }
  };
  const bulk = ids => openSheet('bulkEdit', { ids: [...ids] });
  const batchIds = async b => { try { return await call('batchEntryIds', { batchId: b }); } catch { return []; } };
  const del = async ids => { setSel(new Set()); await deleteEntries([...ids]); };

  function menu(ev, e) {
    let ids = sel;
    if (!sel.has(e.id)) { ids = new Set([e.id]); setSel(ids); anchor.current = e.id; }
    const items = [];
    if (ids.size === 1) {
      if (e.planned && e.date <= today) items.push({ label: 'Confirm — It Happened', icon: 'checkCircle', action: () => confirmPlanned(e) }, '-');
      items.push({ label: 'Edit…', icon: 'pencil', action: () => editOne(e.id) });
      items.push({ label: 'Duplicate to Today', icon: 'copy', action: () => duplicateToToday(e.id) });
      if (e.batchSize > 1 && e.batchId) {
        items.push('-',
          { label: `Select Whole Batch (${e.batchSize})`, icon: 'stack', action: async () => setSel(new Set(await batchIds(e.batchId))) },
          { label: `Edit Whole Batch (${e.batchSize} sessions)…`, icon: 'sliders', action: async () => bulk(await batchIds(e.batchId)) });
      }
      items.push('-');
    } else {
      items.push({ label: `Edit ${ids.size} Sessions…`, icon: 'sliders', action: () => bulk(ids) }, '-');
    }
    items.push({ label: ids.size === 1 ? 'Delete' : `Delete ${ids.size} Sessions`, icon: 'trash', danger: true, action: () => del(ids) });
    openMenu(ev, items);
  }

  function onKey(ev) {
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && sel.size && !ev.target.closest('input,textarea,select')) { ev.preventDefault(); del(sel); }
    if (ev.key === 'Enter' && sel.size) { ev.preventDefault(); sel.size === 1 ? editOne([...sel][0]) : bulk(sel); }
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'a') { ev.preventDefault(); setSel(new Set(entries.map(e => e.id))); }
    if (ev.key === 'Escape' && sel.size) setSel(new Set());
  }

  const one = sel.size === 1 ? byId.get([...sel][0]) : null;
  const batchBar = one && one.batchSize > 1 && one.batchId;
  const bar = sel.size > 1 || batchBar;
  const picked = entries.filter(e => sel.has(e.id));
  const pickedMin = picked.reduce((a, e) => a + e.minutes, 0);

  return html`<div class="table-wrap" ref=${wrap} tabindex="0" onKeyDown=${onKey} style=${`outline:none;${height ? `height:${height}px` : 'flex:1;min-height:0'}`}>
    ${entries.length ? html`<table class="t">
      <colgroup><col style="width:40px"/><col style="width:100px"/><col style="width:118px"/>${showWho ? html`<col style="width:130px"/>` : null}
        ${wide ? [html`<col style="width:26%"/>`, html`<col style="width:58px"/>`, html`<col style="width:100px"/>`, html`<col style="width:130px"/>`, html`<col/>`]
          : [html`<col/>`, html`<col style="width:58px"/>`, html`<col style="width:100px"/>`]}</colgroup>
      <thead><tr><th></th><th>Date</th><th>Type</th>${showWho ? html`<th>Client / group</th>` : null}<th>Activity</th><th>Hours</th><th>Modality</th>${wide ? [html`<th>Site</th>`, html`<th>Note</th>`] : null}</tr></thead>
      <tbody>${entries.map((e, i) => html`<tr key=${e.id} class=${sel.has(e.id) ? 'sel' : ''}
          onMouseDown=${ev => { if (ev.button === 0) click(ev, e, i); }} onDblClick=${() => editOne(e.id)} onContextMenu=${ev => menu(ev, e)}>
        <td><span class="row" style="gap:3px">
          ${e.planned ? html`<span style="color:var(--orange)" title=${e.date > today ? `Planned — doesn't count yet. You'll confirm it on ${Day.medium(e.date)}.` : 'Planned — its date has passed. Confirm it under To Confirm on the Log page.'}>${Icon('clock')}</span>` : null}
          ${e.batchSize > 1 ? html`<span style=${`color:${CAT_COLOR[e.category]}`} title=${`Batch-added with ${Day.plural(e.batchSize - 1, 'other session')} — select it to edit the whole batch`}>${Icon('stack')}</span>` : null}
        </span></td>
        <td class="num">${Day.short(e.date)}</td>
        <td><${CatDot} category=${e.category}/></td>
        ${showWho ? html`<td class="bold" style="font-weight:550">${e.who}</td>` : null}
        <td title=${e.activity}>${e.activity}</td>
        <td class=${'num' + (e.planned ? ' italic muted' : '')}>${Day.hrs(e.minutes)}</td>
        <td class="muted"><span class="row" style="gap:5px">${Icon(modalityIcon(e.modality))}${shortModality(e.modality)}</span></td>
        ${wide ? [html`<td class="muted" title=${e.siteName}>${e.siteName}</td>`, html`<td class="muted" title=${noteText(e)}>${noteText(e)}</td>`] : null}
      </tr>`)}
      ${bar ? html`<tr><td colspan="9" style="height:64px;background:none!important;border:none"></td></tr>` : null}
      </tbody></table>` : html`<${Empty} icon="tray" title=${emptyTitle} text=${emptyText}/>`}
    ${sel.size > 1 ? html`<div class="floatbar">
        <span style="color:var(--accent)">${Icon('checkCircle')}</span><span style="font-weight:550">${sel.size} selected · ${Day.hrs(pickedMin)} h</span>
        <span class="spacer"></span>
        <button class="btn link" onClick=${() => setSel(new Set())}>Deselect</button>
        <button class="btn link" style="color:var(--red)" onClick=${() => del(sel)}>Delete</button>
        <button class="btn primary capsule" onClick=${() => bulk(sel)}>${Icon('sliders')}Edit ${sel.size} Sessions…</button>
      </div>` : batchBar ? html`<div class="floatbar">
        <span style=${`color:${CAT_COLOR[one.category]}`}>${Icon('stack')}</span><span style="font-weight:550">Part of a batch of ${one.batchSize} sessions added together</span>
        <span class="spacer"></span>
        <button class="btn link" onClick=${async () => setSel(new Set(await batchIds(one.batchId)))}>Select All ${one.batchSize}</button>
        <button class="btn primary capsule" style=${`--tint:${CAT_COLOR[one.category]}`} onClick=${async () => bulk(await batchIds(one.batchId))}>${Icon('sliders')}Edit Batch…</button>
      </div>` : null}
  </div>`;
}

export async function confirmPlanned(e) {
  await run('confirmPlanned', { ids: [e.id] });
}

export { Icon, CAT_ICON };

/** Load something async whenever deps change (and on every data reload). Returns undefined until ready. */
export function useLoad(fn, deps = []) {
  const [v, setV] = useState(undefined);
  useEffect(() => {
    let live = true;
    Promise.resolve(fn()).then(x => { if (live) setV(x); }, err => { if (live) { setV(null); set({ alert: String(err) }); } });
    return () => { live = false; };
  }, [S.revision, ...deps]);
  return v;
}

/** Element width, kept current. */
export function useWidth(ref, initial = 700) {
  const [w, setW] = useState(initial);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(es => setW(es[0].contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref.current]);
  return w;
}

/** localStorage-backed state. */
export function usePersist(key, initial) {
  const [v, setV] = useState(() => { try { const s = localStorage.getItem(key); return s == null ? initial : JSON.parse(s); } catch { return initial; } });
  return [v, x => { localStorage.setItem(key, JSON.stringify(x)); setV(x); }];
}

/** A row in a grouped form box: label on the left, control on the right. */
export const GRow = ({ label, children, top }) =>
  html`<div class="gr" style=${top ? 'align-items:flex-start' : ''}><label style=${top ? 'padding-top:5px' : ''}>${label}</label><div class="v">${children}</div></div>`;
export const GBox = ({ head, foot, children }) => [
  head ? html`<div key="h" class="group-head">${head}</div>` : null,
  html`<div key="b" class="group-box">${children}</div>`,
  foot ? html`<div key="f" class="group-foot">${foot}</div>` : null,
];
/** Standard sheet footer: Cancel + one confirm button. */
export function SheetFoot({ confirm, onConfirm, disabled, destructive, extra }) {
  return [extra || null, html`<span key="s" class="spacer"></span>`,
    html`<button key="c" class="btn" onClick=${closeSheet}>Cancel</button>`,
    html`<button key="o" class=${'btn primary' + (destructive ? ' danger' : '')} data-default disabled=${disabled} onClick=${onConfirm}>${confirm}</button>`];
}

export const StatCard = ({ title, value, unit = 'h', icon, color }) =>
  html`<div class="card stat" style=${`padding:14px;flex:1;min-width:0;--c:${color}`}>
    <span class="ico">${Icon(icon)}</span>
    <span class="row base" style="gap:3px"><span class="big">${value}</span><span class="muted">${unit}</span></span>
    <span class="muted">${title}</span></div>`;
