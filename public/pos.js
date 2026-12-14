'use strict';
/* ====================== documents (receipt / KOT) ====================== */
const UR = { total: 'کل رقم', subtotal: 'سب ٹوٹل', promo: 'پروموشن', discount: 'رعایت', service: 'سروس چارج', delivery: 'ڈلیوری', paid: 'ادا شدہ', change: 'باقی رقم', order: 'آرڈر', cashier: 'کیشئر', table: 'ٹیبل', waiter: 'ویٹر', rider: 'رائیڈر', customer: 'گاہک', credit: 'ادھار', unpaid: 'ادائیگی باقی ہے', kitchen: 'کچن آرڈر', note: 'نوٹ', void: 'منسوخ', later: 'رقم بعد میں ادا کی جائے گی', dine: 'ڈائن اِن', take: 'ٹیک اوے', deliv: 'ڈیلیوری' };
const rlang = () => (L.settings && L.settings.receipt_lang) || 'en';
/* bilingual label: English, Urdu, or both depending on the receipt language setting */
const lb = (en, key) => { const m = rlang(), ur = UR[key] || ''; return m === 'ur' && ur ? `<span class="ur">${ur}</span>` : m === 'both' && ur ? `${esc(en)} <span class="ur">${ur}</span>` : esc(en); };
const lineName = i => { const m = rlang(), nm = esc(i.name) + (i.size ? ' (' + esc(i.size) + ')' : ''); if (!i.name_ur || m === 'en') return nm; const u = `<span class="ur">${esc(i.name_ur)}</span>` + (i.size ? ' (' + esc(i.size) + ')' : ''); return m === 'ur' ? u : nm + '<br>' + u; };
const typeLbl = t => lb(TYPE[t], t);
function receiptHTML(s) {
  const S = L.settings, cur = S.currency, m = rlang();
  const who = [s.table_name && [lb('Table', 'table'), esc(s.table_name)].join(' '), s.waiter_name && [lb('Waiter', 'waiter'), esc(s.waiter_name)].join(': '), s.rider_name && [lb('Rider', 'rider'), esc(s.rider_name)].join(': ')].filter(Boolean).join(' · ');
  const shop = m === 'ur' && S.shop_name_ur ? `<span class="ur">${esc(S.shop_name_ur)}</span>` : esc(S.shop_name) + (m === 'both' && S.shop_name_ur ? `<br><span class="ur">${esc(S.shop_name_ur)}</span>` : '');
  const foot = m === 'ur' && S.footer_ur ? `<span class="ur">${esc(S.footer_ur)}</span>` : esc(S.footer) + (m === 'both' && S.footer_ur ? `<br><span class="ur">${esc(S.footer_ur)}</span>` : '');
  return `<div class="rc">${S.receipt_logo === '1' ? `<div class="c"><img src="/logo?v=${esc(S.logo_ver)}" style="width:24mm;height:auto;border-radius:50%;filter:grayscale(1) contrast(1.3)" alt=""></div>` : ''}<div class="c big">${shop}</div><div class="c">${esc(S.address)}${S.phone ? '<br>' + esc(S.phone) : ''}</div><hr>
  <div class="l"><span><b>${lb('Order', 'order')} #${pad4(s.no)}</b></span><span>${typeLbl(s.type)}</span></div>
  <div>${dt(s.ts)}</div><div>${lb('Cashier', 'cashier')}: ${esc(s.user_name)}</div>${who ? `<div>${who}</div>` : ''}
  ${s.customer_name ? `<div>${lb('Customer', 'customer')}: ${esc(s.customer_name)} ${esc(s.customer_phone || '')}</div>` : ''}${s.type === 'deliv' && s.customer_address ? `<div>${esc(s.customer_address)}</div>` : ''}
  ${s.note ? `<div>${lb('Note', 'note')}: ${esc(s.note)}</div>` : ''}${s.status === 'void' ? `<div class="c big">*** ${lb('VOID', 'void')} ***</div>` : ''}<hr>
  ${s.items.map(i => `<div>${lineName(i)}</div>${i.modifiers ? `<div>&nbsp;+ ${esc(i.modifiers)}</div>` : ''}${i.note ? `<div>&nbsp;* ${esc(i.note)}</div>` : ''}
   <div class="l"><span>&nbsp;&nbsp;${i.qty} x ${Math.round((i.line_total / i.qty) * 100) / 100}</span><span>${i.line_total}</span></div>`).join('')}<hr>
  <div class="l"><span>${lb('Subtotal', 'subtotal')}</span><span>${Math.round((s.subtotal + s.line_promo) * 100) / 100}</span></div>
  ${s.line_promo ? `<div class="l"><span>${lb('Promotions', 'promo')}</span><span>-${s.line_promo}</span></div>` : ''}
  ${s.discount ? `<div class="l"><span>${lb('Discount', 'discount')}</span><span>-${s.discount}</span></div>` : ''}
  ${s.service ? `<div class="l"><span>${lb('Service charge', 'service')}</span><span>${s.service}</span></div>` : ''}
  ${s.tax ? `<div class="l"><span>${esc(S.tax_label)} (${esc(S.tax_rate)}%)</span><span>${s.tax}</span></div>` : ''}
  ${s.delivery ? `<div class="l"><span>${lb('Delivery', 'delivery')}</span><span>${s.delivery}</span></div>` : ''}
  <div class="l big"><span>${lb('TOTAL', 'total')}</span><span>${esc(cur)} ${s.total}</span></div>
  ${s.status === 'paid' && s.method === 'Udhaar' ? `<div class="c big">${lb('ON CREDIT (UDHAAR)', 'credit')}</div><div class="c">** ${lb('NOT PAID', 'unpaid')} **</div><div class="c">${esc(s.customer_name || '')}</div><div class="c">${lb('Amount to be paid later', 'later')}</div>` : s.status === 'paid' ? `<div class="l"><span>${lb('Paid', 'paid')} (${s.method})</span><span>${s.paid}</span></div>${s.change ? `<div class="l"><span>${lb('Change', 'change')}</span><span>${s.change}</span></div>` : ''}` : `<div class="c">** ${lb('NOT PAID', 'unpaid')} **</div>`}<hr>
  <div class="c">${foot}</div></div>`;
}
function kotHTML(s) {
  const who = [s.table_name && lb('TABLE', 'table') + ' ' + esc(s.table_name), s.waiter_name && lb('Waiter', 'waiter') + ': ' + esc(s.waiter_name)].filter(Boolean).join(' · ');
  return `<div class="rc"><div class="c big">${lb('KITCHEN ORDER', 'kitchen')}</div><hr><div class="l big"><span>#${pad4(s.no)}</span><span>${typeLbl(s.type)}</span></div>
  <div>${dt(Date.now())}</div>${who ? `<div>${who}</div>` : ''}${s.note ? `<div>${lb('Note', 'note')}: ${esc(s.note)}</div>` : ''}<hr>
  ${s.items.filter(i => i.kitchen_status !== 'served').map(i => `<div class="big">${i.qty} x ${lineName(i)}</div>${i.modifiers ? `<div>&nbsp;&nbsp;+ ${esc(i.modifiers)}</div>` : ''}${i.note ? `<div>&nbsp;&nbsp;* ${esc(i.note)}</div>` : ''}`).join('')}<hr></div>`;
}
/* ---- printing: normal print dialog, or direct thermal printing + cash drawer ---- */
const rawMode = () => L.settings.print_mode === 'raw';
const hasPrinter = () => L.settings.printer_type === 'network' ? !!L.settings.printer_ip : !!L.settings.printer_name;
const drawerWanted = s => L.settings.drawer_open === 'always' || (L.settings.drawer_open === 'cash' && s.method === 'Cash');
async function printDoc(sale, kind, html, withDrawer) {
  try {
    if (rawMode()) { await api('/print/sale', 'POST', { sale_id: sale.id, kind, drawer: !!withDrawer }); toast('Sent to printer', 'ok'); return; }
    printHTML(html);
    if (withDrawer && hasPrinter()) await api('/print/drawer', 'POST');
  } catch (e) { toast(e.message + (rawMode() ? ' (you can switch to the normal print dialog in Settings)' : ''), 'err'); }
}
function showDoc(sale, kind = 'receipt', heading = '') {
  const html = kind === 'kot' ? kotHTML(sale) : receiptHTML(sale);
  const b = modal(`${heading ? `<h3>${esc(heading)}</h3>` : ''}<div class="preview">${html}</div>
   <div class="mfoot"><button class="sec" data-a="x">Close</button><button class="sec" data-a="sw">${kind === 'kot' ? 'Show receipt' : 'Show kitchen ticket'}</button><button data-a="p">🖨 Print</button></div>`);
  b.onclick = e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'x') closeModal();
    if (a.dataset.a === 'p') printDoc(sale, kind, html, kind === 'receipt' && sale.status === 'paid' && drawerWanted(sale));
    if (a.dataset.a === 'sw') showDoc(sale, kind === 'kot' ? 'receipt' : 'kot', heading);
  };
}

/* ====================== SELL (till) ====================== */
const newP = () => ({ type: 'dine', table_id: '', waiter_id: '', rider_id: '', customer: null, note: '', dtype: 'amt', dval: '', delivery: 0, saleId: null, saleNo: null, cart: [], cat: 'all', sub: 'all', q: '', pv: null, busy: {} });
let P = newP(), pvSeq = 0;
const ZERO = { subtotal: 0, line_promo: 0, discount: 0, service: 0, tax: 0, delivery: 0, total: 0 };
const saleBody = () => ({
  type: P.type, table_id: P.type === 'dine' ? (P.table_id || null) : null, waiter_id: P.waiter_id || null, rider_id: P.type === 'deliv' ? (P.rider_id || null) : null,
  customer_id: P.customer ? P.customer.id : null, note: P.note, discount_type: P.dtype, discount_value: +P.dval || 0, delivery_charge: +P.delivery || 0,
  items: P.cart.map(l => ({ item_id: l.item_id, size: l.size, qty: l.qty, modifier_ids: l.modifier_ids, note: l.note, kitchen_status: l.kitchen_status }))
});

route('sell', 'Sell', 'cashier', async el => {
  try { const open = await api('/sales?status=open&limit=200'); P.busy = Object.fromEntries(open.filter(o => o.table_id && o.id !== P.saleId).map(o => [o.table_id, o.no])); } catch (e) { }
  drawPos(el);
  await pvRefresh();
});

function drawPos(el) {
  el.innerHTML = `<div class="pos"><div class="card"><input id="ps" placeholder="Search item or scan barcode (Enter)…" value="${esc(P.q)}" autocomplete="off">
    <div class="chips" id="pcats"></div><div class="chips sub" id="psubs"></div><div class="tiles" id="ptiles"></div></div>
    <div class="card cart"><h3 id="ctitle"></h3><div id="cfields"></div><div class="cartlist" id="clines"></div><div id="ctot"></div>
    <div class="row" style="margin-top:10px"><div class="auto"><button class="sec" data-a="clear">Clear</button></div><div><button class="sec" data-a="save" style="width:100%">🍳 Save order</button></div><div><button class="ok" data-a="pay" style="width:100%">💵 Pay</button></div></div></div></div>`;
  renderCats(); renderTiles(); renderCartFields(); renderCartBody();
  const ps = $('#ps', el);
  ps.oninput = () => { P.q = ps.value; renderTiles(); };
  ps.onkeydown = e => {
    if (e.key !== 'Enter') return;
    const q = P.q.trim().toLowerCase(); if (!q) return;
    const hit = L.items.find(i => i.barcode && i.barcode.toLowerCase() === q) || (visibleItems().length === 1 ? visibleItems()[0] : null);
    if (hit) { tapItem(hit.id); P.q = ''; ps.value = ''; renderTiles(); } else toast('No single match', 'err');
  };
  /* drag & drop: drop an item on the order to add it; managers can also drag tiles and category buttons to re-arrange them */
  let drag = null; const marks = () => $$('.dropbefore,.dropafter,.dropcart,.dragging', el).forEach(x => x.classList.remove('dropbefore', 'dropafter', 'dropcart', 'dragging'));
  const side = (e, n) => { const b = n.getBoundingClientRect(); return e.clientX >= b.left + b.width / 2; };
  el.ondragstart = e => {
    const t = e.target.closest('.tile'), c = e.target.closest('#pcats [data-a=cat]');
    if (t) drag = { t: 'item', id: +t.dataset.id, n: t }; else if (c && c.dataset.v !== 'all') drag = { t: 'cat', id: +c.dataset.v, n: c }; else return;
    e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', 'x'); drag.n.classList.add('dragging');
  };
  el.ondragend = () => { drag = null; marks(); };
  el.ondragover = e => {
    if (!drag) return; const cart = e.target.closest('.cart'), t = e.target.closest('.tile'), c = e.target.closest('#pcats [data-a=cat]');
    if (drag.t === 'item' && cart) { e.preventDefault(); marks(); cart.classList.add('dropcart'); }
    else if (can('manager') && drag.t === 'item' && t && +t.dataset.id !== drag.id) { e.preventDefault(); marks(); t.classList.add(side(e, t) ? 'dropafter' : 'dropbefore'); }
    else if (can('manager') && drag.t === 'cat' && c && c.dataset.v !== 'all' && +c.dataset.v !== drag.id) { e.preventDefault(); marks(); c.classList.add(side(e, c) ? 'dropafter' : 'dropbefore'); }
  };
  el.ondrop = safe(async e => {
    if (!drag) return; e.preventDefault(); const d = drag; drag = null;
    const cart = e.target.closest('.cart'), t = e.target.closest('.tile'), c = e.target.closest('#pcats [data-a=cat]'), after = t ? side(e, t) : c ? side(e, c) : false; marks();
    if (d.t === 'item' && cart) return tapItem(d.id);
    if (d.t === 'item' && t && can('manager')) {
      const ids = L.items.map(i => i.id).filter(x => x !== d.id); ids.splice(ids.indexOf(+t.dataset.id) + (after ? 1 : 0), 0, d.id);
      await api('/items/reorder', 'POST', { ids }); await loadLookups(); renderTiles(); toast('Item order saved', 'ok');
    }
    if (d.t === 'cat' && c && can('manager')) {
      const ids = L.categories.map(x => x.id).filter(x => x !== d.id); ids.splice(ids.indexOf(+c.dataset.v) + (after ? 1 : 0), 0, d.id);
      await api('/categories/reorder', 'POST', { ids }); await loadLookups(); renderCats(); toast('Category order saved', 'ok');
    }
  });
  el.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    const d = a.dataset, i = +d.i;
    switch (d.a) {
      case 'cat': P.cat = d.v === 'all' ? 'all' : +d.v; P.sub = 'all'; renderCats(); renderTiles(); break;
      case 'sub': P.sub = d.v === 'all' ? 'all' : +d.v; renderCats(); renderTiles(); break;
      case 'item': tapItem(+d.id); break;
      case 'inc': P.cart[i].qty++; pvRefresh(); break;
      case 'dec': if (--P.cart[i].qty <= 0) P.cart.splice(i, 1); pvRefresh(); break;
      case 'rm': P.cart.splice(i, 1); pvRefresh(); break;
      case 'edit': editLine(i); break;
      case 'cust': pickCustomer(); break;
      case 'nocust': P.customer = null; P.delivery = 0; renderCartFields(); pvRefresh(); break;
      case 'clear': if (!P.cart.length || await confirmBox('Clear the current order?', 'Clear')) { P = newP(); location.hash.endsWith('sell') ? go() : (location.hash = '#/sell'); } break;
      case 'save': await saveOrder(); break;
      case 'pay': await payModal(); break;
    }
  });
  el.oninput = e => {
    const id = e.target.id;
    if (id === 'c_dval') { P.dval = e.target.value; pvRefreshSoon(); }
    if (id === 'c_deliv') { P.delivery = e.target.value; pvRefreshSoon(); }
    if (id === 'c_note') P.note = e.target.value;
  };
  el.onchange = e => {
    const id = e.target.id, v = e.target.value;
    if (id === 'c_type') { P.type = v; renderCartFields(); pvRefresh(); }
    if (id === 'c_table') P.table_id = v ? +v : '';
    if (id === 'c_waiter') P.waiter_id = v ? +v : '';
    if (id === 'c_rider') P.rider_id = v ? +v : '';
    if (id === 'c_dtype') { P.dtype = v; pvRefresh(); }
  };
}
let pvTimer; const pvRefreshSoon = () => { clearTimeout(pvTimer); pvTimer = setTimeout(pvRefresh, 250); };
function visibleItems() {
  const q = P.q.trim().toLowerCase();
  return L.items.filter(i => (P.cat === 'all' || i.category_id === P.cat) && (P.sub === 'all' || i.subcategory_id === P.sub) && (!q || i.name.toLowerCase().includes(q) || (i.barcode || '').toLowerCase() === q));
}
function renderCats() {
  $('#pcats').innerHTML = `<button class="${P.cat === 'all' ? 'on' : ''}" data-a="cat" data-v="all">All</button>` + L.categories.filter(c => c.active).map(c => `<button class="${P.cat === c.id ? 'on' : ''}" ${can('manager') ? 'draggable="true"' : ''} data-a="cat" data-v="${c.id}">${esc(c.name)}</button>`).join('');
  const subs = P.cat === 'all' ? [] : L.subcategories.filter(s => s.category_id === P.cat && s.active);
  $('#psubs').innerHTML = subs.length ? `<button class="${P.sub === 'all' ? 'on' : ''}" data-a="sub" data-v="all">All</button>` + subs.map(s => `<button class="${P.sub === s.id ? 'on' : ''}" data-a="sub" data-v="${s.id}">${esc(s.name)}</button>`).join('') : '';
}
function renderTiles() {
  const its = visibleItems();
  $('#ptiles').innerHTML = its.map(i => `<button class="tile ${i.active ? '' : 'off'}" draggable="true" data-a="item" data-id="${i.id}" title="Drag onto the order to add it${can('manager') ? ', or drag to move it' : ''}"><b>${esc(i.name)}</b><span>${i.active ? (i.sizes.length ? 'from ' + fmt(Math.min(...i.sizes.map(s => s.price))) : fmt(i.price)) : 'Unavailable'}</span>${i.track_stock ? `<small class="stk ${i.stock_qty <= 0 ? 'out' : i.stock_qty <= i.reorder_level ? 'low' : ''}">${i.stock_qty <= 0 ? 'Out of stock' : i.stock_qty + ' left'}</small>` : ''}</button>`).join('') || '<p class="mut">No items.</p>';
}
function renderCartFields() {
  const tables = L.tables.filter(t => t.active), waiters = L.waiters.filter(w => w.active), riders = L.riders.filter(r => r.active);
  const c = P.customer;
  $('#ctitle').innerHTML = P.saleId ? `Editing order #${pad4(P.saleNo)}` : 'Current order';
  $('#cfields').innerHTML = `<div class="row"><div><label>Order type</label><select id="c_type">${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${P.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
   ${P.type === 'dine' ? `<div><label>Table</label><select id="c_table"><option value="">—</option>${tables.map(t => `<option value="${t.id}" ${P.table_id === t.id ? 'selected' : ''}>${esc(t.name)}${P.busy[t.id] ? ' (busy #' + P.busy[t.id] + ')' : ''}</option>`).join('')}</select></div>` : ''}
   ${P.type === 'deliv' ? `<div><label>Rider</label><select id="c_rider"><option value="">—</option>${riders.map(r => `<option value="${r.id}" ${P.rider_id === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></div>` : ''}
   <div><label>Waiter</label><select id="c_waiter"><option value="">—</option>${waiters.map(w => `<option value="${w.id}" ${P.waiter_id === w.id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div></div>
   <div class="row" style="margin-top:6px"><div><label>Customer</label>${c ? `<div><b>${esc(c.name)}</b> <small class="mut">${esc(c.phone || '')}</small> <button class="link" data-a="nocust">✕</button></div>` : '<button class="sec sm" data-a="cust">Select / add customer</button>'}</div>
   ${P.type === 'deliv' ? `<div><label>Delivery charge</label><input id="c_deliv" type="number" min="0" value="${esc(P.delivery)}"></div>` : ''}</div>`;
}
function renderCartBody() {
  const lines = P.pv && P.pv.lines.length === P.cart.length ? P.pv.lines : null, t = (P.pv && P.pv.totals) || ZERO;
  $('#clines').innerHTML = P.cart.map((l, i) => {
    const pl = lines ? lines[i] : null;
    return `<div class="line"><div class="nm" data-a="edit" data-i="${i}"><b>${esc(l.name)}</b>${l.size ? ' <span class="pill">' + esc(l.size) + '</span>' : ''}
      <small>${pl && pl.modifiers ? '+ ' + esc(pl.modifiers) : ''}${l.note ? ' · ' + esc(l.note) : ''}${pl && pl.promo_name ? ` · <span class="up">${esc(pl.promo_name)}</span>` : ''}</small></div>
      <div class="qty"><button class="sec" data-a="dec" data-i="${i}">−</button><b>${l.qty}</b><button class="sec" data-a="inc" data-i="${i}">+</button></div>
      <div style="width:74px;text-align:right">${pl ? fmt(pl.line_total) : ''}</div></div>`;
  }).join('') || '<p class="mut c" style="padding:20px 0">Tap an item to add it.</p>';
  $('#ctot').innerHTML = `<div class="row" style="margin-top:6px"><div><label>Discount</label><input id="c_dval" type="text" inputmode="decimal" value="${esc(P.dval)}" placeholder="0" autocomplete="off"></div>
    <div class="auto" style="min-width:90px"><label>&nbsp;</label><select id="c_dtype"><option value="amt" ${P.dtype === 'amt' ? 'selected' : ''}>${esc(L.settings.currency)}</option><option value="pct" ${P.dtype === 'pct' ? 'selected' : ''}>%</option></select></div></div>
    <label>Order note</label><input id="c_note" value="${esc(P.note)}" placeholder="e.g. birthday, no onion">
    <div style="margin-top:10px"><div class="tot"><span>Subtotal</span><span>${fmt(t.subtotal + t.line_promo)}</span></div>
    ${t.line_promo ? `<div class="tot up"><span>Promotions</span><span>− ${fmt(t.line_promo)}</span></div>` : ''}
    ${t.discount ? `<div class="tot"><span>Discount</span><span>− ${fmt(t.discount)}</span></div>` : ''}
    ${t.service ? `<div class="tot"><span>Service charge</span><span>${fmt(t.service)}</span></div>` : ''}
    ${t.tax ? `<div class="tot"><span>${esc(L.settings.tax_label)} (${esc(L.settings.tax_rate)}%)</span><span>${fmt(t.tax)}</span></div>` : ''}
    ${t.delivery ? `<div class="tot"><span>Delivery</span><span>${fmt(t.delivery)}</span></div>` : ''}
    <div class="tot g"><span>Total</span><span>${fmt(t.total)}</span></div></div>`;
  // keep focus when the totals block is redrawn while typing the discount
  const f = P._focus; if (f) { const n = $('#' + f.id); if (n) { n.focus(); try { n.setSelectionRange(f.pos, f.pos); } catch (e) { } } P._focus = null; }
}
async function pvRefresh() {
  const my = ++pvSeq;
  const ae = document.activeElement;
  if (ae && ['c_dval', 'c_note'].includes(ae.id)) P._focus = { id: ae.id, pos: ae.selectionStart ?? ae.value.length };
  if (!P.cart.length) { P.pv = { lines: [], totals: ZERO }; return renderCartBody(); }
  try {
    const r = await api('/sales/preview', 'POST', saleBody());
    if (my === pvSeq) { P.pv = r; renderCartBody(); }
  } catch (e) { if (my === pvSeq && e.message !== 'Session expired') { toast(e.message, 'err'); P.pv = { lines: [], totals: ZERO }; renderCartBody(); } }
}
function tapItem(id) {
  const it = L.itemsById[id]; if (!it) return;
  if (!it.active) return toast(it.name + ' is unavailable', 'err');
  if (it.sizes.length || it.modifier_ids.some(m => L.byId.modifiers[m] && L.byId.modifiers[m].active)) return itemOptions(it, null);
  addLine({ item_id: it.id, name: it.name, qty: 1, size: null, modifier_ids: [], note: '', kitchen_status: null });
}
function addLine(l) {
  const key = x => [x.item_id, x.size, [...x.modifier_ids].sort().join(','), x.note, x.kitchen_status || 'new'].join('|');
  const same = P.cart.find(x => key(x) === key(l) && !x.fixed);
  if (same) same.qty += l.qty; else P.cart.push(l);
  pvRefresh();
}
function editLine(i) { const l = P.cart[i], it = L.itemsById[l.item_id]; if (!it) return toast('This item no longer exists', 'err'); itemOptions(it, i); }
function itemOptions(it, idx) {
  const ex = idx !== null ? P.cart[idx] : null;
  let size = ex ? ex.size : (it.sizes[0] ? it.sizes[0].name : null), qty = ex ? ex.qty : 1;
  const mods = it.modifier_ids.map(id => L.byId.modifiers[id]).filter(m => m && m.active);
  const b = modal(`<h3>${esc(it.name)}</h3>
   ${it.sizes.length ? `<label>Size</label>${it.sizes.map(s => `<label class="opt"><input type="radio" name="sz" value="${esc(s.name)}" ${s.name === size ? 'checked' : ''}><span>${esc(s.name)}</span><span>${fmt(s.price)}</span></label>`).join('')}` : ''}
   ${mods.length ? `<label>Add-ons</label>${mods.map(m => `<label class="opt"><input type="checkbox" data-m="${m.id}" ${ex && ex.modifier_ids.includes(m.id) ? 'checked' : ''}><span>${esc(m.name)}</span><span>+${fmt(m.price)}</span></label>`).join('')}` : ''}
   <label>Note for kitchen</label><input id="o_note" value="${esc(ex ? ex.note : '')}" placeholder="Type a note…">
   <div class="quick">${L['item-notes'].map(n => `<button class="sec sm" data-n="${esc(n.text)}">${esc(n.text)}</button>`).join('')}</div>
   <label>Quantity</label><div class="qty"><button class="sec" data-q="-1">−</button><b id="o_q" style="min-width:30px;text-align:center">${qty}</b><button class="sec" data-q="1">+</button></div>
   <div class="mfoot">${ex ? '<button class="bad" data-a="rm" style="margin-right:auto">Remove</button>' : ''}<button class="sec" data-a="x">Cancel</button><button data-a="ok">${ex ? 'Update' : 'Add to order'}</button></div>`);
  b.onclick = e => {
    const t = e.target;
    if (t.dataset.q) { qty = Math.max(1, qty + +t.dataset.q); $('#o_q', b).textContent = qty; }
    if (t.dataset.n) { const n = $('#o_note', b); n.value = n.value ? n.value + ', ' + t.dataset.n : t.dataset.n; }
    const a = t.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'x') closeModal();
    if (a.dataset.a === 'rm') { P.cart.splice(idx, 1); closeModal(); pvRefresh(); }
    if (a.dataset.a === 'ok') {
      const r = $('input[name=sz]:checked', b);
      const line = { item_id: it.id, name: it.name, qty, size: r ? r.value : null, modifier_ids: $$('[data-m]:checked', b).map(c => +c.dataset.m), note: $('#o_note', b).value.trim(), kitchen_status: ex ? ex.kitchen_status : null };
      closeModal();
      if (ex) { P.cart[idx] = line; pvRefresh(); } else addLine(line);
    }
  };
}
async function pickCustomer() {
  const b = modal(`<h3>Customer</h3><input id="cq" placeholder="Search by name or phone…" autofocus><div id="cl" style="margin:10px 0;max-height:40vh;overflow:auto"></div><div class="mfoot"><button class="sec" data-a="x">Close</button><button data-a="new">+ New customer</button></div>`);
  const load = safe(async () => {
    const rows = await api('/customers?q=' + encodeURIComponent($('#cq', b).value));
    $('#cl', b).innerHTML = rows.slice(0, 30).map(c => `<div class="opt" style="cursor:pointer" data-id="${c.id}"><span><b>${esc(c.name)}</b><br><small class="mut">${esc(c.phone || '')} ${esc(c.area_name || '')}</small></span><span>${c.discount_pct ? c.discount_pct + '% off' : ''}</span></div>`).join('') || '<p class="mut">No match.</p>';
    b._rows = rows;
  });
  let t; $('#cq', b).oninput = () => { clearTimeout(t); t = setTimeout(load, 200); }; load();
  const choose = c => { P.customer = c; if (P.type === 'deliv') P.delivery = c.delivery_charge || 0; closeModal(); renderCartFields(); pvRefresh(); };
  b.onclick = e => {
    const row = e.target.closest('[data-id]'); if (row) return choose((b._rows || []).find(c => c.id === +row.dataset.id));
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'x') closeModal();
    if (a.dataset.a === 'new') formModal('New customer', customerFields(), {}, async v => { const c = await api('/customers', 'POST', v); const full = (await api('/customers?q=' + encodeURIComponent(c.phone || c.name))).find(x => x.id === c.id) || c; choose(full); });
  };
}
async function saveOrder() {
  if (!P.cart.length) return toast('Add items first', 'err');
  if (P.type === 'dine' && !P.table_id && !await confirmBox('No table selected. Save anyway?', 'Save')) return;
  const sale = P.saleId ? await api('/sales/' + P.saleId, 'PUT', saleBody()) : await api('/sales', 'POST', saleBody());
  P = newP(); go(); toast('Order #' + pad4(sale.no) + ' saved', 'ok');
  showDoc(sale, 'kot', `Order #${pad4(sale.no)} sent to kitchen`);
  if (L.settings.print_kot === '1') printDoc(sale, 'kot', kotHTML(sale), false);
}
async function payModal() {
  if (!P.cart.length) return toast('Add items first', 'err');
  await pvRefresh();
  const total = P.pv.totals.total; let method = 'Cash', busy = false;
  const b = modal(`<h3>Payment</h3><div class="tot g" style="border:0;margin:0"><span>Total</span><span>${fmt(total)}</span></div>
   <div class="paym four">${['Cash', 'Card', 'Online', 'Udhaar'].map(m => `<button data-m="${m}" class="${m === method ? 'on' : ''}">${m}</button>`).join('')}</div>
   <div id="cashbox"><label>Amount received</label><input id="amt" type="number" min="0" value="${total}">
   <div class="quick" id="qk"></div><div class="tot g" style="margin-top:10px"><span>Change</span><span id="chg">${fmt(0)}</span></div></div>
   <div id="udbox" style="display:none"></div>
   <div class="mfoot"><button class="sec" data-a="x">Cancel</button><button class="ok" data-a="ok">Complete order</button></div>`);
  const amt = $('#amt', b), upd = () => { $('#chg', b).textContent = fmt(Math.max(0, (+amt.value || 0) - total)); };
  const quicks = [...new Set([total, Math.ceil(total / 100) * 100, Math.ceil(total / 500) * 500, Math.ceil(total / 1000) * 1000, Math.ceil(total / 5000) * 5000])].filter(v => v >= total).slice(0, 5);
  $('#qk', b).innerHTML = quicks.map(v => `<button class="sec sm" data-v="${v}">${v === total ? 'Exact' : v}</button>`).join('');
  amt.oninput = upd; amt.focus(); amt.select();
  let udOk = true, target = P.customer || !P.waiter_id ? 'customer' : 'waiter', wid = P.waiter_id || '';
  const udInfo = async () => {
    const box = $('#udbox', b); box.style.display = method === 'Udhaar' ? '' : 'none'; udOk = true;
    if (method !== 'Udhaar') return;
    const waiters = L.waiters.filter(w => w.active);
    const head = `<div class="paym" style="grid-template-columns:repeat(2,1fr);margin-bottom:8px"><button data-t="customer" class="${target === 'customer' ? 'on' : ''}">👤 Customer</button><button data-t="waiter" class="${target === 'waiter' ? 'on' : ''}">🧑‍🍳 Waiter (tea / staff)</button></div>`;
    if (target === 'waiter') {
      if (!waiters.length) { udOk = false; box.innerHTML = head + '<div class="infobox down">No waiters yet. Add them under Catalog → Waiters.</div>'; return; }
      const info = wid ? await api('/udhaar/waiter-account/' + wid) : { balance: 0 };
      box.innerHTML = head + `<label>Charge to waiter</label><select id="wsel"><option value="">Choose waiter…</option>${waiters.map(w => `<option value="${w.id}" ${+wid === w.id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>
       ${wid ? `<div class="infobox" style="margin-top:8px">This bill goes on <b>${esc(L.waiters.find(w => w.id === +wid).name)}</b>'s credit account. It is <b>not paid</b> yet.<br>Current balance: ${fmt(info.balance)} · This bill: ${fmt(total)}<br><b>New balance: ${fmt(info.balance + total)}</b><br><small class="mut">The waiter pays later by Cash or Online (Udhaar page → Receive payment).</small></div>` : ''}`;
      udOk = !!wid; return;
    }
    if (!P.customer) { udOk = false; box.innerHTML = head + '<div class="infobox down"><b>Choose a customer first.</b> Close this window and pick the customer on the Sell screen, or charge it to a waiter.</div>'; return; }
    const d = await api('/udhaar/customers/' + P.customer.id), lim = d.customer.credit_limit;
    const after = d.balance + total;
    if (lim > 0 && after > lim + 0.005) udOk = false;
    box.innerHTML = head + `<div class="infobox"><b>${esc(P.customer.name)}</b> will owe this bill on credit.<br>Current balance: ${fmt(d.balance)} · This bill: ${fmt(total)}<br><b>New balance: ${fmt(after)}</b>${lim > 0 ? ` (limit ${fmt(lim)})` : ''}${udOk ? '' : '<br><span class="down">Over the credit limit. A manager can raise it on the Customers page.</span>'}</div>`;
  };
  b.onchange = safe(async e => { if (e.target.id === 'wsel') { wid = e.target.value; await udInfo(); } });
  b.onclick = safe(async e => {
    const t = e.target;
    if (t.dataset.m) { method = t.dataset.m; $$('.paym button', b).forEach(x => x.classList.toggle('on', x === t)); $('#cashbox', b).style.display = method === 'Cash' ? '' : 'none'; await udInfo(); }
    if (t.dataset.t) { target = t.dataset.t; await udInfo(); }
    if (t.dataset.v) { amt.value = t.dataset.v; upd(); }
    const a = t.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'x') closeModal();
    if (a.dataset.a === 'ok' && !busy) {
      if (method === 'Udhaar' && target === 'waiter' && !wid) return toast('Choose the waiter this bill is charged to', 'err');
      if (method === 'Udhaar' && target === 'customer' && !P.customer) return toast('Choose a customer for udhaar', 'err');
      if (method === 'Udhaar' && !udOk) return toast('Over the customer credit limit', 'err');
      busy = true; a.disabled = true;
      try {
        const body = { ...saleBody(), pay: { method, amount: method === 'Udhaar' ? total : (+amt.value || 0), waiter_id: method === 'Udhaar' && target === 'waiter' ? +wid : undefined } };
        const sale = P.saleId ? await api('/sales/' + P.saleId, 'PUT', body) : await api('/sales', 'POST', body);
        P = newP(); closeModal(); await loadLookups().catch(() => { }); go(); showDoc(sale, 'receipt', `Order #${pad4(sale.no)} paid`);
        if (L.settings.auto_print === '1') printDoc(sale, 'receipt', receiptHTML(sale), drawerWanted(sale));
        else if (drawerWanted(sale) && hasPrinter()) api('/print/drawer', 'POST').catch(e => toast(e.message, 'err'));
      } catch (err) { busy = false; a.disabled = false; throw err; }
    }
  });
}
async function openInSell(id) {
  const s = await api('/sales/' + id);
  if (s.status !== 'open') throw new Error('Only open orders can be edited');
  P = newP(); P.saleId = s.id; P.saleNo = s.no; P.type = s.type; P.table_id = s.table_id || ''; P.waiter_id = s.waiter_id || ''; P.rider_id = s.rider_id || ''; P.note = s.note || '';
  P.delivery = s.delivery || 0;
  if (s.customer_id) { const c = (await api('/customers?q=' + encodeURIComponent(s.customer_name))).find(x => x.id === s.customer_id); P.customer = c || { id: s.customer_id, name: s.customer_name, phone: s.customer_phone }; }
  P.cart = s.items.map(i => ({ item_id: i.item_id, name: i.name, qty: i.qty, size: i.size, modifier_ids: i.modifier_ids || [], note: i.note || '', kitchen_status: i.kitchen_status, fixed: true })).filter(l => l.item_id);
  if (location.hash === '#/sell') go(); else location.hash = '#/sell';
}

/* ====================== open orders + KDS ====================== */
const ageMin = ts => Math.max(0, Math.round((Date.now() - ts) / 60000));
route('orders', 'Open Orders', 'cashier', async el => {
  const draw = async () => {
    const rows = await api('/sales?status=open&items=1&limit=200');
    el.innerHTML = `<div class="card"><h2 style="margin:0">Open orders (${rows.length})</h2><p class="mut">Orders saved but not yet paid. Open one to add items or take payment.</p></div>
    <div class="cards">${rows.map(s => `<div class="tk ${ageMin(s.ts) > 45 ? 'late' : ageMin(s.ts) > 20 ? 'mid' : 'fresh'}"><div class="hd"><b>#${pad4(s.no)} · ${TYPE[s.type]}${s.table_name ? ' · T' + esc(s.table_name) : ''}</b><span class="pill">${ageMin(s.ts)} min</span></div>
      <small class="mut">${esc(s.waiter_name || '')} ${esc(s.customer_name || '')}</small>
      ${s.items.map(i => `<div class="it"><span>${i.qty} × ${esc(i.name)}${i.size ? ' (' + esc(i.size) + ')' : ''}</span><span class="pill ${i.kitchen_status === 'ready' ? 'ok' : i.kitchen_status === 'preparing' ? 'warn' : ''}">${i.kitchen_status}</span></div>`).join('')}
      <div class="tot g" style="font-size:16px"><span>Total</span><span>${fmt(s.total)}</span></div>
      <div class="row" style="margin-top:8px"><button data-a="open" data-id="${s.id}">Open / Pay</button>${can('manager') ? `<button class="sec auto" data-a="void" data-id="${s.id}">Void</button>` : ''}</div></div>`).join('') || '<div class="card empty">No open orders.</div>'}</div>`;
  };
  el.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'open') await openInSell(+a.dataset.id);
    if (a.dataset.a === 'void') { const r = await inputBox('Void order', 'Reason (optional)'); if (r !== null) { await api(`/sales/${a.dataset.id}/void`, 'POST', { reason: r }); toast('Order voided', 'ok'); draw(); } }
  });
  await draw(); every(draw, 15000);
});

const NEXT = { new: ['preparing', 'Start'], preparing: ['ready', 'Ready'], ready: ['served', 'Served'] };
route('kds', 'Kitchen Display', 'cashier', async el => {
  const draw = async () => {
    const rows = await api('/kds');
    el.innerHTML = `<div class="cards">${rows.map(s => {
      const m = ageMin(s.ts), pend = s.items.filter(i => i.kitchen_status !== 'served');
      const stage = pend.every(i => i.kitchen_status === 'ready') ? ['served', 'All served'] : pend.some(i => i.kitchen_status === 'new') ? ['preparing', 'Start all'] : ['ready', 'All ready'];
      return `<div class="tk ${m > 20 ? 'late' : m > 10 ? 'mid' : 'fresh'}"><div class="hd"><b>#${pad4(s.no)} · ${TYPE[s.type]}${s.table_name ? ' · T' + esc(s.table_name) : ''}</b><span class="pill">${m} min</span></div>
      ${s.note ? `<small><b>Note:</b> ${esc(s.note)}</small>` : ''}
      ${pend.map(i => `<div class="it"><span><b>${i.qty} × ${esc(i.name)}</b>${i.size ? ' (' + esc(i.size) + ')' : ''}<small>${esc([i.modifiers, i.note].filter(Boolean).join(' · '))}</small></span><button class="sm ${i.kitchen_status === 'ready' ? 'ok' : ''}" data-a="item" data-id="${i.id}" data-s="${NEXT[i.kitchen_status][0]}">${NEXT[i.kitchen_status][1]}</button></div>`).join('')}
      <button style="width:100%;margin-top:8px" class="sec" data-a="all" data-id="${s.id}" data-s="${stage[0]}">${stage[1]}</button></div>`;
    }).join('') || '<div class="card empty">No orders waiting in the kitchen. 🎉</div>'}</div>`;
  };
  el.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'item') await api(`/sale-items/${a.dataset.id}/status`, 'POST', { status: a.dataset.s });
    if (a.dataset.a === 'all') await api(`/sales/${a.dataset.id}/kitchen`, 'POST', { status: a.dataset.s });
    draw();
  });
  await draw(); every(draw, 5000);
});

/* ====================== history ====================== */
const statusPill = s => `<span class="pill ${s === 'paid' ? 'ok' : s === 'void' ? 'bad' : 'warn'}">${s}</span>`;
/* a bill put on credit is never shown as "paid" until the customer's payments cover it */
const PAYST = { paid: ['ok', 'Paid'], open: ['warn', 'Open'], void: ['bad', 'Void'], credit_unpaid: ['bad', 'On credit · NOT paid'], credit_part: ['warn', 'Credit · part paid'], credit_cleared: ['ok', 'Credit · cleared'] };
const salePill = r => { const [c, t] = PAYST[r.pay_status || r.status] || ['warn', r.status]; return `<span class="pill ${c}">${t}</span>`; };
route('history', 'Sale History', 'cashier', async el => {
  const st = { from: today(), to: today(), status: '', q: '' };
  const draw = safe(async () => {
    const p = new URLSearchParams(Object.entries(st).filter(([, v]) => v)).toString();
    const rows = await api('/sales?' + p);
    const paid = rows.filter(r => r.status === 'paid' && r.method !== 'Udhaar'), onCredit = rows.filter(r => r.status === 'paid' && r.method === 'Udhaar');
    $('#hres', el).innerHTML = `<p class="mut">${rows.length}${rows.length >= 300 ? '+ (latest 300 shown, narrow the dates)' : ''} orders · paid <b>${fmt(paid.reduce((a, r) => a + r.total, 0))}</b>${onCredit.length ? ` · on credit <b class="down">${fmt(onCredit.reduce((a, r) => a + r.total, 0))}</b> (${onCredit.length})` : ''} · <button class="sm sec" data-csv="1">⬇ Export CSV</button></p><div class="tbl"><table><tr><th>#</th><th>Time</th><th>Type</th><th>Customer</th><th>Cashier</th><th>Payment</th><th>Status</th><th class="r">Total</th><th></th></tr>
    ${rows.map(r => `<tr><td>${pad4(r.no)}</td><td>${dt(r.ts)}</td><td>${TYPE[r.type]}${r.table_name ? ' · T' + esc(r.table_name) : ''}</td><td>${esc(r.customer_name)}</td><td>${esc(r.user_name)}</td><td>${esc(r.method || '')}</td><td>${salePill(r)}${r.credit_due > 0.005 ? `<br><small class="down">due ${fmt(r.credit_due)}</small>` : ''}</td><td class="r">${fmt(r.total)}</td><td class="acts r"><button class="sm sec" data-id="${r.id}">View</button></td></tr>`).join('') || '<tr><td class="empty" colspan="9">No orders.</td></tr>'}</table></div>`;
  });
  el.innerHTML = `<div class="card"><div class="row"><div><label>From</label><input type="date" id="hf" value="${st.from}"></div><div><label>To</label><input type="date" id="ht" value="${st.to}"></div>
   <div class="auto" style="align-self:end"><button class="sec sm" data-q="0,0">Today</button> <button class="sec sm" data-q="-1,-1">Yesterday</button> <button class="sec sm" data-q="-6,0">7 days</button> <button class="sec sm" data-q="m">This month</button> <button class="sec sm" data-q="all">All time</button></div>
   <div><label>Status</label><select id="hs"><option value="">All</option><option value="paid">Paid (cash / card / online)</option><option value="credit">On credit (udhaar)</option><option value="open">Open</option><option value="void">Void</option></select></div><div><label>Search # / customer / note</label><input id="hq"></div></div><div id="hres"></div></div>`;
  const bind = (id, k) => $('#' + id, el).onchange = e => { st[k] = e.target.value; draw(); };
  bind('hf', 'from'); bind('ht', 'to'); bind('hs', 'status');
  let t; $('#hq', el).oninput = e => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; draw(); }, 250); };
  el.onclick = safe(async e => {
    const qk = e.target.closest('[data-q]');
    if (qk) {
      const v = qk.dataset.q, off = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
      if (v === 'all') { st.from = '2000-01-01'; st.to = today(); } else if (v === 'm') { st.from = today().slice(0, 8) + '01'; st.to = today(); } else { const [a, b] = v.split(',').map(Number); st.from = off(a); st.to = off(b); }
      $('#hf', el).value = st.from; $('#ht', el).value = st.to; return draw();
    }
    if (e.target.closest('[data-csv]')) { const rows = await api('/sales?' + new URLSearchParams(Object.entries(st).filter(([, v]) => v)).toString() + '&limit=1000'); return csvDownload(`sales_${st.from}_${st.to}.csv`, ['No', 'Date', 'Type', 'Customer', 'Cashier', 'Payment', 'Status', 'Total'], rows.map(r => [r.no, dt(r.ts), TYPE[r.type], r.customer_name || '', r.user_name || '', r.method || '', (PAYST[r.pay_status || r.status] || [0, r.status])[1], r.total])); }
    const b = e.target.closest('[data-id]'); if (b) await saleModal(+b.dataset.id, draw);
  });
  draw();
});
async function saleModal(id, refresh) {
  const s = await api('/sales/' + id);
  const b = modal(`<h3>Order #${pad4(s.no)} ${salePill(s)}</h3>
   <p class="mut">${TYPE[s.type]}${s.table_name ? ' · Table ' + esc(s.table_name) : ''} · ${dt(s.ts)} · ${esc(s.user_name)}${s.waiter_name ? ' · Waiter ' + esc(s.waiter_name) : ''}${s.rider_name ? ' · Rider ' + esc(s.rider_name) : ''}${s.customer_name ? ' · ' + esc(s.customer_name) : ''}</p>
   ${s.void_reason ? `<p><b>Void reason:</b> ${esc(s.void_reason)}</p>` : ''}${s.note ? `<p><b>Note:</b> ${esc(s.note)}</p>` : ''}
   <table>${s.items.map(i => `<tr><td>${i.qty} × ${esc(i.name)}${i.size ? ' (' + esc(i.size) + ')' : ''}<br><small class="mut">${esc([i.modifiers, i.note].filter(Boolean).join(' · '))}</small></td><td class="r">${fmt(i.line_total)}${i.returned_qty ? `<br><small class="down">${i.returned_qty} returned</small>` : ''}</td></tr>`).join('')}</table>
   <div class="tot"><span>Discounts</span><span>${fmt(s.line_promo + s.discount)}</span></div><div class="tot"><span>Tax + service + delivery</span><span>${fmt(s.tax + s.service + s.delivery)}</span></div>
   <div class="tot g"><span>Total</span><span>${fmt(s.total)}</span></div>${s.pay_status && s.pay_status.startsWith('credit') ? `<div class="infobox"><b>Not paid at the counter</b>: charged to <b>${esc(s.customer_name || '')}</b> on credit.<br>Paid back so far: ${fmt(s.credit_paid)} · <b class="${s.credit_due > 0.005 ? 'down' : 'up'}">Still due: ${fmt(s.credit_due)}</b></div>` : ''}${s.returns_total ? `<div class="tot down"><span>Refunded</span><span>− ${fmt(s.returns_total)}</span></div>` : ''}
   <div class="mfoot"><button class="sec" data-a="x">Close</button>${s.status === 'open' ? '<button class="sec" data-a="open">Open in Sell</button>' : ''}${s.status === 'paid' && can('manager') ? '<button class="sec" data-a="ret">Return items</button>' : ''}${s.status !== 'void' && can('manager') && !s.returns_total ? '<button class="bad" data-a="void">Void</button>' : ''}<button data-a="rc">Receipt</button></div>`);
  b.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'x') closeModal();
    if (a.dataset.a === 'rc') showDoc(s, 'receipt');
    if (a.dataset.a === 'open') { closeModal(); await openInSell(s.id); }
    if (a.dataset.a === 'ret') { window.RET_NO = s.no; closeModal(); location.hash = '#/return'; }
    if (a.dataset.a === 'void') { closeModal(); const r = await inputBox('Void order #' + pad4(s.no), 'Reason (optional)'); if (r !== null) { await api(`/sales/${s.id}/void`, 'POST', { reason: r }); toast('Order voided', 'ok'); if (refresh) refresh(); } }
  });
}

/* ====================== returns ====================== */
route('return', 'Sale Return', 'manager', async el => {
  el.innerHTML = `<div class="card" style="max-width:760px"><h2>Sale Return</h2><div class="row"><div><label>Order number</label><input id="rn" type="number" min="1" placeholder="e.g. 125" value="${window.RET_NO || ''}"></div><div class="auto"><button id="rf">Find order</button></div></div></div><div id="rb"></div>`;
  const find = safe(async () => {
    const no = +$('#rn', el).value; if (!no) return toast('Enter the order number', 'err');
    const hit = (await api('/sales?q=' + no)).find(s => s.no === no);
    if (!hit) { $('#rb', el).innerHTML = ''; return toast('Order not found', 'err'); }
    const s = await api('/sales/' + hit.id);
    if (s.status !== 'paid') { $('#rb', el).innerHTML = ''; return toast(`Order is ${s.status}. Only paid orders can be returned.`, 'err'); }
    $('#rb', el).innerHTML = `<div class="card" style="max-width:760px"><h3>Order #${pad4(s.no)} · ${dt(s.paid_ts || s.ts)} · ${fmt(s.total)} (${esc(s.method)})</h3>
     <table><tr><th>Item</th><th class="r">Sold</th><th class="r">Returned</th><th class="r">Return now</th></tr>${s.items.map(i => { const left = i.qty - i.returned_qty; return `<tr><td>${esc(i.name)}${i.size ? ' (' + esc(i.size) + ')' : ''}</td><td class="r">${i.qty}</td><td class="r">${i.returned_qty}</td><td class="r"><input type="number" min="0" max="${left}" value="0" data-si="${i.id}" style="width:80px" ${left ? '' : 'disabled'}></td></tr>`; }).join('')}</table>
     <div class="row"><div><label>Refund method</label><select id="rm">${(s.method === 'Udhaar' ? ['Udhaar', 'Cash', 'Card', 'Online'] : ['Cash', 'Card', 'Online']).map(m => `<option ${m === s.method ? 'selected' : ''} value="${m}">${m === 'Udhaar' ? 'Reduce customer udhaar' : m}</option>`).join('')}</select></div><div><label>Reason</label><input id="rr" placeholder="e.g. wrong order, cold coffee"></div></div>
     ${s.method === 'Udhaar' ? '<p class="mut">This was a credit sale. Reducing udhaar takes the amount off what the customer owes; choosing Cash/Card/Online means they had already paid and gets money back.</p>' : ''}<label class="chk"><input type="checkbox" id="rs"> Put the returned items back into stock (tick only if they can be sold again)</label><p class="mut">The refund includes each item's share of the bill discount, tax and service charge.</p><div class="mfoot"><button class="bad" id="go">Process return</button></div></div>`;
    $('#go', el).onclick = safe(async () => {
      const items = $$('[data-si]', el).map(i => ({ sale_item_id: +i.dataset.si, qty: +i.value || 0 })).filter(i => i.qty > 0);
      if (!items.length) return toast('Enter a quantity to return', 'err');
      if (!await confirmBox('Process this return?', 'Process return')) return;
      const r = await api('/returns', 'POST', { sale_id: s.id, items, method: $('#rm', el).value, reason: $('#rr', el).value, restock: $('#rs', el) ? $('#rs', el).checked : false });
      window.RET_NO = ''; $('#rb', el).innerHTML = `<div class="card" style="max-width:760px"><h3 class="up">✔ Return #${pad4(r.no)} recorded</h3><p>Refund <b>${fmt(r.total)}</b> to the customer.</p></div>`; toast('Return processed', 'ok');
    });
  });
  $('#rf', el).onclick = find; $('#rn', el).onkeydown = e => { if (e.key === 'Enter') find(); };
  if (window.RET_NO) find();
});
route('returns', 'Return History', 'cashier', async el => {
  const st = { from: dayOffset(-30), to: today() };
  const draw = safe(async () => {
    const rows = await api(`/returns?from=${st.from}&to=${st.to}`);
    $('#rr', el).innerHTML = `<p class="mut">${rows.length} returns · refunded <b>${fmt(rows.reduce((a, r) => a + r.total, 0))}</b></p><div class="tbl"><table><tr><th>Return #</th><th>Date</th><th>Order #</th><th>Items</th><th>Reason</th><th>By</th><th class="r">Refund</th></tr>
    ${rows.map(r => `<tr><td>${pad4(r.no)}</td><td>${dt(r.ts)}</td><td>${pad4(r.sale_no)}</td><td>${r.items.map(i => `${i.qty} × ${esc(i.name)}`).join('<br>')}</td><td>${esc(r.reason)}</td><td>${esc(r.user_name)}</td><td class="r">${fmt(r.total)} <small class="mut">${esc(r.method)}</small></td></tr>`).join('') || '<tr><td class="empty" colspan="7">No returns.</td></tr>'}</table></div>`;
  });
  el.innerHTML = `<div class="card"><div class="row"><div><label>From</label><input type="date" id="rf" value="${st.from}"></div><div><label>To</label><input type="date" id="rt" value="${st.to}"></div></div><div id="rr"></div></div>`;
  $('#rf', el).onchange = e => { st.from = e.target.value; draw(); }; $('#rt', el).onchange = e => { st.to = e.target.value; draw(); }; draw();
});

/* ====================== dashboard ====================== */
const bars = (rows, lab, val) => { const mx = Math.max(1, ...rows.map(val)); return `<div class="bars">${rows.map(r => `<div class="b"><em>${val(r) ? Math.round(val(r)).toLocaleString() : ''}</em><div class="col"><i style="height:${Math.max(2, val(r) / mx * 100)}%"></i></div><span>${lab(r)}</span></div>`).join('')}</div>`; };
const hbars = (rows, fmtV = r => fmt(r.t)) => { const mx = Math.max(1, ...rows.map(r => r.t)); return rows.map(r => `<div class="hbar"><span class="n">${esc(r.k)}</span><span class="t"><i style="width:${r.t / mx * 100}%"></i></span><span class="v">${fmtV(r)}</span></div>`).join('') || '<p class="mut">No data yet.</p>'; };
const delta = (a, b) => b ? `<span class="d ${a >= b ? 'up' : 'down'}">${a >= b ? '▲' : '▼'} ${Math.abs(Math.round((a - b) / b * 100))}% vs yesterday</span>` : '<span class="d mut">&nbsp;</span>';
route('dashboard', 'Dashboard', 'cashier', async el => {
  const draw = async () => {
    const d = await api('/dashboard'), t = d.today;
    const pct = d.target ? Math.min(100, Math.round(t.total / d.target * 100)) : 0;
    el.innerHTML = `${d.update ? `<div class="card" style="border-left:5px solid var(--warn)"><b>Software update available:</b> version ${esc(d.update.latest)}. <a href="#/backup">Open Backup &amp; Updates</a></div>` : ''}<div class="stats">
     <div class="stat"><small>Today's sales</small><b>${fmt(t.total)}</b>${delta(t.total, d.yesterday.total)}</div>
     <div class="stat"><small>Orders today</small><b>${t.orders}</b>${delta(t.orders, d.yesterday.orders)}</div>
     <div class="stat"><small>Average order</small><b>${fmt(t.avg)}</b><span class="d mut">Returns today: ${fmt(t.returns)}</span></div>
     <div class="stat"><small>Open orders</small><b>${d.open_orders.n}</b><span class="d mut">${fmt(d.open_orders.t)} unpaid</span></div>
     <div class="stat"><small>This month</small><b>${fmt(d.month.total)}</b><span class="d mut">${d.month.orders} orders</span></div>
     <div class="stat"><small>Udhaar outstanding</small><b class="${d.udhaar.total > 0 ? 'down' : ''}">${fmt(d.udhaar.total)}</b><span class="d mut"><a href="#/udhaar">${d.udhaar.n} customers</a></span></div>
     ${d.low_stock ? `<div class="stat"><small>Low / out of stock</small><b class="down">${d.low_stock} items</b><span class="d mut"><a href="#/stock">view stock</a></span></div>` : ''}
     ${d.expenses_today === null || d.expenses_today === undefined ? '' : `<div class="stat"><small>Expenses today</small><b>${fmt(d.expenses_today)}</b><span class="d mut"><a href="#/expenses">view</a></span></div>`}</div>
     ${d.target ? `<div class="card"><div class="tot"><span>Daily target</span><span><b>${fmt(t.total)}</b> of ${fmt(d.target)} (${pct}%)</span></div><div class="prog"><i style="width:${pct}%"></i></div></div>` : ''}
     <div class="grid2"><div class="card"><h3>Last 7 days</h3>${bars(d.week, r => r.day.slice(5), r => r.total)}</div>
     <div class="card"><h3>Today by hour</h3>${d.hourly.length ? bars(d.hourly, r => r.h + 'h', r => r.t) : '<p class="mut">No sales yet today.</p>'}</div>
     <div class="card"><h3>Top items today</h3>${hbars(d.topItems.map(r => ({ k: r.k, t: r.n })), r => r.t + ' sold')}</div>
     <div class="card"><h3>Payment methods today</h3>${hbars(d.byMethod.map(r => ({ k: r.k, t: r.t })))}<h3 style="margin-top:16px">Recent orders</h3>
     ${d.recent.map(r => `<div class="opt"><span>#${pad4(r.no)} · ${TYPE[r.type]} ${statusPill(r.status)}</span><span>${fmt(r.total)}</span></div>`).join('') || '<p class="mut">No orders yet.</p>'}</div></div>`;
  };
  await draw(); every(draw, 30000);
});
