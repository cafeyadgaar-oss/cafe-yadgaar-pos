'use strict';
/* ====================== shared helpers ====================== */
const ENTRY = { sale: 'Credit sale', payment: 'Payment received', return: 'Return', void: 'Order voided', adjust: 'Adjustment', refund: 'Refund paid out' };
const waLink = (phone, text) => {
  let n = String(phone || '').replace(/\D/g, ''); if (!n) return '';
  if (n.startsWith('00')) n = n.slice(2); else if (n.startsWith('0')) n = (L.settings.country_code || '92') + n.slice(1);
  return 'https://wa.me/' + n + '?text=' + encodeURIComponent(text);
};
const reminderText = (name, bal) => `Assalam o Alaikum ${name}, this is a reminder from ${L.settings.shop_name}. Your outstanding balance is ${fmt(bal)}. Kindly clear it at your earliest convenience. Thank you!`;
const ageBadge = d => `<span class="pill ${d <= 7 ? 'ok' : d <= 30 ? 'warn' : 'bad'}">${d} day${d === 1 ? '' : 's'}</span>`;
const docWrap = inner => `<div class="doc">${inner}</div>`;

function statementHTML(d) {
  const S = L.settings, c = d.customer;
  return `<div class="rc"><div class="c big">${esc(S.shop_name)}</div><div class="c"><b>UDHAAR STATEMENT</b></div><hr>
  <div><b>${esc(c.name)}</b> ${esc(c.phone || '')}</div><div>${dt(Date.now())}</div><hr>
  ${d.entries.slice(-40).map(e => `<div class="l"><span>${new Date(e.ts).toLocaleDateString()} ${esc(ENTRY[e.type])}${e.sale_no ? ' #' + pad4(e.sale_no) : ''}</span><span>${e.amount > 0 ? '+' : ''}${e.amount}</span></div>`).join('')}<hr>
  <div class="l big"><span>BALANCE DUE</span><span>${esc(S.currency)} ${d.balance}</span></div><hr><div class="c">${esc(S.footer)}</div></div>`;
}
function paymentReceiptHTML(c, e, balance) {
  const S = L.settings;
  return `<div class="rc"><div class="c big">${esc(S.shop_name)}</div><div class="c">${esc(S.phone || '')}</div><hr><div class="c"><b>PAYMENT RECEIVED</b></div><hr>
  <div>Customer: ${esc(c.name)}</div><div>${dt(e.ts)}</div>${e.note ? `<div>Note: ${esc(e.note)}</div>` : ''}<hr>
  <div class="l big"><span>Paid (${esc(e.method)})</span><span>${esc(S.currency)} ${-e.amount}</span></div>
  <div class="l"><span>Balance remaining</span><span>${balance}</span></div><hr><div class="c">${esc(S.footer)}</div></div>`;
}
function docModal(html, title) {
  const b = modal(`${title ? `<h3>${esc(title)}</h3>` : ''}<div class="preview">${html}</div><div class="mfoot"><button class="sec" data-a="x">Close</button><button data-a="p">🖨 Print</button></div>`);
  b.onclick = e => { const a = e.target.closest('[data-a]'); if (!a) return; if (a.dataset.a === 'x') closeModal(); if (a.dataset.a === 'p') printHTML(html); };
}
function customerPicker(cb, title = 'Choose customer') {
  const b = modal(`<h3>${esc(title)}</h3><input id="cq" placeholder="Search by name or phone…" autocomplete="off"><div id="cl" style="margin:10px 0;max-height:45vh;overflow:auto"></div><div class="mfoot"><button class="sec" data-a="x">Close</button></div>`);
  let rows = [];
  const load = safe(async () => {
    rows = await api('/customers?q=' + encodeURIComponent($('#cq', b).value));
    $('#cl', b).innerHTML = rows.slice(0, 40).map(c => `<div class="opt" style="cursor:pointer" data-id="${c.id}"><span><b>${esc(c.name)}</b><br><small class="mut">${esc(c.phone || '')}</small></span><span>${c.balance > 0 ? 'owes ' + fmt(c.balance) : ''}</span></div>`).join('') || '<p class="mut">No customers found. Add them under Customers first.</p>';
  });
  let t; $('#cq', b).oninput = () => { clearTimeout(t); t = setTimeout(load, 200); }; $('#cq', b).focus(); load();
  b.onclick = e => { const r = e.target.closest('[data-id]'); if (r) { closeModal(); cb(rows.find(c => c.id === +r.dataset.id)); } if (e.target.closest('[data-a="x"]')) closeModal(); };
}

/* ====================== Udhaar ====================== */
async function statementModal(cid, after) {
  const d = await api('/udhaar/customers/' + cid), c = d.customer;
  const b = modal(`<h3>${esc(c.name)} <small class="mut">${esc(c.phone || '')}</small></h3>
   <div class="stats" style="margin-bottom:8px"><div class="stat"><small>Balance due</small><b class="${d.balance > 0 ? 'down' : ''}">${fmt(d.balance)}</b></div><div class="stat"><small>Credit limit</small><b>${c.credit_limit ? fmt(c.credit_limit) : 'No limit'}</b></div></div>
   <div class="tbl" style="max-height:42vh"><table><tr><th>Date</th><th>Details</th><th class="r">Amount</th><th class="r">Balance</th></tr>
   ${[...d.entries].reverse().map(e => `<tr><td>${dt(e.ts)}</td><td>${esc(ENTRY[e.type])}${e.sale_no ? ' #' + pad4(e.sale_no) : ''}${e.method && e.type !== 'sale' ? ' · ' + esc(e.method) : ''}${e.type === 'sale' && e.credit_due !== undefined ? (e.credit_due <= 0.005 ? ' <span class="pill ok">cleared</span>' : e.credit_paid > 0.005 ? ` <span class="pill warn">part paid · due ${fmt(e.credit_due)}</span>` : ' <span class="pill bad">unpaid</span>') : ''}${e.note ? `<br><small class="mut">${esc(e.note)}</small>` : ''}</td>
   <td class="r ${e.amount > 0 ? 'down' : 'up'}">${e.amount > 0 ? '+' : '−'} ${fmt(Math.abs(e.amount))}</td><td class="r">${fmt(e.balance)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No entries yet.</td></tr>'}</table></div>
   <div class="mfoot" style="flex-wrap:wrap"><button class="sec" data-a="x">Close</button><button class="sec" data-a="print">🖨 Print</button>
   ${d.balance > 0 && c.phone ? '<button class="sec" data-a="wa">💬 WhatsApp reminder</button>' : ''}${can('manager') ? '<button class="sec" data-a="adj">± Adjust</button>' : ''}${d.balance > 0 ? '<button class="ok" data-a="pay">Receive payment</button>' : ''}</div>`, 'wide');
  b.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'x') closeModal();
    if (a.dataset.a === 'print') printHTML(statementHTML(d));
    if (a.dataset.a === 'wa') window.open(waLink(c.phone, reminderText(c.name, d.balance)), '_blank');
    if (a.dataset.a === 'pay') { closeModal(); receivePaymentModal(cid, after); }
    if (a.dataset.a === 'adj') { closeModal(); adjustModal(cid, after); }
  });
}
async function receivePaymentModal(cid, after) {
  const d = await api('/udhaar/customers/' + cid), c = d.customer;
  if (d.balance <= 0.005) return toast('Nothing is outstanding for this customer', 'err');
  let method = 'Cash', busy = false;
  const b = modal(`<h3>Receive payment · ${esc(c.name)}</h3><div class="tot g" style="border:0;margin:0"><span>Balance due</span><span>${fmt(d.balance)}</span></div>
   <label>Amount received</label><input id="pa" type="number" min="0" step="any" value="${d.balance}"><div class="quick"><button class="sec sm" data-v="${d.balance}">Full amount</button>${d.balance >= 200 ? `<button class="sec sm" data-v="${Math.round(d.balance / 2)}">Half</button>` : ''}</div>
   <label>Method</label><div class="paym" style="grid-template-columns:repeat(${d.waiter_id ? 2 : 3},1fr)">${(d.waiter_id ? ['Cash', 'Online'] : ['Cash', 'Card', 'Online']).map(m => `<button data-m="${m}" class="${m === method ? 'on' : ''}">${m}</button>`).join('')}</div>
   <label>Note (optional)</label><input id="pn" placeholder="e.g. paid by his brother">
   <div class="tot" style="margin-top:10px"><span>Balance after this payment</span><b id="pafter">${fmt(0)}</b></div>
   <div class="mfoot"><button class="sec" data-a="x">Cancel</button><button class="ok" data-a="ok">Save payment</button></div>`);
  const pa = $('#pa', b), upd = () => { $('#pafter', b).textContent = fmt(Math.max(0, d.balance - (+pa.value || 0))); };
  pa.oninput = upd; upd(); pa.focus(); pa.select();
  b.onclick = safe(async e => {
    const t = e.target;
    if (t.dataset.m) { method = t.dataset.m; $$('.paym button', b).forEach(x => x.classList.toggle('on', x === t)); }
    if (t.dataset.v) { pa.value = t.dataset.v; upd(); }
    const a = t.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'x') closeModal();
    if (a.dataset.a === 'ok' && !busy) {
      busy = true; a.disabled = true;
      try {
        const r = await api('/udhaar/payments', 'POST', { customer_id: cid, amount: +pa.value, method, note: $('#pn', b).value });
        closeModal(); toast('Payment saved', 'ok'); if (after) after();
        docModal(paymentReceiptHTML(c, r.entry, r.balance), 'Payment received');
      } catch (err) { busy = false; a.disabled = false; throw err; }
    }
  });
}
function adjustModal(cid, after) {
  formModal('Adjust udhaar balance', [{ k: 'amount', label: 'Amount (+ customer owes more, − reduces what they owe)', ph: 'e.g. 1500 for an old balance, or -500' }, { k: 'note', label: 'Note (required)', ph: 'e.g. opening balance from old register' }], {},
    async v => { const n = +v.amount; if (!n) throw new Error('Enter an amount like 1500 or -500'); await api('/udhaar/adjust', 'POST', { customer_id: cid, amount: n, note: v.note }); closeModal(); toast('Balance adjusted', 'ok'); if (after) after(); });
}
route('udhaar', 'Udhaar (Credit)', 'cashier', async el => {
  const st = { q: '', all: false };
  const draw = safe(async () => {
    const rows = await api(`/udhaar?q=${encodeURIComponent(st.q)}${st.all ? '&all=1' : ''}`);
    const owing = rows.filter(r => r.balance > 0.005), total = owing.reduce((a, r) => a + r.balance, 0);
    const overdue = owing.reduce((a, r) => a + r.buckets.d31_60 + r.buckets.d61, 0), over = owing.filter(r => r.credit_limit > 0 && r.balance > r.credit_limit).length;
    el.innerHTML = `<div class="stats"><div class="stat"><small>Total udhaar outstanding</small><b class="${total > 0 ? 'down' : ''}">${fmt(total)}</b></div><div class="stat"><small>Customers owing</small><b>${owing.length}</b></div>
      <div class="stat"><small>Overdue more than 30 days</small><b class="${overdue > 0 ? 'down' : ''}">${fmt(overdue)}</b></div>${over ? `<div class="stat"><small>Over credit limit</small><b class="down">${over}</b></div>` : ''}</div>
     <div class="card"><div class="row"><div><label>Search customer</label><input id="uq" placeholder="Name or phone…" value="${esc(st.q)}"></div>
      <div class="auto"><label class="chk" style="margin:0 0 8px"><input type="checkbox" id="ua" ${st.all ? 'checked' : ''}> Show everyone with a ledger</label></div>
      ${can('manager') ? '<div class="auto"><button class="sec" data-a="open">+ Opening balance / adjustment</button></div>' : ''}<div class="auto"><button class="sec" data-a="print">🖨 Print list</button></div></div>
     <p class="mut" style="margin:6px 0 0">To sell on credit: on the Sell screen choose a customer, then Pay → <b>Udhaar</b>.</p>
     <div class="tbl" style="margin-top:8px"><table><tr><th>Customer</th><th class="r">Balance due</th><th class="r">Credit limit</th><th>Oldest unpaid</th><th>Last payment</th><th></th></tr>
     ${rows.map(r => `<tr><td><b>${esc(r.name)}</b><br><small class="mut">${esc(r.phone || '')}</small></td><td class="r ${r.balance > 0 ? 'down' : ''}"><b>${fmt(r.balance)}</b></td>
      <td class="r ${r.credit_limit > 0 && r.balance > r.credit_limit ? 'down' : ''}">${r.credit_limit ? fmt(r.credit_limit) : '—'}</td><td>${r.balance > 0.005 ? ageBadge(r.oldest_days) : ''}</td><td>${r.last_payment_ts ? dt(r.last_payment_ts) : '—'}</td>
      <td class="acts r">${r.balance > 0.005 ? `<button class="sm ok" data-a="pay" data-id="${r.id}">Receive</button>` : ''}<button class="sm sec" data-a="st" data-id="${r.id}">Statement</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No one owes anything. 🎉</td></tr>'}</table></div></div>`;
    let t; const q = $('#uq', el); q.oninput = () => { clearTimeout(t); t = setTimeout(async () => { st.q = q.value; const p = q.value.length; await draw(); const n = $('#uq', el); n.focus(); n.setSelectionRange(p, p); }, 250); };
    $('#ua', el).onchange = e => { st.all = e.target.checked; draw(); };
    el.onclick = safe(async e => {
      const a = e.target.closest('[data-a]'); if (!a || a.tagName === 'INPUT') return;
      if (a.dataset.a === 'pay') await receivePaymentModal(+a.dataset.id, draw);
      if (a.dataset.a === 'st') await statementModal(+a.dataset.id, draw);
      if (a.dataset.a === 'open') customerPicker(c => adjustModal(c.id, draw), 'Whose balance?');
      if (a.dataset.a === 'print') printHTML(docWrap(`<h2>${esc(L.settings.shop_name)} — Udhaar outstanding</h2><p>${dt(Date.now())}</p><table><tr><th>Customer</th><th>Phone</th><th class="r">Balance</th></tr>${owing.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.phone || '')}</td><td class="r">${fmt(r.balance)}</td></tr>`).join('')}<tr><th colspan="2">Total</th><th class="r">${fmt(total)}</th></tr></table>`));
    });
  });
  await draw();
});

/* ====================== Expenses ====================== */
route('expense-categories', 'Expense Categories', 'manager', crudPage({
  endpoint: 'expense-categories', title: 'Expense Categories', single: 'expense category', hint: 'Groups for your running costs (rent, salaries, bills…). Used in Expenses and the Profit & Loss report.',
  cols: [{ h: 'Name', f: r => esc(r.name) }, { h: 'Status', f: r => yes(r.active) }],
  fields: () => [{ k: 'name', label: 'Category name' }, activeField]
}));
const EXP_METHODS = ['Cash', 'Card', 'Online', 'Bank'];
function expenseForm(row, done) {
  formModal(row ? 'Edit expense' : 'Add expense', [
    { k: 'day', label: 'Date', type: 'date' },
    { k: 'category_id', label: 'Category', type: 'select', noblank: true, options: () => opts('expense-categories', c => c.active || (row && c.id === row.category_id)) },
    { k: 'amount', label: 'Amount', type: 'number', step: 'any' },
    { k: 'method', label: 'Paid from / by', type: 'select', noblank: true, options: () => EXP_METHODS.map(m => ({ v: m, l: m === 'Cash' ? 'Cash (from the drawer)' : m })) },
    { k: 'payee', label: 'Paid to (person / shop)', ph: 'e.g. K-Electric, landlord, Ali (helper)' },
    { k: 'supplier_id', label: 'Supplier (optional)', type: 'select', options: () => opts('suppliers') },
    { k: 'note', label: 'Note', type: 'textarea' }
  ], row || { day: today(), method: 'Cash' }, async v => {
    await api(row ? '/expenses/' + row.id : '/expenses', row ? 'PUT' : 'POST', v); closeModal(); toast('Expense saved', 'ok'); done();
  });
}
route('expenses', 'Expenses', 'manager', async el => {
  const st = { from: today().slice(0, 8) + '01', to: today(), cat: '', q: '' };
  let rows = [];
  const draw = safe(async () => {
    const p = new URLSearchParams({ from: st.from, to: st.to }); if (st.cat) p.set('category_id', st.cat); if (st.q) p.set('q', st.q);
    rows = await api('/expenses?' + p);
    const total = rows.reduce((a, r) => a + r.amount, 0), by = {};
    for (const r of rows) by[r.category_name] = (by[r.category_name] || 0) + r.amount;
    $('#ebody', el).innerHTML = `<div class="stats"><div class="stat"><small>Total expenses</small><b>${fmt(total)}</b><span class="d mut">${rows.length} entries</span></div>
      ${Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `<div class="stat"><small>${esc(k)}</small><b>${fmt(v)}</b></div>`).join('')}</div>
      <div class="tbl"><table><tr><th>Date</th><th>Category</th><th>Paid to</th><th>Paid by</th><th>Note</th><th class="r">Amount</th><th></th></tr>
      ${rows.map(r => `<tr><td>${r.day}</td><td>${esc(r.category_name)}</td><td>${esc(r.payee || r.supplier_name || '')}</td><td>${esc(r.method)}</td><td>${esc(r.note || '')}</td><td class="r"><b>${fmt(r.amount)}</b></td>
      <td class="acts r"><button class="sm sec" data-a="edit" data-id="${r.id}">Edit</button><button class="sm bad" data-a="del" data-id="${r.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">No expenses in this period.</td></tr>'}</table></div>`;
  });
  el.innerHTML = `<div class="card"><div class="row"><div><label>From</label><input type="date" id="ef" value="${st.from}"></div><div><label>To</label><input type="date" id="et" value="${st.to}"></div>
    <div><label>Category</label><select id="ec"><option value="">All categories</option>${opts('expense-categories').map(o => `<option value="${o.v}">${esc(o.l)}</option>`).join('')}</select></div><div><label>Search payee / note</label><input id="eq"></div>
    <div class="auto"><button data-a="add">+ Add expense</button></div><div class="auto"><button class="sec" data-a="csv">⬇ CSV</button></div></div>
    <p class="mut" style="margin:8px 0 0">Record rent, salaries, bills, repairs, ingredients you buy and other running costs. <a href="#/expense-categories">Manage categories</a></p></div><div id="ebody"></div>`;
  const bind = (id, k) => $('#' + id, el).onchange = e => { st[k] = e.target.value; draw(); };
  bind('ef', 'from'); bind('et', 'to'); bind('ec', 'cat'); let t; $('#eq', el).oninput = e => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; draw(); }, 250); };
  el.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'add') expenseForm(null, draw);
    if (a.dataset.a === 'edit') expenseForm(rows.find(r => r.id === +a.dataset.id), draw);
    if (a.dataset.a === 'del') { const r = rows.find(x => x.id === +a.dataset.id); if (await confirmBox(`Delete this ${fmt(r.amount)} ${r.category_name} expense?`, 'Delete')) { await api('/expenses/' + r.id, 'DELETE'); toast('Deleted', 'ok'); draw(); } }
    if (a.dataset.a === 'csv') csvDownload(`expenses_${st.from}_${st.to}.csv`, ['Date', 'Category', 'Paid to', 'Paid by', 'Note', 'Amount'], rows.map(r => [r.day, r.category_name, r.payee || r.supplier_name || '', r.method, r.note || '', r.amount]));
  });
  await draw();
});

/* ====================== Reports hub ====================== */
const REPORT_TABS = [['summary', 'Sales Summary'], ['items', 'Items'], ['categories', 'Categories'], ['daily', 'Daily'], ['hourly', 'Hourly'], ['pnl', 'Profit & Loss'], ['cashflow', 'Cash Flow'], ['closing', 'Day Closing'], ['expenses', 'Expenses'], ['udhaar', 'Udhaar'], ['stock', 'Stock']];
const SALES_TABS = ['summary', 'items', 'categories', 'daily', 'hourly'];
const REPORT_EP = { pnl: 'pnl', cashflow: 'cashflow', expenses: 'expenses', udhaar: 'udhaar', stock: 'stock' };

async function reportsPage(el, first) {
  const st = { from: today(), to: today(), tab: first, cday: today() };
  let D = null;
  const range = (a, b) => { st.from = a; st.to = b; load(); };
  const tbl = (head, rows, fn, foot) => `<div class="tbl"><table><tr>${head.map((h, i) => `<th class="${i ? 'r' : ''}">${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${fn(r).map((c, i) => `<td class="${i ? 'r' : ''}">${c}</td>`).join('')}</tr>`).join('') || `<tr><td class="empty" colspan="${head.length}">No data.</td></tr>`}${foot || ''}</table></div>`;
  const sec = (title, rows, label) => `<div class="card"><h3>${title}</h3>${tbl([label, 'Orders', 'Amount'], rows, r => [esc(TYPE[r.k] || r.k), r.n, fmt(r.t)])}</div>`;
  const stat = (label, val, sub, cls) => `<div class="stat"><small>${label}</small><b class="${cls || ''}">${val}</b>${sub ? `<span class="d mut">${sub}</span>` : ''}</div>`;
  const lrow = (label, val, cls = '', note = '') => `<tr class="${cls}"><td>${label}${note ? `<br><small class="mut">${note}</small>` : ''}</td><td class="r">${val}</td></tr>`;
  let printable = '', csv = null;

  const views = {
    summary() {
      const s = D.summary;
      return `<div class="stats">${stat('Net sales', fmt(s.net), `after ${fmt(s.returns)} refunds`)}${stat('Orders', s.orders, 'avg ' + fmt(s.avg))}${stat('Gross (before discounts)', fmt(s.gross))}${stat('Discounts &amp; promotions', fmt(s.line_promo + s.discount))}${stat(esc(L.settings.tax_label), fmt(s.tax))}${stat('Service + delivery', fmt(s.service + s.delivery))}</div>
      <div class="grid2">${sec('By payment method', D.byMethod, 'Method')}${sec('By order type', D.byType, 'Type')}${sec('By cashier', D.byUser, 'Cashier')}${sec('By waiter', D.byWaiter, 'Waiter')}</div>
      <p class="mut">"Udhaar" in the payment table means sold on credit (money not yet collected). See the Cash Flow tab for money actually received.</p>`;
    },
    items() { csv = [['Item', 'Qty', 'Sales'], D.byItem.map(r => [r.k, r.n, r.t])]; return `<div class="card"><h3>Items sold</h3>${tbl(['Item', 'Qty', 'Sales'], D.byItem, r => [esc(r.k), r.n, fmt(r.t)])}<p class="mut">Item sales are before bill-level discount, tax and service charge.</p></div>`; },
    categories() { csv = [['Category', 'Qty', 'Sales'], D.byCategory.map(r => [r.k, r.n, r.t])]; return `<div class="card"><h3>Sales by category</h3>${hbars(D.byCategory)}</div><div class="card">${tbl(['Category', 'Qty', 'Sales'], D.byCategory, r => [esc(r.k), r.n, fmt(r.t)])}</div>`; },
    daily() { csv = [['Date', 'Orders', 'Sales'], D.byDay.map(r => [r.k, r.n, r.t])]; return `<div class="card"><h3>Daily sales</h3>${D.byDay.length ? bars(D.byDay, r => r.k.slice(5), r => r.t) : '<p class="mut">No data.</p>'}</div><div class="card">${tbl(['Date', 'Orders', 'Sales'], D.byDay, r => [r.k, r.n, fmt(r.t)])}</div>`; },
    hourly() { csv = [['Hour', 'Orders', 'Sales'], D.byHour.map(r => [r.k, r.n, r.t])]; return `<div class="card"><h3>Sales by hour of day (busiest times)</h3>${D.byHour.length ? bars(D.byHour, r => r.k + 'h', r => r.t) : '<p class="mut">No data.</p>'}</div><div class="card">${tbl(['Hour', 'Orders', 'Sales'], D.byHour, r => [String(r.k).padStart(2, '0') + ':00', r.n, fmt(r.t)])}</div>`; },

    pnl() {
      const p = D;
      const table = `<table class="pl">${lrow('Gross sales (at menu prices)', fmt(p.gross))}${lrow('− Promotions &amp; discounts', '− ' + fmt(p.promotions + p.discounts))}${lrow('+ Service charge &amp; delivery income', fmt(p.service + p.delivery))}${lrow('− Returns / refunds (excluding tax)', '− ' + fmt(p.returns))}
        ${lrow('NET REVENUE', fmt(p.net_revenue), 'sub')}${lrow('− Cost of goods sold', '− ' + fmt(p.cogs), '', 'Item cost prices × quantity sold')}${p.wastage ? lrow('− Wastage / stock written off', '− ' + fmt(p.wastage), '', 'Spoiled or spilled stock recorded on the Stock page') : ''}${lrow('GROSS PROFIT', `${fmt(p.gross_profit)} <small class="mut">(${p.margin}% margin)</small>`, 'sub')}
        ${p.expenses.map(e => lrow('&nbsp;&nbsp;' + esc(e.k), '− ' + fmt(e.t))).join('')}${lrow('− Total expenses', '− ' + fmt(p.expenses_total), 'sub')}
        ${lrow('NET PROFIT', fmt(p.net_profit), 'grand ' + (p.net_profit < 0 ? 'loss' : ''))}</table>`;
      printable = docWrap(`<h2>${esc(L.settings.shop_name)} — Profit &amp; Loss</h2><p>${p.from} to ${p.to}</p>${table}<p>Tax collected (not income): ${fmt(p.tax_collected)}</p>`);
      csv = [['Line', 'Amount'], [['Gross sales', p.gross], ['Promotions', -p.promotions], ['Discounts', -p.discounts], ['Service + delivery', p.service + p.delivery], ['Returns (ex tax)', -p.returns], ['Net revenue', p.net_revenue], ['Cost of goods sold', -p.cogs], ['Gross profit', p.gross_profit], ...p.expenses.map(e => ['Expense: ' + e.k, -e.t]), ['Total expenses', -p.expenses_total], ['Net profit', p.net_profit]]];
      return `<div class="stats">${stat('Net revenue', fmt(p.net_revenue), p.orders + ' orders')}${stat('Gross profit', fmt(p.gross_profit), p.margin + '% margin')}${stat('Expenses', fmt(p.expenses_total))}${stat('NET PROFIT', fmt(p.net_profit), '', p.net_profit < 0 ? 'down' : 'up')}</div>
      <div class="card"><div class="row"><h3 class="auto" style="margin:0">Profit &amp; Loss statement</h3><div></div><div class="auto"><button class="sec sm" data-a="print">🖨 Print</button></div></div>${table}
      <div class="grid2" style="margin-top:12px"><div class="stat"><small>Tax collected (belongs to the government, not income)</small><b>${fmt(p.tax_collected)}</b></div><div class="stat"><small>Credit sales in this period · total udhaar outstanding now</small><b>${fmt(p.credit_sales)} · ${fmt(p.outstanding)}</b></div></div>
      ${p.items_without_cost ? `<p class="down"><b>Heads up:</b> ${p.items_without_cost} sold item line(s) have no cost price, so profit looks higher than it really is. Enter each item's cost in Catalog → Items.</p>` : ''}
      <p class="mut">Revenue counts sales when they are made, including udhaar (credit) sales. Rent, salaries and bills go in Expenses. Ingredient costs come from item cost prices, so avoid also entering the same ingredients as an expense.</p></div>`;
    },
    cashflow() {
      const c = D, T = k => c.methods.reduce((a, m) => a + m[k], 0);
      csv = [['Method', 'Sales', 'Udhaar collected', 'Refunds', 'Expenses', 'Net'], c.methods.map(m => [m.method, m.sales, m.udhaar, m.refunds, m.expenses, m.net])];
      return `<div class="stats">${stat('Net money movement', fmt(c.total_net), 'all methods', c.total_net < 0 ? 'down' : 'up')}${stat('Credit (udhaar) given', fmt(c.credit_given), 'not cash')}${stat('Udhaar collected', fmt(c.credit_recovered))}${stat('Credit reduced by returns/voids', fmt(c.credit_reduced))}</div>
      <div class="card"><h3>Money in and out by payment method</h3>${tbl(['Method', 'Sales received', 'Udhaar collected', 'Refunds paid', 'Expenses paid', 'Net'], c.methods, m => [m.method, fmt(m.sales), fmt(m.udhaar), '− ' + fmt(m.refunds), '− ' + fmt(m.expenses), `<b class="${m.net < 0 ? 'down' : ''}">${fmt(m.net)}</b>`], `<tr><th>Total</th><th class="r">${fmt(T('sales'))}</th><th class="r">${fmt(T('udhaar'))}</th><th class="r">− ${fmt(T('refunds'))}</th><th class="r">− ${fmt(T('expenses'))}</th><th class="r">${fmt(c.total_net)}</th></tr>`)}
      <p class="mut">Sales sold on udhaar are not counted as money received until the customer pays. "Bank" is for expenses paid by bank transfer or cheque.</p></div>`;
    },
    closing() {
      const c = D.cash, sav = D.saved, opening = sav ? sav.opening : D.suggested_opening;
      csv = [['Day', 'Opening', 'Expected', 'Counted', 'Difference', 'Note'], D.history.map(h => [h.day, h.opening, h.expected, h.counted, h.diff, h.note || ''])];
      const table = `<table class="pl">${lrow('Opening cash in drawer', `<input id="co" type="number" min="0" step="any" value="${opening}" style="width:130px;text-align:right">`)}${lrow('+ Cash sales', fmt(c.sales))}${lrow('+ Udhaar collected in cash', fmt(c.udhaar))}${lrow('− Cash refunds', '− ' + fmt(c.refunds))}${lrow('− Cash expenses', '− ' + fmt(c.expenses))}${lrow('EXPECTED CASH IN DRAWER', `<span id="cex">${fmt(opening + c.net)}</span>`, 'sub')}</table>`;
      return `<div class="card" style="max-width:820px"><div class="row"><div class="auto"><label>Day</label><input type="date" id="cd" value="${st.cday}"></div><div><h3 style="margin:22px 0 0">End-of-day cash closing</h3></div></div>${table}
        <div class="row" style="margin-top:12px"><div><label>Cash counted</label><input id="cc" type="number" min="0" step="any" value="${sav ? sav.counted : ''}" placeholder="Count the drawer and type it here"></div><div><label>Difference</label><div id="cdiff" style="font-size:22px;font-weight:700;padding:6px 0">—</div></div></div>
        <label>Note</label><input id="cn" value="${esc(sav ? sav.note : '')}" placeholder="e.g. short Rs 50, gave change to rider">
        <div class="mfoot"><button class="sec" data-a="print">🖨 Print</button><button data-a="saveclose">${sav ? 'Update' : 'Save'} day closing</button></div>
        ${sav ? `<p class="mut">Saved ${dt(sav.ts)}.</p>` : ''}
        <h3 style="margin-top:14px">Other payment methods today</h3>${tbl(['Method', 'Net movement'], D.others.filter(m => m.method !== 'Bank'), m => [m.method, fmt(m.net)])}
        <p class="mut">Credit given today: ${fmt(D.credit_given)} · Udhaar collected today: ${fmt(D.credit_recovered)}</p></div>
        <div class="card"><h3>Closing history</h3>${tbl(['Day', 'Opening', 'Expected', 'Counted', 'Difference', 'Note'], D.history, h => [h.day, fmt(h.opening), fmt(h.expected), fmt(h.counted), `<b class="${h.diff < 0 ? 'down' : h.diff > 0 ? 'up' : ''}">${h.diff > 0 ? '+' : ''}${fmt(h.diff)}</b>`, esc(h.note || '')])}</div>`;
    },
    expenses() {
      const e = D;
      csv = [['Category', 'Entries', 'Amount'], e.byCategory.map(r => [r.k, r.n, r.t])];
      return `<div class="stats">${stat('Total expenses', fmt(e.total), e.count + ' entries')}${stat('Average per day', fmt(e.byDay.length ? e.total / e.byDay.length : 0), e.byDay.length + ' days with expenses')}</div>
      <div class="grid2"><div class="card"><h3>By category</h3>${hbars(e.byCategory)}</div><div class="card"><h3>By day</h3>${e.byDay.length ? bars(e.byDay, r => r.k.slice(5), r => r.t) : '<p class="mut">No data.</p>'}</div>
      <div class="card"><h3>Paid to (top 15)</h3>${tbl(['Payee', 'Entries', 'Amount'], e.byPayee, r => [esc(r.k), r.n, fmt(r.t)])}</div><div class="card"><h3>By payment method</h3>${tbl(['Method', 'Entries', 'Amount'], e.byMethod, r => [esc(r.k), r.n, fmt(r.t)])}</div></div>`;
    },
    stock() {
      const k = D;
      csv = [['Item', 'In stock', 'Alert at', 'Cost', 'Value'], k.items.map(r => [r.name, r.stock_qty, r.reorder_level, r.cost, r.value])];
      return `<div class="stats">${stat('Stock value (at cost)', fmt(k.value), k.items.length + ' tracked items')}${stat('Low / out of stock', k.low.length, '', k.low.length ? 'down' : '')}${stat('Purchased in period', fmt(k.purchased), k.purchase_count + ' purchases')}${stat('Wastage cost', fmt(k.wastage_cost), '', k.wastage_cost ? 'down' : '')}</div>
      <div class="card"><h3>Stock movement in the period</h3>${tbl(['Item', 'Sold', 'Purchased', 'Wasted', 'Other'], k.movement, r => [esc(r.k), Math.abs(r.sale), r.purchase, Math.abs(r.wastage), r.other])}</div>
      <div class="card"><h3>Current stock</h3>${tbl(['Item', 'In stock', 'Alert at', 'Cost', 'Value'], k.items, r => [`<span class="${r.stock_qty <= r.reorder_level ? 'down' : ''}">${esc(r.name)}</span>`, r.stock_qty, r.reorder_level, fmt(r.cost), fmt(r.value)])}</div>`;
    },
    udhaar() {
      const u = D;
      csv = [['Customer', 'Phone', 'Balance', '0-7 days', '8-30 days', '31-60 days', '61+ days', 'Credit limit'], u.rows.map(r => [r.name, r.phone || '', r.balance, r.buckets.d0_7, r.buckets.d8_30, r.buckets.d31_60, r.buckets.d61, r.credit_limit || ''])];
      printable = docWrap(`<h2>${esc(L.settings.shop_name)} — Udhaar ageing</h2><p>${dt(Date.now())}</p>${tbl(['Customer', 'Balance', '0-7 d', '8-30 d', '31-60 d', '61+ d'], u.rows, r => [esc(r.name), fmt(r.balance), fmt(r.buckets.d0_7), fmt(r.buckets.d8_30), fmt(r.buckets.d31_60), fmt(r.buckets.d61)])}`);
      return `<div class="stats">${stat('Total outstanding', fmt(u.outstanding), u.customers + ' customers', u.outstanding > 0 ? 'down' : '')}${stat('Credit given in period', fmt(u.given))}${stat('Collected in period', fmt(u.recovered))}${stat('Reduced by returns/voids', fmt(u.reduced))}${u.over_limit ? stat('Over credit limit', u.over_limit, '', 'down') : ''}</div>
      <div class="stats">${stat('Not yet due (0–7 days)', fmt(u.buckets.d0_7))}${stat('8–30 days', fmt(u.buckets.d8_30))}${stat('31–60 days', fmt(u.buckets.d31_60), '', u.buckets.d31_60 ? 'down' : '')}${stat('Over 60 days', fmt(u.buckets.d61), '', u.buckets.d61 ? 'down' : '')}</div>
      <div class="card"><div class="row"><h3 class="auto" style="margin:0">Who owes what (ageing)</h3><div></div><div class="auto"><button class="sec sm" data-a="print">🖨 Print</button></div></div>
      ${tbl(['Customer', 'Balance', '0–7 d', '8–30 d', '31–60 d', '61+ d', 'Limit'], u.rows, r => [`<b>${esc(r.name)}</b><br><small class="mut">${esc(r.phone || '')}</small>`, `<b>${fmt(r.balance)}</b>`, fmt(r.buckets.d0_7), fmt(r.buckets.d8_30), `<span class="${r.buckets.d31_60 ? 'down' : ''}">${fmt(r.buckets.d31_60)}</span>`, `<span class="${r.buckets.d61 ? 'down' : ''}">${fmt(r.buckets.d61)}</span>`, r.credit_limit ? fmt(r.credit_limit) : '—'])}
      <p class="mut">Ageing assumes each payment settles the oldest credit first. Open the Udhaar page to receive payments or send WhatsApp reminders.</p></div>`;
    }
  };

  const draw = () => {
    csv = null; printable = '';
    $('#rbody', el).innerHTML = views[st.tab]();
    $$('.tabs button', el).forEach(b => b.classList.toggle('on', b.dataset.t === st.tab));
    $('#title').textContent = REPORT_TABS.find(t => t[0] === st.tab)[1];
    $('#rangebox', el).style.display = st.tab === 'closing' ? 'none' : '';
    $('#csvbtn', el).style.display = csv ? '' : 'none';
    if (st.tab === 'closing') wireClosing();
  };
  const wireClosing = () => {
    const c = D.cash, upd = () => {
      const op = +$('#co', el).value || 0, ex = op + c.net; $('#cex', el).textContent = fmt(ex);
      const cc = $('#cc', el).value, d = $('#cdiff', el);
      if (cc === '') { d.textContent = '—'; d.className = ''; return; }
      const diff = Math.round((+cc - ex) * 100) / 100; d.textContent = (diff > 0 ? '+' : '') + fmt(diff) + (diff === 0 ? ' ✔ matches' : diff < 0 ? ' short' : ' over'); d.className = diff === 0 ? 'up' : 'down';
    };
    $('#co', el).oninput = upd; $('#cc', el).oninput = upd; upd();
    $('#cd', el).onchange = e => { st.cday = e.target.value || today(); load(); };
  };
  const load = safe(async () => {
    if (st.tab === 'closing') D = await api('/reports/closing?day=' + st.cday);
    else if (SALES_TABS.includes(st.tab)) D = await api(`/reports?from=${st.from}&to=${st.to}`);
    else D = await api(`/reports/${REPORT_EP[st.tab]}?from=${st.from}&to=${st.to}`);
    $('#rf', el).value = st.from; $('#rt', el).value = st.to; draw();
  });
  el.innerHTML = `<div class="card"><div class="row"><div id="rangebox" class="row" style="flex:3"><div><label>From</label><input type="date" id="rf"></div><div><label>To</label><input type="date" id="rt"></div>
    <div class="auto"><button class="sec sm" data-r="0,0">Today</button> <button class="sec sm" data-r="-1,-1">Yesterday</button> <button class="sec sm" data-r="-6,0">Last 7 days</button> <button class="sec sm" data-r="m">This month</button> <button class="sec sm" data-r="lm">Last month</button></div></div>
    <div class="auto"><button data-a="csv" id="csvbtn">⬇ Export CSV</button></div></div>
    <div class="chips tabs" style="margin-top:12px">${REPORT_TABS.map(([k, l]) => `<button data-t="${k}">${l}</button>`).join('')}</div></div><div id="rbody"></div>`;
  el.onclick = safe(async e => {
    const t = e.target.closest('[data-t]'); if (t) { st.tab = t.dataset.t; return load(); }
    const r = e.target.closest('[data-r]');
    if (r) {
      const v = r.dataset.r, now = new Date();
      if (v === 'm') return range(today().slice(0, 8) + '01', today());
      if (v === 'lm') { const a = new Date(now.getFullYear(), now.getMonth() - 1, 1), b = new Date(now.getFullYear(), now.getMonth(), 0); return range(a.toLocaleDateString('en-CA'), b.toLocaleDateString('en-CA')); }
      const [a, b] = v.split(',').map(Number); return range(dayOffset(a), dayOffset(b));
    }
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'csv' && csv) csvDownload(`report-${st.tab}-${st.from}_${st.to}.csv`, csv[0], csv[1]);
    if (a.dataset.a === 'print') {
      if (st.tab === 'closing') {
        const c = D.cash, op = +$('#co', el).value || 0, cc = $('#cc', el).value, ex = op + c.net;
        printHTML(docWrap(`<h2>${esc(L.settings.shop_name)} — Day closing ${st.cday}</h2><table class="pl">${lrow('Opening cash', fmt(op))}${lrow('+ Cash sales', fmt(c.sales))}${lrow('+ Udhaar collected (cash)', fmt(c.udhaar))}${lrow('− Cash refunds', '− ' + fmt(c.refunds))}${lrow('− Cash expenses', '− ' + fmt(c.expenses))}${lrow('Expected cash', fmt(ex), 'sub')}${cc !== '' ? lrow('Counted cash', fmt(+cc)) + lrow('Difference', fmt(+cc - ex), 'sub') : ''}</table><p>Closed by: ${esc(ME.name)} · ${dt(Date.now())}</p>`));
      } else if (printable) printHTML(printable);
    }
    if (a.dataset.a === 'saveclose') {
      await api('/closings', 'POST', { day: st.cday, opening: $('#co', el).value || 0, counted: $('#cc', el).value, note: $('#cn', el).value });
      toast('Day closing saved', 'ok'); load();
    }
  });
  $('#rf', el).onchange = e => { st.from = e.target.value; if (st.to < st.from) st.to = st.from; load(); };
  $('#rt', el).onchange = e => { st.to = e.target.value; if (st.to < st.from) st.from = st.to; load(); };
  await load();
}
route('reports', 'Sales Summary', 'manager', el => reportsPage(el, 'summary'));
route('pnl', 'Profit & Loss', 'manager', el => reportsPage(el, 'pnl'));
route('cashflow', 'Cash Flow', 'manager', el => reportsPage(el, 'cashflow'));
route('closing', 'Day Closing', 'manager', el => reportsPage(el, 'closing'));
route('expense-report', 'Expenses', 'manager', el => reportsPage(el, 'expenses'));
route('stock-report', 'Stock Report', 'manager', el => reportsPage(el, 'stock'));
route('udhaar-report', 'Udhaar', 'manager', el => reportsPage(el, 'udhaar'));
