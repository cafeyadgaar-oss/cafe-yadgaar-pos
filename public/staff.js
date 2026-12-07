'use strict';
/* ====================== Staff: people, attendance, payroll, loans ====================== */
const PAYT = { monthly: 'Monthly salary', daily: 'Daily wage' };
const ATT = { present: ['P', 'Present', 'ok'], absent: ['A', 'Absent', 'bad'], half: ['H', 'Half day', 'warn'], leave: ['L', 'Paid leave', 'blue'] };
const stMethods = () => ['Cash', 'Card', 'Online', 'Bank'].map(m => ({ v: m, l: m }));
const monthNow = () => today().slice(0, 7);
const monthName = m => new Date(+m.slice(0, 4), +m.slice(5) - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/* ---------- Staff list ---------- */
route('staff', 'Staff', 'admin', crudPage({
  endpoint: 'staff', title: 'Staff', single: 'staff member', write: 'admin',
  hint: 'Add everyone who works for you. Choose <b>Monthly salary</b> or <b>Daily wage</b>. Then mark attendance every day and pay from <b>Payroll</b>.',
  cols: [{ h: 'Name', f: r => `<b>${esc(r.name)}</b>` }, { h: 'Job', f: r => esc(r.job) }, { h: 'Pay type', f: r => PAYT[r.pay_type] }, { h: 'Rate', r: 1, f: r => fmt(r.rate) + (r.pay_type === 'daily' ? ' /day' : ' /month') }, { h: 'Phone', f: r => esc(r.phone) },
    { h: 'Loan balance', r: 1, f: r => r.loan > 0 ? `<b class="down">${fmt(r.loan)}</b>` : '—' }, { h: 'Status', f: r => yes(r.active) }],
  extra: [{ key: 'loan', label: 'Loan', cls: 'sec', run: (r, d) => staffLedger(r.id, d) }],
  fields: () => [{ k: 'name', label: 'Full name' }, { k: 'job', label: 'Job (cook, waiter, cleaner…)' }, { k: 'phone', label: 'Phone', type: 'tel' },
    { k: 'pay_type', label: 'Paid by', type: 'select', noblank: true, options: () => Object.entries(PAYT).map(([v, l]) => ({ v, l })) }, { k: 'rate', label: 'Monthly salary, or daily wage amount', type: 'number', step: 'any', def: 0 },
    { k: 'join_day', label: 'Joining date', type: 'date' }, { k: 'note', label: 'Note' }, activeField]
}));

/* ---------- Loans & advances ---------- */
async function staffLedger(id, after) {
  const d = await api(`/staff/${id}/loans`), s = d.staff;
  const b = modal(`<h3>${esc(s.name)} · loan account</h3><div class="tot"><span>Loan balance (they owe you)</span><span class="${d.balance > 0 ? 'down' : ''}">${fmt(d.balance)}</span></div>
    <div class="auto" style="margin:8px 0"><button data-a="loan">+ Give loan</button> <button class="sec" data-a="repay">Receive repayment</button></div>
    <div class="tbl" style="max-height:45vh"><table><tr><th>Date</th><th>Details</th><th class="r">Amount</th><th></th></tr>${d.rows.map(r => `<tr><td>${esc(r.day)}</td><td>${esc(r.note)}</td><td class="r"><b class="${r.amount > 0 ? 'down' : 'up'}">${r.amount > 0 ? '+' : '−'} ${fmt(Math.abs(r.amount))}</b></td><td>${r.payment_id ? '' : `<button class="sm sec" data-del="${r.id}">✕</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No loans yet.</td></tr>'}</table></div>
    <p class="mut">A loan is money you gave that the person pays back. Take repayments here, or deduct them from salary in Payroll. Advances (salary taken early) are separate, in Payroll.</p><div class="mfoot"><button class="sec" data-a="x">Close</button></div>`, 'wide');
  const reopen = () => { closeModal(); staffLedger(id, after); after && after(); };
  b.onclick = safe(async e => {
    const a = e.target.closest('[data-a]'), x = e.target.closest('[data-del]');
    if (x && await confirmBox('Delete this entry?', 'Delete')) { await api('/staff/loans/' + x.dataset.del, 'DELETE'); return reopen(); }
    if (!a) return; if (a.dataset.a === 'x') return closeModal();
    const kind = a.dataset.a;
    formModal(kind === 'loan' ? `Give loan to ${s.name}` : `Repayment from ${s.name}`, [{ k: 'amount', label: 'Amount', type: 'number', step: 'any' }, { k: 'day', label: 'Date', type: 'date', def: today() }, { k: 'note', label: 'Note (optional)' }], {},
      async v => { await api(`/staff/${id}/loan`, 'POST', { ...v, kind }); toast('Saved', 'ok'); reopen(); });
  });
}
route('staff-loans', 'Loans & Advances', 'admin', async el => {
  const rows = (await api('/staff/loans')).filter(r => r.active || r.loan), owed = rows.reduce((a, r) => a + Math.max(r.loan, 0), 0);
  el.innerHTML = `<div class="stats">${invStat('Staff owe you (loans)', fmt(owed), rows.filter(r => r.loan > 0).length + ' person(s)', owed ? 'down' : '')}</div><div class="card"><p class="mut">Loans are money lent to staff. Advances (salary paid early) are recorded in <a href="#/payroll">Payroll</a>.</p>
   <div class="tbl"><table><tr><th>Name</th><th>Job</th><th class="r">Loan balance</th><th></th></tr>${rows.map(r => `<tr><td><b>${esc(r.name)}</b></td><td>${esc(r.job)}</td><td class="r"><b class="${r.loan > 0 ? 'down' : ''}">${fmt(r.loan)}</b></td><td class="r"><button class="sm" data-id="${r.id}">Open account</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">Add staff first.</td></tr>'}</table></div></div>`;
  el.onclick = safe(async e => { const b = e.target.closest('[data-id]'); if (b) await staffLedger(+b.dataset.id, () => ROUTES['staff-loans'].render(el)); });
});

/* ---------- Attendance ---------- */
route('attendance', 'Attendance', 'manager', async el => {
  const st = { tab: 'day', day: today(), month: monthNow() };
  const save = (id, day, status, note) => api('/staff/attendance', 'POST', { day, marks: [{ staff_id: id, status, note }] });
  const draw = safe(async () => {
    el.innerHTML = `<div class="card"><div class="chips tabs"><button data-t="day" class="${st.tab === 'day' ? 'on' : ''}">Daily marking</button><button data-t="month" class="${st.tab === 'month' ? 'on' : ''}">Month sheet</button></div><div id="abody" style="margin-top:12px"></div></div>`;
    const box = $('#abody', el);
    if (st.tab === 'day') {
      const d = await api('/staff/attendance?day=' + st.day), rows = d.rows;
      box.innerHTML = `<div class="row"><div><label>Date</label><input type="date" id="ad" value="${st.day}"></div><div class="auto"><button class="sec sm" data-d="-1">◀ Yesterday</button> <button class="sec sm" data-d="0">Today</button></div><div class="auto"><button data-a="allp">✔ Mark everyone present</button></div></div>
      <p class="mut">${rows.filter(r => r.status).length} of ${rows.length} marked. Tap a button to mark; it saves at once. For monthly staff, days you don't mark count as present.</p>
      <div class="tbl"><table><tr><th>Name</th><th>Attendance</th><th>Note</th></tr>${rows.map(r => `<tr data-id="${r.id}"><td><b>${esc(r.name)}</b><br><small class="mut">${esc(r.job || '')} · ${PAYT[r.pay_type]}</small></td>
        <td class="acts">${Object.entries(ATT).map(([k, [c, l, cls]]) => `<button class="sm ${r.status === k ? cls : 'sec'}" data-s="${k}" title="${l}">${c} · ${l}</button>`).join('')}${r.status ? ' <button class="sm sec" data-s="">✕</button>' : ''}</td><td><input data-note value="${esc(r.note || '')}" placeholder="optional" ${r.status ? '' : 'disabled'}></td></tr>`).join('') || '<tr><td colspan="3" class="empty">No active staff. Add them in the Staff page.</td></tr>'}</table></div>`;
      $('#ad', el).onchange = e => { st.day = e.target.value || today(); draw(); };
      box.onclick = safe(async e => {
        const dd = e.target.closest('[data-d]'); if (dd) { const x = new Date(); x.setDate(x.getDate() + +dd.dataset.d); st.day = x.toLocaleDateString('en-CA'); return draw(); }
        if (e.target.closest('[data-a=allp]')) { await api('/staff/attendance', 'POST', { day: st.day, marks: rows.filter(r => !r.status).map(r => ({ staff_id: r.id, status: 'present' })) }); return draw(); }
        const b = e.target.closest('[data-s]'); if (!b) return; const tr = b.closest('tr'); await save(+tr.dataset.id, st.day, b.dataset.s, $('[data-note]', tr).value); draw();
      });
      box.onchange = safe(async e => { const n = e.target.closest('[data-note]'); if (!n) return; const tr = n.closest('tr'), r = rows.find(x => x.id === +tr.dataset.id); if (r && r.status) await save(r.id, st.day, r.status, n.value); });
    } else {
      const d = await api('/staff/attendance/month?month=' + st.month), cyc = ['', 'present', 'absent', 'half', 'leave'];
      const days = [...Array(d.days)].map((_, i) => `${st.month}-${String(i + 1).padStart(2, '0')}`);
      box.innerHTML = `<div class="row"><div><label>Month</label><input type="month" id="am" value="${st.month}"></div><div class="auto"><button class="sec" data-a="print">🖨 Print</button></div></div><p class="mut">Click a day to change it: blank → P → A → H → L → blank. (P present · A absent · H half day · L paid leave)</p>
      <div class="tbl" id="agrid"><table><tr><th>Name</th>${days.map(x => `<th class="c">${+x.slice(8)}</th>`).join('')}<th>P</th><th>A</th><th>H</th><th>L</th></tr>
      ${d.staff.map(s => `<tr data-id="${s.id}"><td style="white-space:nowrap"><b>${esc(s.name)}</b></td>${days.map(x => { const v = s.marks[x]; return `<td class="c ${v ? ATT[v][2] === 'ok' ? 'up' : ATT[v][2] === 'bad' ? 'down' : '' : ''}" data-cell="${x}" data-v="${v || ''}" style="cursor:pointer;min-width:26px">${v ? ATT[v][0] : '·'}</td>`; }).join('')}<td>${s.present}</td><td>${s.absent}</td><td>${s.half}</td><td>${s.leave}</td></tr>`).join('') || `<tr><td class="empty">No active staff.</td></tr>`}</table></div>`;
      $('#am', el).onchange = e => { st.month = e.target.value || monthNow(); draw(); };
      box.onclick = safe(async e => {
        if (e.target.closest('[data-a=print]')) return printHTML(`<div class="doc"><h2>${esc(L.settings.shop_name)} — Attendance ${monthName(st.month)}</h2>${$('#agrid', el).innerHTML.replace(/<table>/, '<table>')}</div>`);
        const c = e.target.closest('[data-cell]'); if (!c) return; const nxt = cyc[(cyc.indexOf(c.dataset.v) + 1) % cyc.length], tr = c.closest('tr');
        await save(+tr.dataset.id, c.dataset.cell, nxt, ''); draw();
      });
    }
    el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { st.tab = b.dataset.t; draw(); });
  });
  await draw();
});

/* ---------- Payroll ---------- */
function slipHTML(r, month, d) {
  return `<div class="doc"><h2>${esc(L.settings.shop_name)} — Pay slip</h2><h3>${esc(r.name)} ${r.job ? '· ' + esc(r.job) : ''}</h3><p>${monthName(month)} · ${PAYT[r.pay_type]} ${fmt(r.rate)}${r.pay_type === 'daily' ? ' per day' : ' per month'}</p>
   <table><tr><td>Present</td><td class="r">${r.present}</td></tr><tr><td>Half days</td><td class="r">${r.half}</td></tr><tr><td>Paid leave</td><td class="r">${r.leave}</td></tr><tr><td>Absent</td><td class="r">${r.absent}</td></tr>
   <tr><td><b>Earned this month</b></td><td class="r"><b>${fmt(r.earned)}</b></td></tr><tr><td>Advances taken</td><td class="r">− ${fmt(r.advances)}</td></tr><tr><td>Paid / loan deducted</td><td class="r">− ${fmt(r.paid_salary)}</td></tr>
   <tr><td><b>Still to pay</b></td><td class="r"><b>${fmt(r.due)}</b></td></tr>${r.bonus ? `<tr><td>Bonus paid</td><td class="r">${fmt(r.bonus)}</td></tr>` : ''}${r.loan ? `<tr><td>Loan balance remaining</td><td class="r">${fmt(r.loan)}</td></tr>` : ''}</table><p>Signature: ____________________</p></div>`;
}
route('payroll', 'Payroll', 'admin', async el => {
  const st = { month: monthNow() };
  const draw = safe(async () => {
    const d = await api('/staff/payroll?month=' + st.month), rows = d.rows;
    el.innerHTML = `<div class="stats">${invStat('Earned this month', fmt(d.totals.earned), monthName(st.month))}${invStat('Still to pay', fmt(d.totals.due), '', d.totals.due > 0 ? 'down' : '')}${invStat('Loans out to staff', fmt(d.totals.loans))}</div>
    <div class="card"><div class="row"><div><label>Month</label><input type="month" id="pm" value="${st.month}"></div><div class="auto"><button class="sec" data-a="csv">⬇ CSV</button></div></div>
    <p class="mut">Monthly salary: absent days and half days are deducted (unmarked days count as present). Daily wage: paid only for present days (and half days at half). Every payment is also recorded in Expenses under “Staff Salary”.</p>
    <div class="tbl"><table><tr><th>Name</th><th>Type</th><th class="r">P</th><th class="r">H</th><th class="r">L</th><th class="r">A</th><th class="r">Earned</th><th class="r">Advances</th><th class="r">Paid</th><th class="r">Still to pay</th><th class="r">Loan</th><th></th></tr>
    ${rows.map(r => `<tr data-id="${r.id}"><td><b>${esc(r.name)}</b></td><td>${r.pay_type === 'daily' ? 'Daily' : 'Monthly'}</td><td class="r">${r.present}</td><td class="r">${r.half}</td><td class="r">${r.leave}</td><td class="r">${r.absent}</td><td class="r">${fmt(r.earned)}</td><td class="r">${fmt(r.advances)}</td><td class="r">${fmt(r.paid_salary)}</td>
     <td class="r"><b class="${r.due > 0 ? 'down' : 'up'}">${fmt(r.due)}</b></td><td class="r">${r.loan ? fmt(r.loan) : '—'}</td><td class="acts r"><button class="sm" data-k="salary">Pay</button><button class="sm sec" data-k="advance">Advance</button><button class="sm sec" data-k="bonus">Bonus</button><button class="sm sec" data-k="slip">Slip</button></td></tr>`).join('') || '<tr><td colspan="12" class="empty">Add staff in the Staff page first.</td></tr>'}</table></div></div>`;
    $('#pm', el).onchange = e => { st.month = e.target.value || monthNow(); draw(); };
    el.onclick = safe(async e => {
      if (e.target.closest('[data-a=csv]')) return csvDownload(`payroll_${st.month}.csv`, ['Name', 'Type', 'Present', 'Half', 'Leave', 'Absent', 'Earned', 'Advances', 'Paid', 'Still to pay', 'Loan'], rows.map(r => [r.name, r.pay_type, r.present, r.half, r.leave, r.absent, r.earned, r.advances, r.paid_salary, r.due, r.loan]));
      const b = e.target.closest('[data-k]'); if (!b) return; const r = rows.find(x => x.id === +b.closest('tr').dataset.id), k = b.dataset.k;
      if (k === 'slip') return printHTML(slipHTML(r, st.month));
      const title = { salary: `Pay ${r.pay_type === 'daily' ? 'wages' : 'salary'} · ${r.name}`, advance: `Advance for ${r.name}`, bonus: `Bonus for ${r.name}` }[k];
      const fields = [{ k: 'amount', label: k === 'salary' ? `Cash paid now (still to pay: ${fmt(r.due)})` : 'Amount', type: 'number', step: 'any', def: k === 'salary' ? Math.max(r.due, 0) : '' }];
      if (k === 'salary' && r.loan > 0) fields.push({ k: 'loan_deduct', label: `Deduct for loan (loan balance ${fmt(r.loan)}), not paid in cash`, type: 'number', step: 'any', def: 0 });
      fields.push({ k: 'method', label: 'Paid by', type: 'select', noblank: true, options: stMethods }, { k: 'day', label: 'Date', type: 'date', def: today() }, { k: 'note', label: 'Note (optional)' });
      formModal(title, fields, {}, async v => { await api('/staff/payments', 'POST', { ...v, staff_id: r.id, kind: k, month: st.month }); closeModal(); toast('Saved', 'ok'); draw(); });
    });
  });
  await draw();
});

/* ---------- Salary payments history ---------- */
route('staff-pay', 'Salary Payments', 'admin', async el => {
  const st = { from: today().slice(0, 8) + '01', to: today(), staff: '' }, staff = await api('/staff');
  const KIND = { salary: 'Salary / wages', advance: 'Advance', bonus: 'Bonus' };
  const draw = safe(async () => {
    const rows = await api(`/staff/payments?from=${st.from}&to=${st.to}${st.staff ? '&staff_id=' + st.staff : ''}`), tot = rows.reduce((a, r) => a + r.amount, 0);
    el.innerHTML = `<div class="stats">${invStat('Paid in cash', fmt(tot), rows.length + ' payments')}${invStat('Deducted for loans', fmt(rows.reduce((a, r) => a + r.loan_deduct, 0)))}</div><div class="card">${invRangeBar(st)}<div class="row"><div><label>Staff</label><select id="ps"><option value="">Everyone</option>${staff.map(s => `<option value="${s.id}" ${String(s.id) === String(st.staff) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div><div class="auto"><button class="sec" data-a="csv">⬇ CSV</button></div></div>
    ${invTbl(['Date', 'Staff', 'Type', 'For month', 'Paid', 'Loan deducted', 'Method', 'Note', ''], rows, r => [esc(r.day), `<b>${esc(r.staff_name)}</b>`, KIND[r.kind], esc(r.month), fmt(r.amount), r.loan_deduct ? fmt(r.loan_deduct) : '—', esc(r.method), esc(r.note || ''), `<button class="sm sec" data-del="${r.id}">✕</button>`], 4)}</div>`;
    const rr = invRangeWire(el, st, draw); $('#ps', el).onchange = e => { st.staff = e.target.value; draw(); };
    el.onclick = safe(async e => {
      const r = e.target.closest('[data-r]'); if (r) return rr(r.dataset.r);
      if (e.target.closest('[data-a=csv]')) return csvDownload(`salary-payments_${st.from}_${st.to}.csv`, ['Date', 'Staff', 'Type', 'Month', 'Paid', 'Loan deducted', 'Method', 'Note'], rows.map(x => [x.day, x.staff_name, KIND[x.kind], x.month, x.amount, x.loan_deduct, x.method, x.note]));
      const x = e.target.closest('[data-del]'); if (x && await confirmBox('Delete this payment? Its expense entry is removed too.', 'Delete')) { await api('/staff/payments/' + x.dataset.del, 'DELETE'); toast('Deleted', 'ok'); draw(); }
    });
  });
  await draw();
});
