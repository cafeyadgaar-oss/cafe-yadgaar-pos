'use strict';
/* ====================== core helpers ====================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toLocaleDateString('en-CA');
const dayOffset = n => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA');
const fmt = n => { const c = (L.settings && L.settings.currency) || 'Rs'; const v = Math.round((+n || 0) * 100) / 100; return c + ' ' + v.toLocaleString('en-US', { maximumFractionDigits: 2 }); };
const dt = ts => ts ? new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
const tm = ts => ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
const TYPE = { dine: 'Dine-in', take: 'Takeaway', deliv: 'Delivery' };
const pad4 = n => String(n).padStart(4, '0');

let TOKEN = localStorage.getItem('pos_token') || '';
let ME = null, L = {}, TIMERS = [], CUR = '';

async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, {
    method, headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && TOKEN) { TOKEN = ''; localStorage.removeItem('pos_token'); showLogin('Session expired. Please log in again.'); throw new Error('Session expired'); }
  if (!r.ok) throw new Error(d.error || 'Request failed (' + r.status + ')');
  return d;
}
function toast(msg, type = '') {
  const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), type === 'err' ? 5000 : 2500);
}
const safe = fn => async (...a) => { try { return await fn(...a); } catch (e) { if (e.message !== 'Session expired') toast(e.message, 'err'); } };
function modal(html, cls = '') {
  closeModal();
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="mbox ${cls}">${html}</div>`;
  m.addEventListener('mousedown', e => { if (e.target === m) closeModal(); });
  document.body.appendChild(m); return m.firstElementChild;
}
const closeModal = () => $$('.modal').forEach(m => m.remove());
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
function confirmBox(msg, okText = 'Yes, continue') {
  return new Promise(res => {
    const b = modal(`<h3>Please confirm</h3><p>${esc(msg)}</p><div class="mfoot"><button class="sec" data-r="0">Cancel</button><button class="bad" data-r="1">${esc(okText)}</button></div>`);
    b.onclick = e => { const r = e.target.closest('[data-r]'); if (r) { closeModal(); res(r.dataset.r === '1'); } };
  });
}
function inputBox(title, label, value = '') {
  return new Promise(res => {
    const b = modal(`<h3>${esc(title)}</h3><label>${esc(label)}</label><input id="ib" value="${esc(value)}"><div class="mfoot"><button class="sec" data-r="0">Cancel</button><button data-r="1">OK</button></div>`);
    $('#ib', b).focus();
    b.onclick = e => { const r = e.target.closest('[data-r]'); if (r) { const v = $('#ib', b).value; closeModal(); res(r.dataset.r === '1' ? v : null); } };
  });
}
function csvDownload(name, headers, rows) {
  const cell = c => '"' + String(c ?? '').replace(/"/g, '""') + '"';
  const text = '﻿' + [headers, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
function printHTML(html) { $('#printarea').innerHTML = html; setTimeout(() => window.print(), 50); }
const clearTimers = () => { TIMERS.forEach(clearInterval); TIMERS = []; };
const every = (fn, ms) => TIMERS.push(setInterval(() => { if (!document.hidden) fn().catch(() => { }); }, ms));
const RANKS = { cashier: 1, manager: 2, admin: 3 };
const custom = () => !!(ME && ME.perms && ME.role !== 'admin');
const can = role => custom() ? (role === 'cashier' || (role === 'manager' && ME.perms.includes('catalog'))) : RANKS[ME.role] >= RANKS[role];
/* access rights: which area each page belongs to (pages not listed follow the user's role) */
const PAGE_MOD = { sell: 'sell', history: 'sell', orders: 'sell', kds: 'sell', return: 'void', returns: 'void', categories: 'catalog', subcategories: 'catalog', items: 'catalog', modifiers: 'catalog', 'item-notes': 'catalog', brands: 'catalog', units: 'catalog', promotions: 'catalog', unavailable: 'catalog', waiters: 'catalog', tables: 'catalog', riders: 'catalog',
  'inv-home': 'stock', stock: 'stock', stocktake: 'stock', purchases: 'stock', suppliers: 'stock', movements: 'stock', 'inv-reports': 'stock', materials: 'stock', recipes: 'stock', 'mat-report': 'stock', 'stock-report': 'stock', customers: 'customers', areas: 'customers', 'customer-categories': 'customers', udhaar: 'udhaar', expenses: 'expenses', 'expense-categories': 'expenses', 'expense-report': 'expenses', 'udhaar-report': 'udhaar',
  reports: 'reports', pnl: 'reports', cashflow: 'reports', closing: 'reports', attendance: 'attendance', staff: 'staff', payroll: 'staff', 'staff-loans': 'staff', 'staff-pay': 'staff' };
const ACCESS = [['sell', 'Sell, open orders, kitchen screen and sale history'], ['void', 'Cancel (void) orders and take returns'], ['customers', 'Add / edit customers'], ['udhaar', 'Udhaar (credit) page and payments'], ['expenses', 'Expenses'], ['catalog', 'Catalog and restaurant setup (items, categories, tables, waiters, riders…)'],
  ['stock', 'Inventory (stock, purchases, suppliers, stock take)'], ['reports', 'Reports, profit and day closing'], ['attendance', 'Staff attendance (mark present / absent)'], ['staff', 'Staff salary, wages, loans and payroll']];
const ACCESS_DEFAULT = { cashier: ['sell', 'customers', 'udhaar'], manager: ['sell', 'void', 'customers', 'udhaar', 'expenses', 'catalog', 'stock', 'reports', 'attendance'] };
const pageOK = k => { const r = ROUTES[k]; if (!r) return false; if (custom() && PAGE_MOD[k]) return ME.perms.includes(PAGE_MOD[k]); return can(r.role); };

async function loadLookups() {
  L = await api('/lookups');
  L.itemsById = Object.fromEntries(L.items.map(i => [i.id, i]));
  L.byId = {};
  for (const k of ['categories', 'subcategories', 'brands', 'units', 'suppliers', 'modifiers', 'areas', 'customer-categories', 'waiters', 'tables', 'riders', 'expense-categories'])
    L.byId[k] = Object.fromEntries((L[k] || []).map(r => [r.id, r]));
}
const nameOf = (k, id) => (L.byId[k] && L.byId[k][id] && (L.byId[k][id].name)) || '';
const opts = (k, filter) => (L[k] || []).filter(filter || (() => true)).map(r => ({ v: r.id, l: r.name || r.text }));

/* ====================== forms ====================== */
function fieldHTML(f, v) {
  const id = 'f_' + f.k; v = v ?? f.def ?? '';
  if (f.type === 'select')
    return `<label>${esc(f.label)}</label><select id="${id}" ${f.ro ? 'disabled' : ''}>${f.noblank ? '' : `<option value="">${esc(f.blank ?? '—')}</option>`}${f.options().map(o => `<option value="${esc(o.v)}" ${String(o.v) === String(v) ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`;
  if (f.type === 'checkbox') return `<label class="chk"><input type="checkbox" id="${id}" ${v === '' ? (f.def === false ? '' : 'checked') : (v ? 'checked' : '')}> ${esc(f.label)}</label>`;
  if (f.type === 'textarea') return `<label>${esc(f.label)}</label><textarea id="${id}" rows="2">${esc(v)}</textarea>`;
  return `<label>${esc(f.label)}</label><input id="${id}" type="${f.type || 'text'}" value="${esc(v)}" ${f.step ? `step="${f.step}"` : ''} ${f.type === 'number' ? 'min="0"' : ''} ${f.ro ? 'readonly' : ''} placeholder="${esc(f.ph || '')}" autocomplete="off">`;
}
function readFields(fields, root) {
  const o = {};
  for (const f of fields) {
    const e = $('#f_' + f.k, root); if (!e) continue;
    if (f.type === 'checkbox') o[f.k] = e.checked;
    else if (f.type === 'number') o[f.k] = e.value === '' ? null : +e.value;
    else if (f.type === 'select') o[f.k] = e.value === '' ? null : (isNaN(+e.value) ? e.value : +e.value);
    else o[f.k] = e.value;
  }
  return o;
}
function formModal(title, fields, values, onSave, cls = '') {
  const b = modal(`<h3>${esc(title)}</h3>${fields.map(f => fieldHTML(f, values ? values[f.k] : undefined)).join('')}<div class="mfoot"><button class="sec" data-a="cancel">Cancel</button><button data-a="save">Save</button></div>`, cls);
  const first = $('input:not([readonly]),select', b); if (first) first.focus();
  const go = safe(async () => { await onSave(readFields(fields, b)); });
  b.onclick = e => { const a = e.target.closest('[data-a]'); if (!a) return; if (a.dataset.a === 'cancel') closeModal(); else go(); };
  b.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') go(); };
  return b;
}

/* generic CRUD page */
function crudPage(cfg) {
  return async el => {
    const search = cfg.search ? { q: '' } : null;
    const load = async () => api('/' + cfg.endpoint + (search && search.q ? '?q=' + encodeURIComponent(search.q) : ''));
    const draw = async () => {
      const rows = await load();
      const canW = can(cfg.write || 'manager');
      el.innerHTML = `<div class="card"><div class="row"><div class="auto"><h2 style="margin:0">${esc(cfg.title)}</h2></div>
        ${search ? `<div><input id="q" placeholder="Search…" value="${esc(search.q)}"></div>` : '<div></div>'}
        ${canW ? `<div class="auto"><button data-a="add">+ Add</button></div>` : ''}</div>
        ${cfg.hint ? `<p class="mut">${cfg.hint}</p>` : ''}
        <div class="tbl"><table><tr>${cfg.reorder && canW ? '<th></th>' : ''}${cfg.cols.map(c => `<th class="${c.r ? 'r' : ''}">${esc(c.h)}</th>`).join('')}${canW || cfg.extra ? '<th></th>' : ''}</tr>
        ${rows.map(r => `<tr ${cfg.reorder && canW && !(search && search.q) ? `draggable="true" data-rid="${r.id}"` : ''}>${cfg.reorder && canW ? `<td style="width:26px"><span class="grab" title="${search && search.q ? 'Clear the search to re-arrange' : 'Drag to re-arrange'}">⋮⋮</span></td>` : ''}${cfg.cols.map(c => `<td class="${c.r ? 'r' : ''}">${c.f(r)}</td>`).join('')}${canW || cfg.extra ? `<td class="acts r">${(cfg.extra || []).map(x => `<button class="sm ${x.cls || 'sec'}" data-a="x_${x.key}" data-id="${r.id}">${x.label}</button>`).join('')}${canW ? `<button class="sm sec" data-a="edit" data-id="${r.id}">Edit</button><button class="sm bad" data-a="del" data-id="${r.id}">Delete</button>` : ''}</td>` : ''}</tr>`).join('') || `<tr><td class="empty" colspan="9">Nothing here yet.</td></tr>`}</table></div></div>`;
      const q = $('#q', el);
      if (q) { let t; q.oninput = () => { clearTimeout(t); t = setTimeout(async () => { search.q = q.value; const pos = q.value.length; await draw(); const n = $('#q', el); n.focus(); n.setSelectionRange(pos, pos); }, 250); }; }
      const rowOf = id => rows.find(r => r.id === +id);
      if (cfg.reorder && canW) {   // drag a row up or down; the order is saved and used everywhere
        let dr = null; const clr = () => $$('.dropbefore,.dropafter,.dragging', el).forEach(x => x.classList.remove('dropbefore', 'dropafter', 'dragging'));
        el.ondragstart = e => { const r = e.target.closest('tr[data-rid]'); if (!r) return; dr = +r.dataset.rid; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'x'); };
        el.ondragend = () => { dr = null; clr(); };
        el.ondragover = e => { const r = e.target.closest('tr[data-rid]'); if (dr === null || !r || +r.dataset.rid === dr) return; e.preventDefault(); clr(); const b = r.getBoundingClientRect(); r.classList.add(e.clientY < b.top + b.height / 2 ? 'dropbefore' : 'dropafter'); };
        el.ondrop = safe(async e => {
          const r = e.target.closest('tr[data-rid]'); if (dr === null || !r) return; e.preventDefault(); const b = r.getBoundingClientRect(), after = e.clientY >= b.top + b.height / 2, id = dr; dr = null; clr();
          const ids = rows.map(x => x.id).filter(x => x !== id); ids.splice(ids.indexOf(+r.dataset.rid) + (after ? 1 : 0), 0, id);
          await api(cfg.reorder, 'POST', { ids }); await loadLookups(); await draw(); toast('Order saved', 'ok');
        });
      }
      el.onclick = safe(async e => {
        const a = e.target.closest('[data-a]'); if (!a) return;
        const after = async () => { closeModal(); await loadLookups(); await draw(); toast('Saved', 'ok'); };
        if (a.dataset.a.startsWith('x_')) { const x = cfg.extra.find(z => 'x_' + z.key === a.dataset.a); await x.run(rowOf(a.dataset.id), draw); return; }
        if (a.dataset.a === 'add') formModal('Add ' + cfg.single, cfg.fields(null), cfg.defaults || {}, async v => { await api('/' + cfg.endpoint, 'POST', v); await after(); });
        if (a.dataset.a === 'edit') { const r = rowOf(a.dataset.id); formModal('Edit ' + cfg.single, cfg.fields(r), r, async v => { await api(`/${cfg.endpoint}/${r.id}`, 'PUT', v); await after(); }); }
        if (a.dataset.a === 'del') { const r = rowOf(a.dataset.id); if (await confirmBox(`Delete "${r.name || r.text || r.username}"?`, 'Delete')) { await api(`/${cfg.endpoint}/${r.id}`, 'DELETE'); await loadLookups(); await draw(); toast('Deleted', 'ok'); } }
      });
    };
    await draw();
  };
}
const yes = v => v ? '<span class="pill ok">Active</span>' : '<span class="pill bad">Inactive</span>';
const activeField = { k: 'active', label: 'Active', type: 'checkbox' };

/* ====================== route table ====================== */
const ROUTES = {};
const NAV = [
  ['', [['dashboard', '📊', 'Dashboard']]],
  ['Sales', [['sell', '🧾', 'Sell'], ['history', '📜', 'Sale History'], ['orders', '🍽️', 'Open Orders'], ['kds', '👨‍🍳', 'Kitchen (KDS)']]],
  ['Transactions', [['return', '↩️', 'Sale Return'], ['returns', '🗂️', 'Return History']]],
  ['Catalog', [['categories', '🗃️', 'Categories'], ['subcategories', '🧩', 'Sub-Categories'], ['items', '☕', 'Items'], ['modifiers', '➕', 'Modifiers'], ['item-notes', '📝', 'Item Notes'], ['brands', '🏷️', 'Brands'], ['units', '⚖️', 'Units'], ['promotions', '🎁', 'Promotions'], ['unavailable', '⛔', 'Item Availability'], ['pricecheck', '🔎', 'Price Checker'], ['pricelist', '💲', 'Price List']]],
  ['Inventory', [['inv-home', '📊', 'Inventory Overview'], ['stock', '📦', 'Stock'], ['stocktake', '📋', 'Stock Take (count)'], ['materials', '🧴', 'Materials'], ['recipes', '🍵', 'Recipes (auto-deduct)'], ['purchases', '🛒', 'Purchases'], ['suppliers', '🚚', 'Suppliers'], ['movements', '🔄', 'Stock Movements'], ['inv-reports', '📑', 'Inventory Reports'], ['mat-report', '🧪', 'Materials Report']]],
  ['Customers', [['customers', '👥', 'Customers'], ['areas', '📍', 'Areas'], ['customer-categories', '🏅', 'Customer Categories']]],
  ['Staff', [['staff', '👷', 'Staff'], ['attendance', '🗓️', 'Attendance'], ['payroll', '💵', 'Payroll'], ['staff-loans', '🤝', 'Loans & Advances'], ['staff-pay', '🧾', 'Salary Payments']]],
  ['Udhaar & Expenses', [['udhaar', '🧾', 'Udhaar (Credit)'], ['expenses', '💸', 'Expenses'], ['expense-categories', '🏷️', 'Expense Categories']]],
  ['Reports', [['reports', '📈', 'Sales Reports'], ['pnl', '💰', 'Profit & Loss'], ['cashflow', '🏦', 'Cash Flow'], ['closing', '🔒', 'Day Closing'], ['stock-report', '📦', 'Stock Report'], ['expense-report', '📉', 'Expense Report'], ['udhaar-report', '📒', 'Udhaar Report']]],
  ['Restaurant Setup', [['waiters', '🧑‍🍳', 'Waiters'], ['tables', '🪑', 'Tables'], ['riders', '🛵', 'Riders']]],
  ['Settings', [['settings', '⚙️', 'System Settings'], ['users', '🔐', 'Users'], ['backup', '💾', 'Backup & Updates']]]
];

function route(key, title, role, render) { ROUTES[key] = { title, role, render }; }

/* simple lookup CRUD routes */
const simple = (key, title, single, col = 'Name') => route(key, title, 'cashier', crudPage({
  endpoint: key, title, single, cols: [{ h: col, f: r => esc(r.name || r.text) }],
  fields: () => [{ k: key === 'item-notes' ? 'text' : 'name', label: col }]
}));
simple('brands', 'Brands', 'brand'); simple('units', 'Units', 'unit'); simple('item-notes', 'Item Notes', 'note', 'Note text');
route('categories', 'Categories', 'cashier', crudPage({
  endpoint: 'categories', title: 'Categories', single: 'category',
  cols: [{ h: 'Name', f: r => esc(r.name) }, { h: 'Sort order', f: r => r.sort }, { h: 'Items', f: r => L.items.filter(i => i.category_id === r.id).length }, { h: 'Status', f: r => yes(r.active) }],
  fields: () => [{ k: 'name', label: 'Name' }, { k: 'sort', label: 'Sort order (small number shows first)', type: 'number', def: 0 }, activeField]
}));
route('subcategories', 'Sub-Categories', 'cashier', crudPage({
  endpoint: 'subcategories', title: 'Sub-Categories', single: 'sub-category',
  cols: [{ h: 'Category', f: r => esc(nameOf('categories', r.category_id)) }, { h: 'Sub-category', f: r => esc(r.name) }, { h: 'Items', f: r => L.items.filter(i => i.subcategory_id === r.id).length }, { h: 'Status', f: r => yes(r.active) }],
  fields: () => [{ k: 'category_id', label: 'Category', type: 'select', noblank: true, options: () => opts('categories') }, { k: 'name', label: 'Sub-category name' }, activeField]
}));
route('modifiers', 'Item Modifiers', 'cashier', crudPage({
  endpoint: 'modifiers', title: 'Item Modifiers (add-ons)', single: 'modifier', hint: 'Add-ons like "Extra shot". Attach them to items from the Items page.',
  cols: [{ h: 'Name', f: r => esc(r.name) }, { h: 'Extra price', r: 1, f: r => fmt(r.price) }, { h: 'Status', f: r => yes(r.active) }],
  fields: () => [{ k: 'name', label: 'Name' }, { k: 'price', label: 'Extra price', type: 'number', def: 0 }, activeField]
}));
route('promotions', 'Promotions', 'cashier', crudPage({
  endpoint: 'promotions', title: 'Promotions', single: 'promotion',
  hint: 'Applies automatically at the till. Pick a category or an item for a product discount, or leave both empty for a whole-bill discount. The best matching discount wins.',
  cols: [{ h: 'Name', f: r => esc(r.name) }, { h: 'Discount', f: r => r.type === 'pct' ? r.value + '%' : fmt(r.value) }, { h: 'Applies to', f: r => esc(r.item_id ? (L.itemsById[r.item_id] || {}).name : r.category_id ? nameOf('categories', r.category_id) : 'Whole bill') }, { h: 'Dates', f: r => esc((r.start_date || '…') + ' → ' + (r.end_date || '…')) }, { h: 'Status', f: r => yes(r.active) }],
  fields: () => [{ k: 'name', label: 'Promotion name' }, { k: 'type', label: 'Type', type: 'select', noblank: true, options: () => [{ v: 'pct', l: 'Percent (%)' }, { v: 'amt', l: 'Fixed amount' }] }, { k: 'value', label: 'Value', type: 'number', step: 'any' },
  { k: 'category_id', label: 'Category (optional)', type: 'select', blank: '— none —', options: () => opts('categories') }, { k: 'item_id', label: 'Item (optional)', type: 'select', blank: '— none —', options: () => opts('items') },
  { k: 'start_date', label: 'Start date (optional)', type: 'date' }, { k: 'end_date', label: 'End date (optional)', type: 'date' }, activeField]
}));
route('customers', 'Customers', 'cashier', crudPage({
  endpoint: 'customers', title: 'Customers', single: 'customer', search: true, write: 'cashier', reorder: '/customers/reorder',
  cols: [{ h: 'Name', f: r => esc(r.name) }, { h: 'Phone', f: r => esc(r.phone) }, { h: 'Address', f: r => esc(r.address) }, { h: 'Area', f: r => esc(r.area_name) }, { h: 'Category', f: r => esc(r.category_name) }, { h: 'Tags', f: r => esc(r.tags) }, { h: 'Udhaar', r: 1, f: r => r.balance > 0.005 ? `<b class="down">${fmt(r.balance)}</b>` : '' }, { h: 'Credit limit', r: 1, f: r => r.credit_limit ? fmt(r.credit_limit) : '' }],
  extra: [{ key: 'ledger', label: 'Ledger', cls: 'sec', run: (r, d) => statementModal(r.id, d) }],
  fields: () => customerFields()
}));
const customerFields = () => [{ k: 'name', label: 'Name' }, { k: 'phone', label: 'Phone', type: 'tel' }, { k: 'address', label: 'Address' },
{ k: 'area_id', label: 'Area', type: 'select', options: () => opts('areas') }, { k: 'category_id', label: 'Customer category', type: 'select', options: () => opts('customer-categories') }, { k: 'tags', label: 'Tags (comma separated)' }, ...(can('manager') ? [{ k: 'credit_limit', label: 'Udhaar credit limit (0 = no limit)', type: 'number', step: 'any', def: 0 }] : [])];
route('areas', 'Areas', 'cashier', crudPage({
  endpoint: 'areas', title: 'Delivery Areas', single: 'area',
  cols: [{ h: 'Area', f: r => esc(r.name) }, { h: 'Delivery charge', r: 1, f: r => fmt(r.delivery_charge) }],
  fields: () => [{ k: 'name', label: 'Area name' }, { k: 'delivery_charge', label: 'Delivery charge', type: 'number', def: 0 }]
}));
route('customer-categories', 'Customer Categories', 'cashier', crudPage({
  endpoint: 'customer-categories', title: 'Customer Categories', single: 'customer category', hint: 'The discount % is applied automatically when a customer of this category is selected at the till.',
  cols: [{ h: 'Category', f: r => esc(r.name) }, { h: 'Automatic discount', r: 1, f: r => r.discount_pct + '%' }],
  fields: () => [{ k: 'name', label: 'Name' }, { k: 'discount_pct', label: 'Automatic discount %', type: 'number', def: 0, step: 'any' }]
}));
route('waiters', 'Waiters', 'cashier', crudPage({
  endpoint: 'waiters', title: 'Waiters', single: 'waiter',
  cols: [{ h: 'Name', f: r => esc(r.name) }, { h: 'Phone', f: r => esc(r.phone) }, { h: 'Status', f: r => yes(r.active) }],
  fields: () => [{ k: 'name', label: 'Name' }, { k: 'phone', label: 'Phone', type: 'tel' }, activeField]
}));
route('riders', 'Riders', 'cashier', crudPage({
  endpoint: 'riders', title: 'Delivery Riders', single: 'rider',
  cols: [{ h: 'Name', f: r => esc(r.name) }, { h: 'Phone', f: r => esc(r.phone) }, { h: 'Status', f: r => yes(r.active) }],
  fields: () => [{ k: 'name', label: 'Name' }, { k: 'phone', label: 'Phone', type: 'tel' }, activeField]
}));
route('tables', 'Tables', 'cashier', crudPage({
  endpoint: 'tables', title: 'Tables', single: 'table',
  cols: [{ h: 'Table', f: r => esc(r.name) }, { h: 'Seats', f: r => r.seats }, { h: 'Status', f: r => yes(r.active) }],
  fields: () => [{ k: 'name', label: 'Table name / number' }, { k: 'seats', label: 'Seats', type: 'number', def: 4 }, activeField]
}));
route('users', 'Users', 'admin', crudPage({
  endpoint: 'users', title: 'Users', single: 'user', write: 'admin',
  extra: [{ key: 'acc', label: '🔐 Access rights', cls: 'sec', run: (r, d) => accessModal(r, d) }, { key: 'pw', label: '🔑 Reset password', cls: 'sec', run: (r, d) => formModal(`Reset password for ${r.username}`, [{ k: 'password', label: 'New password (min 6 characters)', type: 'text', def: Math.random().toString(36).slice(2, 10) }], {},
    async v => { if (!v.password || v.password.length < 6) throw new Error('At least 6 characters'); await api(`/users/${r.id}/password`, 'POST', { password: v.password }); closeModal(); d(); const m = modal(`<h3>Password changed</h3><p>New password for <b>${esc(r.username)}</b>:</p><p style="font-size:22px;font-weight:700;letter-spacing:1px">${esc(v.password)}</p><p class="mut">Write it down and give it to them. They have been signed out.</p><div class="mfoot"><button data-a="x">OK</button></div>`); m.onclick = e => { if (e.target.closest('[data-a=x]')) closeModal(); }; }) }],
  hint: '<b>Admin</b>: everything. <b>Manager</b>: sells, catalog, reports, returns, voids. <b>Cashier</b>: sells and views orders only.',
  cols: [{ h: 'Username', f: r => esc(r.username) }, { h: 'Name', f: r => esc(r.name) }, { h: 'Role', f: r => `<span class="pill blue">${esc(r.role)}</span>` }, { h: 'Access', f: r => r.role === 'admin' ? 'Everything' : r.perms ? `<span class="pill warn">Custom · ${r.perms.length} areas</span>` : '<span class="mut">Role default</span>' }, { h: 'Status', f: r => yes(r.active) }],
  fields: r => [{ k: 'username', label: 'Username', ro: !!r }, { k: 'name', label: 'Full name' }, { k: 'role', label: 'Role', type: 'select', noblank: true, options: () => [{ v: 'cashier', l: 'Cashier' }, { v: 'manager', l: 'Manager' }, { v: 'admin', l: 'Admin' }] },
  { k: 'password', label: r ? 'New password (leave blank to keep)' : 'Password (min 6 characters)', type: 'password' }, activeField]
}));

/* ====================== items ====================== */
const itemBody = (i, o = {}) => ({ name: i.name, price: i.price, cost: i.cost, category_id: i.category_id, subcategory_id: i.subcategory_id, brand_id: i.brand_id, unit_id: i.unit_id, supplier_id: i.supplier_id,
  barcode: i.barcode, note: i.note, active: !!i.active, name_ur: i.name_ur || '', track_stock: !!i.track_stock, reorder_level: i.reorder_level || 0, sizes: i.sizes.map(s => ({ ...s })), modifier_ids: [...(i.modifier_ids || [])], ...o });
route('items', 'Items', 'cashier', async el => {
  const st = { q: '', cat: '', sub: '', status: '', stock: '', group: 'cat', shut: new Set(), sel: new Set() };
  const canW = can('manager');
  const filtered = () => L.items.filter(i => (!st.cat || i.category_id === +st.cat) && (!st.sub || i.subcategory_id === +st.sub)
    && (!st.status || (st.status === 'on' ? i.active : !i.active))
    && (!st.stock || (st.stock === 'tracked' ? i.track_stock : st.stock === 'low' ? i.track_stock && i.stock_qty <= i.reorder_level : !i.track_stock))
    && (!st.q || (i.name + ' ' + (i.barcode || '') + ' ' + (i.name_ur || '')).toLowerCase().includes(st.q.toLowerCase())));
  const rowHTML = i => `<tr class="${st.sel.has(i.id) ? 'picked' : ''}" ${canW ? `draggable="true" data-row="${i.id}"` : ''}>${canW ? `<td style="width:58px;white-space:nowrap"><span class="grab" title="Drag to reorder, or drop on a category">⋮⋮</span> <input type="checkbox" data-pick="${i.id}" ${st.sel.has(i.id) ? 'checked' : ''}></td>` : ''}
      <td><b>${esc(i.name)}</b>${i.name_ur ? ` <span class="ur">${esc(i.name_ur)}</span>` : ''}${i.barcode ? `<br><small class="mut">${esc(i.barcode)}</small>` : ''}</td><td>${esc(i.category_name)}</td><td>${esc(i.subcategory_name)}</td>
      <td class="r">${fmt(i.price)}</td><td class="r">${fmt(i.cost)}</td><td>${i.sizes.map(s => esc(s.name) + ' ' + s.price).join(', ')}</td>
      <td>${canW ? `<label class="sw"><input type="checkbox" data-a="tog" data-id="${i.id}" ${i.active ? 'checked' : ''}><i></i></label>` : yes(i.active)}</td>
      ${canW ? `<td class="acts r"><details class="dd"><summary>Actions ▾</summary><div class="ddm">
        <button data-a="edit" data-id="${i.id}">✎ Edit item</button><button data-a="dup" data-id="${i.id}">⧉ Duplicate</button><button data-a="price" data-id="${i.id}">💲 Change price / cost</button>
        <button data-a="avail" data-id="${i.id}">${i.active ? '⛔ Mark unavailable' : '✅ Mark available'}</button><button data-a="move" data-id="${i.id}">📂 Move to category…</button><hr><button class="red" data-a="del" data-id="${i.id}">🗑 Delete</button></div></details></td>` : ''}</tr>`;
  const draw = () => {
    const rows = filtered(), cols = canW ? 10 : 7, subs = L.subcategories.filter(x => !st.cat || x.category_id === +st.cat);
    const gkey = i => st.group === 'cat' ? (i.category_name || '(no category)') : st.group === 'sub' ? ((i.category_name || '—') + ' › ' + (i.subcategory_name || '(none)')) : '';
    let body = '';
    if (st.group) {
      const g = {}; for (const i of rows) (g[gkey(i)] ||= []).push(i);
      const catPos = c => { const x = L.categories.findIndex(z => z.id === c); return x < 0 ? 1e6 : x; };
      const keys = Object.keys(g).sort((a, b) => st.group === 'cat' ? catPos(g[a][0].category_id) - catPos(g[b][0].category_id) : a.localeCompare(b));
      body = keys.map(k => { const f = g[k][0]; return `<tr class="grow" data-gk="${esc(k)}" data-gcat="${f.category_id || ''}" data-gsub="${st.group === 'sub' ? (f.subcategory_id || '') : ''}" ${canW && st.group === 'cat' && f.category_id ? 'draggable="true"' : ''}><td colspan="${cols}"><b>${st.shut.has(k) ? '▸' : '▾'} ${esc(k)}</b> <span class="pill">${g[k].length}</span>${canW && st.group === 'cat' && f.category_id ? ' <span class="mut" style="font-size:12px">· drag to reorder categories</span>' : ''}</td></tr>${st.shut.has(k) ? '' : g[k].map(rowHTML).join('')}`; }).join('');
    } else body = rows.map(rowHTML).join('');
    const n = st.sel.size;
    el.innerHTML = `<div class="card"><div class="row"><div class="auto"><h2 style="margin:0">Items (${rows.length})</h2></div>
      <div><input id="q" placeholder="Search name, Urdu name or barcode…" value="${esc(st.q)}"></div>
      ${canW ? '<div class="auto"><button data-a="add">+ Add item</button></div>' : ''}</div>
      <div class="row" style="margin-top:8px">
       <div><label>Category</label><select id="cf"><option value="">All categories</option>${opts('categories').map(o => `<option value="${o.v}" ${String(o.v) === String(st.cat) ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select></div>
       <div><label>Sub-category</label><select id="sf"><option value="">All sub-categories</option>${subs.map(x => `<option value="${x.id}" ${String(x.id) === String(st.sub) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
       <div><label>Status</label><select id="stf"><option value="">All</option><option value="on" ${st.status === 'on' ? 'selected' : ''}>Available</option><option value="off" ${st.status === 'off' ? 'selected' : ''}>Unavailable</option></select></div>
       <div><label>Stock</label><select id="skf"><option value="">All</option><option value="tracked" ${st.stock === 'tracked' ? 'selected' : ''}>Stock tracked</option><option value="low" ${st.stock === 'low' ? 'selected' : ''}>Low / out of stock</option><option value="no" ${st.stock === 'no' ? 'selected' : ''}>Not tracked</option></select></div>
       <div><label>Group by</label><select id="gf"><option value="cat" ${st.group === 'cat' ? 'selected' : ''}>Category (dropdown groups)</option><option value="sub" ${st.group === 'sub' ? 'selected' : ''}>Category › Sub-category</option><option value="" ${!st.group ? 'selected' : ''}>No grouping</option></select></div>
       ${st.group ? '<div class="auto"><label>&nbsp;</label><button class="sec sm" data-a="allgroups">Open / close all</button></div>' : ''}</div>
      ${canW && n ? `<div class="bulk"><b>${n} selected</b><details class="dd"><summary>Bulk actions ▾</summary><div class="ddm"><button data-a="b_on">✅ Make available</button><button data-a="b_off">⛔ Make unavailable</button><button data-a="b_move">📂 Move to category…</button><button data-a="b_pct">％ Change prices by %…</button><hr><button class="red" data-a="b_del">🗑 Delete selected</button></div></details><button class="link" data-a="b_clear">Clear selection</button></div>` : ''}
      <div class="tbl vis"><table><tr>${canW ? `<th style="width:58px"><input type="checkbox" data-a="pickall" ${rows.length && rows.every(r => st.sel.has(r.id)) ? 'checked' : ''}></th>` : ''}<th>Name</th><th>Category</th><th>Sub-category</th><th class="r">Price</th><th class="r">Cost</th><th>Sizes</th><th>Available</th>${canW ? '<th></th>' : ''}</tr>
      ${body || `<tr><td class="empty" colspan="${cols}">No items found.</td></tr>`}</table></div></div>`;
    const q = $('#q', el); q.oninput = () => { st.q = q.value; const p = q.value.length; draw(); const x = $('#q', el); x.focus(); x.setSelectionRange(p, p); };
    $('#cf', el).onchange = e => { st.cat = e.target.value; st.sub = ''; draw(); };
    $('#sf', el).onchange = e => { st.sub = e.target.value; draw(); };
    $('#stf', el).onchange = e => { st.status = e.target.value; draw(); };
    $('#skf', el).onchange = e => { st.stock = e.target.value; draw(); };
    $('#gf', el).onchange = e => { st.group = e.target.value; draw(); };
  };
  const refresh = async msg => { await loadLookups(); draw(); if (msg) toast(msg, 'ok'); };
  const catPicker = (title, cb) => formModal(title, [{ k: 'category_id', label: 'Category', type: 'select', noblank: true, options: () => opts('categories') }, { k: 'subcategory_id', label: 'Sub-category (optional)', type: 'select', options: () => opts('subcategories') }], {}, async v => {
    if (v.subcategory_id && L.byId.subcategories[v.subcategory_id].category_id !== v.category_id) throw new Error('That sub-category belongs to a different category');
    await cb(v); closeModal(); });
  const each = async (ids, fn) => { for (const id of ids) await fn(L.itemsById[id]); };
  if (!window.__ddclose) { window.__ddclose = 1; document.addEventListener('click', ev => { if (!ev.target.closest('.dd')) $$('details.dd[open]').forEach(d => d.removeAttribute('open')); }); }
  el.onclick = safe(async e => {
    const pk = e.target.closest('[data-pick]');
    if (pk) { +pk.dataset.pick && (pk.checked ? st.sel.add(+pk.dataset.pick) : st.sel.delete(+pk.dataset.pick)); return draw(); }
    const gk = e.target.closest('tr[data-gk]'); if (gk) { const k = gk.dataset.gk; st.shut.has(k) ? st.shut.delete(k) : st.shut.add(k); return draw(); }
    const a = e.target.closest('[data-a]'); if (!a || (a.tagName === 'INPUT' && a.dataset.a !== 'pickall')) return;
    $$('details.dd[open]', el).forEach(d => d.removeAttribute('open'));
    const act = a.dataset.a, it = a.dataset.id ? L.itemsById[a.dataset.id] : null, ids = [...st.sel];
    if (act === 'add') itemForm(null, draw);
    else if (act === 'edit') itemForm(it, draw);
    else if (act === 'pickall') { const rows = filtered(); a.checked ? rows.forEach(r => st.sel.add(r.id)) : rows.forEach(r => st.sel.delete(r.id)); draw(); }
    else if (act === 'allgroups') { const keys = [...el.querySelectorAll('tr[data-gk]')].map(x => x.dataset.gk); st.shut = st.shut.size ? new Set() : new Set(keys); draw(); }
    else if (act === 'dup') { await api('/items', 'POST', itemBody(it, { name: it.name + ' (copy)', barcode: null, opening_stock: 0 })); await refresh('Duplicated. Edit the copy to rename it.'); }
    else if (act === 'avail') { await api(`/items/${it.id}/active`, 'PATCH', { active: !it.active }); await refresh(it.active ? 'Marked unavailable' : 'Marked available'); }
    else if (act === 'price') formModal('Price & cost · ' + it.name, [{ k: 'price', label: 'Selling price', type: 'number', step: 'any' }, { k: 'cost', label: 'Cost price', type: 'number', step: 'any' }], { price: it.price, cost: it.cost }, async v => { await api('/items/' + it.id, 'PUT', itemBody(it, { price: v.price, cost: v.cost ?? 0 })); closeModal(); await refresh('Saved'); });
    else if (act === 'move') catPicker('Move ' + it.name, async v => { await api('/items/' + it.id, 'PUT', itemBody(it, { category_id: v.category_id, subcategory_id: v.subcategory_id })); await refresh('Moved'); });
    else if (act === 'del') { if (await confirmBox(`Delete "${it.name}"? Past sales keep their records. (Tip: switch it off instead to just hide it.)`, 'Delete')) { await api('/items/' + it.id, 'DELETE'); st.sel.delete(it.id); await refresh('Deleted'); } }
    else if (act === 'b_clear') { st.sel.clear(); draw(); }
    else if (act === 'b_on' || act === 'b_off') { await each(ids, i => api(`/items/${i.id}/active`, 'PATCH', { active: act === 'b_on' })); await refresh(`${ids.length} items updated`); }
    else if (act === 'b_move') catPicker(`Move ${ids.length} items`, async v => { await each(ids, i => api('/items/' + i.id, 'PUT', itemBody(i, { category_id: v.category_id, subcategory_id: v.subcategory_id }))); st.sel.clear(); await refresh(`${ids.length} items moved`); });
    else if (act === 'b_pct') formModal(`Change prices of ${ids.length} items`, [{ k: 'pct', label: 'Percent change (e.g. 10 = 10% more, -5 = 5% less)', type: 'number', step: 'any' }], {}, async v => {
      const p = +v.pct; if (!p || p < -90 || p > 500) throw new Error('Enter a percent like 10 or -5');
      const r = x => Math.round(x * (1 + p / 100)); await each(ids, i => api('/items/' + i.id, 'PUT', itemBody(i, { price: r(i.price), sizes: i.sizes.map(s => ({ name: s.name, price: r(s.price) })) }))); closeModal(); st.sel.clear(); await refresh('Prices updated');
    });
    else if (act === 'b_del') { if (await confirmBox(`Delete ${ids.length} items? Past sales keep their records.`, 'Delete all')) { await each(ids, i => api('/items/' + i.id, 'DELETE')); st.sel.clear(); await refresh(`${ids.length} items deleted`); } }
  });
  /* ---- drag & drop: reorder items, drop on a category to move, drag category headings to reorder categories ---- */
  let drag = null;
  const clearMarks = () => $$('.dropbefore,.dropafter,.dropgrp,.dragging', el).forEach(x => x.classList.remove('dropbefore', 'dropafter', 'dropgrp', 'dragging'));
  el.ondragstart = e => {
    const r = e.target.closest('tr[data-row]'), h = e.target.closest('tr[data-gk][draggable]');
    if (r) { const id = +r.dataset.row; drag = { t: 'i', ids: st.sel.has(id) && st.sel.size > 1 ? filtered().filter(x => st.sel.has(x.id)).map(x => x.id) : [id] }; }
    else if (h) drag = { t: 'c', id: +h.dataset.gcat };
    else return;
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'x'); (r || h).classList.add('dragging');
  };
  el.ondragend = () => { drag = null; clearMarks(); };
  el.ondragover = e => {
    if (!drag) return; const r = e.target.closest('tr[data-row]'), h = e.target.closest('tr[data-gk]');
    if (drag.t === 'i' && r && !drag.ids.includes(+r.dataset.row)) { e.preventDefault(); clearMarks(); const b = r.getBoundingClientRect(); r.classList.add(e.clientY < b.top + b.height / 2 ? 'dropbefore' : 'dropafter'); }
    else if (h && (drag.t === 'i' || (drag.t === 'c' && h.dataset.gcat && +h.dataset.gcat !== drag.id))) { e.preventDefault(); clearMarks(); h.classList.add('dropgrp'); }
  };
  el.ondrop = safe(async e => {
    if (!drag) return; e.preventDefault();
    const r = e.target.closest('tr[data-row]'), h = e.target.closest('tr[data-gk]'), d = drag; let after = false;
    if (r) { const b = r.getBoundingClientRect(); after = e.clientY >= b.top + b.height / 2; }
    clearMarks(); drag = null;
    if (d.t === 'c') {
      if (!h || !h.dataset.gcat) return; const ids = L.categories.map(c => c.id).filter(x => x !== d.id), at = ids.indexOf(+h.dataset.gcat);
      ids.splice(at, 0, d.id); await api('/categories/reorder', 'POST', { ids }); return refresh('Category order saved');
    }
    const moved = d.ids.map(id => L.itemsById[id]);
    let tCat, tSub, tRow = null;
    if (r) { tRow = L.itemsById[r.dataset.row]; tCat = tRow.category_id; tSub = tRow.subcategory_id; }
    else if (h) { tCat = +h.dataset.gcat || null; tSub = h.dataset.gsub ? +h.dataset.gsub : null; }
    else return;
    for (const m of moved) {                                   // moved into another category / sub-category
      const catChange = tCat && m.category_id !== tCat, subChange = (st.group === 'sub' || r) && tCat && (m.subcategory_id || null) !== (tSub || null) && (st.group === 'sub' || m.category_id !== tCat);
      if (catChange || (h && st.group === 'sub' && subChange)) await api('/items/' + m.id, 'PUT', itemBody(m, { category_id: tCat, subcategory_id: tSub }));
    }
    if (r) {                                                   // new position
      const order = L.items.map(i => i.id).filter(id => !d.ids.includes(id)), at = order.indexOf(tRow.id) + (after ? 1 : 0);
      order.splice(at, 0, ...d.ids); await api('/items/reorder', 'POST', { ids: order });
    }
    st.sel.clear(); await refresh(r ? 'Order saved' : `Moved to ${h.dataset.gk}`);
  });
  el.onchange = safe(async e => {
    const a = e.target.closest('[data-a="tog"]'); if (!a) return;
    await api(`/items/${a.dataset.id}/active`, 'PATCH', { active: a.checked }); await loadLookups(); toast(a.checked ? 'Item available' : 'Item hidden from till', 'ok');
  });
  draw();
});

function itemForm(item, redraw) {
  const it = item || { name: '', price: '', cost: '', active: true, sizes: [], modifier_ids: [] };
  let sizes = it.sizes.map(s => ({ ...s }));
  const b = modal('', 'wide');
  const subOpts = cat => L.subcategories.filter(s => !cat || s.category_id === +cat).map(s => `<option value="${s.id}" ${s.id === it.subcategory_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  const sel = (id, label, k, key) => `<div><label>${label}</label><select id="${id}"><option value="">—</option>${opts(k).map(o => `<option value="${o.v}" ${o.v === it[key] ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select></div>`;
  const drawSizes = () => { $('#sizes', b).innerHTML = sizes.map((s, i) => `<div class="row" style="margin-bottom:6px"><div><input data-sn="${i}" value="${esc(s.name)}" placeholder="Size name"></div><div><input data-sp="${i}" type="number" min="0" value="${esc(s.price)}" placeholder="Price"></div><div class="auto"><button class="sm bad" data-rm="${i}">✕</button></div></div>`).join('') || '<p class="mut">No sizes. The base price is used.</p>'; };
  b.innerHTML = `<h3>${item ? 'Edit' : 'Add'} item</h3>
   <div class="row"><div style="flex:2"><label>Name</label><input id="i_name" value="${esc(it.name)}"></div><div><label>Price</label><input id="i_price" type="number" min="0" step="any" value="${esc(it.price)}"></div><div><label>Cost</label><input id="i_cost" type="number" min="0" step="any" value="${esc(it.cost)}"></div></div>
   <div class="row">${sel('i_cat', 'Category', 'categories', 'category_id')}<div><label>Sub-category</label><select id="i_sub"><option value="">—</option>${subOpts(it.category_id)}</select></div>${sel('i_brand', 'Brand', 'brands', 'brand_id')}</div>
   <div class="row">${sel('i_unit', 'Unit', 'units', 'unit_id')}${sel('i_sup', 'Supplier', 'suppliers', 'supplier_id')}<div><label>Barcode</label><input id="i_bar" value="${esc(it.barcode)}"></div></div>
   <label>Note / description</label><input id="i_note" value="${esc(it.note)}">
   <div class="row"><div><label>Urdu name (for Urdu receipts)</label><input id="i_ur" dir="rtl" lang="ur" value="${esc(it.name_ur || '')}" placeholder="مثلاً: چائے"></div></div>
   <label class="chk"><input type="checkbox" id="i_active" ${it.active ? 'checked' : ''}> Available for sale</label>
   <div class="infobox"><label class="chk" style="margin:0"><input type="checkbox" id="i_track" ${it.track_stock ? 'checked' : ''}> Track stock for this item</label>
    <div class="row" id="stockrow" style="${it.track_stock ? '' : 'display:none'}"><div><label>Low-stock alert at</label><input id="i_reorder" type="number" min="0" step="any" value="${it.reorder_level || 0}"></div>
    ${item ? `<div><label>In stock now</label><div style="padding:8px 0"><b>${it.stock_qty || 0}</b> <small class="mut">(change it on the Stock page)</small></div></div>` : '<div><label>Opening stock</label><input id="i_open" type="number" min="0" step="any" value="0"></div>'}</div></div>
   <h3 style="margin-top:14px">Sizes <button class="sm sec" data-a="addsize">+ Add size</button></h3><div id="sizes"></div>
   <h3 style="margin-top:14px">Modifiers (add-ons)</h3>
   ${L.modifiers.map(m => `<label class="chk"><input type="checkbox" data-mod="${m.id}" ${it.modifier_ids.includes(m.id) ? 'checked' : ''}> ${esc(m.name)} <span class="mut">(+${m.price})</span></label>`).join('') || '<p class="mut">No modifiers defined yet (Catalog → Modifiers).</p>'}
   <div class="mfoot"><button class="sec" data-a="cancel">Cancel</button><button data-a="save">Save item</button></div>`;
  drawSizes();
  $('#i_track', b).onchange = e => { $('#stockrow', b).style.display = e.target.checked ? '' : 'none'; };
  $('#i_cat', b).onchange = e => { $('#i_sub', b).innerHTML = '<option value="">—</option>' + subOpts(e.target.value); };
  b.oninput = e => { if (e.target.dataset.sn !== undefined) sizes[+e.target.dataset.sn].name = e.target.value; if (e.target.dataset.sp !== undefined) sizes[+e.target.dataset.sp].price = e.target.value; };
  b.onclick = safe(async e => {
    const a = e.target.closest('[data-a],[data-rm]'); if (!a) return;
    if (a.dataset.rm !== undefined) { sizes.splice(+a.dataset.rm, 1); drawSizes(); }
    else if (a.dataset.a === 'addsize') { sizes.push({ name: '', price: $('#i_price', b).value || 0 }); drawSizes(); }
    else if (a.dataset.a === 'cancel') closeModal();
    else if (a.dataset.a === 'save') {
      const v = k => $('#' + k, b).value;
      const body = { name: v('i_name'), price: v('i_price'), cost: v('i_cost'), category_id: v('i_cat'), subcategory_id: v('i_sub'), brand_id: v('i_brand'), unit_id: v('i_unit'), supplier_id: v('i_sup'), barcode: v('i_bar'), note: v('i_note'), active: $('#i_active', b).checked, name_ur: v('i_ur'), track_stock: $('#i_track', b).checked, reorder_level: v('i_reorder'), opening_stock: $('#i_open', b) ? v('i_open') : 0, sizes: sizes.filter(s => s.name.trim()), modifier_ids: $$('[data-mod]:checked', b).map(c => +c.dataset.mod) };
      await api(item ? '/items/' + item.id : '/items', item ? 'PUT' : 'POST', body);
      closeModal(); await loadLookups(); redraw(); toast('Item saved', 'ok');
    }
  });
}

route('unavailable', 'Item Availability', 'manager', async el => {
  const draw = () => {
    el.innerHTML = `<div class="card"><h2>Item Availability</h2><p class="mut">Switch an item off when it runs out. It stays visible on the till but cannot be sold.</p>
    ${L.categories.map(c => { const its = L.items.filter(i => i.category_id === c.id); if (!its.length) return ''; return `<h3 style="margin-top:14px">${esc(c.name)}</h3>${its.map(i => `<div class="opt"><label class="sw"><input type="checkbox" data-id="${i.id}" ${i.active ? 'checked' : ''}><i></i></label><span>${esc(i.name)}</span><span>${i.active ? '' : '<span class="pill bad">Unavailable</span>'}</span></div>`).join('')}`; }).join('')}</div>`;
  };
  el.onchange = safe(async e => { const c = e.target.closest('[data-id]'); if (!c) return; await api(`/items/${c.dataset.id}/active`, 'PATCH', { active: c.checked }); await loadLookups(); draw(); });
  draw();
});
route('pricecheck', 'Price Checker', 'cashier', async el => {
  el.innerHTML = `<div class="card"><h2>Price Checker</h2><input id="pc" placeholder="Type an item name or scan a barcode…" style="font-size:20px;padding:14px"><div id="res" style="margin-top:12px"></div></div>`;
  const inp = $('#pc', el); inp.focus();
  inp.oninput = () => {
    const q = inp.value.trim().toLowerCase(); if (!q) { $('#res', el).innerHTML = ''; return; }
    const r = L.items.filter(i => i.name.toLowerCase().includes(q) || (i.barcode || '').toLowerCase() === q).slice(0, 12);
    $('#res', el).innerHTML = r.map(i => `<div class="opt"><span><b>${esc(i.name)}</b> <small class="mut">${esc(i.category_name)}</small> ${i.active ? '' : '<span class="pill bad">Unavailable</span>'}</span><span style="font-size:18px"><b>${fmt(i.price)}</b>${i.sizes.length ? `<br><small class="mut">${i.sizes.map(s => esc(s.name) + ' ' + fmt(s.price)).join(' · ')}</small>` : ''}</span></div>`).join('') || '<p class="mut">No match.</p>';
  };
});
route('pricelist', 'Price List', 'cashier', async el => {
  const html = `<div class="rc" style="width:auto"><div class="c big">${esc(L.settings.shop_name)} - Price List</div><hr>${L.categories.map(c => { const its = L.items.filter(i => i.category_id === c.id && i.active); return its.length ? `<div><b>${esc(c.name)}</b></div>${its.map(i => `<div class="l"><span>${esc(i.name)}${i.sizes.length ? ' (' + i.sizes.map(s => esc(s.name) + ' ' + s.price).join(', ') + ')' : ''}</span><span>${i.price}</span></div>`).join('')}<hr>` : ''; }).join('')}</div>`;
  el.innerHTML = `<div class="card"><div class="row"><h2 class="auto" style="margin:0">Price List</h2><div></div><div class="auto"><button data-a="p">🖨 Print</button></div></div><div class="preview" style="margin-top:12px"><div style="background:#fff;padding:14px;width:100%;max-width:520px">${html}</div></div></div>`;
  el.onclick = e => { if (e.target.closest('[data-a="p"]')) printHTML(html); };
});

/* ====================== settings / backup ====================== */
route('settings', 'System Settings', 'admin', async el => {
  const s = await api('/settings');
  const SEL = (k, o) => `<select id="s_${k}">${o.map(([v, l]) => `<option value="${v}" ${String(s[k]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const F = (k, label, type = 'text', extra = '') => `<div><label>${label}</label><input id="s_${k}" type="${type}" ${extra} value="${esc(s[k])}"></div>`;
  el.innerHTML = `<div class="card" style="max-width:760px"><h2>System Settings</h2>
   <div class="row">${F('shop_name', 'Cafe name')}${F('phone', 'Phone')}</div>${F('address', 'Address')}
   <div class="row" style="margin-top:6px">${F('currency', 'Currency symbol')}${F('tax_label', 'Tax label (e.g. GST)')}${F('tax_rate', 'Tax %', 'number', 'min="0" max="100" step="any"')}${F('service_rate', 'Service charge % (dine-in)', 'number', 'min="0" max="100" step="any"')}</div>
   <div class="row">${F('daily_target', 'Daily sales target (0 = off)', 'number', 'min="0"')}${F('country_code', 'Phone country code (for WhatsApp reminders, e.g. 92)')}</div>
   <label class="chk"><input type="checkbox" id="s_round" ${s.round === '1' ? 'checked' : ''}> Round bill total to the nearest whole rupee</label>
   ${F('footer', 'Receipt footer message')}
   <h3 style="margin-top:18px">Logo</h3>
   <div class="row" style="align-items:center"><div class="auto"><img class="lgo xl" id="logoprev" src="/logo?v=${esc(s.logo_ver)}" alt="logo"></div>
    <div class="auto"><input type="file" id="logofile" accept="image/png,image/jpeg,image/webp" style="display:none"><button class="sec" data-a="logoup">Upload new logo</button> <button class="sec" data-a="logodef">Use the original logo</button></div></div>
   <label class="chk"><input type="checkbox" id="s_receipt_logo" ${s.receipt_logo === '1' ? 'checked' : ''}> Print the logo at the top of receipts (normal print dialog mode only; thermal printers print it in black and white)</label>
   <h3 style="margin-top:18px">Receipt language (Urdu)</h3>
   <div class="row"><div><label>Print receipts in</label>${SEL('receipt_lang', [['en', 'English only'], ['ur', 'Urdu (item names in Urdu where entered)'], ['both', 'English + Urdu (both lines)']])}</div></div>
   <div class="row"><div><label>Cafe name in Urdu</label><input id="s_shop_name_ur" dir="rtl" lang="ur" value="${esc(s.shop_name_ur)}"></div><div><label>Footer message in Urdu</label><input id="s_footer_ur" dir="rtl" lang="ur" value="${esc(s.footer_ur)}" placeholder="تشریف لانے کا شکریہ!"></div></div>
   <p class="mut">Enter each item's Urdu name in Catalog → Items → Edit. Urdu prints through the normal Windows print dialog / driver (print mode "Browser" below); direct thermal printing is English only.</p>
   <h3 style="margin-top:18px">Printer &amp; cash drawer</h3>
   <div class="row"><div><label>Print mode</label>${SEL('print_mode', [['browser', 'Browser print dialog (any printer, supports Urdu)'], ['raw', 'Direct thermal printing (ESC/POS, no dialog)']])}</div>
    <div><label>Printer connection</label>${SEL('printer_type', [['windows', 'Windows printer (installed name)'], ['network', 'Network printer (IP address)']])}</div></div>
   <div class="row">${F('printer_name', 'Windows printer name (exactly as in Windows Settings)')}${F('printer_ip', 'Printer IP address')}${F('printer_port', 'Port')}${F('paper_chars', 'Characters per line (80mm = 42 or 48, 58mm = 32)', 'number', 'min="24" max="64"')}</div>
   <div class="row"><div><label>Open cash drawer</label>${SEL('drawer_open', [['never', 'Never'], ['cash', 'On cash payments'], ['always', 'On every paid order']])}</div>
    <div><label>After payment</label>${SEL('auto_print', [['0', 'Show receipt, I press Print'], ['1', 'Print receipt automatically']])}</div>
    <div><label>When order is saved</label>${SEL('print_kot', [['0', 'Show kitchen ticket'], ['1', 'Print kitchen ticket automatically']])}</div></div>
   <div class="row"><div class="auto"><button class="sec" data-a="ptest">🖨 Test printer</button></div><div class="auto"><button class="sec" data-a="dtest">🗄 Test cash drawer</button></div></div>
   <p class="mut">The drawer must be plugged into the receipt printer's drawer (RJ11) port. Save settings before testing.</p>
   <h3 style="margin-top:18px">Stock</h3>
   <div class="row"><div><label>When an item is out of stock</label>${SEL('stock_block', [['0', 'Warn only, still allow the sale'], ['1', 'Block the sale']])}</div></div>
   <div class="mfoot"><button data-a="save">Save settings</button></div></div>
   <div class="card" style="max-width:760px"><h3>My account</h3><button class="sec" data-a="pw">Change my password</button></div>`;
  el.onchange = safe(async e => {
    if (e.target.id !== 'logofile' || !e.target.files[0]) return;
    const f = e.target.files[0]; if (!/^image\/(png|jpeg|webp)$/.test(f.type)) throw new Error('Choose a PNG, JPG or WebP picture');
    const img = new Image(); img.src = URL.createObjectURL(f); await img.decode();
    const sc = Math.min(1, 512 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    await api('/logo', 'POST', { data: f.type === 'image/png' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.92) });
    await loadLookups(); $$('img.lgo').forEach(i => { i.src = '/logo?v=' + L.settings.logo_ver; }); toast('Logo updated', 'ok');
  });
  el.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'logoup') { $('#logofile', el).click(); return; }
    if (a.dataset.a === 'logodef') { await api('/logo', 'DELETE'); await loadLookups(); toast('Original logo restored', 'ok'); return ROUTES.settings.render(el); }
    if (a.dataset.a === 'ptest' || a.dataset.a === 'dtest') {
      const g = k => $('#s_' + k, el).value;
      await api('/print/test', 'POST', { printer_type: g('printer_type'), printer_name: g('printer_name'), printer_ip: g('printer_ip'), printer_port: g('printer_port'), paper_chars: g('paper_chars'), drawer: a.dataset.a === 'dtest' });
      toast(a.dataset.a === 'dtest' ? 'Sent: drawer should open' : 'Test page sent to the printer', 'ok'); return;
    }
    if (a.dataset.a === 'save') {
      const body = {}; for (const k of ['shop_name', 'phone', 'address', 'currency', 'tax_label', 'tax_rate', 'service_rate', 'daily_target', 'footer', 'country_code', 'shop_name_ur', 'footer_ur', 'receipt_lang', 'print_mode', 'printer_type', 'printer_name', 'printer_ip', 'printer_port', 'paper_chars', 'drawer_open', 'auto_print', 'print_kot', 'stock_block']) body[k] = $('#s_' + k, el).value;
      body.round = $('#s_round', el).checked ? '1' : '0'; body.receipt_logo = $('#s_receipt_logo', el).checked ? '1' : '0';
      await api('/settings', 'PUT', body); await loadLookups(); $('#shopname') && ($('#shopname').textContent = L.settings.shop_name); toast('Settings saved', 'ok');
    }
    if (a.dataset.a === 'pw') changePassword();
  });
});
function accessModal(u, after) {
  if (u.role === 'admin') return toast('Admins always have full access. Change the role to Manager or Cashier first if you want to limit this person.', 'err');
  let mode = u.perms ? 'custom' : 'default', set = new Set(u.perms || ACCESS_DEFAULT[u.role] || []);
  const b = modal('', 'wide'), draw = () => {
    b.innerHTML = `<h3>Access rights · ${esc(u.name)} <small class="mut">(${esc(u.username)}, ${esc(u.role)})</small></h3>
     <label class="chk"><input type="radio" name="am" value="default" ${mode === 'default' ? 'checked' : ''}> <b>Use the normal ${esc(u.role)} rights</b></label>
     <label class="chk"><input type="radio" name="am" value="custom" ${mode === 'custom' ? 'checked' : ''}> <b>Choose exactly what this person can use</b></label>
     <div style="margin:10px 0 4px;${mode === 'custom' ? '' : 'opacity:.4;pointer-events:none'}"><div class="auto" style="margin-bottom:8px"><button class="sec sm" data-p="cashier">Fill like a cashier</button> <button class="sec sm" data-p="manager">Fill like a manager</button> <button class="sec sm" data-p="none">Clear all</button> <button class="sec sm" data-p="all">Select all</button></div>
     ${ACCESS.map(([k, l]) => `<label class="chk"><input type="checkbox" data-k="${k}" ${set.has(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>
     <p class="mut">Pages the person is not allowed to use disappear from their menu, and the server refuses them too. Settings, Users and Backup always stay admin-only. The person is signed out so the new rights apply at the next login.</p>
     <div class="mfoot"><button class="sec" data-a="x">Cancel</button><button class="ok" data-a="save">Save rights</button></div>`;
  };
  draw();
  b.onchange = e => { if (e.target.name === 'am') { mode = e.target.value; draw(); } if (e.target.dataset.k) e.target.checked ? set.add(e.target.dataset.k) : set.delete(e.target.dataset.k); };
  b.onclick = safe(async e => {
    const p = e.target.closest('[data-p]'); if (p) { set = new Set(p.dataset.p === 'all' ? ACCESS.map(a => a[0]) : p.dataset.p === 'none' ? [] : ACCESS_DEFAULT[p.dataset.p]); return draw(); }
    const a = e.target.closest('[data-a]'); if (!a) return; if (a.dataset.a === 'x') return closeModal();
    await api(`/users/${u.id}/perms`, 'POST', { perms: mode === 'custom' ? [...set] : null }); closeModal(); toast('Access rights saved', 'ok'); after();
  });
}
function changePassword() {
  formModal('Change password', [{ k: 'current', label: 'Current password', type: 'password' }, { k: 'password', label: 'New password (min 6 characters)', type: 'password' }], {}, async v => {
    await api('/me/password', 'POST', v); closeModal(); toast('Password changed', 'ok');
  });
}
route('backup', 'Backup & Updates', 'admin', async el => {
  const draw = safe(async () => {
    const [S, u] = await Promise.all([api('/settings'), api('/update/status')]);
    const info = u.info, ago = ts => ts ? dt(ts) : '—';
    el.innerHTML = `<div class="card" style="max-width:760px"><h2>Backup</h2>
     <p>All data lives in one database file on this computer: <code>data/cafe.db</code>. The server also saves an automatic copy every day in <code>data/backups/</code> (the last 14 days are kept).</p>
     <button data-a="dl">⬇ Download a backup now</button>
     <h3 style="margin-top:20px">☁ Copy backups to Google Drive (or USB / network folder)</h3>
     <p class="mut">Install <b>Google Drive for desktop</b> on this computer and sign in. Then type the path of a folder inside it (for example <code>G:\My Drive\CafeYadgaar-Backups</code>). Every daily and manual backup is copied there automatically (the newest 30 are kept). Create the folder first.</p>
     <div class="row"><div><label>Backup copy folder</label><input id="b_dir" value="${esc(S.backup_copy_dir)}" placeholder="G:\\My Drive\\CafeYadgaar-Backups"></div><div class="auto"><button data-a="savedir">Save</button></div><div class="auto"><button class="sec" data-a="copynow">Back up &amp; copy now</button></div></div>
     ${u.copy ? `<p class="${u.copy.ok ? 'up' : 'down'}">${u.copy.ok ? '✔' : '✖'} ${esc(u.copy.msg)} <small class="mut">(${ago(u.copy.ts)})</small></p>` : ''}</div>
    <div class="card" style="max-width:760px"><h2>Upload (restore) a database</h2>
     <p>Replace <b>everything</b> in this POS with a backup file (<code>.db</code>), for example one downloaded earlier, copied from Google Drive, or from another computer. Your current data is saved automatically first, and the POS restarts. Users and passwords come from the backup file.</p>
     <div class="row"><div><label>Backup file (.db)</label><input type="file" id="r_file" accept=".db,.sqlite,.sqlite3"></div><div class="auto"><button class="bad" data-a="restore">⬆ Upload and restore…</button></div></div></div>
    <div class="card" style="max-width:760px;border:1px solid var(--bad)"><h2>Delete sales data</h2>
     <p>Removes <b>all orders, sale items and returns</b> (for example the practice sales you made while testing) and restarts order numbers from 1. Items, categories, customers, users and settings are <b>not</b> touched. A backup is saved automatically first.</p>
     <label class="chk"><input type="checkbox" id="x_ud"> Also delete Udhaar (credit) records, and so reset every customer's balance to 0</label>
     <label class="chk"><input type="checkbox" id="x_ex"> Also delete Expenses</label>
     <label class="chk"><input type="checkbox" id="x_st"> Also delete stock history, purchases and supplier payments (stock quantities stay as they are)</label>
     <label class="chk"><input type="checkbox" id="x_cl"> Also delete day-closing records</label>
     <button class="bad" data-a="clearsales" style="margin-top:8px">🗑 Delete sales data…</button></div>
    <div class="card" style="max-width:760px"><h2>Software updates (GitHub)</h2>
     <p>This POS is version <b>${esc(u.version)}</b>. ${info ? (info.available ? `<span class="pill warn">Version ${esc(info.latest)} is available</span>` : '<span class="pill ok">You have the latest version</span>') + ` <small class="mut">checked ${ago(info.checked)}</small>` : ''}</p>
     ${u.last ? `<p class="mut">Last change: ${u.last.rollback ? 'rolled back' : 'updated'} ${esc(u.last.from)} → ${esc(u.last.to)} (${ago(u.last.ts)})</p>` : ''}
     ${u.error ? `<p class="down"><b>${esc(u.error)}</b></p>` : ''}
     <div class="row"><div><label>GitHub repository (username/repository)</label><input id="u_repo" value="${esc(S.update_repo)}" placeholder="cafeyadgaar/pos"></div><div><label>Branch</label><input id="u_branch" value="${esc(S.update_branch || 'main')}"></div></div>
     <div class="row"><div><label>Access token (only for a private repository) ${u.has_token ? '<span class="pill ok">saved</span>' : ''}</label><input id="u_tok" type="password" autocomplete="new-password" placeholder="${u.has_token ? 'leave empty to keep the saved token' : 'github_pat_… (read-only)'}"></div></div>
     <label class="chk"><input type="checkbox" id="u_auto" ${S.update_auto_check === '1' ? 'checked' : ''}> Check for updates every few hours and show a notice on the dashboard</label>
     <div class="mfoot" style="justify-content:flex-start;flex-wrap:wrap"><button class="sec" data-a="usave">Save</button><button class="sec" data-a="ucheck">Check for updates</button>
      <button class="ok" data-a="uapply" ${info && info.available ? '' : 'disabled'}>Update now</button>${u.has_previous ? '<button class="sec" data-a="urollback">Go back to previous version</button>' : ''}</div>
     <p class="mut">Update now: saves a backup, downloads the new version from GitHub, keeps all your data, restarts the POS (about 10 seconds) and returns to the old version automatically if the new one fails to start. Do it when the cafe is quiet. Other devices just refresh the page afterwards.</p>
     ${u.has_token ? '<button class="link" data-a="utokdel">Remove saved token</button>' : ''}</div>`;
  });
  const waitRestart = async msg => {
    const b = modal(`<h3>${esc(msg)}</h3><p>The POS is restarting. This page will reload by itself in a few seconds. Please don't close it.</p>`);
    await new Promise(r => setTimeout(r, 4000));
    for (let i = 0; i < 40; i++) { try { const r = await fetch('/'); if (r.ok) { location.reload(); return; } } catch { } await new Promise(r => setTimeout(r, 1500)); }
    b.innerHTML = '<h3>The POS did not come back yet</h3><p>Open <b>Cafe Yadgaar POS</b> from the desktop shortcut on the shop computer.</p>';
  };
  const saveCfg = async () => {
    await api('/settings', 'PUT', { update_repo: $('#u_repo', el).value.trim(), update_branch: $('#u_branch', el).value.trim() || 'main', update_auto_check: $('#u_auto', el).checked ? '1' : '0' });
    const t = $('#u_tok', el).value.trim(); if (t) await api('/update/config', 'POST', { token: t });
  };
  el.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    const k = a.dataset.a;
    if (k === 'dl') {
      const r = await fetch('/api/backup', { headers: { Authorization: 'Bearer ' + TOKEN } });
      if (!r.ok) throw new Error('Backup failed');
      const x = document.createElement('a'); x.href = URL.createObjectURL(await r.blob()); x.download = `cafe-yadgaar-${today()}.db`; x.click(); toast('Backup downloaded', 'ok'); setTimeout(draw, 500);
    }
    if (k === 'clearsales') {
      const opt = { udhaar: $('#x_ud', el).checked, expenses: $('#x_ex', el).checked, stock: $('#x_st', el).checked, closings: $('#x_cl', el).checked };
      const b = modal(`<h3 style="color:var(--bad)">Delete all sales data?</h3><p>This removes every order and return${opt.udhaar ? ', all Udhaar records' : ''}${opt.expenses ? ', all expenses' : ''}${opt.stock ? ', all stock history and purchases' : ''}${opt.closings ? ', all day closings' : ''}. A backup is saved first, but the POS cannot undo it by itself.</p>
        <label>Your password</label><input id="cs_pw" type="password" autocomplete="current-password"><label>Type DELETE to confirm</label><input id="cs_cf" autocomplete="off">
        <div class="mfoot"><button class="sec" data-r="0">Cancel</button><button class="bad" data-r="1">Delete everything</button></div>`);
      b.onclick = safe(async ev => {
        const r = ev.target.closest('[data-r]'); if (!r) return; if (r.dataset.r === '0') return closeModal();
        const res = await api('/admin/clear-sales', 'POST', { ...opt, password: $('#cs_pw', b).value, confirm: $('#cs_cf', b).value.trim() });
        closeModal(); await loadLookups(); toast(`Deleted ${res.deleted.sales} orders. Backup saved: ${res.backup}`, 'ok');
      });
    }
    if (k === 'restore') {
      const f = $('#r_file', el).files[0]; if (!f) return toast('Choose a backup file first', 'err');
      const b = modal(`<h3 style="color:var(--bad)">Restore from “${esc(f.name)}” (${(f.size / 1048576).toFixed(1)} MB)?</h3><p>All current data (orders, items, customers, users, settings) will be replaced by what is in this file. A backup of the current data is saved first.</p>
        <label>Your password</label><input id="rs_pw" type="password" autocomplete="current-password"><label>Type RESTORE to confirm</label><input id="rs_cf" autocomplete="off">
        <div class="mfoot"><button class="sec" data-r="0">Cancel</button><button class="bad" data-r="1">Restore now</button></div>`);
      b.onclick = safe(async ev => {
        const r = ev.target.closest('[data-r]'); if (!r) return; if (r.dataset.r === '0') return closeModal();
        const res = await fetch('/api/admin/restore', { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/octet-stream', 'x-password': $('#rs_pw', b).value, 'x-confirm': $('#rs_cf', b).value.trim() }, body: f });
        const j = await res.json().catch(() => ({})); if (!res.ok) throw new Error(j.error || 'Restore failed');
        closeModal(); await waitRestart(`Restored: ${j.items} items, ${j.sales} orders`);
      });
    }
    if (k === 'savedir') { await api('/settings', 'PUT', { backup_copy_dir: $('#b_dir', el).value.trim() }); toast('Saved', 'ok'); draw(); }
    if (k === 'copynow') { await api('/settings', 'PUT', { backup_copy_dir: $('#b_dir', el).value.trim() }); const r = await api('/backup/copy-now', 'POST'); toast('Backup copied', 'ok'); draw(); }
    if (k === 'usave') { await saveCfg(); toast('Saved', 'ok'); draw(); }
    if (k === 'ucheck') { await saveCfg(); const r = await api('/update/check', 'POST'); toast(r.available ? `Version ${r.latest} is available` : 'You have the latest version', 'ok'); draw(); }
    if (k === 'uapply') { if (!await confirmBox('Update the POS now? It will restart for about 10 seconds. Your data is kept and backed up first.', 'Update now')) return; const r = await api('/update/apply', 'POST', {}); await waitRestart(`Updated to ${r.to}`); }
    if (k === 'urollback') { if (!await confirmBox('Go back to the previous version of the program? Your data is kept.', 'Go back')) return; await api('/update/rollback', 'POST'); await waitRestart('Going back to the previous version'); }
    if (k === 'utokdel') { await api('/update/config', 'POST', { token: '' }); toast('Token removed', 'ok'); draw(); }
  });
  await draw();
});

/* ====================== shell / login ====================== */
function showLogin(msg) {
  clearTimers(); ME = null;
  $('#root').innerHTML = `<div class="login card"><img class="lgo big" src="/logo" alt="Cafe Yadgaar"><h2>Cafe Yadgaar POS</h2><p class="mut">${esc(msg || 'Please log in')}</p>
   <form id="lf"><label>Username</label><input id="lu" autocomplete="username" autofocus><label>Password</label><input id="lp" type="password" autocomplete="current-password"><br><br><button style="width:100%">Log in</button></form></div>`;
  $('#lf').onsubmit = safe(async e => {
    e.preventDefault();
    const r = await api('/login', 'POST', { username: $('#lu').value, password: $('#lp').value });
    TOKEN = r.token; localStorage.setItem('pos_token', TOKEN); ME = r.user; await start();
  });
}
const MANAGER_ONLY = ['categories', 'subcategories', 'modifiers', 'item-notes', 'brands', 'units', 'suppliers', 'promotions', 'unavailable', 'areas', 'customer-categories', 'waiters', 'tables', 'riders'];
/* ---- left menu: drag & drop (or ▲▼ in arrange mode) to reorder sections and links; saved on this device ---- */
let NAV_EDIT = false;
const openKey = () => 'pos_navopen_' + (ME ? ME.id || ME.username : '');
const navOpen = () => { try { return new Set(JSON.parse(localStorage.getItem(openKey())) || []); } catch { return new Set(); } };
const navOpenSave = s => { try { localStorage.setItem(openKey(), JSON.stringify([...s])); } catch { } };
const curKey = () => (location.hash.replace(/^#\//, '') || 'dashboard').split('?')[0];
function navSync() {            // opening a page always opens its own section
  const k = curKey(), g = NAV.find(([, items]) => items.some(i => i[0] === k)); const o = navOpen();
  if (g && g[0] && !o.has(g[0])) { o.add(g[0]); navOpenSave(o); }
  renderNav();
}
const navKey = () => 'pos_nav_' + (ME ? ME.id || ME.username : '');
const navSaved = () => { try { return JSON.parse(localStorage.getItem(navKey())) || null; } catch { return null; } };
const navSave = o => { try { o ? localStorage.setItem(navKey(), JSON.stringify(o)) : localStorage.removeItem(navKey()); } catch { } };
function navModel() {                                   // visible groups in the saved order
  const sv = navSaved() || { groups: [], items: {} };
  const groups = NAV.map(([g, items]) => ({ g, items: items.filter(([k]) => pageOK(k)) })).filter(x => x.items.length);
  const rank = (arr, key, i) => { const p = arr.indexOf(key); return p < 0 ? 1e6 + i : p; };
  const top = groups.filter(x => !x.g), rest = groups.filter(x => x.g);
  rest.sort((a, b) => rank(sv.groups, a.g, rest.indexOf(a)) - rank(sv.groups, b.g, rest.indexOf(b)));
  for (const x of rest) { const o = sv.items[x.g] || []; x.items = x.items.map((it, i) => [it, i]).sort((a, b) => rank(o, a[0][0], a[1]) - rank(o, b[0][0], b[1])).map(z => z[0]); }
  return [...top, ...rest];
}
function renderNav() {
  const model = navModel(), box = $('#navbox'); if (!box) return;
  const open = navOpen();
  box.innerHTML = model.map(x => { const isOpen = !x.g || NAV_EDIT || open.has(x.g); return `<div class="navg ${NAV_EDIT ? 'edit' : ''} ${isOpen ? 'open' : 'shut'}" data-g="${esc(x.g)}">${x.g ? `<div class="grp" ${x.g ? 'draggable="true"' : ''} data-grp="${esc(x.g)}"><span>${isOpen ? '▾' : '▸'} ${x.g}</span>${NAV_EDIT ? '<b class="mv"><i data-mg="-1">▲</i><i data-mg="1">▼</i></b>' : `<b class="grip">${x.items.length}</b>`}</div>` : ''}
    ${!isOpen ? '' : x.items.map(([k, ic, t]) => `<a href="#/${k}" data-k="${k}" ${x.g ? 'draggable="true"' : ''}><span>${ic}</span>${t}${NAV_EDIT && x.g ? '<b class="mv"><i data-mi="-1">▲</i><i data-mi="1">▼</i></b>' : ''}</a>`).join('')}</div>`; }).join('');
  $('#navreset').style.display = navSaved() ? '' : 'none'; $('#navedit').textContent = NAV_EDIT ? '✔ Done' : '✎ Arrange menu';
  const cur = curKey(); $$('#side a').forEach(a => a.classList.toggle('on', a.dataset.k === cur));
}
function navCommit(model) {
  navSave({ groups: model.filter(x => x.g).map(x => x.g), items: Object.fromEntries(model.filter(x => x.g).map(x => [x.g, x.items.map(i => i[0])])) }); renderNav();
}
function navWire() {
  const side = $('#side'); let drag = null;
  side.addEventListener('dragstart', e => {
    const g = e.target.closest('[data-grp]'), a = e.target.closest('a[data-k]');
    drag = g ? { t: 'g', v: g.dataset.grp } : a ? { t: 'i', v: a.dataset.k, g: a.closest('.navg').dataset.g } : null;
    if (drag) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag.v); (g || a).classList.add('dragging'); }
  });
  side.addEventListener('dragend', () => { drag = null; $$('#side .dragging,#side .over').forEach(x => x.classList.remove('dragging', 'over')); });
  side.addEventListener('dragover', e => {
    if (!drag) return; const tg = e.target.closest(drag.t === 'g' ? '.navg[data-g]' : 'a[data-k]');
    if (!tg || (drag.t === 'i' && tg.closest('.navg').dataset.g !== drag.g) || (drag.t === 'g' && !tg.dataset.g)) return;
    e.preventDefault(); $$('#side .over').forEach(x => x.classList.remove('over')); tg.classList.add('over');
  });
  side.addEventListener('drop', e => {
    if (!drag) return; e.preventDefault();
    const model = navModel();
    if (drag.t === 'g') {
      const tg = e.target.closest('.navg[data-g]'); if (!tg || !tg.dataset.g || tg.dataset.g === drag.v) return;
      const from = model.findIndex(x => x.g === drag.v), to = model.findIndex(x => x.g === tg.dataset.g), [m] = model.splice(from, 1); model.splice(to, 0, m);
    } else {
      const tg = e.target.closest('a[data-k]'); if (!tg || tg.dataset.k === drag.v) return;
      const grp = model.find(x => x.g === drag.g), from = grp.items.findIndex(i => i[0] === drag.v), to = grp.items.findIndex(i => i[0] === tg.dataset.k), [m] = grp.items.splice(from, 1); grp.items.splice(to, 0, m);
    }
    navCommit(model);
  });
  side.addEventListener('click', e => {
    if (e.target.id === 'navedit') { NAV_EDIT = !NAV_EDIT; return renderNav(); }
    if (e.target.id === 'navreset') { navSave(null); return renderNav(); }
    const gh = e.target.closest('.grp[data-grp]');
    if (gh && !NAV_EDIT && !e.target.closest('.mv')) { const o = navOpen(), g = gh.dataset.grp; o.has(g) ? o.delete(g) : o.add(g); navOpenSave(o); return renderNav(); }
    const mg = e.target.closest('[data-mg]'), mi = e.target.closest('[data-mi]');
    if (mg || mi) {
      e.preventDefault(); e.stopPropagation(); const model = navModel();
      if (mg) { const g = mg.closest('.navg').dataset.g, i = model.findIndex(x => x.g === g), j = i + +mg.dataset.mg; if (j >= 1 && j < model.length) { [model[i], model[j]] = [model[j], model[i]]; navCommit(model); } }
      else { const a = mi.closest('a'), grp = model.find(x => x.g === a.closest('.navg').dataset.g), i = grp.items.findIndex(z => z[0] === a.dataset.k), j = i + +mi.dataset.mi; if (j >= 0 && j < grp.items.length) { [grp.items[i], grp.items[j]] = [grp.items[j], grp.items[i]]; navCommit(model); } }
    }
  }, true);
}
async function start() {
  MANAGER_ONLY.forEach(k => { if (ROUTES[k]) ROUTES[k].role = 'manager'; });
  await loadLookups();
  $('#root').innerHTML = `<div class="shell"><nav class="side" id="side"><div class="brand"><img class="lgo" src="/logo?v=${esc(L.settings.logo_ver)}" alt=""> <span id="shopname">${esc(L.settings.shop_name)}</span></div><div id="navbox"></div><div class="navtools"><button class="link" id="navedit">✎ Arrange menu</button><button class="link" id="navreset" style="display:none">Reset order</button></div></nav>
   <div class="main"><div class="bar"><button class="menu" id="mb">☰</button><h1 id="title"></h1><span class="mut">${esc(ME.name)} · ${ME.role}</span><button class="sec sm" id="lo">Log out</button></div><div class="page" id="page"></div></div></div>`;
  navSync(); navWire();
  $('#mb').onclick = () => $('#side').classList.toggle('open');
  $('#side').addEventListener('click', e => { if (e.target.closest('a') && !NAV_EDIT) $('#side').classList.remove('open'); });
  $('#lo').onclick = async () => { try { await api('/logout', 'POST'); } catch (e) { } TOKEN = ''; localStorage.removeItem('pos_token'); showLogin(); };
  if (!location.hash || location.hash === '#/') location.hash = '#/dashboard';
  await go();
}
async function go() {
  if (!ME) return;
  clearTimers(); closeModal();
  let k = (location.hash.replace(/^#\//, '') || 'dashboard').split('?')[0];
  if (!ROUTES[k] || !pageOK(k)) k = 'dashboard';
  CUR = k;
  navSync();
  $('#title').textContent = ROUTES[k].title; document.title = ROUTES[k].title + ' · ' + L.settings.shop_name;
  const page = $('#page'); page.innerHTML = '<p class="mut">Loading…</p>';
  try { await ROUTES[k].render(page); } catch (e) { if (e.message !== 'Session expired') page.innerHTML = `<div class="card"><b>Something went wrong:</b> ${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', go);
window.addEventListener('load', async () => {
  if (!TOKEN) return showLogin();
  try { ME = (await api('/me')).user; await start(); } catch (e) { if (!ME) showLogin(); }
});
