'use strict';
/* ====================== Materials (ingredients, cleaning supplies…) + recipes ======================
   Materials are kept apart from the things you sell. They have no selling price: you just add stock.
   A recipe says how much of each material one sold item uses; it is taken off stock on every sale. */
const MAT_GROUPS = ['Ingredient', 'Cleaning', 'Packaging', 'Other'];
const MMOVE = { sale: 'Used in sale', void: 'Order voided (put back)', purchase: 'Purchase', adjust: 'Stock added', use: 'Used / issued', wastage: 'Wastage', count: 'Stock count', opening: 'Opening stock', correction: 'Correction' };
const matState = m => m.stock_qty <= 0 ? ['bad', 'Out of stock'] : m.stock_qty <= m.reorder_level ? ['warn', 'Low'] : ['ok', 'OK'];
const unitOf = m => m.unit_name ? ' ' + esc(m.unit_name) : '';

function materialForm(m, after) {
  const f = [{ k: 'name', label: 'Material name', ph: 'e.g. Milk, Sugar, Surf, Scotch-Brite' },
    { k: 'grp', label: 'Type', type: 'select', noblank: true, options: () => MAT_GROUPS.map(g => ({ v: g, l: g })) },
    { k: 'unit_id', label: 'Unit (Kg, Litre, Piece…)', type: 'select', options: () => opts('units') },
    { k: 'cost', label: 'Cost per unit (what you pay)', type: 'number', step: 'any' },
    { k: 'reorder_level', label: 'Alert me when stock falls to', type: 'number', step: 'any' },
    { k: 'supplier_id', label: 'Usual supplier', type: 'select', options: () => opts('suppliers') }];
  if (!m) f.push({ k: 'opening_stock', label: 'Stock you have now (optional)', type: 'number', step: 'any' });
  f.push({ k: 'note', label: 'Note' });
  if (m) f.push({ k: 'active', label: 'In use (untick to hide it)', type: 'checkbox' });
  formModal(m ? 'Edit material · ' + m.name : 'Add material', f, m ? { ...m, active: !!m.active } : { grp: 'Ingredient' }, async v => {
    if (!v.name || !v.name.trim()) throw new Error('Enter the material name');
    await api(m ? '/materials/' + m.id : '/materials', m ? 'PUT' : 'POST', v); closeModal(); toast('Saved', 'ok'); after();
  });
}
function materialActionModal(m, mode, after) {
  const T = { add: ['Add stock', 'Stock you received without a bill. For supplier bills use Purchases (Receive purchase → Materials).', 'Quantity added'],
    use: ['Use / issue', 'Cleaning supplies and other things taken out of the store for use (Surf, Max bar, Scotch-Brite…).', 'Quantity used'],
    wastage: ['Record wastage', 'Spoiled, spilled or lost material.', 'Quantity wasted'], count: ['Stock count', 'Count what is really there. The system stock is set to this number.', 'Counted quantity'] }[mode];
  const f = [{ k: 'qty', label: `${T[2]} (now ${m.stock_qty}${m.unit_name ? ' ' + m.unit_name : ''})`, type: 'number', step: 'any' }];
  if (mode === 'add') f.push({ k: 'cost', label: 'Cost per unit (optional, updates the cost)', type: 'number', step: 'any' });
  f.push({ k: 'note', label: 'Note (optional)' });
  const b = formModal(`${T[0]} · ${m.name}`, f, mode === 'add' ? { cost: m.cost || '' } : {}, async v => {
    await api('/materials/adjust', 'POST', { material_id: m.id, mode, qty: v.qty, cost: v.cost, note: v.note }); closeModal(); toast('Stock updated', 'ok'); after();
  });
  b.insertAdjacentHTML('afterbegin', `<p class="mut" style="margin:0 0 8px">${T[1]}</p>`);
}
/* history with Undo / Edit for entries typed in by hand (shared by items and materials) */
async function moveHistoryModal(kind, rec, after) {
  const mat = kind === 'mat', base = mat ? '/materials/moves' : '/stock/moves', names = mat ? MMOVE : { ...MOVE, use: 'Used', correction: 'Correction' };
  const load = async () => {
    const rows = await api(`${base}?${mat ? 'material_id' : 'item_id'}=${rec.id}`);
    const cur = (await api(mat ? '/materials' : '/stock')).find(x => x.id === rec.id) || rec;
    const manual = m => !m.reversed && !m.ref_id && ['adjust', 'wastage', 'use', 'opening', 'count'].includes(m.type) && can('manager');
    const b = modal(`<h3>${esc(rec.name)} · stock history <small class="mut">now ${cur.stock_qty}${cur.unit_name ? ' ' + esc(cur.unit_name) : ''}</small></h3>
     <p class="mut" style="margin:0 0 6px">Typed a wrong number? Use <b>Edit</b> to change the quantity or <b>Undo</b> to cancel the entry. The old line stays visible (struck through) so there is always a record.</p>
     <div class="tbl" style="max-height:55vh"><table><tr><th>Date</th><th>What</th><th>Note</th><th class="r">Change</th><th class="r">Balance</th><th></th></tr>
     ${rows.map(m => `<tr style="${m.reversed ? 'text-decoration:line-through;opacity:.55' : ''}"><td>${dt(m.ts)}</td><td>${esc(names[m.type] || m.type)}</td><td>${esc(m.note)}${m.user_name ? `<br><small class="mut">${esc(m.user_name)}</small>` : ''}</td><td class="r ${m.qty < 0 ? 'down' : 'up'}">${m.qty > 0 ? '+' : ''}${m.qty}</td><td class="r">${m.balance}</td>
       <td class="acts r">${manual(m) ? `${m.type === 'count' ? '' : `<button class="sm sec" data-ed="${m.id}">Edit</button>`}<button class="sm bad" data-un="${m.id}">Undo</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No movements yet.</td></tr>'}</table></div>
     <div class="mfoot"><button class="sec" data-a="x">Close</button></div>`, 'wide');
    b.onclick = safe(async e => {
      if (e.target.closest('[data-a="x"]')) { closeModal(); return; }
      const un = e.target.closest('[data-un]'), ed = e.target.closest('[data-ed]');
      if (un) {
        if (!await confirmBox('Undo this stock entry? Stock goes back to what it was before it.', 'Undo entry')) return;
        await api(`${base}/${un.dataset.un}/correct`, 'POST', {}); toast('Entry undone', 'ok'); closeModal(); await load(); after && after();
      }
      if (ed) {
        const m = rows.find(x => x.id === +ed.dataset.ed);
        formModal('Correct this entry', [{ k: 'qty', label: `Correct quantity (was ${Math.abs(m.qty)})`, type: 'number', step: 'any' }, { k: 'note', label: 'Why (optional)' }], { qty: Math.abs(m.qty) }, async v => {
          await api(`${base}/${m.id}/correct`, 'POST', { qty: v.qty, note: v.note }); closeModal(); toast('Entry corrected', 'ok'); await load(); after && after();
        });
      }
    });
  };
  await load();
}

route('materials', 'Materials', 'manager', async el => {
  const st = { q: '', grp: '', low: false };
  const draw = safe(async () => {
    const all = await api('/materials'), rows = all.filter(m => (!st.q || m.name.toLowerCase().includes(st.q.toLowerCase())) && (!st.grp || m.grp === st.grp) && (!st.low || (m.active && m.stock_qty <= m.reorder_level)));
    const act = all.filter(m => m.active), low = act.filter(m => m.stock_qty <= m.reorder_level).length, val = act.reduce((a, m) => a + m.value, 0);
    el.innerHTML = `<div class="stats">${invStat('Materials', act.length)}${invStat('Low / out', low, '', low ? 'down' : '')}${invStat('Value (at cost)', fmt(val))}</div>
    <div class="card"><div class="row"><div><label>Search</label><input id="mq" value="${esc(st.q)}" placeholder="Milk, Surf…"></div>
     <div><label>Type</label><select id="mg"><option value="">All</option>${MAT_GROUPS.map(g => `<option ${st.grp === g ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
     <div class="auto"><label class="chk" style="margin:0 0 8px"><input type="checkbox" id="ml" ${st.low ? 'checked' : ''}> Only low / out</label></div>
     <div class="auto"><button data-a="new">+ Add material</button></div><div class="auto"><button class="sec" data-a="buy">🛒 Receive purchase</button></div><div class="auto"><button class="sec" data-a="take">📋 Count all</button></div></div>
     <p class="mut">Materials are things you <b>use up</b> (milk, sugar, tea leaves, cleaning supplies…). They have no selling price. To take them off stock automatically with every sale, set a <a href="#/recipes">Recipe</a> for the item.</p>
     <div class="tbl"><table><tr><th>Material</th><th class="r">In stock</th><th class="r">Alert at</th><th>Status</th><th class="r">Cost / unit</th><th class="r">Value</th><th>Recipes</th><th></th></tr>
     ${rows.map(m => { const [c, t] = matState(m); return `<tr style="${m.active ? '' : 'opacity:.5'}"><td><b>${esc(m.name)}</b><br><small class="mut">${esc(m.grp)}${m.supplier_name ? ' · ' + esc(m.supplier_name) : ''}${m.active ? '' : ' · hidden'}</small></td><td class="r"><b>${m.stock_qty}</b>${unitOf(m)}</td><td class="r">${m.reorder_level}</td><td><span class="pill ${c}">${t}</span></td><td class="r">${fmt(m.cost)}</td><td class="r">${fmt(m.value)}</td><td>${m.used_in ? m.used_in + ' item(s)' : '<span class="mut">—</span>'}</td>
      <td class="acts r"><button class="sm sec" data-a="add" data-id="${m.id}">+ Add</button><button class="sm sec" data-a="use" data-id="${m.id}">Use</button><button class="sm bad" data-a="wastage" data-id="${m.id}">Wastage</button><button class="sm sec" data-a="count" data-id="${m.id}">Count</button><button class="sm sec" data-a="hist" data-id="${m.id}">History</button><button class="sm sec" data-a="edit" data-id="${m.id}">Edit</button></td></tr>`; }).join('') || `<tr><td colspan="8" class="empty">${all.length ? 'Nothing matches.' : 'No materials yet. Press “+ Add material” (for example Milk, Sugar, Surf, Max bar, Scotch-Brite).'}</td></tr>`}</table></div></div>`;
    const q = $('#mq', el); let t; q.oninput = () => { clearTimeout(t); t = setTimeout(async () => { st.q = q.value; const p = q.value.length; await draw(); const n = $('#mq', el); n.focus(); n.setSelectionRange(p, p); }, 250); };
    $('#mg', el).onchange = e => { st.grp = e.target.value; draw(); }; $('#ml', el).onchange = e => { st.low = e.target.checked; draw(); };
    el.onclick = safe(async e => {
      const a = e.target.closest('[data-a]'); if (!a || a.tagName === 'INPUT') return;
      const m = all.find(x => x.id === +a.dataset.id), k = a.dataset.a;
      if (k === 'new') materialForm(null, draw);
      else if (k === 'edit') materialForm(m, draw);
      else if (['add', 'use', 'wastage', 'count'].includes(k)) materialActionModal(m, k, draw);
      else if (k === 'hist') await moveHistoryModal('mat', m, draw);
      else if (k === 'buy') { sessionStorage.setItem('pos_buy', '1'); location.hash = '#/purchases'; }
      else if (k === 'take') countAllModal(act, draw);
    });
  });
  await draw();
});
function countAllModal(mats, after) {
  const b = modal(`<h3>Count all materials</h3><p class="mut">Type what is really there. Leave a box empty to skip it.</p><div class="tbl" style="max-height:55vh"><table><tr><th>Material</th><th class="r">System says</th><th class="r" style="width:140px">Counted</th></tr>
   ${mats.map(m => `<tr><td><b>${esc(m.name)}</b><br><small class="mut">${esc(m.unit_name || '')}</small></td><td class="r">${m.stock_qty}</td><td><input type="number" min="0" step="any" data-c="${m.id}"></td></tr>`).join('')}</table></div>
   <div class="mfoot"><button class="sec" data-a="x">Cancel</button><button class="ok" data-a="ok">Save counts</button></div>`, 'wide');
  b.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'x') closeModal();
    if (a.dataset.a === 'ok') { const r = await api('/materials/count', 'POST', { note: 'Stock take ' + today(), counts: $$('[data-c]', b).map(i => ({ material_id: +i.dataset.c, qty: i.value })) }); closeModal(); toast(`${r.changed} material(s) updated`, 'ok'); after(); }
  });
}

/* ---------- Recipes ---------- */
async function recipeModal(item, after) {
  const [mats, cur] = await Promise.all([api('/materials?active=1'), api('/recipes/' + item.id)]);
  if (!mats.length) return toast('Add your materials first (Inventory → Materials)', 'err');
  let lines = cur.lines.map(l => ({ size: l.size, material_id: l.material_id, qty: l.qty }));
  if (!lines.length) lines.push({ size: '', material_id: '', qty: '' });
  const sizes = (item.sizes || []).map(s => s.name), mm = id => mats.find(m => m.id === +id);
  const b = modal('', 'wide');
  const cost = () => lines.filter(l => !l.size).reduce((a, l) => a + (+l.qty || 0) * (mm(l.material_id) ? mm(l.material_id).cost : 0), 0);
  const draw = () => {
    b.innerHTML = `<h3>Recipe · ${esc(item.name)}</h3>
     <p class="mut">Write what <b>one</b> ${esc(item.name)} uses. Each time it is sold, these amounts are taken off the material stock automatically. ${sizes.length ? 'If a size uses a different amount, add lines for that size; a size with its own lines ignores the “All sizes” lines.' : ''}</p>
     <div class="tbl"><table><tr>${sizes.length ? '<th style="width:140px">Size</th>' : ''}<th>Material</th><th class="r" style="width:130px">Quantity used</th><th class="r">Cost</th><th></th></tr>
     ${lines.map((l, i) => { const m = mm(l.material_id); return `<tr>${sizes.length ? `<td><select data-f="size" data-i="${i}"><option value="">All sizes</option>${sizes.map(s => `<option ${l.size === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></td>` : ''}
      <td><select data-f="material_id" data-i="${i}"><option value="">Choose material…</option>${mats.map(x => `<option value="${x.id}" ${+l.material_id === x.id ? 'selected' : ''}>${esc(x.name)}${x.unit_name ? ' (' + esc(x.unit_name) + ')' : ''}</option>`).join('')}</select></td>
      <td><input type="number" min="0" step="any" data-f="qty" data-i="${i}" value="${esc(l.qty)}" placeholder="${m && m.unit_name ? esc(m.unit_name) : 'qty'}"></td><td class="r">${fmt((+l.qty || 0) * (m ? m.cost : 0))}</td><td><button class="sm sec" data-rm="${i}">✕</button></td></tr>`; }).join('')}</table></div>
     <button class="sm sec" data-a="addline" style="margin-top:8px">+ Add material</button>
     <div class="tot g"><span>Material cost of one ${esc(item.name)} (all-sizes lines)</span><span id="rcost">${fmt(cost())}</span></div>
     <p class="mut">Selling price ${fmt(item.price)}${cost() > 0 && item.price > 0 ? ` · material cost is ${Math.round(cost() / item.price * 100)}% of the price` : ''}. Tip: use “Save &amp; use as item cost” so profit reports use this cost.</p>
     <div class="mfoot"><button class="sec" data-a="x">Cancel</button>${cur.lines.length ? '<button class="bad" data-a="clear">Remove recipe</button>' : ''}<button class="sec" data-a="save">Save</button><button class="ok" data-a="savecost">Save &amp; use as item cost</button></div>`;
  };
  draw();
  b.onchange = e => { const t = e.target; if (t.dataset.f && t.tagName === 'SELECT') { lines[+t.dataset.i][t.dataset.f] = t.value; draw(); } };
  b.oninput = e => { const t = e.target; if (t.dataset.f === 'qty') { lines[+t.dataset.i].qty = t.value; const m = mm(lines[+t.dataset.i].material_id); t.closest('tr').children[t.closest('tr').children.length - 2].textContent = fmt((+t.value || 0) * (m ? m.cost : 0)); const c = $('#rcost', b); if (c) c.textContent = fmt(cost()); } };
  b.onclick = safe(async e => {
    const a = e.target.closest('[data-a],[data-rm]'); if (!a) return;
    if (a.dataset.rm !== undefined) { lines.splice(+a.dataset.rm, 1); if (!lines.length) lines.push({ size: '', material_id: '', qty: '' }); draw(); return; }
    const k = a.dataset.a;
    if (k === 'addline') { lines.push({ size: '', material_id: '', qty: '' }); draw(); }
    else if (k === 'x') closeModal();
    else if (k === 'clear') { if (!await confirmBox('Remove this recipe? Sales will stop taking materials off stock for this item.', 'Remove recipe')) return; await api('/recipes/' + item.id, 'PUT', { lines: [] }); closeModal(); toast('Recipe removed', 'ok'); after(); }
    else if (k === 'save' || k === 'savecost') {
      const ok = lines.filter(l => l.material_id && +l.qty > 0); if (!ok.length) throw new Error('Add at least one material and quantity');
      await api('/recipes/' + item.id, 'PUT', { lines: ok });
      if (k === 'savecost') { const r = await api(`/recipes/${item.id}/apply-cost`, 'POST'); toast(`Recipe saved. Item cost set to ${fmt(r.cost)}`, 'ok'); await loadLookups(); } else toast('Recipe saved', 'ok');
      closeModal(); after();
    }
  });
}
route('recipes', 'Recipes', 'manager', async el => {
  const st = { q: '', only: false };
  const draw = safe(async () => {
    const [rec, mats] = await Promise.all([api('/recipes'), api('/materials')]), by = Object.fromEntries(rec.map(r => [r.item_id, r]));
    const items = [...L.items].filter(i => i.active && (!st.q || i.name.toLowerCase().includes(st.q.toLowerCase())) && (!st.only || by[i.id])).sort((a, b) => a.name.localeCompare(b.name));
    el.innerHTML = `<div class="card"><h3>Recipes — what each item uses up</h3><p class="mut">Pick an item and say how much milk, sugar, tea… one serving uses. From then on every sale takes those amounts off your <a href="#/materials">material stock</a> automatically, and cancelling (voiding) a sale puts them back.</p>
     ${mats.length ? '' : '<p class="down"><b>Add your materials first</b> (Inventory → Materials).</p>'}
     <div class="row"><div><label>Search item</label><input id="rq" value="${esc(st.q)}"></div><div class="auto"><label class="chk" style="margin:0 0 8px"><input type="checkbox" id="ro" ${st.only ? 'checked' : ''}> Only items with a recipe</label></div></div>
     <div class="tbl"><table><tr><th>Item</th><th>Uses</th><th class="r">Material cost</th><th class="r">Price</th><th></th></tr>
     ${items.map(i => { const r = by[i.id]; return `<tr><td><b>${esc(i.name)}</b></td><td>${r ? r.lines.map(l => `${esc(l.material_name)} ${l.qty}${l.unit_name ? ' ' + esc(l.unit_name) : ''}${l.size ? ' <small class="mut">(' + esc(l.size) + ')</small>' : ''}`).join(', ') : '<span class="mut">no recipe</span>'}</td><td class="r">${r ? fmt(r.cost) : ''}</td><td class="r">${fmt(i.price)}</td><td class="acts r"><button class="sm sec" data-id="${i.id}">${r ? 'Edit recipe' : '+ Set recipe'}</button></td></tr>`; }).join('') || '<tr><td colspan="5" class="empty">No items.</td></tr>'}</table></div></div>`;
    const q = $('#rq', el); let t; q.oninput = () => { clearTimeout(t); t = setTimeout(async () => { st.q = q.value; const p = q.value.length; await draw(); const n = $('#rq', el); n.focus(); n.setSelectionRange(p, p); }, 250); };
    $('#ro', el).onchange = e => { st.only = e.target.checked; draw(); };
    el.onclick = safe(async e => { const bt = e.target.closest('button[data-id]'); if (bt) await recipeModal(L.items.find(i => i.id === +bt.dataset.id), draw); });
  });
  await draw();
});

/* ---------- Materials report ---------- */
route('mat-report', 'Materials Report', 'manager', async el => {
  const st = { from: today().slice(0, 8) + '01', to: today() };
  const load = safe(async () => {
    const D = await api(`/inventory/materials-report?from=${st.from}&to=${st.to}`);
    $('#mbody', el).innerHTML = `<div class="stats">${invStat('Stock value (at cost)', fmt(D.value))}${invStat('Cost of materials used', fmt(D.consumed_cost), 'in sales + issued')}${invStat('Low / out', D.low.length, '', D.low.length ? 'down' : '')}</div>
     <div class="card"><h3>Bought, used and left</h3>${invTbl(['Material', 'Bought', 'Used in sales', 'Issued / used', 'Wasted', 'Counts / adjust', 'In stock now', 'Value'], D.rows, r => [`<b>${esc(r.name)}</b><br><small class="mut">${esc(r.grp)}</small>`, r.bought, r.used_in_sales, r.used_manual, r.wasted, r.adjusted, `<b class="${r.now <= r.reorder_level ? 'down' : ''}">${r.now}</b>${r.unit_name ? ' ' + esc(r.unit_name) : ''}`, fmt(r.now * r.cost)])}
     <p style="margin-top:8px"><button class="sec sm" id="mcsv">⬇ Export CSV</button></p></div>`;
    $('#mcsv', el).onclick = () => csvDownload(`materials_${st.from}_${st.to}.csv`, ['Material', 'Type', 'Bought', 'Used in sales', 'Issued', 'Wasted', 'Adjust', 'Now', 'Cost', 'Value'], D.rows.map(r => [r.name, r.grp, r.bought, r.used_in_sales, r.used_manual, r.wasted, r.adjusted, r.now, r.cost, r.now * r.cost]));
  });
  el.innerHTML = `<div class="card">${invRangeBar(st)}</div><div id="mbody"></div>`;
  const pick = invRangeWire(el, st, load); el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => pick(b.dataset.r)); await load();
});
