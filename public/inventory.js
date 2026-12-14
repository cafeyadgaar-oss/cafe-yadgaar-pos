'use strict';
/* ====================== Inventory: overview, suppliers, stock take, movements, reports ====================== */
const invStat = (label, val, sub, cls) => `<div class="stat"><small>${label}</small><b class="${cls || ''}">${val}</b>${sub ? `<span class="d mut">${sub}</span>` : ''}</div>`;
const invTbl = (head, rows, fn, rightFrom = 1) => `<div class="tbl"><table><tr>${head.map((h, i) => `<th class="${i >= rightFrom ? 'r' : ''}">${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${fn(r).map((c, i) => `<td class="${i >= rightFrom ? 'r' : ''}">${c}</td>`).join('')}</tr>`).join('') || `<tr><td class="empty" colspan="${head.length}">Nothing to show.</td></tr>`}</table></div>`;
const invOff = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const invRangeBar = (st, extra = '') => `<div class="row"><div><label>From</label><input type="date" id="rf" value="${st.from}"></div><div><label>To</label><input type="date" id="rt" value="${st.to}"></div>
  <div class="auto"><button class="sec sm" data-r="0,0">Today</button> <button class="sec sm" data-r="-6,0">Last 7 days</button> <button class="sec sm" data-r="-29,0">Last 30 days</button> <button class="sec sm" data-r="m">This month</button></div>${extra}</div>`;
function invRangeWire(el, st, load) {
  $('#rf', el).onchange = e => { st.from = e.target.value || st.from; load(); }; $('#rt', el).onchange = e => { st.to = e.target.value || st.to; load(); };
  return v => { if (v === 'm') { st.from = today().slice(0, 8) + '01'; st.to = today(); } else { const [a, b] = v.split(',').map(Number); st.from = invOff(a); st.to = invOff(b); } load(); };
}

/* ---------- Overview ---------- */
route('inv-home', 'Inventory Overview', 'manager', async el => {
  const o = await api('/inventory/overview');
  el.innerHTML = `<div class="stats">${invStat('Items tracked', o.tracked, o.untracked ? `${o.untracked} more items not tracked` : '')}${invStat('Low / out of stock', o.low.length, o.out + ' out of stock', o.low.length ? 'down' : '')}${invStat('Stock value (at cost)', fmt(o.value))}${invStat('You owe suppliers', fmt(o.payable), o.dues.length + ' supplier(s)', o.payable > 0.005 ? 'down' : '')}${invStat('Purchased this month', fmt(o.month_purchases))}${invStat('Wastage this month', fmt(o.month_wastage), '', o.month_wastage ? 'down' : '')}${invStat('Materials stock', fmt(o.materials.value), o.materials.n + ' materials · ' + o.materials.low.length + ' low', o.materials.low.length ? 'down' : '')}</div>
  <div class="card"><div class="row"><div class="auto"><button data-go="purchases" data-buy="1">🛒 Receive purchase</button></div><div class="auto"><button class="sec" data-go="stocktake">📋 Stock take</button></div><div class="auto"><button class="sec" data-go="materials">🧴 Materials</button></div><div class="auto"><button class="sec" data-go="recipes">🍵 Recipes</button></div><div class="auto"><button class="sec" data-go="suppliers">🚚 Suppliers</button></div><div class="auto"><button class="sec" data-go="inv-reports">📑 Reports</button></div><div class="auto"><button class="sec" data-go="movements">🔄 Movements</button></div></div>
  ${o.tracked ? '' : '<p class="mut">Nothing is tracked yet. Open <a href="#/items">Catalog → Items</a>, edit an item and tick <b>Track stock for this item</b> (set the Unit, e.g. Kg, there too).</p>'}</div>
  <div class="grid2"><div class="card"><h3>Needs re-ordering</h3>${invTbl(['Item', 'In stock', 'Alert at', 'Supplier'], o.low, r => [`<b>${esc(r.name)}</b>`, `<span class="${r.stock_qty <= 0 ? 'down' : ''}">${r.stock_qty} ${esc(r.unit_name || '')}</span>`, r.reorder_level, esc(r.supplier_name || '—')])}<h3 style="margin-top:16px">Materials to buy</h3>${invTbl(['Material', 'In stock', 'Alert at'], o.materials.low, r => [`<a href="#/materials"><b>${esc(r.name)}</b></a>`, `<span class="${r.stock_qty <= 0 ? 'down' : ''}">${r.stock_qty} ${esc(r.unit_name || '')}</span>`, r.reorder_level])}</div>
  <div class="card"><h3>Money owed to suppliers</h3>${invTbl(['Supplier', 'Owed'], o.dues, r => [`<a href="#/suppliers">${esc(r.name)}</a>`, `<b class="down">${fmt(r.balance)}</b>`])}
  <h3 style="margin-top:16px">Latest stock movements</h3>${invTbl(['Item', 'What', 'Change'], o.recent, r => [esc(r.item_name), esc(MOVE[r.type] || r.type), `<span class="${r.qty < 0 ? 'down' : 'up'}">${r.qty > 0 ? '+' : ''}${r.qty}</span>`])}</div></div>`;
  el.onclick = e => { const g = e.target.closest('[data-go]'); if (!g) return; if (g.dataset.buy) sessionStorage.setItem('pos_buy', '1'); location.hash = '#/' + g.dataset.go; };
});

/* ---------- Suppliers ---------- */
function supplierForm(sup, after) {
  formModal(sup ? 'Edit supplier' : 'Add supplier', [{ k: 'name', label: 'Name' }, { k: 'phone', label: 'Phone' }, { k: 'address', label: 'Address' }], sup || {}, async v => {
    if (!v.name || !v.name.trim()) throw new Error('Enter the supplier name');
    await api(sup ? '/suppliers/' + sup.id : '/suppliers', sup ? 'PUT' : 'POST', v); closeModal(); await loadLookups(); toast('Saved', 'ok'); after();
  });
}
function supplierPayModal(sup, after) {
  formModal(`Pay ${sup.name}`, [{ k: 'amount', label: `Amount paid (owed now ${fmt(sup.balance)})`, type: 'number', step: 'any', def: sup.balance > 0 ? sup.balance : '' }, { k: 'method', label: 'Paid by', type: 'select', noblank: true, options: () => ['Cash', 'Card', 'Online', 'Bank'].map(m => ({ v: m, l: m })) }, { k: 'day', label: 'Date', type: 'date', def: today() }, { k: 'note', label: 'Note (optional)' }], {},
    async v => { await api(`/inventory/suppliers/${sup.id}/payment`, 'POST', v); closeModal(); toast('Payment saved', 'ok'); after(); });
}
async function supplierLedger(sup, after) {
  const d = await api(`/inventory/suppliers/${sup.id}/ledger`);
  const html = `<h3>${esc(sup.name)} · account</h3><p class="mut">${esc(sup.phone || '')} ${esc(sup.address || '')}</p><div class="tot"><span>Owed to ${esc(sup.name)}</span><span class="${d.balance > 0.005 ? 'down' : ''}">${fmt(d.balance)}</span></div>
   <div class="tbl" style="max-height:50vh"><table><tr><th>Date</th><th>Details</th><th class="r">Bought</th><th class="r">Paid</th><th class="r">Balance</th><th></th></tr>
   ${d.rows.map(r => `<tr><td>${esc(r.day)}</td><td>${esc(r.text)}</td><td class="r">${r.debit ? fmt(r.debit) : ''}</td><td class="r">${r.credit ? fmt(r.credit) : ''}</td><td class="r">${fmt(r.balance)}</td><td>${r.kind === 'payment' ? `<button class="sm sec" data-delpay="${r.id}">✕</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No activity yet.</td></tr>'}</table></div>
   <div class="mfoot"><button class="sec" data-a="print">🖨 Print</button><button class="sec" data-a="x">Close</button></div>`;
  const b = modal(html, 'wide');
  b.onclick = safe(async e => {
    if (e.target.closest('[data-a=x]')) return closeModal();
    if (e.target.closest('[data-a=print]')) return printHTML(`<div class="doc"><h2>${esc(L.settings.shop_name)} — ${esc(sup.name)} account</h2><p>${dt(Date.now())}</p>${$('.tbl', b).outerHTML}<h3>Owed: ${fmt(d.balance)}</h3></div>`);
    const x = e.target.closest('[data-delpay]'); if (x && await confirmBox('Delete this payment record?', 'Delete')) { await api('/inventory/payments/' + x.dataset.delpay, 'DELETE'); closeModal(); after(); supplierLedger(sup, after); }
  });
}
route('suppliers', 'Suppliers', 'manager', async el => {
  const st = { q: '' };
  const draw = safe(async () => {
    const all = await api('/inventory/suppliers'), rows = all.filter(s => !st.q || (s.name + ' ' + (s.phone || '')).toLowerCase().includes(st.q.toLowerCase()));
    const owed = all.reduce((a, s) => a + Math.max(s.balance, 0), 0);
    el.innerHTML = `<div class="stats">${invStat('Suppliers', all.length)}${invStat('You owe in total', fmt(owed), all.filter(s => s.balance > 0.005).length + ' supplier(s)', owed > 0.005 ? 'down' : '')}${invStat('Total purchased', fmt(all.reduce((a, s) => a + s.purchased, 0)))}</div>
    <div class="card"><div class="row"><div><label>Search</label><input id="sq" value="${esc(st.q)}" placeholder="Name or phone…"></div><div class="auto"><button data-a="add">+ Add supplier</button></div><div class="auto"><button class="sec" data-a="csv">⬇ CSV</button></div></div>
    <div class="tbl" style="margin-top:8px"><table><tr><th>Supplier</th><th>Phone</th><th class="r">Items</th><th class="r">Bills</th><th class="r">Purchased</th><th>Last</th><th class="r">We owe</th><th></th></tr>
    ${rows.map(s => `<tr><td><b>${esc(s.name)}</b><br><small class="mut">${esc(s.address || '')}</small></td><td>${esc(s.phone || '')}</td><td class="r">${s.items}</td><td class="r">${s.bills}</td><td class="r">${fmt(s.purchased)}</td><td>${esc(s.last_day || '')}</td><td class="r"><b class="${s.balance > 0.005 ? 'down' : ''}">${fmt(s.balance)}</b></td>
     <td class="acts r"><button class="sm" data-a="buy" data-id="${s.id}">🛒 Purchase</button><button class="sm sec" data-a="pay" data-id="${s.id}">Pay</button><button class="sm sec" data-a="led" data-id="${s.id}">Account</button><button class="sm sec" data-a="edit" data-id="${s.id}">Edit</button><button class="sm bad" data-a="del" data-id="${s.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="8" class="empty">No suppliers yet. Press “+ Add supplier”.</td></tr>'}</table></div></div>`;
    const q = $('#sq', el); let t; q.oninput = () => { clearTimeout(t); t = setTimeout(async () => { st.q = q.value; const p = q.value.length; await draw(); const n = $('#sq', el); n.focus(); n.setSelectionRange(p, p); }, 250); };
    el.onclick = safe(async e => {
      const a = e.target.closest('[data-a]'); if (!a) return; const s = all.find(x => x.id === +a.dataset.id), k = a.dataset.a;
      if (k === 'add') supplierForm(null, draw); if (k === 'edit') supplierForm(s, draw);
      if (k === 'pay') supplierPayModal(s, draw); if (k === 'led') await supplierLedger(s, draw); if (k === 'buy') purchaseModal(draw, s.id);
      if (k === 'del' && await confirmBox(`Delete supplier "${s.name}"?${s.bills ? ' Its purchase history stays but loses the supplier name.' : ''}`, 'Delete')) { await api('/suppliers/' + s.id, 'DELETE'); await loadLookups(); toast('Deleted', 'ok'); draw(); }
      if (k === 'csv') csvDownload('suppliers.csv', ['Supplier', 'Phone', 'Address', 'Bills', 'Purchased', 'We owe'], all.map(s => [s.name, s.phone, s.address, s.bills, s.purchased, s.balance]));
    });
  });
  await draw();
});

/* ---------- Stock take (count everything in one go) ---------- */
route('stocktake', 'Stock Take', 'manager', async el => {
  const all = await api('/stock'), st = { q: '' };
  const draw = () => {
    const rows = all.filter(r => !st.q || r.name.toLowerCase().includes(st.q.toLowerCase()));
    el.innerHTML = `<div class="card"><h3>Stock take</h3><p class="mut">Count what is really on the shelf and type it in the “Counted” box. Leave a box empty to skip that item. Only items you fill in are changed; the difference is recorded in Stock Movements.</p>
    <div class="row"><div><label>Search</label><input id="tq" value="${esc(st.q)}" placeholder="Item…"></div><div><label>Note</label><input id="tn" value="Stock take ${today()}"></div><div class="auto"><button data-a="print">🖨 Print count sheet</button></div><div class="auto"><button data-a="save" class="ok">Save count</button></div></div>
    ${all.length ? '' : '<p class="mut">No items are tracked yet (Catalog → Items → tick “Track stock”).</p>'}
    <div class="tbl" style="margin-top:8px"><table><tr><th>Item</th><th class="r">System says</th><th class="r" style="width:150px">Counted</th><th class="r">Difference</th></tr>
    ${rows.map(r => `<tr><td><b>${esc(r.name)}</b><br><small class="mut">${esc(r.unit_name || '')}</small></td><td class="r">${r.stock_qty}</td><td><input type="number" min="0" step="any" data-c="${r.id}" value="${esc(st.v && st.v[r.id] !== undefined ? st.v[r.id] : '')}"></td><td class="r" data-d="${r.id}"></td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nothing to show.</td></tr>'}</table></div></div>`;
    $$('[data-c]', el).forEach(i => i.oninput = () => { (st.v ||= {})[i.dataset.c] = i.value; const r = all.find(x => x.id === +i.dataset.c), d = $(`[data-d="${r.id}"]`, el); if (i.value === '') { d.textContent = ''; return; } const df = Math.round((+i.value - r.stock_qty) * 1000) / 1000; d.textContent = (df > 0 ? '+' : '') + df; d.className = 'r ' + (df < 0 ? 'down' : df > 0 ? 'up' : ''); i.oninput && 0; });
    $$('[data-c]', el).forEach(i => i.oninput());
    const q = $('#tq', el); q.oninput = () => { st.q = q.value; st.note = $('#tn', el).value; const p = q.value.length; draw(); const n = $('#tq', el); n.focus(); n.setSelectionRange(p, p); };
    if (st.note) $('#tn', el).value = st.note;
  };
  el.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'print') printHTML(`<div class="doc"><h2>${esc(L.settings.shop_name)} — Stock count sheet</h2><p>${dt(Date.now())}</p><table><tr><th>Item</th><th class="r">System</th><th class="r">Counted</th></tr>${all.map(r => `<tr><td>${esc(r.name)}${r.unit_name ? ' (' + esc(r.unit_name) + ')' : ''}</td><td class="r">${r.stock_qty}</td><td class="r">__________</td></tr>`).join('')}</table></div>`);
    if (a.dataset.a === 'save') {
      const counts = Object.entries(st.v || {}).filter(([, v]) => v !== '').map(([id, v]) => ({ item_id: +id, qty: +v }));
      if (!counts.length) return toast('Type a counted quantity for at least one item', 'err');
      const r = await api('/inventory/count', 'POST', { counts, note: $('#tn', el).value });
      toast(r.changed ? `${r.changed} item(s) updated` : 'Everything matched, nothing changed', 'ok'); await loadLookups(); location.hash = '#/stock';
    }
  });
  draw();
});

/* ---------- Stock movements ---------- */
route('movements', 'Stock Movements', 'manager', async el => {
  const st = { from: invOff(-6), to: today(), type: '', item: '' };
  const draw = safe(async () => {
    const rows = await api(`/stock/moves?from=${st.from}&to=${st.to}${st.type ? '&type=' + st.type : ''}${st.item ? '&item_id=' + st.item : ''}`);
    el.innerHTML = `<div class="card">${invRangeBar(st)}<div class="row"><div><label>Item</label><select id="mi"><option value="">All items</option>${L.items.filter(i => i.track_stock).map(i => `<option value="${i.id}" ${String(i.id) === String(st.item) ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select></div>
     <div><label>Type</label><select id="mt"><option value="">All</option>${Object.entries(MOVE).map(([k, v]) => `<option value="${k}" ${k === st.type ? 'selected' : ''}>${v}</option>`).join('')}</select></div><div class="auto"><button class="sec" data-a="csv">⬇ CSV</button></div></div>
     <p class="mut">${rows.length}${rows.length >= 500 ? '+' : ''} movements. Shows the latest 500 for the filters.</p>
     ${invTbl(['Date', 'Item', 'What', 'Note', 'By', 'Change', 'Balance'], rows, r => [dt(r.ts), `<b>${esc(r.item_name)}</b>`, esc(MOVE[r.type] || r.type), esc(r.note), esc(r.user_name || ''), `<span class="${r.qty < 0 ? 'down' : 'up'}">${r.qty > 0 ? '+' : ''}${r.qty}</span>`, r.balance], 5)}</div>`;
    const rr = invRangeWire(el, st, draw);
    $('#mi', el).onchange = e => { st.item = e.target.value; draw(); }; $('#mt', el).onchange = e => { st.type = e.target.value; draw(); };
    el.onclick = e => { const r = e.target.closest('[data-r]'); if (r) return rr(r.dataset.r); if (e.target.closest('[data-a=csv]')) csvDownload(`stock-movements_${st.from}_${st.to}.csv`, ['Date', 'Item', 'What', 'Note', 'By', 'Change', 'Balance'], rows.map(m => [dt(m.ts), m.item_name, MOVE[m.type] || m.type, m.note, m.user_name || '', m.qty, m.balance])); };
  });
  await draw();
});

/* ---------- Inventory reports ---------- */
const INV_TABS = [['value', 'Stock value'], ['reorder', 'Re-order list'], ['flow', 'Stock in / out'], ['buy', 'Purchases'], ['waste', 'Wastage'], ['dead', 'Not selling']];
route('inv-reports', 'Inventory Reports', 'manager', async el => {
  const st = { from: today().slice(0, 8) + '01', to: today(), tab: 'value' }; let D = null, csv = null, printable = '';
  const view = {
    value() { const tot = D.valuation.reduce((a, r) => a + r.v, 0); csv = [['Category', 'Items', 'Value'], D.valuation.map(r => [r.k, r.n, r.v])]; return `<div class="stats">${invStat('Total stock value (at cost)', fmt(tot))}</div><div class="card"><h3>Value by category</h3>${invTbl(['Category', 'Items', 'Value'], D.valuation, r => [esc(r.k), r.n, `<b>${fmt(r.v)}</b>`])}</div>`; },
    reorder() {
      const g = {}; for (const r of D.low) (g[r.supplier_name] ||= []).push(r); csv = [['Supplier', 'Item', 'In stock', 'Alert at', 'Unit'], D.low.map(r => [r.supplier_name, r.name, r.stock_qty, r.reorder_level, r.unit_name || ''])];
      return `<div class="card"><h3>Items to buy (at or below alert level)</h3><p class="mut">Grouped by each item's supplier. Print it and use it as your shopping / order list.</p>${Object.keys(g).sort().map(k => `<h4 style="margin:14px 0 4px">${esc(k)}</h4>${invTbl(['Item', 'In stock', 'Alert at', 'Unit'], g[k], r => [esc(r.name), `<span class="${r.stock_qty <= 0 ? 'down' : ''}">${r.stock_qty}</span>`, r.reorder_level, esc(r.unit_name || '')])}`).join('') || '<p class="mut">Everything is above its alert level. 👍</p>'}</div>`; },
    flow() { csv = [['Item', 'Bought', 'Sold', 'Returned', 'Wasted', 'Adjusted', 'Now'], D.movement.map(r => [r.name, r.bought, r.sold, r.returned, r.wasted, r.adjusted, r.now])]; return `<div class="card"><h3>Stock in and out</h3>${invTbl(['Item', 'Bought', 'Sold', 'Returned', 'Wasted', 'Counts / adjust', 'In stock now'], D.movement, r => [`<b>${esc(r.name)}</b>`, r.bought, r.sold, r.returned, r.wasted, (r.adjusted > 0 ? '+' : '') + r.adjusted, `<b>${r.now}</b>`])}</div>`; },
    buy() { csv = [['Supplier', 'Bills', 'Total', 'Paid'], D.bySupplier.map(r => [r.k, r.n, r.t, r.paid])]; const tot = D.bySupplier.reduce((a, r) => a + r.t, 0);
      return `<div class="stats">${invStat('Purchased', fmt(tot), D.bySupplier.reduce((a, r) => a + r.n, 0) + ' bills')}${invStat('Paid', fmt(D.bySupplier.reduce((a, r) => a + r.paid, 0)))}</div><div class="card"><h3>By supplier</h3>${invTbl(['Supplier', 'Bills', 'Total', 'Paid'], D.bySupplier, r => [esc(r.k), r.n, fmt(r.t), fmt(r.paid)])}</div><div class="card"><h3>By item (average cost paid)</h3>${invTbl(['Item', 'Qty', 'Spent', 'Avg cost'], D.byItem, r => [esc(r.k), r.qty, fmt(r.t), fmt(r.avg)])}</div>`; },
    waste() { csv = [['Date', 'Item', 'Qty', 'Loss', 'Note', 'By'], D.wastage.map(r => [dt(r.ts), r.item_name, r.qty, r.loss, r.note, r.user_name || ''])]; return `<div class="stats">${invStat('Wastage cost', fmt(D.wastage_cost), D.wastage.length + ' entries', D.wastage_cost ? 'down' : '')}</div><div class="card">${invTbl(['Date', 'Item', 'Qty', 'Loss', 'Note', 'By'], D.wastage, r => [dt(r.ts), `<b>${esc(r.item_name)}</b>`, r.qty, `<span class="down">${fmt(r.loss)}</span>`, esc(r.note), esc(r.user_name || '')], 2)}</div>`; },
    dead() { csv = [['Item', 'In stock', 'Value'], D.dead.map(r => [r.name, r.stock_qty, r.value])]; return `<div class="card"><h3>In stock but not sold in this period</h3><p class="mut">Money sitting on the shelf. Consider a promotion or buying less.</p>${invTbl(['Item', 'In stock', 'Value'], D.dead, r => [esc(r.name), r.stock_qty, fmt(r.value)])}</div>`; }
  };
  const draw = () => { csv = null; $('#rbody', el).innerHTML = view[st.tab](); printable = $('#rbody', el).innerHTML; $$('.tabs button', el).forEach(b => b.classList.toggle('on', b.dataset.t === st.tab)); $('#rangebox', el).style.display = ['value', 'reorder'].includes(st.tab) ? 'none' : ''; };
  const load = safe(async () => { D = await api(`/inventory/report?from=${st.from}&to=${st.to}`); $('#rf', el).value = st.from; $('#rt', el).value = st.to; draw(); });
  el.innerHTML = `<div class="card"><div class="row"><div id="rangebox" class="row" style="flex:3"><div><label>From</label><input type="date" id="rf" value="${st.from}"></div><div><label>To</label><input type="date" id="rt" value="${st.to}"></div><div class="auto"><button class="sec sm" data-r="0,0">Today</button> <button class="sec sm" data-r="-6,0">Last 7 days</button> <button class="sec sm" data-r="-29,0">Last 30 days</button> <button class="sec sm" data-r="m">This month</button></div></div>
    <div class="auto"><button class="sec" data-a="print">🖨 Print</button></div><div class="auto"><button data-a="csv">⬇ CSV</button></div></div><div class="chips tabs" style="margin-top:12px">${INV_TABS.map(([k, l]) => `<button data-t="${k}">${l}</button>`).join('')}</div></div><div id="rbody"></div>`;
  const rr = invRangeWire(el, st, load);
  el.onclick = e => {
    const t = e.target.closest('[data-t]'); if (t) { st.tab = t.dataset.t; return draw(); }
    const r = e.target.closest('[data-r]'); if (r) return rr(r.dataset.r);
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'csv') csv ? csvDownload(`inventory-${st.tab}-${st.from}_${st.to}.csv`, csv[0], csv[1]) : toast('Nothing to export here', 'err');
    if (a.dataset.a === 'print') printHTML(`<div class="doc"><h2>${esc(L.settings.shop_name)} — ${esc(INV_TABS.find(x => x[0] === st.tab)[1])}</h2><p>${['value', 'reorder'].includes(st.tab) ? dt(Date.now()) : st.from + ' to ' + st.to}</p>${printable}</div>`);
  };
  await load();
});
