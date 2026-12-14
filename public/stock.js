'use strict';
/* ====================== Stock ====================== */
const MOVE = { sale: 'Sold', void: 'Order voided', return: 'Returned to stock', purchase: 'Purchase', adjust: 'Added', use: 'Used', correction: 'Correction', wastage: 'Wastage', count: 'Stock count', opening: 'Opening stock' };
const stockState = it => it.stock_qty <= 0 ? ['bad', 'Out of stock'] : it.stock_qty <= it.reorder_level ? ['warn', 'Low'] : ['ok', 'OK'];

function stockActionModal(it, mode, after) {
  const T = { count: ['Stock count', 'Count what is actually on the shelf. The system sets stock to this number.', 'Counted quantity'], wastage: ['Record wastage', 'Spoiled, spilled or expired stock. It is removed from stock and counted as a loss in Profit & Loss.', 'Quantity wasted'], add: ['Add stock', 'Use for stock you received without a purchase bill. For supplier deliveries use Purchases.', 'Quantity to add'] }[mode];
  formModal(`${T[0]} · ${it.name}`, [{ k: 'qty', label: `${T[2]} (now ${it.stock_qty})`, type: 'number', step: 'any' }, { k: 'note', label: 'Note (optional)', ph: mode === 'wastage' ? 'e.g. milk expired' : '' }], {},
    async v => { await api('/stock/adjust', 'POST', { item_id: it.id, mode, qty: v.qty, note: v.note }); closeModal(); toast('Stock updated', 'ok'); await loadLookups(); after(); });
}
const stockHistoryModal = it => moveHistoryModal('item', it, () => { if (typeof window.__stockRedraw === 'function') window.__stockRedraw(); });
route('stock', 'Stock', 'cashier', async el => {
  const st = { q: '', only: false };
  const draw = safe(async () => {
    const all = await api('/stock'), rows = all.filter(r => (!st.q || r.name.toLowerCase().includes(st.q.toLowerCase())) && (!st.only || r.stock_qty <= r.reorder_level));
    const low = all.filter(r => r.stock_qty <= r.reorder_level).length, val = all.reduce((a, r) => a + r.value, 0), mgr = can('manager');
    el.innerHTML = `<div class="stats"><div class="stat"><small>Items tracked</small><b>${all.length}</b></div><div class="stat"><small>Low / out of stock</small><b class="${low ? 'down' : ''}">${low}</b></div>${mgr ? `<div class="stat"><small>Stock value (at cost)</small><b>${fmt(val)}</b></div>` : ''}</div>
    <div class="card"><div class="row"><div><label>Search item</label><input id="sq" value="${esc(st.q)}" placeholder="Item name…"></div><div class="auto"><label class="chk" style="margin:0 0 8px"><input type="checkbox" id="so" ${st.only ? 'checked' : ''}> Only low / out</label></div>
     ${mgr ? '<div class="auto"><button data-a="buy">🛒 Receive purchase</button></div>' : ''}<div class="auto"><button class="sec" data-a="print">🖨 Print list</button></div></div>
     ${all.length ? '' : '<p class="mut">No items are tracked yet. Open <a href="#/items">Catalog → Items</a>, edit an item and tick <b>Track stock for this item</b>.</p>'}
     <div class="tbl" style="margin-top:8px"><table><tr><th>Item</th><th class="r">In stock</th><th class="r">Alert at</th><th>Status</th>${mgr ? '<th class="r">Cost</th><th class="r">Value</th>' : ''}<th></th></tr>
     ${rows.map(r => { const [c, t] = stockState(r); return `<tr><td><b>${esc(r.name)}</b><br><small class="mut">${esc(r.category_name || '')}${r.unit_name ? ' · ' + esc(r.unit_name) : ''}</small></td><td class="r"><b>${r.stock_qty}</b></td><td class="r">${r.reorder_level}</td><td><span class="pill ${c}">${t}</span></td>${mgr ? `<td class="r">${fmt(r.cost)}</td><td class="r">${fmt(r.value)}</td>` : ''}
      <td class="acts r">${mgr ? `<button class="sm sec" data-a="count" data-id="${r.id}">Count</button><button class="sm sec" data-a="add" data-id="${r.id}">+ Add</button><button class="sm bad" data-a="wastage" data-id="${r.id}">Wastage</button>` : ''}<button class="sm sec" data-a="hist" data-id="${r.id}">History</button></td></tr>`; }).join('') || '<tr><td colspan="7" class="empty">Nothing to show.</td></tr>'}</table></div></div>`;
    const q = $('#sq', el); let t; q.oninput = () => { clearTimeout(t); t = setTimeout(async () => { st.q = q.value; const p = q.value.length; await draw(); const n = $('#sq', el); n.focus(); n.setSelectionRange(p, p); }, 250); };
    $('#so', el).onchange = e => { st.only = e.target.checked; draw(); };
    el.onclick = safe(async e => {
      const a = e.target.closest('[data-a]'); if (!a || a.tagName === 'INPUT') return;
      const it = all.find(r => r.id === +a.dataset.id);
      if (['count', 'add', 'wastage'].includes(a.dataset.a)) stockActionModal(it, a.dataset.a, draw);
      if (a.dataset.a === 'hist') await stockHistoryModal(it);
      if (a.dataset.a === 'buy') purchaseModal(draw);
      if (a.dataset.a === 'print') printHTML(`<div class="doc"><h2>${esc(L.settings.shop_name)} — Stock list</h2><p>${dt(Date.now())}</p><table><tr><th>Item</th><th class="r">In stock</th><th class="r">Alert at</th></tr>${all.map(r => `<tr><td>${esc(r.name)}</td><td class="r">${r.stock_qty}</td><td class="r">${r.reorder_level}</td></tr>`).join('')}</table></div>`);
    });
  });
  window.__stockRedraw = draw; await draw();
});

/* ====================== Purchases ====================== */
async function purchaseModal(after, supId, edit) {
  const items = [...L.items].sort((a, b) => a.name.localeCompare(b.name));   // every item can be bought; buying turns stock tracking on
  let mats = []; try { mats = await api('/materials?active=1'); } catch (e) { }
  if (!items.length && !mats.length) return toast('Add your items or materials first', 'err');
  const blank = () => ({ sel: '', qty: '', unit_cost: '' });
  let lines = edit ? [...edit.items.map(i => ({ sel: 'i:' + i.item_id, qty: i.qty, unit_cost: i.unit_cost })), ...(edit.materials || []).map(i => ({ sel: 'm:' + i.material_id, qty: i.qty, unit_cost: i.unit_cost }))] : [blank()];
  if (!lines.length) lines = [blank()];
  const b = modal('', 'wide'); b._sup = edit ? (edit.supplier_id || '') : (supId || ''); if (edit) { b._ref = edit.ref; b._day = edit.day; b._note = (edit.note || '').replace(/ \(corrects #\d+\)$/, ''); b._paid = edit.paid < edit.total ? edit.paid : ''; }
  const costOf = sel => { if (!sel) return ''; const [k, id] = sel.split(':'); const r = k === 'm' ? mats.find(m => m.id === +id) : L.itemsById[id]; return r ? r.cost || '' : ''; };
  const draw = () => {
    const tot = lines.reduce((a, l) => a + (+l.qty || 0) * (+l.unit_cost || 0), 0);
    b.innerHTML = `<h3>${edit ? 'Edit purchase #' + edit.id : 'Receive purchase'}</h3>${edit ? '<p class="mut">Saving replaces the old purchase: its stock is taken back out and the corrected quantities are added in.</p>' : ''}
     <div class="row"><div><label>Supplier</label><select id="p_sup"><option value="">—</option>${opts('suppliers').map(o => `<option value="${o.v}" ${String(o.v) === String(b._sup || '') ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select></div><div><label>Bill / invoice no.</label><input id="p_ref" value="${esc(b._ref || '')}"></div><div><label>Date</label><input id="p_day" type="date" value="${esc(b._day || today())}"></div></div>
     <div class="tbl" style="margin-top:8px"><table><tr><th>Item or material</th><th class="r" style="width:110px">Qty</th><th class="r" style="width:130px">Unit cost</th><th class="r">Line total</th><th></th></tr>
     ${lines.map((l, i) => `<tr><td><select data-f="sel" data-i="${i}"><option value="">Choose…</option>
      ${mats.length ? `<optgroup label="Materials (milk, sugar, cleaning supplies…)">${mats.map(m => `<option value="m:${m.id}" ${l.sel === 'm:' + m.id ? 'selected' : ''}>${esc(m.name)}${m.unit_name ? ' (' + esc(m.unit_name) + ')' : ''}</option>`).join('')}</optgroup>` : ''}
      <optgroup label="Items you sell">${items.map(t => `<option value="i:${t.id}" ${l.sel === 'i:' + t.id ? 'selected' : ''}>${esc(t.name)}${t.track_stock ? '' : ' · not tracked yet'}</option>`).join('')}</optgroup></select></td>
      <td><input data-f="qty" data-i="${i}" type="number" min="0" step="any" value="${esc(l.qty)}"></td><td><input data-f="unit_cost" data-i="${i}" type="number" min="0" step="any" value="${esc(l.unit_cost)}"></td>
      <td class="r" data-lt="${i}">${fmt((+l.qty || 0) * (+l.unit_cost || 0))}</td><td><button class="sm sec" data-rm="${i}">✕</button></td></tr>`).join('')}</table></div>
     <button class="sm sec" data-a="addline" style="margin-top:8px">+ Add another line</button>
     <div class="row"><div><label>Note</label><input id="p_note" value="${esc(b._note || '')}"></div><div><label>Paid now (leave empty = paid in full)</label><input id="p_paid" type="number" min="0" step="any" value="${esc(b._paid || '')}" placeholder="${tot}"></div></div>
     <p class="mut">Receiving adds to stock and updates the cost price. If you pay only part (or nothing), the rest is kept as <b>owed to the supplier</b> (pick a supplier for that).</p>
     <div class="tot g"><span>Total</span><span id="p_tot">${fmt(tot)}</span></div><div class="tot" id="p_owe" style="display:none"><span>Will be owed to supplier</span><span></span></div>
     <div class="mfoot"><button class="sec" data-a="x">Cancel</button><button class="ok" data-a="ok">${edit ? 'Save changes' : 'Save &amp; add to stock'}</button></div>`;
    totals();
  };
  const totals = () => {
    const tot = lines.reduce((a, l) => a + (+l.qty || 0) * (+l.unit_cost || 0), 0), pd = $('#p_paid', b).value;
    $('#p_tot', b).textContent = fmt(tot); $('#p_paid', b).placeholder = tot; lines.forEach((l, i) => { $(`[data-lt="${i}"]`, b).textContent = fmt((+l.qty || 0) * (+l.unit_cost || 0)); });
    const o = $('#p_owe', b), due = pd !== '' && +pd < tot; o.style.display = due ? '' : 'none'; if (due) o.lastElementChild.textContent = fmt(tot - (+pd || 0));
  };
  const keep = () => { b._sup = $('#p_sup', b).value; b._ref = $('#p_ref', b).value; b._day = $('#p_day', b).value; b._note = $('#p_note', b).value; b._paid = $('#p_paid', b).value; };
  draw();
  b.onchange = e => { const t = e.target; if (t.dataset.f) {
    lines[+t.dataset.i][t.dataset.f] = t.value;
    if (t.dataset.f === 'sel' && t.value && !lines[+t.dataset.i].unit_cost) lines[+t.dataset.i].unit_cost = costOf(t.value);
    keep(); if (t.dataset.f === 'sel') draw(); else totals(); } };
  b.oninput = e => { if (e.target.id === 'p_paid' || e.target.dataset.f === 'qty' || e.target.dataset.f === 'unit_cost') { if (e.target.dataset.f) lines[+e.target.dataset.i][e.target.dataset.f] = e.target.value; totals(); } };
  b.onclick = safe(async e => {
    const a = e.target.closest('[data-a],[data-rm]'); if (!a) return;
    if (a.dataset.rm !== undefined) { keep(); lines.splice(+a.dataset.rm, 1); if (!lines.length) lines.push(blank()); draw(); }
    else if (a.dataset.a === 'addline') { keep(); lines.push(blank()); draw(); }
    else if (a.dataset.a === 'x') closeModal();
    else if (a.dataset.a === 'ok') {
      keep();
      const ok = lines.filter(l => l.sel && +l.qty > 0), mk = k => ok.filter(l => l.sel[0] === k).map(l => ({ [k === 'i' ? 'item_id' : 'material_id']: +l.sel.slice(2), qty: +l.qty, unit_cost: +l.unit_cost || 0 }));
      const body = { supplier_id: b._sup || null, ref: b._ref, day: b._day, note: b._note, paid: b._paid, items: mk('i'), materials: mk('m') };
      await api(edit ? '/inventory/purchases/' + edit.id : '/purchases', edit ? 'PUT' : 'POST', body);
      closeModal(); toast(edit ? 'Purchase corrected' : 'Purchase saved, stock updated', 'ok'); await loadLookups(); if (after) after();
    }
  });
}
route('purchases', 'Purchases', 'manager', async el => {
  const st = { from: today().slice(0, 8) + '01', to: today() };
  const draw = safe(async () => {
    const rows = await api(`/purchases?from=${st.from}&to=${st.to}`), act = rows.filter(r => !r.voided), tot = act.reduce((a, r) => a + r.total, 0), owed = act.reduce((a, r) => a + r.total - r.paid, 0);
    el.innerHTML = `<div class="card"><div class="row"><div><label>From</label><input type="date" id="pf" value="${st.from}"></div><div><label>To</label><input type="date" id="pt" value="${st.to}"></div><div class="auto"><button data-a="buy">🛒 Receive purchase</button></div></div></div>
    <div class="stats"><div class="stat"><small>Purchased in period</small><b>${fmt(tot)}</b><span class="d mut">${act.length} purchases</span></div><div class="stat"><small>Unpaid on these bills</small><b class="${owed > 0.005 ? 'down' : ''}">${fmt(owed)}</b></div></div>
    <div class="card"><div class="tbl"><table><tr><th>Date</th><th>Supplier</th><th>Bill no.</th><th>Items</th><th>By</th><th class="r">Total</th><th class="r">Paid</th><th class="r">Owed</th><th></th></tr>
    ${rows.map(r => `<tr class="${r.voided ? 'mut' : ''}" style="${r.voided ? 'text-decoration:line-through' : ''}"><td>${dt(r.ts)}</td><td>${esc(r.supplier_name || '')}</td><td>${esc(r.ref || '')}</td><td>${[...r.items, ...(r.materials || [])].map(i => `${esc(i.name)} × ${i.qty} @ ${i.unit_cost}`).join('<br>')}</td><td>${esc(r.user_name || '')}</td><td class="r"><b>${fmt(r.total)}</b></td><td class="r">${fmt(r.paid)}</td><td class="r ${r.total - r.paid > 0.005 && !r.voided ? 'down' : ''}">${fmt(r.total - r.paid)}</td><td class="r">${r.voided ? '<span class="pill bad">Cancelled</span>' : `<button class="sm sec" data-edit="${r.id}">Edit</button><button class="sm sec" data-void="${r.id}">Cancel</button>`}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">No purchases in this period.</td></tr>'}</table></div></div>`;
    $('#pf', el).onchange = e => { st.from = e.target.value; draw(); }; $('#pt', el).onchange = e => { st.to = e.target.value; draw(); };
    el.onclick = safe(async e => {
      if (e.target.closest('[data-a=buy]')) purchaseModal(draw);
      const ed = e.target.closest('[data-edit]'); if (ed) return purchaseModal(draw, null, rows.find(r => r.id === +ed.dataset.edit));
      const v = e.target.closest('[data-void]'); if (!v) return;
      if (!await confirmBox('Cancel this purchase? The stock it added will be taken back out.', 'Cancel purchase')) return;
      await api(`/inventory/purchases/${v.dataset.void}/void`, 'POST', {}); toast('Purchase cancelled', 'ok'); await loadLookups(); draw();
    });
  });
  await draw();
  if (sessionStorage.getItem('pos_buy')) { sessionStorage.removeItem('pos_buy'); purchaseModal(draw); }
});
