'use strict';
/*
 * Cafe Yadgaar POS - local server
 * Node.js 22.5+ (uses the built-in node:sqlite engine, no npm packages needed)
 * Run:  node server.js     then open  http://localhost:3000
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const net = require('net');
const { execFile, spawn } = require('child_process');
const { DatabaseSync, backup } = require('node:sqlite');

const PORT = +process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'cafe.db');

const PENDING = path.join(DATA_DIR, 'restore-pending.db');
if (fs.existsSync(PENDING)) {   // a database uploaded in Backup & Updates: swap it in before anything opens the old one
  try { for (const x of ['-wal', '-shm']) fs.rmSync(DB_FILE + x, { force: true }); fs.copyFileSync(PENDING, DB_FILE); console.log('  Restored the uploaded database.'); } catch (e) { console.error('Restore failed:', e.message); }
  fs.rmSync(PENDING, { force: true });
}
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

/* ------------------------------------------------------------------ schema */
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pass_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('admin','manager','cashier')), active INTEGER NOT NULL DEFAULT 1, created INTEGER);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS categories(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, sort INTEGER DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS subcategories(
  id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id), name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, UNIQUE(category_id, name));
CREATE TABLE IF NOT EXISTS brands(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS units(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS suppliers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, address TEXT);
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id), subcategory_id INTEGER REFERENCES subcategories(id),
  brand_id INTEGER REFERENCES brands(id), unit_id INTEGER REFERENCES units(id), supplier_id INTEGER REFERENCES suppliers(id),
  price REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, barcode TEXT, note TEXT,
  active INTEGER NOT NULL DEFAULT 1, created INTEGER);
CREATE TABLE IF NOT EXISTS item_sizes(
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  name TEXT NOT NULL, price REAL NOT NULL, UNIQUE(item_id, name));
CREATE TABLE IF NOT EXISTS modifiers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS item_modifiers(
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  modifier_id INTEGER NOT NULL REFERENCES modifiers(id) ON DELETE CASCADE, PRIMARY KEY(item_id, modifier_id));
CREATE TABLE IF NOT EXISTS item_notes(id INTEGER PRIMARY KEY, text TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS promotions(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN('pct','amt')), value REAL NOT NULL,
  category_id INTEGER REFERENCES categories(id) ON DELETE CASCADE, item_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
  start_date TEXT, end_date TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS areas(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, delivery_charge REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS customer_categories(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, discount_pct REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS customers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, address TEXT,
  area_id INTEGER REFERENCES areas(id), category_id INTEGER REFERENCES customer_categories(id), tags TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS waiters(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS dining_tables(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, seats INTEGER DEFAULT 4, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS riders(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS sales(
  id INTEGER PRIMARY KEY, no INTEGER NOT NULL UNIQUE, ts INTEGER NOT NULL, day TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN('dine','take','deliv')),
  table_id INTEGER REFERENCES dining_tables(id) ON DELETE SET NULL,
  waiter_id INTEGER REFERENCES waiters(id) ON DELETE SET NULL,
  rider_id INTEGER REFERENCES riders(id) ON DELETE SET NULL,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id), note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN('open','paid','void')),
  subtotal REAL NOT NULL DEFAULT 0, line_promo REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0,
  service REAL NOT NULL DEFAULT 0, tax REAL NOT NULL DEFAULT 0, delivery REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0,
  method TEXT, paid REAL, change REAL, paid_ts INTEGER, paid_day TEXT, paid_hour INTEGER, void_reason TEXT);
CREATE TABLE IF NOT EXISTS sale_items(
  id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL, category TEXT, name TEXT NOT NULL, size TEXT,
  qty INTEGER NOT NULL, unit_price REAL NOT NULL, modifiers TEXT, modifier_ids TEXT, modifier_total REAL DEFAULT 0,
  promo_name TEXT, promo_discount REAL DEFAULT 0, note TEXT,
  kitchen_status TEXT NOT NULL DEFAULT 'new' CHECK(kitchen_status IN('new','preparing','ready','served')),
  line_total REAL NOT NULL);
CREATE TABLE IF NOT EXISTS returns(
  id INTEGER PRIMARY KEY, no INTEGER NOT NULL UNIQUE, ts INTEGER NOT NULL, day TEXT NOT NULL,
  sale_id INTEGER NOT NULL REFERENCES sales(id), user_id INTEGER REFERENCES users(id),
  reason TEXT, method TEXT, total REAL NOT NULL);
CREATE TABLE IF NOT EXISTS return_items(
  id INTEGER PRIMARY KEY, return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  sale_item_id INTEGER NOT NULL REFERENCES sale_items(id), name TEXT, qty INTEGER NOT NULL, amount REAL NOT NULL);
CREATE INDEX IF NOT EXISTS ix_sales_paid_day ON sales(paid_day);
CREATE INDEX IF NOT EXISTS ix_sales_status ON sales(status);
CREATE INDEX IF NOT EXISTS ix_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS ix_returns_day ON returns(day);
`);

/* ----------------------------------------------------------------- helpers */
const q = (sql, ...p) => db.prepare(sql).all(...p);
const q1 = (sql, ...p) => db.prepare(sql).get(...p) || null;
const run = (sql, ...p) => db.prepare(sql).run(...p);
const tx = fn => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} throw e; } };
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const bad = (m, s = 400) => { throw new HttpError(s, m); };
const round2 = n => Math.round((+n || 0) * 100) / 100;
const localDay = ts => new Date(ts).toLocaleDateString('en-CA');
const RANK = { cashier: 1, manager: 2, admin: 3 };

function hashPw(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
}
function checkPw(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const a = Buffer.from(hash, 'hex'), b = crypto.scryptSync(pw, salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const DEFAULT_SETTINGS = {
  shop_name: 'Cafe Yadgaar', address: '', phone: '', currency: 'Rs', tax_rate: '0', tax_label: 'Tax',
  service_rate: '0', footer: 'Thank you for visiting!', daily_target: '0', round: '1', country_code: '92',
  stock_block: '0',
  receipt_lang: 'en',            // en | ur | both
  shop_name_ur: '', footer_ur: '',
  print_mode: 'browser',         // browser (normal print dialog) | raw (direct thermal printer)
  printer_type: 'windows',       // windows (installed printer name) | network (IP:9100)
  printer_name: '', printer_ip: '', printer_port: '9100', paper_chars: '42',
  drawer_open: 'cash',           // never | cash | always
  auto_print: '0', print_kot: '0',
  update_repo: '', update_branch: 'main', update_auto_check: '1',
  backup_copy_dir: '',           // e.g. a Google Drive for Desktop folder
  logo_ver: '0', receipt_logo: '0'
};
function getSettings() {
  const s = { ...DEFAULT_SETTINGS };
  for (const r of q('SELECT key,value FROM settings')) if (!r.key.startsWith('secret_')) s[r.key] = r.value;
  return s;
}

/* -------------------------------------------------------------------- seed */
/* ------------------------------------------------- v1.1 tables + upgrades */
db.exec(`
CREATE TABLE IF NOT EXISTS expense_categories(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS expenses(
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id), amount REAL NOT NULL CHECK(amount>0),
  method TEXT NOT NULL DEFAULT 'Cash', payee TEXT, supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  note TEXT, user_id INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS udhaar_entries(
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), ts INTEGER NOT NULL, day TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN('sale','payment','return','void','adjust','refund')), amount REAL NOT NULL,
  sale_id INTEGER REFERENCES sales(id) ON DELETE SET NULL, method TEXT, note TEXT, user_id INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS day_closings(
  id INTEGER PRIMARY KEY, day TEXT NOT NULL UNIQUE, opening REAL, expected REAL, counted REAL, diff REAL, note TEXT, ts INTEGER, user_id INTEGER);
CREATE INDEX IF NOT EXISTS ix_expenses_day ON expenses(day);
CREATE INDEX IF NOT EXISTS ix_udhaar_customer ON udhaar_entries(customer_id);
CREATE INDEX IF NOT EXISTS ix_udhaar_day ON udhaar_entries(day);
`);
const hasColumn = (t, c) => q(`PRAGMA table_info(${t})`).some(r => r.name === c);
tx(() => {
  if (!hasColumn('customers', 'credit_limit')) run('ALTER TABLE customers ADD COLUMN credit_limit REAL NOT NULL DEFAULT 0');
  if (!hasColumn('sale_items', 'cost')) {
    run('ALTER TABLE sale_items ADD COLUMN cost REAL NOT NULL DEFAULT 0');
    run('UPDATE sale_items SET cost = COALESCE((SELECT cost FROM items WHERE items.id = sale_items.item_id), 0)');
  }
  if (!hasColumn('returns', 'tax')) {
    run('ALTER TABLE returns ADD COLUMN tax REAL NOT NULL DEFAULT 0');
    run('ALTER TABLE returns ADD COLUMN net REAL NOT NULL DEFAULT 0');
    run(`UPDATE returns SET tax = ROUND(total * COALESCE((SELECT CASE WHEN s.total - s.delivery > 0 THEN s.tax / (s.total - s.delivery) ELSE 0 END FROM sales s WHERE s.id = returns.sale_id), 0), 2)`);
    run('UPDATE returns SET net = ROUND(total - tax, 2)');
  }
  if (!hasColumn('items', 'track_stock')) {
    run('ALTER TABLE items ADD COLUMN track_stock INTEGER NOT NULL DEFAULT 0');
    run('ALTER TABLE items ADD COLUMN stock_qty REAL NOT NULL DEFAULT 0');
    run('ALTER TABLE items ADD COLUMN reorder_level REAL NOT NULL DEFAULT 0');
  }
  if (!hasColumn('items', 'sort')) {
    run('ALTER TABLE items ADD COLUMN sort INTEGER NOT NULL DEFAULT 0');
    let n = 0; for (const r of q('SELECT id FROM items ORDER BY name COLLATE NOCASE')) run('UPDATE items SET sort=? WHERE id=?', ++n, r.id);
  }
  if (!hasColumn('items', 'name_ur')) run(`ALTER TABLE items ADD COLUMN name_ur TEXT NOT NULL DEFAULT ''`);
  if (!hasColumn('sale_items', 'name_ur')) run(`ALTER TABLE sale_items ADD COLUMN name_ur TEXT NOT NULL DEFAULT ''`);
  run(`CREATE TABLE IF NOT EXISTS stock_moves(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    qty REAL NOT NULL, type TEXT NOT NULL, ref_id INTEGER, note TEXT NOT NULL DEFAULT '', cost REAL NOT NULL DEFAULT 0, balance REAL NOT NULL DEFAULT 0, user_id INTEGER)`);
  run('CREATE INDEX IF NOT EXISTS ix_sm_item ON stock_moves(item_id, ts)'); run('CREATE INDEX IF NOT EXISTS ix_sm_day ON stock_moves(day)');
  run(`CREATE TABLE IF NOT EXISTS purchases(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL, supplier_id INTEGER REFERENCES suppliers(id), ref TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '', total REAL NOT NULL DEFAULT 0, user_id INTEGER)`);
  run(`CREATE TABLE IF NOT EXISTS purchase_items(id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE, item_id INTEGER NOT NULL REFERENCES items(id),
    qty REAL NOT NULL, unit_cost REAL NOT NULL)`);
  if (!q1(`SELECT value FROM settings WHERE key='stock_units_seeded'`)) {   // added once; you can rename or delete them later
    for (const u of ['Kg', 'Gram', 'Litre', 'ml', 'Dozen', 'Packet', 'Box', 'Bottle']) run('INSERT OR IGNORE INTO units(name) VALUES(?)', u);
    run(`INSERT INTO settings(key,value) VALUES('stock_units_seeded','1')`);
  }
  if (!hasColumn('customers', 'waiter_id')) run('ALTER TABLE customers ADD COLUMN waiter_id INTEGER');   // set = this is a waiter's credit (udhaar) account
  if (!hasColumn('stock_moves', 'reversed')) run('ALTER TABLE stock_moves ADD COLUMN reversed INTEGER NOT NULL DEFAULT 0');
  run(`CREATE TABLE IF NOT EXISTS materials(id INTEGER PRIMARY KEY, name TEXT NOT NULL, grp TEXT NOT NULL DEFAULT 'Ingredient', unit_id INTEGER REFERENCES units(id), cost REAL NOT NULL DEFAULT 0,
    stock_qty REAL NOT NULL DEFAULT 0, reorder_level REAL NOT NULL DEFAULT 0, supplier_id INTEGER REFERENCES suppliers(id), active INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '')`);
  run(`CREATE TABLE IF NOT EXISTS material_moves(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL, material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
    qty REAL NOT NULL, type TEXT NOT NULL, ref_id INTEGER, note TEXT NOT NULL DEFAULT '', cost REAL NOT NULL DEFAULT 0, balance REAL NOT NULL DEFAULT 0, user_id INTEGER, reversed INTEGER NOT NULL DEFAULT 0)`);
  run('CREATE INDEX IF NOT EXISTS ix_mm_mat ON material_moves(material_id, ts)'); run('CREATE INDEX IF NOT EXISTS ix_mm_day ON material_moves(day)');
  run(`CREATE TABLE IF NOT EXISTS recipes(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, size TEXT NOT NULL DEFAULT '',
    material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE, qty REAL NOT NULL)`);
  run('CREATE INDEX IF NOT EXISTS ix_recipes_item ON recipes(item_id)');
  run(`CREATE TABLE IF NOT EXISTS purchase_materials(id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE, material_id INTEGER NOT NULL REFERENCES materials(id),
    qty REAL NOT NULL, unit_cost REAL NOT NULL)`);
  if (!hasColumn('users', 'perms')) run('ALTER TABLE users ADD COLUMN perms TEXT');   // NULL = use the role's normal rights; otherwise a JSON list of allowed areas
  run(`CREATE TABLE IF NOT EXISTS staff(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, job TEXT, pay_type TEXT NOT NULL DEFAULT 'monthly' CHECK(pay_type IN('monthly','daily')),
    rate REAL NOT NULL DEFAULT 0, join_day TEXT, active INTEGER NOT NULL DEFAULT 1, note TEXT)`);
  run(`CREATE TABLE IF NOT EXISTS staff_attendance(id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE, day TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN('present','absent','half','leave')), note TEXT, UNIQUE(staff_id,day))`);
  run(`CREATE TABLE IF NOT EXISTS staff_payments(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL, staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN('salary','advance','bonus')), month TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0 CHECK(amount>=0), loan_deduct REAL NOT NULL DEFAULT 0 CHECK(loan_deduct>=0),
    method TEXT NOT NULL DEFAULT 'Cash', note TEXT, expense_id INTEGER, user_id INTEGER)`);
  run(`CREATE TABLE IF NOT EXISTS staff_loans(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL, staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    amount REAL NOT NULL, payment_id INTEGER REFERENCES staff_payments(id) ON DELETE CASCADE, note TEXT, user_id INTEGER)`);
  if (!hasColumn('customers', 'sort')) {
    run('ALTER TABLE customers ADD COLUMN sort INTEGER NOT NULL DEFAULT 1000000');   // new customers go to the end until you drag them somewhere
    let n = 0; for (const r of q('SELECT id FROM customers ORDER BY name COLLATE NOCASE')) run('UPDATE customers SET sort=? WHERE id=?', ++n, r.id);
  }
  if (!hasColumn('purchases', 'paid')) { run('ALTER TABLE purchases ADD COLUMN paid REAL NOT NULL DEFAULT 0'); run('UPDATE purchases SET paid=total'); }   // old purchases are treated as paid in full
  if (!hasColumn('purchases', 'voided')) run('ALTER TABLE purchases ADD COLUMN voided INTEGER NOT NULL DEFAULT 0');
  run(`CREATE TABLE IF NOT EXISTS supplier_payments(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, day TEXT NOT NULL, supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
    amount REAL NOT NULL CHECK(amount>0), method TEXT NOT NULL DEFAULT 'Cash', note TEXT NOT NULL DEFAULT '', user_id INTEGER)`);
  if (!q1(`SELECT value FROM settings WHERE key='expense_cats_seeded'`)) {
    for (const n of ['Rent', 'Salaries & Wages', 'Electricity', 'Gas', 'Water', 'Internet & Phone', 'Raw Material / Ingredients', 'Repairs & Maintenance', 'Transport', 'Marketing', 'Cleaning', 'Packaging', 'Taxes & Fees', 'Other'])
      run('INSERT OR IGNORE INTO expense_categories(name) VALUES(?)', n);
    run(`INSERT INTO settings(key,value) VALUES('expense_cats_seeded','1')`);
  }
});
function customerBalance(id) { return round2(q1('SELECT COALESCE(SUM(amount),0) AS b FROM udhaar_entries WHERE customer_id=?', id).b); }

function seed() {
  if (q1('SELECT id FROM users LIMIT 1')) return;
  tx(() => {
    run('INSERT INTO users(username,name,pass_hash,role,created) VALUES(?,?,?,?,?)', 'admin', 'Administrator', hashPw('admin123'), 'admin', Date.now());
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) run('INSERT INTO settings(key,value) VALUES(?,?)', k, v);
    const cat = {}, sub = {};
    ['Hot Drinks', 'Cold Drinks', 'Snacks', 'Meals', 'Desserts'].forEach((n, i) => { cat[n] = run('INSERT INTO categories(name,sort) VALUES(?,?)', n, i).lastInsertRowid; });
    const subs = [['Hot Drinks', 'Tea'], ['Hot Drinks', 'Coffee'], ['Cold Drinks', 'Shakes & Coolers'], ['Snacks', 'Fried'], ['Meals', 'Burgers'], ['Meals', 'Pasta']];
    for (const [c, s] of subs) sub[s] = run('INSERT INTO subcategories(category_id,name) VALUES(?,?)', cat[c], s).lastInsertRowid;
    const unit = run('INSERT INTO units(name) VALUES(?)', 'Pcs').lastInsertRowid;
    const add = (name, c, s, price, cost) => run('INSERT INTO items(name,category_id,subcategory_id,unit_id,price,cost,created) VALUES(?,?,?,?,?,?,?)', name, cat[c], s ? sub[s] : null, unit, price, cost, Date.now()).lastInsertRowid;
    add('Chai', 'Hot Drinks', 'Tea', 120, 40); add('Doodh Patti', 'Hot Drinks', 'Tea', 150, 55);
    const coffee = add('Coffee', 'Hot Drinks', 'Coffee', 250, 80); const cap = add('Cappuccino', 'Hot Drinks', 'Coffee', 350, 110);
    add('Cold Coffee', 'Cold Drinks', 'Shakes & Coolers', 380, 120); add('Lemonade', 'Cold Drinks', 'Shakes & Coolers', 200, 50);
    add('Soft Drink', 'Cold Drinks', null, 100, 60); add('Samosa (2)', 'Snacks', 'Fried', 100, 35);
    add('French Fries', 'Snacks', 'Fried', 250, 80); add('Club Sandwich', 'Snacks', null, 450, 170);
    add('Chicken Burger', 'Meals', 'Burgers', 500, 190); add('Pasta', 'Meals', 'Pasta', 650, 230);
    add('Brownie', 'Desserts', null, 300, 90); add('Ice Cream', 'Desserts', null, 250, 80);
    for (const id of [coffee, cap]) {
      run('INSERT INTO item_sizes(item_id,name,price) VALUES(?,?,?)', id, 'Regular', id === coffee ? 250 : 350);
      run('INSERT INTO item_sizes(item_id,name,price) VALUES(?,?,?)', id, 'Large', id === coffee ? 320 : 430);
    }
    const shot = run('INSERT INTO modifiers(name,price) VALUES(?,?)', 'Extra shot', 80).lastInsertRowid;
    run('INSERT INTO modifiers(name,price) VALUES(?,?)', 'Extra cheese', 100);
    for (const id of [coffee, cap]) run('INSERT INTO item_modifiers(item_id,modifier_id) VALUES(?,?)', id, shot);
    for (const t of ['No sugar', 'Less sweet', 'Extra hot', 'No ice']) run('INSERT INTO item_notes(text) VALUES(?)', t);
    for (let i = 1; i <= 10; i++) run('INSERT INTO dining_tables(name,seats) VALUES(?,?)', 'T' + i, 4);
    run('INSERT INTO waiters(name) VALUES(?)', 'Waiter 1'); run('INSERT INTO riders(name) VALUES(?)', 'Rider 1');
    run('INSERT INTO customer_categories(name,discount_pct) VALUES(?,?)', 'Regular', 0);
    run('INSERT INTO areas(name,delivery_charge) VALUES(?,?)', 'Nearby', 100);
  });
  console.log('Database created with default data. Login: admin / admin123');
}
seed();

/* ------------------------------------------------------------- sale engine */
function promoRows() {
  const d = localDay(Date.now());
  return q(`SELECT * FROM promotions WHERE active=1 AND (start_date IS NULL OR start_date='' OR start_date<=?) AND (end_date IS NULL OR end_date='' OR end_date>=?)`, d, d);
}

function priceLines(lines) {
  const promos = promoRows();
  const out = [];
  for (const l of lines || []) {
    const it = q1('SELECT i.*, c.name AS category FROM items i LEFT JOIN categories c ON c.id=i.category_id WHERE i.id=?', l.item_id);
    if (!it) bad('An item in the order no longer exists');
    if (!it.active && !l.kitchen_status) bad(`"${it.name}" is currently unavailable`);
    const qty = Math.floor(+l.qty);
    if (!(qty > 0) || qty > 999) bad('Invalid quantity');
    let price = it.price, sizeName = null;
    if (l.size) {
      const s = q1('SELECT * FROM item_sizes WHERE item_id=? AND name=?', it.id, l.size);
      if (!s) bad(`Invalid size for ${it.name}`);
      price = s.price; sizeName = s.name;
    }
    const mods = (l.modifier_ids || []).map(id => q1('SELECT * FROM modifiers WHERE id=?', id)).filter(Boolean);
    const modTotal = mods.reduce((a, m) => a + m.price, 0);
    const unitBase = price + modTotal;
    let disc = 0, promoName = null;
    for (const p of promos) {
      if (!p.item_id && !p.category_id) continue;            // bill-level promos handled later
      if (p.item_id && p.item_id !== it.id) continue;
      if (p.category_id && p.category_id !== it.category_id) continue;
      const d = p.type === 'pct' ? unitBase * p.value / 100 : Math.min(p.value, unitBase);
      if (d > disc) { disc = d; promoName = p.name; }
    }
    out.push({
      item_id: it.id, category: it.category || '', name: it.name, size: sizeName, qty, unit_price: price,
      modifiers: mods.map(m => m.name).join(', '), modifier_total: modTotal, modifier_ids: mods.map(m => m.id),
      promo_name: promoName, promo_discount: round2(disc * qty), note: String(l.note || '').slice(0, 200),
      kitchen_status: l.kitchen_status || 'new', line_total: round2((unitBase - disc) * qty), cost: it.cost, name_ur: it.name_ur || ''
    });
  }
  return out;
}

function computeTotals(lines, body, settings) {
  const type = body.type;
  const subtotal = round2(lines.reduce((a, l) => a + l.line_total, 0));
  const linePromo = round2(lines.reduce((a, l) => a + l.promo_discount, 0));
  // bill-level promotion (best one)
  let billPromo = 0, billPromoName = null;
  for (const p of promoRows()) {
    if (p.item_id || p.category_id) continue;
    const d = p.type === 'pct' ? subtotal * p.value / 100 : Math.min(p.value, subtotal);
    if (d > billPromo) { billPromo = d; billPromoName = p.name; }
  }
  // customer category discount
  let custDisc = 0;
  if (body.customer_id) {
    const c = q1('SELECT cc.discount_pct FROM customers c LEFT JOIN customer_categories cc ON cc.id=c.category_id WHERE c.id=?', body.customer_id);
    if (c && c.discount_pct) custDisc = (subtotal - billPromo) * c.discount_pct / 100;
  }
  const afterAuto = subtotal - billPromo - custDisc;
  const dv = Math.max(0, +body.discount_value || 0);
  const manual = body.discount_type === 'pct' ? afterAuto * Math.min(dv, 100) / 100 : Math.min(dv, afterAuto);
  const discount = round2(billPromo + custDisc + manual);
  const taxable = Math.max(0, subtotal - discount);
  const service = type === 'dine' ? round2(taxable * (+settings.service_rate || 0) / 100) : 0;
  const tax = round2(taxable * (+settings.tax_rate || 0) / 100);
  const delivery = type === 'deliv' ? Math.max(0, round2(+body.delivery_charge || 0)) : 0;
  let total = taxable + service + tax + delivery;
  total = settings.round === '1' ? Math.round(total) : round2(total);
  return { subtotal, line_promo: linePromo, discount, bill_promo_name: billPromoName, service, tax, delivery, total };
}

function validateSaleBody(body) {
  if (!['dine', 'take', 'deliv'].includes(body.type)) bad('Choose an order type');
  const fk = { table_id: 'dining_tables', waiter_id: 'waiters', rider_id: 'riders', customer_id: 'customers' };
  for (const [k, t] of Object.entries(fk)) {
    if (body[k] === '' || body[k] === undefined) body[k] = null;
    if (body[k] !== null && !q1(`SELECT id FROM ${t} WHERE id=?`, body[k])) bad(`Invalid ${k.replace('_id', '')}`);
  }
  if (body.type !== 'dine') body.table_id = null;
  if (body.type !== 'deliv') body.rider_id = null;
}

function previewSale(body) {
  validateSaleBody(body);
  const settings = getSettings();
  const lines = priceLines(body.items);
  return { lines, totals: computeTotals(lines, body, settings) };
}

/* ---- stock ---- */
function stockMove(itemId, qty, type, o = {}) {
  const it = q1('SELECT track_stock, cost, stock_qty FROM items WHERE id=?', itemId);
  if (!it || !it.track_stock || !qty) return;
  const bal = round3(it.stock_qty + qty), ts = Date.now();
  run('UPDATE items SET stock_qty=? WHERE id=?', bal, itemId);
  run('INSERT INTO stock_moves(ts,day,item_id,qty,type,ref_id,note,cost,balance,user_id) VALUES(?,?,?,?,?,?,?,?,?,?)', ts, localDay(ts), itemId, round3(qty), type, o.ref || null, o.note || '', o.cost ?? it.cost, bal, o.user || null);
}
const round3 = n => Math.round((+n + Number.EPSILON) * 1000) / 1000;
function deductStock(saleId, lines, user) {
  const by = {}; for (const l of lines) by[l.item_id] = (by[l.item_id] || 0) + l.qty;
  const no = q1('SELECT no FROM sales WHERE id=?', saleId).no;
  for (const [id, qty] of Object.entries(by)) stockMove(+id, -qty, 'sale', { ref: saleId, note: 'Order #' + no, user: user && user.id });
}
/* ---- materials (ingredients, cleaning supplies...) are kept apart from saleable items; they have no selling price ---- */
function matMove(id, qty, type, o = {}) {
  const m = q1('SELECT cost, stock_qty FROM materials WHERE id=?', id);
  if (!m || !qty) return;
  const bal = round3(m.stock_qty + qty), ts = Date.now();   // stock may go below zero: a sale is never blocked, the shortage just shows up
  run('UPDATE materials SET stock_qty=? WHERE id=?', bal, id);
  run('INSERT INTO material_moves(ts,day,material_id,qty,type,ref_id,note,cost,balance,user_id) VALUES(?,?,?,?,?,?,?,?,?,?)', ts, localDay(ts), id, round3(qty), type, o.ref || null, o.note || '', o.cost ?? m.cost, bal, o.user || null);
}
function recipeUse(lines) {   // lines: {item_id, size, qty}  ->  {material_id: quantity used}
  const by = {};
  for (const l of lines) {
    if (!l.item_id) continue;
    let rows = l.size ? q('SELECT material_id, qty FROM recipes WHERE item_id=? AND size=?', l.item_id, l.size) : [];
    if (!rows.length) rows = q(`SELECT material_id, qty FROM recipes WHERE item_id=? AND size=''`, l.item_id);
    for (const r of rows) by[r.material_id] = (by[r.material_id] || 0) + r.qty * l.qty;
  }
  return by;
}
function deductMaterials(saleId, lines, user) {
  const no = q1('SELECT no FROM sales WHERE id=?', saleId).no;
  for (const [mid, qty] of Object.entries(recipeUse(lines))) matMove(+mid, -round3(qty), 'sale', { ref: saleId, note: 'Order #' + no, user: user && user.id });
}
function checkStock(lines) {
  const by = {}; for (const l of lines) by[l.item_id] = (by[l.item_id] || 0) + l.qty;
  for (const [id, qty] of Object.entries(by)) {
    const it = q1('SELECT name, track_stock, stock_qty FROM items WHERE id=?', +id);
    if (it && it.track_stock && qty > it.stock_qty + 1e-9) bad(`Not enough stock for ${it.name}: ${it.stock_qty} left, ${qty} needed`);
  }
}
function waiterAccount(wid) {   // the customer record that holds a waiter's credit; created the first time it is needed
  const w = q1('SELECT id, name, phone FROM waiters WHERE id=?', wid);
  if (!w) bad('Waiter not found', 404);
  const c = q1('SELECT id FROM customers WHERE waiter_id=?', wid);
  if (c) return c.id;
  return run('INSERT INTO customers(name,phone,tags,created,waiter_id) VALUES(?,?,?,?,?)', w.name + ' (waiter)', w.phone || null, 'waiter', Date.now(), wid).lastInsertRowid;
}
/* A sale put on credit is never "Paid" until the customer's payments cover it. Payments are applied to the oldest credit bills first. */
function creditStatus(customerId) {
  const ents = q('SELECT type, amount, sale_id FROM udhaar_entries WHERE customer_id=? ORDER BY ts, id', customerId);
  let pool = 0; const net = new Map();
  for (const e of ents) {
    if (e.type === 'payment' || (e.type === 'adjust' && e.amount < 0)) pool += -e.amount;
    else if (e.sale_id && ['sale', 'void', 'return'].includes(e.type)) net.set(e.sale_id, round2((net.get(e.sale_id) || 0) + e.amount));
  }
  const out = {};
  for (const [sid, n] of net) {
    if (n <= 0.005) { out[sid] = { credit_paid: 0, credit_due: 0 }; continue; }
    const a = Math.min(pool, n); pool = round2(pool - a);
    out[sid] = { credit_paid: round2(a), credit_due: round2(n - a) };
  }
  return out;
}
function payStatus(rows) {   // adds pay_status / credit_due to sales rows
  const maps = {};
  for (const r of rows) {
    r.pay_status = r.status;
    if (r.status === 'paid' && r.method === 'Udhaar' && r.customer_id) {
      const m = maps[r.customer_id] ||= creditStatus(r.customer_id), c = m[r.id] || { credit_paid: 0, credit_due: r.total };
      r.credit_paid = c.credit_paid; r.credit_due = c.credit_due;
      r.pay_status = c.credit_due <= 0.005 ? 'credit_cleared' : c.credit_paid > 0.005 ? 'credit_part' : 'credit_unpaid';
    }
  }
  return rows;
}
function saveSale(body, user, existingId) {
  validateSaleBody(body);
  const settings = getSettings();
  const lines = priceLines(body.items);
  if (!lines.length) bad('Add at least one item');
  const t = computeTotals(lines, body, settings);
  let status = 'open', method = null, paid = null, change = null, paidTs = null, paidDay = null;
  if (body.pay && body.pay.method === 'Udhaar' && +body.pay.waiter_id) {   // tea / staff orders written on the waiter's own credit account
    body.customer_id = waiterAccount(+body.pay.waiter_id);
    if (!body.waiter_id) body.waiter_id = +body.pay.waiter_id;
  }
  if (body.pay) {
    method = body.pay.method;
    if (!['Cash', 'Card', 'Online', 'Udhaar'].includes(method)) bad('Choose a payment method');
    if (method === 'Udhaar') {
      if (!body.customer_id) bad('Select a customer to sell on udhaar (credit)');
      const cu = q1('SELECT name, credit_limit FROM customers WHERE id=?', body.customer_id), bal = customerBalance(body.customer_id);
      if (cu.credit_limit > 0 && bal + t.total > cu.credit_limit + 0.005) bad(`Credit limit exceeded for ${cu.name}: balance ${bal} + this bill ${t.total} is more than the limit ${cu.credit_limit}`);
    }
    const amt = +body.pay.amount;
    if (method === 'Cash') { if (!(amt >= t.total)) bad('Amount received is less than the total'); paid = amt; change = round2(amt - t.total); }
    else { paid = t.total; change = 0; }
    status = 'paid'; paidTs = Date.now(); paidDay = localDay(paidTs);
    if (settings.stock_block === '1') checkStock(lines);
  }
  return tx(() => {
    let id = existingId;
    if (id) {
      const s = q1('SELECT * FROM sales WHERE id=?', id);
      if (!s) bad('Order not found', 404);
      if (s.status !== 'open') bad('Only open orders can be changed', 409);
      run(`UPDATE sales SET type=?,table_id=?,waiter_id=?,rider_id=?,customer_id=?,note=?,status=?,subtotal=?,line_promo=?,discount=?,service=?,tax=?,delivery=?,total=?,method=?,paid=?,change=?,paid_ts=?,paid_day=?,paid_hour=? WHERE id=?`,
        body.type, body.table_id, body.waiter_id, body.rider_id, body.customer_id, body.note || '', status, t.subtotal, t.line_promo, t.discount, t.service, t.tax, t.delivery, t.total, method, paid, change, paidTs, paidDay, paidTs ? new Date(paidTs).getHours() : null, id);
      run('DELETE FROM sale_items WHERE sale_id=?', id);
    } else {
      const no = (q1('SELECT MAX(no) AS m FROM sales').m || 0) + 1;
      const ts = Date.now();
      id = run(`INSERT INTO sales(no,ts,day,type,table_id,waiter_id,rider_id,customer_id,user_id,note,status,subtotal,line_promo,discount,service,tax,delivery,total,method,paid,change,paid_ts,paid_day,paid_hour)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        no, ts, localDay(ts), body.type, body.table_id, body.waiter_id, body.rider_id, body.customer_id, user.id, body.note || '', status, t.subtotal, t.line_promo, t.discount, t.service, t.tax, t.delivery, t.total, method, paid, change, paidTs, paidDay, paidTs ? new Date(paidTs).getHours() : null).lastInsertRowid;
    }
    for (const l of lines) {
      run(`INSERT INTO sale_items(sale_id,item_id,category,name,size,qty,unit_price,modifiers,modifier_ids,modifier_total,promo_name,promo_discount,note,kitchen_status,line_total,cost,name_ur) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, l.item_id, l.category, l.name, l.size, l.qty, l.unit_price, l.modifiers, JSON.stringify(l.modifier_ids), l.modifier_total, l.promo_name, l.promo_discount, l.note, l.kitchen_status, l.line_total, l.cost, l.name_ur);
    }
    if (status === 'paid') { deductStock(id, lines, user); deductMaterials(id, lines, user); }
    if (status === 'paid' && method === 'Udhaar')
      run('INSERT INTO udhaar_entries(customer_id,ts,day,type,amount,sale_id,method,note,user_id) VALUES(?,?,?,?,?,?,?,?,?)',
        body.customer_id, paidTs, paidDay, 'sale', t.total, id, 'Udhaar', 'Order #' + q1('SELECT no FROM sales WHERE id=?', id).no, user.id);
    return getSale(id);
  });
}

const SALE_SELECT = `SELECT s.*, t.name AS table_name, w.name AS waiter_name, r.name AS rider_name,
  c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address, u.name AS user_name
  FROM sales s LEFT JOIN dining_tables t ON t.id=s.table_id LEFT JOIN waiters w ON w.id=s.waiter_id
  LEFT JOIN riders r ON r.id=s.rider_id LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.user_id`;

function getSale(id) {
  const s = q1(SALE_SELECT + ' WHERE s.id=?', id);
  if (!s) bad('Order not found', 404);
  s.items = q('SELECT * FROM sale_items WHERE sale_id=? ORDER BY id', id);
  const ret = q('SELECT sale_item_id, SUM(qty) AS q FROM return_items ri JOIN returns r ON r.id=ri.return_id WHERE r.sale_id=? GROUP BY sale_item_id', id);
  const m = Object.fromEntries(ret.map(r => [r.sale_item_id, r.q]));
  for (const it of s.items) { it.returned_qty = m[it.id] || 0; try { it.modifier_ids = JSON.parse(it.modifier_ids || '[]'); } catch { it.modifier_ids = []; } }
  s.returns_total = q1('SELECT COALESCE(SUM(total),0) AS t FROM returns WHERE sale_id=?', id).t;
  payStatus([s]);
  return s;
}

/* ---------------------------------------------------------------- CRUD map */
const CRUD = {
  categories: { cols: ['name', 'sort', 'active'], req: ['name'], write: 'manager', order: 'sort, name' },
  subcategories: { cols: ['category_id', 'name', 'active'], req: ['name', 'category_id'], write: 'manager', order: 'name' },
  brands: { cols: ['name'], req: ['name'], write: 'manager', order: 'name' },
  units: { cols: ['name'], req: ['name'], write: 'manager', order: 'name' },
  suppliers: { cols: ['name', 'phone', 'address'], req: ['name'], write: 'manager', order: 'name' },
  modifiers: { cols: ['name', 'price', 'active'], req: ['name'], write: 'manager', order: 'name' },
  'item-notes': { table: 'item_notes', cols: ['text'], req: ['text'], write: 'manager', order: 'text' },
  promotions: { cols: ['name', 'type', 'value', 'category_id', 'item_id', 'start_date', 'end_date', 'active'], req: ['name', 'type', 'value'], write: 'manager', order: 'id DESC' },
  areas: { cols: ['name', 'delivery_charge'], req: ['name'], write: 'manager', order: 'name' },
  'customer-categories': { table: 'customer_categories', cols: ['name', 'discount_pct'], req: ['name'], write: 'manager', order: 'name' },
  waiters: { cols: ['name', 'phone', 'active'], req: ['name'], write: 'manager', order: 'name' },
  tables: { table: 'dining_tables', cols: ['name', 'seats', 'active'], req: ['name'], write: 'manager', order: 'id' },
  riders: { cols: ['name', 'phone', 'active'], req: ['name'], write: 'manager', order: 'name' },
  'expense-categories': { table: 'expense_categories', cols: ['name', 'active'], req: ['name'], write: 'manager', order: 'name' },
  customers: {
    cols: ['name', 'phone', 'address', 'area_id', 'category_id', 'tags', 'credit_limit'], req: ['name'], write: 'cashier', order: 'c.sort, c.name',
    select: `SELECT c.*, a.name AS area_name, cc.name AS category_name, a.delivery_charge, cc.discount_pct,
             (SELECT COALESCE(SUM(amount),0) FROM udhaar_entries u WHERE u.customer_id=c.id) AS balance FROM customers c
             LEFT JOIN areas a ON a.id=c.area_id LEFT JOIN customer_categories cc ON cc.id=c.category_id`
  }
};
const clean = v => (v === '' || v === undefined || v === null) ? null : v === true ? 1 : v === false ? 0 : v;

function crudList(cfg, query) {
  const table = cfg.table || Object.keys(CRUD).find(k => CRUD[k] === cfg);
  let sql = cfg.select || `SELECT * FROM ${table}`;
  const args = [];
  if (query.q && cfg.select) { sql += ' WHERE c.name LIKE ? OR c.phone LIKE ?'; args.push(`%${query.q}%`, `%${query.q}%`); }
  sql += ' ORDER BY ' + cfg.order + (cfg.select ? ' LIMIT 500' : '');
  return q(sql, ...args);
}

function crudSave(name, cfg, body, id, user) {
  const table = cfg.table || name;
  if (name === 'customers') {   // only managers/admins may set a credit limit
    const prev = id ? (q1('SELECT credit_limit FROM customers WHERE id=?', id) || {}).credit_limit || 0 : 0;
    body.credit_limit = user && RANK[user.role] >= 2 ? Math.max(0, +body.credit_limit || 0) : prev;
  }
  for (const r of cfg.req) if (clean(body[r]) === null || String(body[r]).trim() === '') bad(`"${r.replace('_id', '').replace('_', ' ')}" is required`);
  const DEFAULTS = { active: 1, price: 0, delivery_charge: 0, discount_pct: 0, credit_limit: 0, sort: 0, seats: 4 };
  const vals = cfg.cols.map(c => { const v = typeof body[c] === 'string' ? clean(body[c].trim()) : clean(body[c]); return v === null && c in DEFAULTS ? DEFAULTS[c] : v; });
  if (cfg.cols.includes('type') && !['pct', 'amt'].includes(body.type)) bad('Invalid type');
  try {
    if (id) {
      run(`UPDATE ${table} SET ${cfg.cols.map(c => c + '=?').join(',')} WHERE id=?`, ...vals, id);
      return q1(`SELECT * FROM ${table} WHERE id=?`, id);
    }
    const extra = (name === 'customers') ? { c: ['created'], v: [Date.now()] } : { c: [], v: [] };
    const cols = [...cfg.cols, ...extra.c];
    const rid = run(`INSERT INTO ${table}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`, ...vals, ...extra.v).lastInsertRowid;
    return q1(`SELECT * FROM ${table} WHERE id=?`, rid);
  } catch (e) {
    if (/UNIQUE/.test(e.message)) bad('That name already exists', 409);
    if (/FOREIGN KEY/.test(e.message)) bad('Invalid linked record', 400);
    throw e;
  }
}

/* ------------------------------------------------------------------- items */
function listItems() {
  const items = q(`SELECT i.*, c.name AS category_name, s.name AS subcategory_name, b.name AS brand_name, u.name AS unit_name, sp.name AS supplier_name
    FROM items i LEFT JOIN categories c ON c.id=i.category_id LEFT JOIN subcategories s ON s.id=i.subcategory_id
    LEFT JOIN brands b ON b.id=i.brand_id LEFT JOIN units u ON u.id=i.unit_id LEFT JOIN suppliers sp ON sp.id=i.supplier_id ORDER BY i.sort, i.name`);
  const sizes = q('SELECT * FROM item_sizes ORDER BY price');
  const mods = q('SELECT * FROM item_modifiers');
  const bySize = {}, byMod = {};
  for (const s of sizes) (bySize[s.item_id] ||= []).push({ name: s.name, price: s.price });
  for (const m of mods) (byMod[m.item_id] ||= []).push(m.modifier_id);
  for (const i of items) { i.sizes = bySize[i.id] || []; i.modifier_ids = byMod[i.id] || []; }
  return items;
}

function saveItem(body, id, uid) {
  if (!String(body.name || '').trim()) bad('Item name is required');
  const price = +body.price;
  if (!(price >= 0)) bad('Enter a valid price');
  const sizes = (body.sizes || []).filter(s => String(s.name || '').trim());
  const seen = new Set();
  for (const s of sizes) {
    if (!(+s.price >= 0)) bad('Enter a valid price for every size');
    const k = s.name.trim().toLowerCase(); if (seen.has(k)) bad('Duplicate size name'); seen.add(k);
  }
  const f = ['category_id', 'subcategory_id', 'brand_id', 'unit_id', 'supplier_id'].map(k => clean(body[k]));
  return tx(() => {
    if (id) {
      if (!q1('SELECT id FROM items WHERE id=?', id)) bad('Item not found', 404);
      run('UPDATE items SET name=?,category_id=?,subcategory_id=?,brand_id=?,unit_id=?,supplier_id=?,price=?,cost=?,barcode=?,note=?,active=?,name_ur=?,track_stock=?,reorder_level=? WHERE id=?',
        body.name.trim(), ...f, price, +body.cost || 0, clean(body.barcode), clean(body.note), body.active === false || body.active === 0 ? 0 : 1, String(body.name_ur || '').trim(), body.track_stock ? 1 : 0, Math.max(0, +body.reorder_level || 0), id);
      run('DELETE FROM item_sizes WHERE item_id=?', id); run('DELETE FROM item_modifiers WHERE item_id=?', id);
    } else {
      id = run('INSERT INTO items(name,category_id,subcategory_id,brand_id,unit_id,supplier_id,price,cost,barcode,note,active,created,name_ur,track_stock,reorder_level,sort) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(sort),0)+1 FROM items))',
        body.name.trim(), ...f, price, +body.cost || 0, clean(body.barcode), clean(body.note), body.active === false || body.active === 0 ? 0 : 1, Date.now(), String(body.name_ur || '').trim(), body.track_stock ? 1 : 0, Math.max(0, +body.reorder_level || 0)).lastInsertRowid;
      if (body.track_stock && +body.opening_stock > 0) stockMove(id, +body.opening_stock, 'opening', { note: 'Opening stock', user: uid });
    }
    for (const s of sizes) run('INSERT INTO item_sizes(item_id,name,price) VALUES(?,?,?)', id, s.name.trim(), +s.price);
    for (const m of body.modifier_ids || []) run('INSERT OR IGNORE INTO item_modifiers(item_id,modifier_id) VALUES(?,?)', id, m);
    return listItems().find(i => i.id === id);
  });
}

/* ----------------------------------------------------------------- reports */
function reportData(from, to) {
  const W = `s.status='paid' AND s.paid_day BETWEEN ? AND ?`;
  const sum = q1(`SELECT COUNT(*) AS orders, COALESCE(SUM(subtotal+line_promo),0) AS gross, COALESCE(SUM(line_promo),0) AS line_promo,
    COALESCE(SUM(discount),0) AS discount, COALESCE(SUM(service),0) AS service, COALESCE(SUM(tax),0) AS tax,
    COALESCE(SUM(delivery),0) AS delivery, COALESCE(SUM(total),0) AS total FROM sales s WHERE ${W}`, from, to);
  const ret = q1('SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM returns WHERE day BETWEEN ? AND ?', from, to);
  return {
    from, to, summary: { ...sum, returns: ret.total, return_count: ret.n, net: round2(sum.total - ret.total), avg: sum.orders ? round2(sum.total / sum.orders) : 0 },
    byMethod: q(`SELECT COALESCE(method,'-') AS k, COUNT(*) AS n, SUM(total) AS t FROM sales s WHERE ${W} GROUP BY method ORDER BY t DESC`, from, to),
    byType: q(`SELECT type AS k, COUNT(*) AS n, SUM(total) AS t FROM sales s WHERE ${W} GROUP BY type ORDER BY t DESC`, from, to),
    byUser: q(`SELECT COALESCE(u.name,'-') AS k, COUNT(*) AS n, SUM(s.total) AS t FROM sales s LEFT JOIN users u ON u.id=s.user_id WHERE ${W} GROUP BY s.user_id ORDER BY t DESC`, from, to),
    byWaiter: q(`SELECT COALESCE(w.name,'(none)') AS k, COUNT(*) AS n, SUM(s.total) AS t FROM sales s LEFT JOIN waiters w ON w.id=s.waiter_id WHERE ${W} GROUP BY s.waiter_id ORDER BY t DESC`, from, to),
    byDay: q(`SELECT paid_day AS k, COUNT(*) AS n, SUM(total) AS t FROM sales s WHERE ${W} GROUP BY paid_day ORDER BY k`, from, to),
    byHour: q(`SELECT paid_hour AS k, COUNT(*) AS n, SUM(total) AS t FROM sales s WHERE ${W} GROUP BY paid_hour ORDER BY k`, from, to),
    byCategory: q(`SELECT COALESCE(NULLIF(si.category,''),'(none)') AS k, SUM(si.qty) AS n, SUM(si.line_total) AS t FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE ${W} GROUP BY k ORDER BY t DESC`, from, to),
    byItem: q(`SELECT si.name AS k, SUM(si.qty) AS n, SUM(si.line_total) AS t FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE ${W} GROUP BY si.name ORDER BY n DESC, t DESC`, from, to)
  };
}

function dashboardData(user) {
  const settings = getSettings();
  const today = localDay(Date.now()), yest = localDay(Date.now() - 864e5);
  const day = d => q1(`SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS total FROM sales WHERE status='paid' AND paid_day=?`, d);
  const t = day(today), y = day(yest);
  const ret = q1('SELECT COALESCE(SUM(total),0) AS t FROM returns WHERE day=?', today).t;
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(localDay(Date.now() - i * 864e5));
  const wk = Object.fromEntries(q(`SELECT paid_day AS d, SUM(total) AS t FROM sales WHERE status='paid' AND paid_day>=? GROUP BY paid_day`, days[0]).map(r => [r.d, r.t]));
  const mStart = today.slice(0, 8) + '01';
  return {
    today: { ...t, returns: ret, net: round2(t.total - ret), avg: t.orders ? round2(t.total / t.orders) : 0 },
    yesterday: y,
    month: q1(`SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS total FROM sales WHERE status='paid' AND paid_day>=?`, mStart),
    open_orders: q1(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS t FROM sales WHERE status='open'`),
    week: days.map(d => ({ day: d, total: wk[d] || 0 })),
    hourly: q(`SELECT paid_hour AS h, SUM(total) AS t FROM sales WHERE status='paid' AND paid_day=? GROUP BY paid_hour ORDER BY h`, today),
    topItems: q(`SELECT si.name AS k, SUM(si.qty) AS n, SUM(si.line_total) AS t FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.status='paid' AND s.paid_day=? GROUP BY si.name ORDER BY n DESC LIMIT 6`, today),
    byMethod: q(`SELECT method AS k, COUNT(*) AS n, SUM(total) AS t FROM sales WHERE status='paid' AND paid_day=? GROUP BY method`, today),
    target: +settings.daily_target || 0,
    recent: q(`SELECT id,no,type,total,status,paid_ts,ts FROM sales ORDER BY id DESC LIMIT 6`),
    udhaar: q1('SELECT COALESCE(SUM(b),0) AS total, COUNT(*) AS n FROM (SELECT SUM(amount) AS b FROM udhaar_entries GROUP BY customer_id HAVING SUM(amount) > 0.005)'),
    update: user && user.role === 'admin' && updateInfo && updateInfo.available ? { latest: updateInfo.latest } : null,
    low_stock: q1('SELECT COUNT(*) AS n FROM items WHERE track_stock=1 AND active=1 AND stock_qty <= reorder_level').n,
    expenses_today: user && user.role === 'cashier' ? null : q1('SELECT COALESCE(SUM(amount),0) AS t FROM expenses WHERE day=?', today).t
  };
}

/* ------------------------------------------------------------------ routes */
const routes = [];
const on = (m, p, role, fn) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), role, fn });
const LOGIN_FAILS = new Map();

on('POST', '/login', null, ({ body, ip }) => {
  const rec = LOGIN_FAILS.get(ip) || { n: 0, until: 0 };
  if (rec.until > Date.now()) bad('Too many failed attempts. Try again in a few minutes.', 429);
  const u = q1('SELECT * FROM users WHERE username=? AND active=1', String(body.username || '').trim().toLowerCase());
  if (!u || !checkPw(String(body.password || ''), u.pass_hash)) {
    rec.n++; if (rec.n >= 8) { rec.until = Date.now() + 5 * 60e3; rec.n = 0; }
    LOGIN_FAILS.set(ip, rec); bad('Wrong username or password', 401);
  }
  LOGIN_FAILS.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', token, u.id, Date.now() + 12 * 3600e3);
  return { token, user: { id: u.id, username: u.username, name: u.name, role: u.role, perms: u.perms ? JSON.parse(u.perms) : null } };
});
on('POST', '/logout', 'cashier', ({ token }) => { run('DELETE FROM sessions WHERE token=?', token); return { ok: true }; });
on('GET', '/me', 'cashier', ({ user }) => ({ user }));
on('POST', '/me/password', 'cashier', ({ user, body }) => {
  const u = q1('SELECT * FROM users WHERE id=?', user.id);
  if (!checkPw(String(body.current || ''), u.pass_hash)) bad('Current password is wrong');
  if (String(body.password || '').length < 6) bad('New password must be at least 6 characters');
  run('UPDATE users SET pass_hash=? WHERE id=?', hashPw(body.password), user.id); return { ok: true };
});

on('GET', '/lookups', 'cashier', () => {
  const out = { settings: getSettings() };
  for (const [k, cfg] of Object.entries(CRUD)) if (k !== 'customers') out[k] = crudList(cfg, {});
  out.items = listItems();
  return out;
});
on('GET', '/settings', 'cashier', () => getSettings());
on('PUT', '/settings', 'admin', ({ body }) => {
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    if (body[k] === undefined) continue;
    let v = String(body[k]).trim();
    const ENUM = { receipt_lang: ['en', 'ur', 'both'], print_mode: ['browser', 'raw'], printer_type: ['windows', 'network'], drawer_open: ['never', 'cash', 'always'], stock_block: ['0', '1'], auto_print: ['0', '1'], print_kot: ['0', '1'], receipt_logo: ['0', '1'] };
    if (ENUM[k] && !ENUM[k].includes(v)) bad('Invalid value for ' + k);
    if (k === 'update_repo' && v && !/^[\w.-]+\/[\w.-]+$/.test(v)) bad('GitHub repository must look like  username/repository');
    if (k === 'update_branch' && v && !/^[\w./-]+$/.test(v)) bad('Invalid branch name');
    if (['tax_rate', 'service_rate', 'daily_target'].includes(k)) { if (!(+v >= 0) || (k !== 'daily_target' && +v > 100)) bad(`Invalid ${k.replace('_', ' ')}`); }
    run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v);
  }
  return getSettings();
});

for (const [name, cfg] of Object.entries(CRUD)) {
  on('GET', '/' + name, 'cashier', ({ query }) => crudList(cfg, query));
  on('POST', '/' + name, cfg.write, ({ body, user }) => crudSave(name, cfg, body, undefined, user));
  on('PUT', `/${name}/:id`, cfg.write, ({ body, params, user }) => crudSave(name, cfg, body, +params.id, user));
  on('DELETE', `/${name}/:id`, cfg.write, ({ params }) => {
    try { run(`DELETE FROM ${cfg.table || name} WHERE id=?`, +params.id); return { ok: true }; }
    catch (e) { if (/FOREIGN KEY/.test(e.message)) bad('This record is in use. Mark it inactive instead of deleting it.', 409); throw e; }
  });
}

on('GET', '/items', 'cashier', () => listItems());
/* drag & drop ordering: the client sends the full list of ids in the new order */
const reorderIds = body => { const ids = (body.ids || []).map(Number); if (!ids.length || ids.some(n => !Number.isInteger(n))) bad('Nothing to reorder'); return ids; };
on('POST', '/items/reorder', 'manager', ({ body }) => { const ids = reorderIds(body); tx(() => ids.forEach((id, i) => run('UPDATE items SET sort=? WHERE id=?', i + 1, id))); return { ok: true }; });
on('POST', '/customers/reorder', 'cashier', ({ body }) => { const ids = reorderIds(body); tx(() => ids.forEach((id, i) => run('UPDATE customers SET sort=? WHERE id=?', i + 1, id))); return { ok: true }; });
on('POST', '/categories/reorder', 'manager', ({ body }) => { const ids = reorderIds(body); tx(() => ids.forEach((id, i) => run('UPDATE categories SET sort=? WHERE id=?', i + 1, id))); return { ok: true }; });
on('POST', '/items', 'manager', ({ body, user }) => saveItem(body, undefined, user.id));
on('PUT', '/items/:id', 'manager', ({ body, params, user }) => saveItem(body, +params.id, user.id));
on('PATCH', '/items/:id/active', 'manager', ({ body, params }) => {
  run('UPDATE items SET active=? WHERE id=?', body.active ? 1 : 0, +params.id); return { ok: true };
});
on('DELETE', '/items/:id', 'manager', ({ params }) => { run('DELETE FROM items WHERE id=?', +params.id); return { ok: true }; });

on('GET', '/users', 'admin', () => q('SELECT id,username,name,role,active,perms FROM users ORDER BY id').map(u => ({ ...u, perms: u.perms ? JSON.parse(u.perms) : null })));
on('POST', '/users', 'admin', ({ body }) => {
  const un = String(body.username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(un)) bad('Username: 3-30 letters, numbers, . _ -');
  if (!String(body.name || '').trim()) bad('Name is required');
  if (String(body.password || '').length < 6) bad('Password must be at least 6 characters');
  if (!RANK[body.role]) bad('Choose a role');
  try { run('INSERT INTO users(username,name,pass_hash,role,created) VALUES(?,?,?,?,?)', un, body.name.trim(), hashPw(body.password), body.role, Date.now()); }
  catch (e) { if (/UNIQUE/.test(e.message)) bad('That username is taken', 409); throw e; }
  return { ok: true };
});
on('POST', '/users/:id/password', 'admin', ({ body, params }) => {
  const id = +params.id; if (!q1('SELECT id FROM users WHERE id=?', id)) bad('User not found', 404);
  const pw = String(body.password || ''); if (pw.length < 6) bad('Password must be at least 6 characters');
  run('UPDATE users SET pass_hash=? WHERE id=?', hashPw(pw), id); run('DELETE FROM sessions WHERE user_id=?', id); LOGIN_FAILS.clear();   // signs that user out everywhere and lifts any login lock
  return { ok: true };
});
on('PUT', '/users/:id', 'admin', ({ body, params, user }) => {
  const id = +params.id, u = q1('SELECT * FROM users WHERE id=?', id);
  if (!u) bad('User not found', 404);
  if (!String(body.name || '').trim()) bad('Name is required');
  if (!RANK[body.role]) bad('Choose a role');
  const active = body.active === false || body.active === 0 ? 0 : 1;
  if (id === user.id && (!active || body.role !== 'admin')) bad('You cannot deactivate or demote yourself');
  run('UPDATE users SET name=?,role=?,active=? WHERE id=?', body.name.trim(), body.role, active, id);
  if (body.password) { if (String(body.password).length < 6) bad('Password must be at least 6 characters'); run('UPDATE users SET pass_hash=? WHERE id=?', hashPw(body.password), id); }
  if (!active) run('DELETE FROM sessions WHERE user_id=?', id);
  return { ok: true };
});
on('DELETE', '/users/:id', 'admin', ({ params, user }) => {
  if (+params.id === user.id) bad('You cannot delete yourself');
  try { run('DELETE FROM users WHERE id=?', +params.id); } catch (e) { bad('This user has sales history. Deactivate the account instead.', 409); }
  return { ok: true };
});

on('POST', '/sales/preview', 'cashier', ({ body }) => previewSale(body));
on('POST', '/sales', 'cashier', ({ body, user }) => saveSale(body, user));
on('PUT', '/sales/:id', 'cashier', ({ body, params, user }) => saveSale(body, user, +params.id));
on('GET', '/sales/:id', 'cashier', ({ params }) => getSale(+params.id));
on('GET', '/sales', 'cashier', ({ query }) => {
  const where = [], args = [];
  if (query.status === 'credit') where.push(`s.status='paid' AND s.method='Udhaar'`);
  else if (query.status === 'paid') where.push(`s.status='paid' AND COALESCE(s.method,'')<>'Udhaar'`);
  else if (query.status) { where.push('s.status=?'); args.push(query.status); }
  if (query.from) { where.push('s.day>=?'); args.push(query.from); }
  if (query.to) { where.push('s.day<=?'); args.push(query.to); }
  if (query.q) {
    const n = parseInt(String(query.q).replace(/\D/g, ''), 10);
    where.push('(s.no=? OR c.name LIKE ? OR c.phone LIKE ? OR s.note LIKE ?)');
    args.push(isNaN(n) ? -1 : n, `%${query.q}%`, `%${query.q}%`, `%${query.q}%`);
  }
  const rows = q(SALE_SELECT + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY s.id DESC LIMIT ' + Math.min(+query.limit || 300, 1000), ...args);
  if (query.items === '1' && rows.length) {
    const all = q(`SELECT * FROM sale_items WHERE sale_id IN (${rows.map(() => '?').join(',')}) ORDER BY id`, ...rows.map(r => r.id));
    const g = {}; for (const i of all) (g[i.sale_id] ||= []).push(i);
    for (const r of rows) r.items = g[r.id] || [];
  }
  return payStatus(rows);
});
on('POST', '/sales/:id/void', 'manager', ({ params, body, user }) => {
  const s = q1('SELECT * FROM sales WHERE id=?', +params.id);
  if (!s) bad('Order not found', 404);
  if (s.status === 'void') bad('Already void', 409);
  if (q1('SELECT id FROM returns WHERE sale_id=?', s.id)) bad('This sale has returns and cannot be voided', 409);
  tx(() => {
    run(`UPDATE sales SET status='void', void_reason=? WHERE id=?`, String(body.reason || '').slice(0, 200), s.id);
    if (s.status === 'paid') for (const [mid, qty] of Object.entries(recipeUse(q('SELECT item_id, size, qty FROM sale_items WHERE sale_id=?', s.id)))) matMove(+mid, round3(qty), 'void', { ref: s.id, note: 'Order #' + s.no + ' voided', user: user.id });
    if (s.status === 'paid') for (const r of q('SELECT item_id, SUM(qty) AS q FROM sale_items WHERE sale_id=? AND item_id IS NOT NULL GROUP BY item_id', s.id)) stockMove(r.item_id, r.q, 'void', { ref: s.id, note: 'Order #' + s.no + ' voided', user: user.id });
    if (s.status === 'paid' && s.method === 'Udhaar' && s.customer_id)
      run('INSERT INTO udhaar_entries(customer_id,ts,day,type,amount,sale_id,method,note,user_id) VALUES(?,?,?,?,?,?,?,?,?)',
        s.customer_id, Date.now(), localDay(Date.now()), 'void', -s.total, s.id, 'Udhaar', 'Order #' + s.no + ' voided', user.id);
  });
  return getSale(s.id);
});

/* kitchen */
on('GET', '/kds', 'cashier', () => {
  const since = Date.now() - 24 * 3600e3;
  const sales = q(SALE_SELECT + ` WHERE s.status!='void' AND s.ts>=? AND EXISTS(SELECT 1 FROM sale_items x WHERE x.sale_id=s.id AND x.kitchen_status!='served') ORDER BY s.id`, since);
  for (const s of sales) s.items = q('SELECT * FROM sale_items WHERE sale_id=? ORDER BY id', s.id);
  return sales;
});
on('POST', '/sale-items/:id/status', 'cashier', ({ params, body }) => {
  if (!['new', 'preparing', 'ready', 'served'].includes(body.status)) bad('Invalid status');
  run('UPDATE sale_items SET kitchen_status=? WHERE id=?', body.status, +params.id); return { ok: true };
});
on('POST', '/sales/:id/kitchen', 'cashier', ({ params, body }) => {
  if (!['new', 'preparing', 'ready', 'served'].includes(body.status)) bad('Invalid status');
  run(`UPDATE sale_items SET kitchen_status=? WHERE sale_id=? AND kitchen_status!='served'`, body.status, +params.id); return { ok: true };
});

/* returns */
on('POST', '/returns', 'manager', ({ body, user }) => {
  const sale = getSale(+body.sale_id);
  if (sale.status !== 'paid') bad('Only paid sales can be returned');
  const lineSum = sale.items.reduce((a, i) => a + i.line_total, 0) || 1;
  const factor = (sale.total - sale.delivery) / lineSum;   // spreads bill-level discount, tax and service over the lines
  const picks = (body.items || []).filter(i => +i.qty > 0);
  if (!picks.length) bad('Choose at least one item to return');
  const onCredit = sale.method === 'Udhaar';
  if (!['Cash', 'Card', 'Online', ...(onCredit ? ['Udhaar'] : [])].includes(body.method)) bad('Choose a refund method');
  return tx(() => {
    let total = 0; const rows = [];
    for (const p of picks) {
      const si = sale.items.find(i => i.id === +p.sale_item_id);
      if (!si) bad('Item does not belong to this sale');
      const qty = Math.floor(+p.qty);
      if (qty > si.qty - si.returned_qty) bad(`Cannot return more than ${si.qty - si.returned_qty} of ${si.name}`);
      const amount = round2(si.line_total / si.qty * qty * factor);
      total += amount; rows.push({ si, qty, amount });
    }
    total = round2(total);
    const no = (q1('SELECT MAX(no) AS m FROM returns').m || 0) + 1, ts = Date.now();
    const denom = sale.total - sale.delivery, rtax = denom > 0 ? round2(total * sale.tax / denom) : 0;
    const rid = run('INSERT INTO returns(no,ts,day,sale_id,user_id,reason,method,total,tax,net) VALUES(?,?,?,?,?,?,?,?,?,?)', no, ts, localDay(ts), sale.id, user.id, String(body.reason || '').slice(0, 200), body.method, total, rtax, round2(total - rtax)).lastInsertRowid;
    for (const r of rows) {
      run('INSERT INTO return_items(return_id,sale_item_id,name,qty,amount) VALUES(?,?,?,?,?)', rid, r.si.id, r.si.name, r.qty, r.amount);
      if (body.restock && r.si.item_id) stockMove(r.si.item_id, r.qty, 'return', { ref: rid, note: `Return #${no} (back to stock)`, user: user.id });
    }
    if (onCredit && sale.customer_id) {
      const led = (type, amount, note) => run('INSERT INTO udhaar_entries(customer_id,ts,day,type,amount,sale_id,method,note,user_id) VALUES(?,?,?,?,?,?,?,?,?)', sale.customer_id, ts, localDay(ts), type, amount, sale.id, body.method, note, user.id);
      led('return', -total, `Return #${no} of order #${sale.no}`);
      if (body.method !== 'Udhaar') led('refund', total, `Refunded in ${body.method} (return #${no})`);
    }
    return { id: rid, no, total };
  });
});
on('GET', '/returns', 'cashier', ({ query }) => {
  const where = [], args = [];
  if (query.from) { where.push('r.day>=?'); args.push(query.from); }
  if (query.to) { where.push('r.day<=?'); args.push(query.to); }
  const rows = q(`SELECT r.*, s.no AS sale_no, u.name AS user_name FROM returns r JOIN sales s ON s.id=r.sale_id LEFT JOIN users u ON u.id=r.user_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.id DESC LIMIT 500`, ...args);
  for (const r of rows) r.items = q('SELECT name, qty, amount FROM return_items WHERE return_id=?', r.id);
  return rows;
});

on('GET', '/dashboard', 'cashier', ({ user }) => dashboardData(user));
on('GET', '/reports', 'manager', ({ query }) => {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const from = re.test(query.from || '') ? query.from : localDay(Date.now());
  const to = re.test(query.to || '') ? query.to : from;
  return reportData(from, to);
});


/* ============================ UDHAAR (customer credit) ============================ */
function ageEntries(entries, asOfDay) {
  const charges = [];
  for (const e of entries) {
    if (e.amount > 0) charges.push({ day: e.day, left: e.amount });
    else { let pay = -e.amount; while (pay > 0.004 && charges.length) { const c = charges[0], t = Math.min(c.left, pay); c.left -= t; pay -= t; if (c.left < 0.005) charges.shift(); } }
  }
  const b = { d0_7: 0, d8_30: 0, d31_60: 0, d61: 0 }; let oldest = 0;
  const asOf = Date.parse(asOfDay + 'T00:00:00Z');
  for (const c of charges) {
    const days = Math.max(0, Math.round((asOf - Date.parse(c.day + 'T00:00:00Z')) / 864e5));
    if (days <= 7) b.d0_7 += c.left; else if (days <= 30) b.d8_30 += c.left; else if (days <= 60) b.d31_60 += c.left; else b.d61 += c.left;
    oldest = Math.max(oldest, days);
  }
  for (const k of Object.keys(b)) b[k] = round2(b[k]);
  return { buckets: b, oldest_days: oldest };
}
function udhaarRows(search, all) {
  const asOf = localDay(Date.now());
  const custs = q(`SELECT id,name,phone,address,credit_limit FROM customers ${search ? 'WHERE name LIKE ? OR phone LIKE ?' : ''} ORDER BY name`, ...(search ? [`%${search}%`, `%${search}%`] : []));
  const ents = q('SELECT customer_id,ts,day,type,amount FROM udhaar_entries ORDER BY customer_id, ts, id');
  const by = {}; for (const e of ents) (by[e.customer_id] ||= []).push(e);
  const rows = [];
  for (const c of custs) {
    const es = by[c.id] || [];
    const balance = round2(es.reduce((a, e) => a + e.amount, 0));
    if (!all && balance <= 0.005) continue;
    if (all && !es.length && !search) continue;
    const lastPay = [...es].reverse().find(e => e.type === 'payment'), lastSale = [...es].reverse().find(e => e.type === 'sale');
    rows.push({ ...c, balance, last_payment_ts: lastPay ? lastPay.ts : null, last_sale_ts: lastSale ? lastSale.ts : null, ...ageEntries(es, asOf) });
  }
  return rows.sort((a, b) => b.balance - a.balance);
}
on('POST', '/udhaar/waiter-account', 'cashier', ({ body }) => {   // find (or open) the credit account of a waiter
  const id = waiterAccount(+body.waiter_id);
  return { customer_id: id, balance: customerBalance(id) };
});
on('GET', '/udhaar/waiter-account/:id', 'cashier', ({ params }) => {   // look only, never creates
  const c = q1('SELECT id FROM customers WHERE waiter_id=?', +params.id);
  return { customer_id: c ? c.id : null, balance: c ? customerBalance(c.id) : 0 };
});
on('GET', '/udhaar', 'cashier', ({ query }) => udhaarRows(query.q || '', query.all === '1'));
on('GET', '/udhaar/customers/:id', 'cashier', ({ params }) => {
  const id = +params.id;
  const c = q1('SELECT c.id,c.name,c.phone,c.address,c.credit_limit,a.name AS area_name FROM customers c LEFT JOIN areas a ON a.id=c.area_id WHERE c.id=?', id);
  if (!c) bad('Customer not found', 404);
  const entries = q(`SELECT e.*, s.no AS sale_no, u.name AS user_name FROM udhaar_entries e LEFT JOIN sales s ON s.id=e.sale_id LEFT JOIN users u ON u.id=e.user_id WHERE e.customer_id=? ORDER BY e.ts, e.id`, id);
  let bal = 0; for (const e of entries) { bal = round2(bal + e.amount); e.balance = bal; }
  const cs = creditStatus(id); for (const e of entries) if (e.type === 'sale' && cs[e.sale_id]) { e.credit_due = cs[e.sale_id].credit_due; e.credit_paid = cs[e.sale_id].credit_paid; }
  return { customer: c, balance: bal, entries, waiter_id: q1('SELECT waiter_id FROM customers WHERE id=?', id).waiter_id || null };
});
on('POST', '/udhaar/payments', 'cashier', ({ body, user }) => {
  const id = +body.customer_id;
  if (!q1('SELECT id FROM customers WHERE id=?', id)) bad('Customer not found', 404);
  const amt = round2(body.amount);
  if (!(amt > 0)) bad('Enter the amount received');
  if (!['Cash', 'Card', 'Online'].includes(body.method)) bad('Choose a payment method');
  if (q1('SELECT waiter_id FROM customers WHERE id=?', id).waiter_id && !['Cash', 'Online'].includes(body.method)) bad('A waiter pays either by Cash or Online');
  const bal = customerBalance(id);
  if (amt > bal + 0.005) bad(`Amount is more than the outstanding balance (${bal})`);
  const ts = Date.now();
  const rid = run('INSERT INTO udhaar_entries(customer_id,ts,day,type,amount,method,note,user_id) VALUES(?,?,?,?,?,?,?,?)', id, ts, localDay(ts), 'payment', -amt, body.method, String(body.note || '').slice(0, 200), user.id).lastInsertRowid;
  return { entry: q1('SELECT * FROM udhaar_entries WHERE id=?', rid), balance: customerBalance(id) };
});
on('POST', '/udhaar/adjust', 'manager', ({ body, user }) => {
  const id = +body.customer_id, amt = round2(body.amount);
  if (!q1('SELECT id FROM customers WHERE id=?', id)) bad('Customer not found', 404);
  if (!amt) bad('Enter an amount (positive = customer owes more, negative = reduce)');
  if (!String(body.note || '').trim()) bad('A note is required for adjustments');
  const ts = Date.now();
  run('INSERT INTO udhaar_entries(customer_id,ts,day,type,amount,note,user_id) VALUES(?,?,?,?,?,?,?)', id, ts, localDay(ts), 'adjust', amt, String(body.note).slice(0, 200), user.id);
  return { balance: customerBalance(id) };
});

/* ================================== EXPENSES ================================== */
const EXP_METHODS = ['Cash', 'Card', 'Online', 'Bank'];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function expenseFields(body) {
  const day = DAY_RE.test(body.day || '') ? body.day : localDay(Date.now());
  const amount = round2(body.amount);
  if (!(amount > 0)) bad('Enter a valid amount');
  if (!q1('SELECT id FROM expense_categories WHERE id=?', body.category_id)) bad('Choose an expense category');
  if (!EXP_METHODS.includes(body.method)) bad('Choose how it was paid');
  const sup = body.supplier_id ? +body.supplier_id : null;
  if (sup && !q1('SELECT id FROM suppliers WHERE id=?', sup)) bad('Supplier not found');
  return [day, +body.category_id, amount, body.method, String(body.payee || '').trim().slice(0, 100) || null, sup, String(body.note || '').trim().slice(0, 300) || null];
}
on('GET', '/expenses', 'manager', ({ query }) => {
  const where = [], args = [];
  if (DAY_RE.test(query.from || '')) { where.push('e.day>=?'); args.push(query.from); }
  if (DAY_RE.test(query.to || '')) { where.push('e.day<=?'); args.push(query.to); }
  if (query.category_id) { where.push('e.category_id=?'); args.push(+query.category_id); }
  if (query.q) { where.push('(e.payee LIKE ? OR e.note LIKE ?)'); args.push(`%${query.q}%`, `%${query.q}%`); }
  return q(`SELECT e.*, c.name AS category_name, sp.name AS supplier_name, u.name AS user_name FROM expenses e JOIN expense_categories c ON c.id=e.category_id
    LEFT JOIN suppliers sp ON sp.id=e.supplier_id LEFT JOIN users u ON u.id=e.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.day DESC, e.id DESC LIMIT 2000`, ...args);
});
on('POST', '/expenses', 'manager', ({ body, user }) => {
  const f = expenseFields(body);
  const id = run('INSERT INTO expenses(ts,day,category_id,amount,method,payee,supplier_id,note,user_id) VALUES(?,?,?,?,?,?,?,?,?)', Date.now(), ...f, user.id).lastInsertRowid;
  return { id };
});
on('PUT', '/expenses/:id', 'manager', ({ body, params }) => {
  if (!q1('SELECT id FROM expenses WHERE id=?', +params.id)) bad('Expense not found', 404);
  const f = expenseFields(body);
  run('UPDATE expenses SET day=?,category_id=?,amount=?,method=?,payee=?,supplier_id=?,note=? WHERE id=?', ...f, +params.id);
  return { ok: true };
});
on('DELETE', '/expenses/:id', 'manager', ({ params }) => { run('DELETE FROM expenses WHERE id=?', +params.id); return { ok: true }; });

/* ================================ NEW REPORTS ================================ */
const range = query => { const from = DAY_RE.test(query.from || '') ? query.from : localDay(Date.now()); return { from, to: DAY_RE.test(query.to || '') ? query.to : from }; };
const PAID = `s.status='paid' AND s.paid_day BETWEEN ? AND ?`;

function pnlData(from, to) {
  const s = q1(`SELECT COUNT(*) AS orders, COALESCE(SUM(subtotal+line_promo),0) AS gross, COALESCE(SUM(line_promo),0) AS line_promo, COALESCE(SUM(discount),0) AS discount,
    COALESCE(SUM(service),0) AS service, COALESCE(SUM(delivery),0) AS delivery, COALESCE(SUM(tax),0) AS tax, COALESCE(SUM(total),0) AS total FROM sales s WHERE ${PAID}`, from, to);
  const cogs = q1(`SELECT COALESCE(SUM(si.cost*si.qty),0) AS c FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE ${PAID}`, from, to).c;
  const ret = q1('SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total, COALESCE(SUM(tax),0) AS tax, COALESCE(SUM(net),0) AS net FROM returns WHERE day BETWEEN ? AND ?', from, to);
  const retCogs = q1(`SELECT COALESCE(SUM(ri.qty*si.cost),0) AS c FROM return_items ri JOIN returns r ON r.id=ri.return_id JOIN sale_items si ON si.id=ri.sale_item_id WHERE r.day BETWEEN ? AND ?`, from, to).c;
  const expenses = q('SELECT c.name AS k, ROUND(SUM(e.amount),2) AS t FROM expenses e JOIN expense_categories c ON c.id=e.category_id WHERE e.day BETWEEN ? AND ? GROUP BY c.id ORDER BY t DESC', from, to);
  const expTotal = round2(expenses.reduce((a, r) => a + r.t, 0));
  const revenueBefore = round2(s.gross - s.line_promo - s.discount + s.service + s.delivery);
  const netRevenue = round2(revenueBefore - ret.net);
  const waste = round2(q1(`SELECT COALESCE(SUM(-qty*cost),0) AS c FROM stock_moves WHERE type='wastage' AND reversed=0 AND day BETWEEN ? AND ?`, from, to).c);
  const cogsNet = round2(cogs - retCogs);
  const grossProfit = round2(netRevenue - cogsNet - waste);
  const netProfit = round2(grossProfit - expTotal);
  const credit = q1(`SELECT COALESCE(SUM(total),0) AS t FROM sales s WHERE ${PAID} AND method='Udhaar'`, from, to).t;
  const missingCost = q1(`SELECT COUNT(*) AS n FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE ${PAID} AND si.cost=0`, from, to).n;
  return {
    from, to, orders: s.orders, gross: round2(s.gross), promotions: round2(s.line_promo), discounts: round2(s.discount), service: round2(s.service), delivery: round2(s.delivery),
    returns: round2(ret.net), return_count: ret.n, net_revenue: netRevenue, cogs: cogsNet, wastage: waste, gross_profit: grossProfit,
    margin: netRevenue ? round2(grossProfit / netRevenue * 100) : 0, expenses, expenses_total: expTotal, net_profit: netProfit,
    tax_collected: round2(s.tax - ret.tax), credit_sales: round2(credit), items_without_cost: missingCost,
    outstanding: round2(q1('SELECT COALESCE(SUM(b),0) AS t FROM (SELECT SUM(amount) AS b FROM udhaar_entries GROUP BY customer_id HAVING SUM(amount) > 0.005)').t)
  };
}
function cashflowData(from, to) {
  const M = ['Cash', 'Card', 'Online', 'Bank'];
  const rows = Object.fromEntries(M.map(m => [m, { method: m, sales: 0, udhaar: 0, refunds: 0, expenses: 0 }]));
  for (const r of q(`SELECT method AS m, SUM(total) AS t FROM sales s WHERE ${PAID} AND method!='Udhaar' GROUP BY method`, from, to)) if (rows[r.m]) rows[r.m].sales = round2(r.t);
  for (const r of q(`SELECT method AS m, SUM(-amount) AS t FROM udhaar_entries WHERE type='payment' AND day BETWEEN ? AND ? GROUP BY method`, from, to)) if (rows[r.m]) rows[r.m].udhaar = round2(r.t);
  for (const r of q(`SELECT method AS m, SUM(total) AS t FROM returns WHERE day BETWEEN ? AND ? AND method!='Udhaar' GROUP BY method`, from, to)) if (rows[r.m]) rows[r.m].refunds = round2(r.t);
  for (const r of q(`SELECT method AS m, SUM(amount) AS t FROM expenses WHERE day BETWEEN ? AND ? GROUP BY method`, from, to)) if (rows[r.m]) rows[r.m].expenses = round2(r.t);
  const list = M.map(m => ({ ...rows[m], net: round2(rows[m].sales + rows[m].udhaar - rows[m].refunds - rows[m].expenses) }));
  const sum = (type, sign) => round2(sign * q1(`SELECT COALESCE(SUM(amount),0) AS t FROM udhaar_entries WHERE type IN (${type}) AND day BETWEEN ? AND ?`, from, to).t);
  return {
    from, to, methods: list, total_net: round2(list.reduce((a, r) => a + r.net, 0)),
    credit_given: sum(`'sale'`, 1), credit_recovered: sum(`'payment'`, -1), credit_reduced: sum(`'return','void','refund'`, -1)
  };
}
on('GET', '/reports/pnl', 'manager', ({ query }) => { const r = range(query); return pnlData(r.from, r.to); });
on('GET', '/reports/cashflow', 'manager', ({ query }) => { const r = range(query); return cashflowData(r.from, r.to); });
on('GET', '/reports/closing', 'manager', ({ query }) => {
  const day = DAY_RE.test(query.day || '') ? query.day : localDay(Date.now());
  const cf = cashflowData(day, day), cash = cf.methods[0];
  const prev = q1('SELECT counted FROM day_closings WHERE day<? ORDER BY day DESC LIMIT 1', day);
  return {
    day, cash, others: cf.methods.slice(1), credit_given: cf.credit_given, credit_recovered: cf.credit_recovered, suggested_opening: prev ? prev.counted : 0,
    saved: q1('SELECT * FROM day_closings WHERE day=?', day),
    history: q('SELECT d.*, u.name AS user_name FROM day_closings d LEFT JOIN users u ON u.id=d.user_id ORDER BY d.day DESC LIMIT 30')
  };
});
on('POST', '/closings', 'manager', ({ body, user }) => {
  if (!DAY_RE.test(body.day || '')) bad('Choose the day');
  const opening = round2(body.opening), counted = round2(body.counted);
  if (body.counted === '' || body.counted === null || body.counted === undefined || isNaN(counted)) bad('Enter the cash you counted');
  const expected = round2(opening + cashflowData(body.day, body.day).methods[0].net), diff = round2(counted - expected);
  run(`INSERT INTO day_closings(day,opening,expected,counted,diff,note,ts,user_id) VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT(day) DO UPDATE SET opening=excluded.opening, expected=excluded.expected, counted=excluded.counted, diff=excluded.diff, note=excluded.note, ts=excluded.ts, user_id=excluded.user_id`,
    body.day, opening, expected, counted, diff, String(body.note || '').slice(0, 300), Date.now(), user.id);
  return { expected, diff };
});
on('GET', '/reports/expenses', 'manager', ({ query }) => {
  const { from, to } = range(query), W = 'e.day BETWEEN ? AND ?';
  const t = q1(`SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM expenses e WHERE ${W}`, from, to);
  return {
    from, to, count: t.n, total: round2(t.total),
    byCategory: q(`SELECT c.name AS k, COUNT(*) AS n, ROUND(SUM(e.amount),2) AS t FROM expenses e JOIN expense_categories c ON c.id=e.category_id WHERE ${W} GROUP BY c.id ORDER BY t DESC`, from, to),
    byDay: q(`SELECT e.day AS k, COUNT(*) AS n, ROUND(SUM(e.amount),2) AS t FROM expenses e WHERE ${W} GROUP BY e.day ORDER BY e.day`, from, to),
    byMethod: q(`SELECT e.method AS k, COUNT(*) AS n, ROUND(SUM(e.amount),2) AS t FROM expenses e WHERE ${W} GROUP BY e.method ORDER BY t DESC`, from, to),
    byPayee: q(`SELECT COALESCE(NULLIF(e.payee,''), sp.name, '(not entered)') AS k, COUNT(*) AS n, ROUND(SUM(e.amount),2) AS t FROM expenses e LEFT JOIN suppliers sp ON sp.id=e.supplier_id WHERE ${W} GROUP BY k ORDER BY t DESC LIMIT 15`, from, to)
  };
});
on('GET', '/reports/udhaar', 'manager', ({ query }) => {
  const { from, to } = range(query), rows = udhaarRows('', false);
  const sum = k => round2(rows.reduce((a, r) => a + r.buckets[k], 0));
  const per = (types, sign) => round2(sign * q1(`SELECT COALESCE(SUM(amount),0) AS t FROM udhaar_entries WHERE type IN (${types}) AND day BETWEEN ? AND ?`, from, to).t);
  return {
    from, to, rows, outstanding: round2(rows.reduce((a, r) => a + r.balance, 0)), customers: rows.length,
    buckets: { d0_7: sum('d0_7'), d8_30: sum('d8_30'), d31_60: sum('d31_60'), d61: sum('d61') },
    given: per(`'sale'`, 1), recovered: per(`'payment'`, -1), reduced: per(`'return','void','refund'`, -1),
    over_limit: rows.filter(r => r.credit_limit > 0 && r.balance > r.credit_limit).length
  };
});


/* ================================ STOCK ================================ */
on('GET', '/stock', 'cashier', () => q(`SELECT i.id, i.name, i.name_ur, i.stock_qty, i.reorder_level, i.cost, i.active, i.track_stock, c.name AS category_name, u.name AS unit_name,
  ROUND(i.stock_qty*i.cost,2) AS value FROM items i LEFT JOIN categories c ON c.id=i.category_id LEFT JOIN units u ON u.id=i.unit_id WHERE i.track_stock=1 ORDER BY (i.stock_qty<=i.reorder_level) DESC, i.name`));
on('GET', '/stock/moves', 'manager', ({ query }) => {
  const w = [], a = [];
  if (+query.item_id) { w.push('m.item_id=?'); a.push(+query.item_id); }
  if (DAY_RE.test(query.from || '')) { w.push('m.day>=?'); a.push(query.from); }
  if (DAY_RE.test(query.to || '')) { w.push('m.day<=?'); a.push(query.to); }
  if (query.type) { w.push('m.type=?'); a.push(query.type); }
  return q(`SELECT m.*, i.name AS item_name, u.name AS user_name FROM stock_moves m JOIN items i ON i.id=m.item_id LEFT JOIN users u ON u.id=m.user_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY m.id DESC LIMIT 500`, ...a);
});
on('POST', '/stock/adjust', 'manager', ({ body, user }) => {
  const it = q1('SELECT id, name, track_stock, stock_qty FROM items WHERE id=?', +body.item_id);
  if (!it) bad('Item not found', 404);
  if (!it.track_stock) bad('Turn on stock tracking for this item first (Catalog → Items → Edit)');
  const n = +body.qty, mode = body.mode, note = String(body.note || '').slice(0, 200);
  if (!['count', 'wastage', 'add'].includes(mode)) bad('Choose what you are recording');
  if (!(n >= 0) || (mode !== 'count' && !(n > 0))) bad('Enter a quantity');
  return tx(() => {
    if (mode === 'count') stockMove(it.id, round3(n - it.stock_qty), 'count', { note: note || 'Stock count', user: user.id });
    if (mode === 'wastage') stockMove(it.id, -n, 'wastage', { note: note || 'Wastage', user: user.id });
    if (mode === 'add') stockMove(it.id, n, 'adjust', { note: note || 'Stock added', user: user.id });
    return q1('SELECT id, stock_qty FROM items WHERE id=?', it.id);
  });
});
on('GET', '/purchases', 'manager', ({ query }) => {
  const from = DAY_RE.test(query.from || '') ? query.from : '0000-00-00', to = DAY_RE.test(query.to || '') ? query.to : '9999-99-99';
  const rows = q(`SELECT p.*, s.name AS supplier_name, u.name AS user_name FROM purchases p LEFT JOIN suppliers s ON s.id=p.supplier_id LEFT JOIN users u ON u.id=p.user_id WHERE p.day BETWEEN ? AND ? ORDER BY p.id DESC LIMIT 300`, from, to);
  for (const r of rows) {
    r.items = q('SELECT pi.*, i.name FROM purchase_items pi JOIN items i ON i.id=pi.item_id WHERE pi.purchase_id=?', r.id);
    r.materials = q('SELECT pm.*, m.name FROM purchase_materials pm JOIN materials m ON m.id=pm.material_id WHERE pm.purchase_id=?', r.id);
  }
  return rows;
});
function createPurchase(body, user) {
  const lines = (body.items || []).filter(l => +l.qty > 0), mats = (body.materials || []).filter(l => +l.qty > 0);
  if (!lines.length && !mats.length) bad('Add at least one item or material you received');
  if (body.supplier_id && !q1('SELECT id FROM suppliers WHERE id=?', +body.supplier_id)) bad('Supplier not found');
  const day = DAY_RE.test(body.day || '') ? body.day : localDay(Date.now());
  for (const l of lines) {
    const it = q1('SELECT name, track_stock FROM items WHERE id=?', +l.item_id);
    if (!it) bad('Item not found');
    if (!(+l.unit_cost >= 0)) bad('Enter the unit cost for ' + it.name);
  }
  for (const l of mats) {
    const m = q1('SELECT name FROM materials WHERE id=?', +l.material_id);
    if (!m) bad('Material not found');
    if (!(+l.unit_cost >= 0)) bad('Enter the unit cost for ' + m.name);
  }
  const total = round2(lines.reduce((a, l) => a + l.qty * l.unit_cost, 0) + mats.reduce((a, l) => a + l.qty * l.unit_cost, 0)), ts = Date.now();
  const paid = body.paid === undefined || body.paid === '' || body.paid === null ? total : round2(Math.min(Math.max(+body.paid || 0, 0), total));
  if (!body.supplier_id && paid < total) bad('Choose a supplier to buy on credit (pay later)');
  const pid = run('INSERT INTO purchases(ts,day,supplier_id,ref,note,total,paid,user_id) VALUES(?,?,?,?,?,?,?,?)', ts, day, body.supplier_id ? +body.supplier_id : null, String(body.ref || '').slice(0, 60), String(body.note || '').slice(0, 200), total, paid, user.id).lastInsertRowid;
  const note = 'Purchase #' + pid + (body.ref ? ' · ' + body.ref : '');
  for (const l of lines) {
    run('UPDATE items SET track_stock=1 WHERE id=? AND track_stock=0', +l.item_id);   // buying an item starts tracking its stock
    run('INSERT INTO purchase_items(purchase_id,item_id,qty,unit_cost) VALUES(?,?,?,?)', pid, +l.item_id, +l.qty, +l.unit_cost);
    stockMove(+l.item_id, +l.qty, 'purchase', { ref: pid, note, cost: +l.unit_cost, user: user.id });
    if (+l.unit_cost > 0) run('UPDATE items SET cost=? WHERE id=?', +l.unit_cost, +l.item_id);
  }
  for (const l of mats) {
    run('INSERT INTO purchase_materials(purchase_id,material_id,qty,unit_cost) VALUES(?,?,?,?)', pid, +l.material_id, +l.qty, +l.unit_cost);
    matMove(+l.material_id, +l.qty, 'purchase', { ref: pid, note, cost: +l.unit_cost, user: user.id });
    if (+l.unit_cost > 0) run('UPDATE materials SET cost=? WHERE id=?', +l.unit_cost, +l.material_id);
  }
  return { id: pid, total };
}
function cancelPurchase(p, why, user) {
  for (const l of q('SELECT * FROM purchase_items WHERE purchase_id=?', p.id)) stockMove(l.item_id, -l.qty, 'adjust', { ref: p.id, note: 'Purchase #' + p.id + ' ' + why, user: user.id });
  for (const l of q('SELECT * FROM purchase_materials WHERE purchase_id=?', p.id)) matMove(l.material_id, -l.qty, 'adjust', { ref: p.id, note: 'Purchase #' + p.id + ' ' + why, user: user.id });
  run('UPDATE purchases SET voided=1 WHERE id=?', p.id);
}
on('POST', '/purchases', 'manager', ({ body, user }) => tx(() => createPurchase(body, user)));
on('PUT', '/inventory/purchases/:id', 'manager', ({ params, body, user }) => {   // edit a saved purchase: the old one is cancelled and the corrected one saved, in one step
  const p = q1('SELECT * FROM purchases WHERE id=?', +params.id); if (!p) bad('Purchase not found', 404);
  if (p.voided) bad('This purchase is already cancelled', 409);
  return tx(() => {
    cancelPurchase(p, 'corrected', user);
    const r = createPurchase(body, user);
    run('UPDATE purchases SET note=? WHERE id=?', (String(body.note || '') + ' (corrects #' + p.id + ')').trim().slice(0, 200), r.id);
    return r;
  });
});
on('GET', '/reports/stock', 'manager', ({ query }) => {
  const { from, to } = range(query);
  const items = q(`SELECT i.id, i.name, i.stock_qty, i.reorder_level, i.cost, ROUND(i.stock_qty*i.cost,2) AS value FROM items i WHERE i.track_stock=1 ORDER BY i.name`);
  const mv = q(`SELECT i.name AS k, m.type, ROUND(SUM(m.qty),3) AS qty, ROUND(SUM(m.qty*m.cost),2) AS val FROM stock_moves m JOIN items i ON i.id=m.item_id WHERE m.day BETWEEN ? AND ? GROUP BY i.id, m.type`, from, to);
  const byItem = {}; for (const r of mv) (byItem[r.k] ||= { k: r.k, sale: 0, purchase: 0, wastage: 0, other: 0 })[['sale', 'purchase', 'wastage'].includes(r.type) ? r.type : 'other'] += r.qty;
  const w = q1(`SELECT COALESCE(SUM(-qty*cost),0) AS c FROM stock_moves WHERE type='wastage' AND reversed=0 AND day BETWEEN ? AND ?`, from, to).c;
  const bought = q1('SELECT COALESCE(SUM(total),0) AS t, COUNT(*) AS n FROM purchases WHERE voided=0 AND day BETWEEN ? AND ?', from, to);
  return {
    from, to, items, value: round2(items.reduce((a, r) => a + r.value, 0)), low: items.filter(i => i.stock_qty <= i.reorder_level),
    wastage_cost: round2(w), purchased: round2(bought.t), purchase_count: bought.n, movement: Object.values(byItem).sort((a, b) => a.k.localeCompare(b.k))
  };
});


/* ================================ INVENTORY (suppliers, dues, stock take, reports) ================================ */
const supBal = id => round2(q1('SELECT COALESCE(SUM(total-paid),0) AS t FROM purchases WHERE voided=0 AND supplier_id=?', id).t - q1('SELECT COALESCE(SUM(amount),0) AS t FROM supplier_payments WHERE supplier_id=?', id).t);
on('GET', '/inventory/suppliers', 'manager', () => q(`SELECT s.id, s.name, s.phone, s.address,
  (SELECT COUNT(*) FROM purchases p WHERE p.supplier_id=s.id AND p.voided=0) AS bills,
  (SELECT ROUND(COALESCE(SUM(total),0),2) FROM purchases p WHERE p.supplier_id=s.id AND p.voided=0) AS purchased,
  (SELECT MAX(day) FROM purchases p WHERE p.supplier_id=s.id AND p.voided=0) AS last_day,
  (SELECT COUNT(*) FROM items i WHERE i.supplier_id=s.id AND i.track_stock=1) AS items,
  ROUND((SELECT COALESCE(SUM(total-paid),0) FROM purchases p WHERE p.supplier_id=s.id AND p.voided=0) - (SELECT COALESCE(SUM(amount),0) FROM supplier_payments x WHERE x.supplier_id=s.id),2) AS balance
  FROM suppliers s ORDER BY s.name COLLATE NOCASE`));
on('GET', '/inventory/suppliers/:id/ledger', 'manager', ({ params }) => {
  const s = q1('SELECT * FROM suppliers WHERE id=?', +params.id); if (!s) bad('Supplier not found', 404);
  const ev = [];
  for (const p of q('SELECT * FROM purchases WHERE supplier_id=? AND voided=0', s.id)) {
    ev.push({ ts: p.ts, day: p.day, kind: 'purchase', id: p.id, text: 'Purchase' + (p.ref ? ' · bill ' + p.ref : '') + ' #' + p.id, debit: p.total, credit: 0 });
    if (p.paid > 0) ev.push({ ts: p.ts + 1, day: p.day, kind: 'paid', id: p.id, text: 'Paid at purchase #' + p.id, debit: 0, credit: p.paid });
  }
  for (const p of q('SELECT * FROM supplier_payments WHERE supplier_id=?', s.id)) ev.push({ ts: p.ts, day: p.day, kind: 'payment', id: p.id, text: 'Payment (' + p.method + ')' + (p.note ? ' · ' + p.note : ''), debit: 0, credit: p.amount });
  ev.sort((a, b) => a.ts - b.ts); let bal = 0; for (const e of ev) { bal = round2(bal + e.debit - e.credit); e.balance = bal; }
  return { supplier: s, balance: bal, rows: ev.reverse() };
});
on('POST', '/inventory/suppliers/:id/payment', 'manager', ({ params, body, user }) => {
  if (!q1('SELECT id FROM suppliers WHERE id=?', +params.id)) bad('Supplier not found', 404);
  const amt = round2(body.amount); if (!(amt > 0)) bad('Enter the amount paid');
  if (!EXP_METHODS.includes(body.method || 'Cash')) bad('Choose how it was paid');
  const day = DAY_RE.test(body.day || '') ? body.day : localDay(Date.now());
  const id = run('INSERT INTO supplier_payments(ts,day,supplier_id,amount,method,note,user_id) VALUES(?,?,?,?,?,?,?)', Date.now(), day, +params.id, amt, body.method || 'Cash', String(body.note || '').slice(0, 200), user.id).lastInsertRowid;
  return { id, balance: supBal(+params.id) };
});
on('DELETE', '/inventory/payments/:id', 'manager', ({ params }) => { run('DELETE FROM supplier_payments WHERE id=?', +params.id); return { ok: true }; });
on('POST', '/inventory/purchases/:id/void', 'manager', ({ params, body, user }) => {
  const p = q1('SELECT * FROM purchases WHERE id=?', +params.id); if (!p) bad('Purchase not found', 404);
  if (p.voided) bad('Already cancelled', 409);
  return tx(() => { cancelPurchase(p, 'cancelled' + (body.reason ? ' · ' + String(body.reason).slice(0, 80) : ''), user); return { ok: true }; });
});
on('POST', '/inventory/count', 'manager', ({ body, user }) => {
  const counts = (body.counts || []).filter(c => c && c.qty !== '' && c.qty !== null && c.qty !== undefined);
  if (!counts.length) bad('Enter at least one counted quantity');
  return tx(() => {
    let changed = 0, lossCost = 0;
    for (const c of counts) {
      const n = +c.qty; if (!(n >= 0)) bad('Quantities cannot be negative');
      const it = q1('SELECT id, track_stock, stock_qty, cost FROM items WHERE id=?', +c.item_id); if (!it || !it.track_stock) continue;
      const diff = round3(n - it.stock_qty); if (!diff) continue;
      stockMove(it.id, diff, 'count', { note: String(body.note || 'Stock take').slice(0, 100), user: user.id }); changed++; lossCost += diff * it.cost;
    }
    return { changed, value_change: round2(lossCost) };
  });
});
on('GET', '/inventory/overview', 'manager', () => {
  const day = localDay(Date.now()), m1 = day.slice(0, 8) + '01';
  const items = q(`SELECT i.id, i.name, i.stock_qty, i.reorder_level, i.cost, sp.name AS supplier_name, u.name AS unit_name FROM items i LEFT JOIN suppliers sp ON sp.id=i.supplier_id LEFT JOIN units u ON u.id=i.unit_id WHERE i.track_stock=1 ORDER BY i.name`);
  const low = items.filter(i => i.stock_qty <= i.reorder_level), dues = q('SELECT id, name, phone FROM suppliers').map(s => ({ ...s, balance: supBal(s.id) })).filter(s => s.balance > 0.005).sort((a, b) => b.balance - a.balance);
  return {
    tracked: items.length, out: items.filter(i => i.stock_qty <= 0).length, low, value: round2(items.reduce((a, i) => a + i.stock_qty * i.cost, 0)),
    payable: round2(dues.reduce((a, d) => a + d.balance, 0)), dues,
    month_purchases: round2(q1('SELECT COALESCE(SUM(total),0) AS t FROM purchases WHERE voided=0 AND day>=?', m1).t),
    month_wastage: round2(q1(`SELECT COALESCE(SUM(-qty*cost),0) AS t FROM stock_moves WHERE type='wastage' AND reversed=0 AND day>=?`, m1).t),
    untracked: q1('SELECT COUNT(*) AS n FROM items WHERE track_stock=0 AND active=1').n,
    materials: { n: q1('SELECT COUNT(*) AS n FROM materials WHERE active=1').n, value: round2(q1('SELECT COALESCE(SUM(stock_qty*cost),0) AS t FROM materials WHERE active=1').t),
      low: q(`SELECT m.id, m.name, m.grp, m.stock_qty, m.reorder_level, u.name AS unit_name FROM materials m LEFT JOIN units u ON u.id=m.unit_id WHERE m.active=1 AND m.stock_qty<=m.reorder_level ORDER BY m.name`) },
    recent: q(`SELECT m.ts, m.type, m.qty, m.note, i.name AS item_name FROM stock_moves m JOIN items i ON i.id=m.item_id ORDER BY m.id DESC LIMIT 8`)
  };
});
on('GET', '/inventory/report', 'manager', ({ query }) => {
  const { from, to } = range(query);
  const val = q(`SELECT COALESCE(c.name,'(no category)') AS k, COUNT(*) AS n, ROUND(SUM(i.stock_qty*i.cost),2) AS v FROM items i LEFT JOIN categories c ON c.id=i.category_id WHERE i.track_stock=1 GROUP BY c.id ORDER BY v DESC`);
  const mv = q(`SELECT i.id, i.name, COALESCE(SUM(CASE WHEN m.type='purchase' THEN m.qty END),0) AS bought, COALESCE(SUM(CASE WHEN m.type='sale' THEN -m.qty END),0) AS sold,
    COALESCE(SUM(CASE WHEN m.type='return' THEN m.qty END),0) AS returned, COALESCE(SUM(CASE WHEN m.type='wastage' THEN -m.qty END),0) AS wasted,
    COALESCE(SUM(CASE WHEN m.type IN('adjust','count','opening','void','correction') THEN m.qty END),0) AS adjusted, i.stock_qty AS now, i.cost
    FROM items i LEFT JOIN stock_moves m ON m.item_id=i.id AND m.day BETWEEN ? AND ? WHERE i.track_stock=1 GROUP BY i.id ORDER BY i.name COLLATE NOCASE`, from, to);
  const bySup = q(`SELECT COALESCE(s.name,'(no supplier)') AS k, COUNT(*) AS n, ROUND(SUM(p.total),2) AS t, ROUND(SUM(p.paid),2) AS paid FROM purchases p LEFT JOIN suppliers s ON s.id=p.supplier_id WHERE p.voided=0 AND p.day BETWEEN ? AND ? GROUP BY p.supplier_id ORDER BY t DESC`, from, to);
  const byItem = q(`SELECT i.name AS k, ROUND(SUM(pi.qty),3) AS qty, ROUND(SUM(pi.qty*pi.unit_cost),2) AS t, ROUND(SUM(pi.qty*pi.unit_cost)/SUM(pi.qty),2) AS avg FROM purchase_items pi JOIN purchases p ON p.id=pi.purchase_id JOIN items i ON i.id=pi.item_id WHERE p.voided=0 AND p.day BETWEEN ? AND ? GROUP BY i.id ORDER BY t DESC`, from, to);
  const waste = q(`SELECT m.ts, i.name AS item_name, -m.qty AS qty, m.cost, ROUND(-m.qty*m.cost,2) AS loss, m.note, u.name AS user_name FROM stock_moves m JOIN items i ON i.id=m.item_id LEFT JOIN users u ON u.id=m.user_id WHERE m.type='wastage' AND m.reversed=0 AND m.day BETWEEN ? AND ? ORDER BY m.id DESC`, from, to);
  const dead = q(`SELECT i.name, i.stock_qty, i.cost, ROUND(i.stock_qty*i.cost,2) AS value FROM items i WHERE i.track_stock=1 AND i.stock_qty>0 AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.item_id=i.id AND m.type='sale' AND m.day BETWEEN ? AND ?) ORDER BY value DESC`, from, to);
  const low = q(`SELECT i.id, i.name, i.stock_qty, i.reorder_level, i.cost, COALESCE(sp.name,'(no supplier)') AS supplier_name, u.name AS unit_name FROM items i LEFT JOIN suppliers sp ON sp.id=i.supplier_id LEFT JOIN units u ON u.id=i.unit_id WHERE i.track_stock=1 AND i.stock_qty<=i.reorder_level ORDER BY sp.name, i.name`);
  return { from, to, valuation: val, movement: mv, bySupplier: bySup, byItem, wastage: waste, wastage_cost: round2(waste.reduce((a, w) => a + w.loss, 0)), dead, low };
});


/* ================================ MATERIALS, RECIPES, STOCK CORRECTION ================================ */
const MAT_GROUPS = ['Ingredient', 'Cleaning', 'Packaging', 'Other'];
const MAT_SELECT = `SELECT m.*, u.name AS unit_name, sp.name AS supplier_name, ROUND(m.stock_qty*m.cost,2) AS value FROM materials m LEFT JOIN units u ON u.id=m.unit_id LEFT JOIN suppliers sp ON sp.id=m.supplier_id`;
function matBody(b, cur) {
  const name = String(b.name !== undefined ? b.name : cur.name).trim(); if (!name) bad('Enter the material name');
  const grp = b.grp !== undefined ? String(b.grp).trim() || 'Other' : cur.grp;
  const num = (v, d) => v === undefined || v === '' || v === null ? d : (+v >= 0 ? +v : bad('Numbers cannot be negative'));
  return { name: name.slice(0, 80), grp: grp.slice(0, 40), unit_id: b.unit_id === undefined ? cur.unit_id : (+b.unit_id || null), cost: num(b.cost, cur.cost), reorder_level: num(b.reorder_level, cur.reorder_level),
    supplier_id: b.supplier_id === undefined ? cur.supplier_id : (+b.supplier_id || null), active: b.active === undefined ? cur.active : (b.active ? 1 : 0), note: String(b.note === undefined ? cur.note : b.note).slice(0, 200) };
}
on('GET', '/materials', 'manager', ({ query }) => {
  const rows = q(MAT_SELECT + ' ORDER BY m.active DESC, m.grp, m.name COLLATE NOCASE');
  const used = {}; for (const r of q('SELECT material_id, COUNT(DISTINCT item_id) AS n FROM recipes GROUP BY material_id')) used[r.material_id] = r.n;
  for (const r of rows) r.used_in = used[r.id] || 0;
  return query.active === '1' ? rows.filter(r => r.active) : rows;
});
on('POST', '/materials', 'manager', ({ body, user }) => {
  const v = matBody(body, { name: '', grp: 'Ingredient', unit_id: null, cost: 0, reorder_level: 0, supplier_id: null, active: 1, note: '' });
  if (q1('SELECT id FROM materials WHERE name=? COLLATE NOCASE', v.name)) bad('A material with this name already exists');
  return tx(() => {
    const id = run('INSERT INTO materials(name,grp,unit_id,cost,reorder_level,supplier_id,active,note) VALUES(?,?,?,?,?,?,?,?)', v.name, v.grp, v.unit_id, v.cost, v.reorder_level, v.supplier_id, v.active, v.note).lastInsertRowid;
    if (+body.opening_stock > 0) matMove(id, +body.opening_stock, 'opening', { note: 'Opening stock', user: user.id });
    return q1(MAT_SELECT + ' WHERE m.id=?', id);
  });
});
on('PUT', '/materials/:id', 'manager', ({ params, body }) => {
  const cur = q1('SELECT * FROM materials WHERE id=?', +params.id); if (!cur) bad('Material not found', 404);
  const v = matBody(body, cur);
  if (q1('SELECT id FROM materials WHERE name=? COLLATE NOCASE AND id<>?', v.name, cur.id)) bad('A material with this name already exists');
  run('UPDATE materials SET name=?,grp=?,unit_id=?,cost=?,reorder_level=?,supplier_id=?,active=?,note=? WHERE id=?', v.name, v.grp, v.unit_id, v.cost, v.reorder_level, v.supplier_id, v.active, v.note, cur.id);
  return q1(MAT_SELECT + ' WHERE m.id=?', cur.id);
});
on('DELETE', '/materials/:id', 'manager', ({ params }) => {
  const id = +params.id;
  if (q1('SELECT id FROM recipes WHERE material_id=?', id)) bad('This material is used in a recipe. Remove it from the recipe first, or just switch it off.', 409);
  if (q1('SELECT id FROM material_moves WHERE material_id=?', id) || q1('SELECT id FROM purchase_materials WHERE material_id=?', id)) bad('This material has stock history, so it cannot be deleted. Edit it and switch it off instead.', 409);
  run('DELETE FROM materials WHERE id=?', id); return { ok: true };
});
// add stock (no bill), use (cleaning supplies etc.), wastage, or count
on('POST', '/materials/adjust', 'manager', ({ body, user }) => {
  const m = q1('SELECT * FROM materials WHERE id=?', +body.material_id); if (!m) bad('Material not found', 404);
  const n = +body.qty, mode = body.mode, note = String(body.note || '').slice(0, 200);
  if (!['count', 'wastage', 'add', 'use'].includes(mode)) bad('Choose what you are recording');
  if (!(n >= 0) || (mode !== 'count' && !(n > 0))) bad('Enter a quantity');
  return tx(() => {
    if (mode === 'count') matMove(m.id, round3(n - m.stock_qty), 'count', { note: note || 'Stock count', user: user.id });
    if (mode === 'wastage') matMove(m.id, -n, 'wastage', { note: note || 'Wastage', user: user.id });
    if (mode === 'use') matMove(m.id, -n, 'use', { note: note || 'Used', user: user.id });
    if (mode === 'add') {
      matMove(m.id, n, 'adjust', { note: note || 'Stock added', user: user.id });
      if (+body.cost > 0) run('UPDATE materials SET cost=? WHERE id=?', +body.cost, m.id);
    }
    return q1(MAT_SELECT + ' WHERE m.id=?', m.id);
  });
});
on('POST', '/materials/count', 'manager', ({ body, user }) => {
  const counts = (body.counts || []).filter(c => c && c.qty !== '' && c.qty !== null && c.qty !== undefined);
  if (!counts.length) bad('Enter at least one counted quantity');
  return tx(() => {
    let changed = 0;
    for (const c of counts) {
      const n = +c.qty; if (!(n >= 0)) bad('Quantities cannot be negative');
      const m = q1('SELECT id, stock_qty FROM materials WHERE id=?', +c.material_id); if (!m) continue;
      const d = round3(n - m.stock_qty); if (!d) continue;
      matMove(m.id, d, 'count', { note: String(body.note || 'Stock take').slice(0, 100), user: user.id }); changed++;
    }
    return { changed };
  });
});
on('GET', '/materials/moves', 'manager', ({ query }) => {
  const w = [], a = [];
  if (+query.material_id) { w.push('m.material_id=?'); a.push(+query.material_id); }
  if (DAY_RE.test(query.from || '')) { w.push('m.day>=?'); a.push(query.from); }
  if (DAY_RE.test(query.to || '')) { w.push('m.day<=?'); a.push(query.to); }
  if (query.type) { w.push('m.type=?'); a.push(query.type); }
  return q(`SELECT m.*, i.name AS material_name, u.name AS user_name FROM material_moves m JOIN materials i ON i.id=m.material_id LEFT JOIN users u ON u.id=m.user_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY m.id DESC LIMIT 500`, ...a);
});
// Correcting a manual stock entry: the wrong entry stays visible (struck through) and a counter-entry puts the stock right.
const CORRECTABLE = ['adjust', 'wastage', 'use', 'opening', 'count'];
function correctMove(kind, id, body, user) {
  const T = kind === 'item' ? 'stock_moves' : 'material_moves', K = kind === 'item' ? 'item_id' : 'material_id', move = kind === 'item' ? stockMove : matMove;
  const m = q1(`SELECT * FROM ${T} WHERE id=?`, id); if (!m) bad('Entry not found', 404);
  if (m.reversed) bad('This entry was already corrected', 409);
  if (!CORRECTABLE.includes(m.type) || m.ref_id) bad('Only stock entries typed in by hand can be corrected here. For a purchase use Edit on the Purchases page; for a sale use Void.', 409);
  const edit = body && body.qty !== undefined && body.qty !== '';
  if (edit && m.type === 'count') bad('A stock count cannot be edited. Undo it, then count again.', 409);
  const nq = edit ? (+body.qty > 0 ? +body.qty : bad('Enter the correct quantity')) : 0;
  return tx(() => {
    if (kind === 'item') { if (!q1('SELECT id FROM items WHERE id=?', m.item_id)) bad('Item not found', 404); run('UPDATE items SET track_stock=1 WHERE id=?', m.item_id); }
    run(`UPDATE ${T} SET reversed=1 WHERE id=?`, id);
    move(m[K], -m.qty, 'correction', { note: 'Correction of entry #' + id + (body && body.note ? ' · ' + String(body.note).slice(0, 80) : ''), cost: m.cost, user: user.id });
    run(`UPDATE ${T} SET reversed=1 WHERE id=(SELECT MAX(id) FROM ${T} WHERE ${K}=? AND type='correction')`, m[K]);
    if (edit) move(m[K], Math.sign(m.qty) * nq, m.type, { note: (m.note || '') + ' (corrected)', cost: m.cost, user: user.id });
    return { ok: true };
  });
}
on('POST', '/stock/moves/:id/correct', 'manager', ({ params, body, user }) => correctMove('item', +params.id, body, user));
on('POST', '/materials/moves/:id/correct', 'manager', ({ params, body, user }) => correctMove('mat', +params.id, body, user));

/* recipes: what one sold item uses up (per size if needed). Used automatically on every paid sale. */
on('GET', '/recipes', 'manager', () => {
  const rows = q(`SELECT r.item_id, r.size, r.material_id, r.qty, m.name AS material_name, m.cost, u.name AS unit_name FROM recipes r JOIN materials m ON m.id=r.material_id LEFT JOIN units u ON u.id=m.unit_id ORDER BY r.item_id, r.size, r.id`);
  const by = {}; for (const r of rows) { const o = by[r.item_id] ||= { item_id: r.item_id, lines: [], cost: 0 }; o.lines.push(r); if (!r.size) o.cost = round2(o.cost + r.qty * r.cost); }
  return Object.values(by);
});
on('GET', '/recipes/:item_id', 'manager', ({ params }) => {
  const it = q1('SELECT id, name, cost, price FROM items WHERE id=?', +params.item_id); if (!it) bad('Item not found', 404);
  const lines = q(`SELECT r.size, r.material_id, r.qty, m.name AS material_name, m.cost, u.name AS unit_name FROM recipes r JOIN materials m ON m.id=r.material_id LEFT JOIN units u ON u.id=m.unit_id WHERE r.item_id=? ORDER BY r.size, r.id`, it.id);
  return { item: it, lines };
});
on('PUT', '/recipes/:item_id', 'manager', ({ params, body }) => {
  const it = q1('SELECT id FROM items WHERE id=?', +params.item_id); if (!it) bad('Item not found', 404);
  const lines = (body.lines || []).filter(l => l && +l.material_id && +l.qty > 0);
  for (const l of lines) if (!q1('SELECT id FROM materials WHERE id=?', +l.material_id)) bad('Material not found');
  return tx(() => {
    run('DELETE FROM recipes WHERE item_id=?', it.id);
    for (const l of lines) run('INSERT INTO recipes(item_id,size,material_id,qty) VALUES(?,?,?,?)', it.id, String(l.size || '').slice(0, 40), +l.material_id, +l.qty);
    return { ok: true, lines: lines.length };
  });
});
on('POST', '/recipes/:item_id/apply-cost', 'manager', ({ params }) => {   // use the recipe's material cost as the item's cost price (for profit reports)
  const it = q1('SELECT id FROM items WHERE id=?', +params.item_id); if (!it) bad('Item not found', 404);
  const c = round2(q1(`SELECT COALESCE(SUM(r.qty*m.cost),0) AS c FROM recipes r JOIN materials m ON m.id=r.material_id WHERE r.item_id=? AND r.size=''`, it.id).c);
  if (!(c > 0)) bad('This item has no recipe cost yet (add materials with a cost, for the "all sizes" recipe)');
  run('UPDATE items SET cost=? WHERE id=?', c, it.id); return { cost: c };
});
on('GET', '/inventory/materials-report', 'manager', ({ query }) => {
  const { from, to } = range(query);
  const rows = q(`SELECT m.id, m.name, m.grp, u.name AS unit_name, m.stock_qty AS now, m.cost, m.reorder_level,
    COALESCE(SUM(CASE WHEN x.type='purchase' THEN x.qty END),0) AS bought, COALESCE(SUM(CASE WHEN x.type='sale' THEN -x.qty END),0) AS used_in_sales,
    COALESCE(SUM(CASE WHEN x.type='use' THEN -x.qty END),0) AS used_manual, COALESCE(SUM(CASE WHEN x.type='wastage' AND x.reversed=0 THEN -x.qty END),0) AS wasted,
    COALESCE(SUM(CASE WHEN x.type IN('adjust','count','opening','void','correction') THEN x.qty END),0) AS adjusted
    FROM materials m LEFT JOIN units u ON u.id=m.unit_id LEFT JOIN material_moves x ON x.material_id=m.id AND x.day BETWEEN ? AND ? GROUP BY m.id ORDER BY m.grp, m.name COLLATE NOCASE`, from, to);
  return { from, to, rows, value: round2(rows.reduce((a, r) => a + r.now * r.cost, 0)), low: rows.filter(r => r.now <= r.reorder_level),
    consumed_cost: round2(rows.reduce((a, r) => a + (r.used_in_sales + r.used_manual) * r.cost, 0)) };
});

/* ================================ ACCESS RIGHTS ================================ */
const MODS = ['sell', 'void', 'customers', 'udhaar', 'expenses', 'catalog', 'stock', 'reports', 'attendance', 'staff'];
function modOf(m, p) {   // which "area" a request belongs to (null = open to every logged-in user, or decided by role)
  const w = m !== 'GET';
  if (p.startsWith('/staff/attendance')) return 'attendance';
  if (p.startsWith('/staff')) return 'staff';
  if (/^\/sales\/\d+\/void$/.test(p) || p.startsWith('/returns')) return 'void';
  if (/^\/(sales|kds|sale-items|print)(\/|$)/.test(p)) return 'sell';
  if (/^\/(inventory|purchases|stock|materials|recipes)(\/|$)/.test(p) || p === '/reports/stock') return 'stock';
  if (p.startsWith('/udhaar') || p === '/reports/udhaar') return 'udhaar';
  if (p.startsWith('/expenses') || p === '/reports/expenses') return 'expenses';
  if (p.startsWith('/reports') || p.startsWith('/closings')) return 'reports';
  if (w && /^\/customers(\/|$)/.test(p)) return 'customers';
  if (w && /^\/(items|categories|subcategories|brands|units|modifiers|item-notes|promotions|unavailable|waiters|tables|riders|suppliers|areas|customer-categories)(\/|$)/.test(p)) return 'catalog';
  return null;
}
on('POST', '/users/:id/perms', 'admin', ({ body, params, user }) => {
  const id = +params.id, u = q1('SELECT * FROM users WHERE id=?', id); if (!u) bad('User not found', 404);
  if (u.role === 'admin') bad('Admins always have full access');
  const perms = body.perms === null ? null : (Array.isArray(body.perms) ? body.perms.filter(x => MODS.includes(x)) : bad('Invalid rights'));
  run('UPDATE users SET perms=? WHERE id=?', perms === null ? null : JSON.stringify([...new Set(perms)]), id); run('DELETE FROM sessions WHERE user_id=?', id);   // they log in again with the new rights
  return { ok: true };
});

/* ================================ STAFF: salary, wages, loans, attendance ================================ */
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthOf = v => MONTH_RE.test(v || '') ? v : localDay(Date.now()).slice(0, 7);
const daysIn = m => new Date(+m.slice(0, 4), +m.slice(5), 0).getDate();
const staffLoan = id => round2(q1('SELECT COALESCE(SUM(amount),0) AS t FROM staff_loans WHERE staff_id=?', id).t);
on('GET', '/staff', 'admin', () => q('SELECT * FROM staff ORDER BY active DESC, name COLLATE NOCASE').map(s => ({ ...s, loan: staffLoan(s.id) })));
const staffFields = b => {
  if (!String(b.name || '').trim()) bad('Enter the staff name');
  if (!['monthly', 'daily'].includes(b.pay_type)) bad('Choose monthly salary or daily wage');
  const rate = round2(b.rate); if (!(rate >= 0)) bad('Enter the salary or daily wage');
  if (b.join_day && !DAY_RE.test(b.join_day)) bad('Invalid joining date');
  return [String(b.name).trim().slice(0, 80), String(b.phone || '').slice(0, 30), String(b.job || '').slice(0, 60), b.pay_type, rate, b.join_day || null, b.active === false || b.active === 0 ? 0 : 1, String(b.note || '').slice(0, 200)];
};
on('POST', '/staff', 'admin', ({ body }) => ({ id: run('INSERT INTO staff(name,phone,job,pay_type,rate,join_day,active,note) VALUES(?,?,?,?,?,?,?,?)', ...staffFields(body)).lastInsertRowid }));
on('PUT', '/staff/:id', 'admin', ({ body, params }) => { if (!q1('SELECT id FROM staff WHERE id=?', +params.id)) bad('Staff member not found', 404); run('UPDATE staff SET name=?,phone=?,job=?,pay_type=?,rate=?,join_day=?,active=?,note=? WHERE id=?', ...staffFields(body), +params.id); return { ok: true }; });
on('DELETE', '/staff/:id', 'admin', ({ params }) => {
  const id = +params.id;
  if (q1('SELECT 1 AS x FROM staff_payments WHERE staff_id=? UNION SELECT 1 FROM staff_loans WHERE staff_id=? UNION SELECT 1 FROM staff_attendance WHERE staff_id=?', id, id, id)) bad('This person has attendance or payment records. Mark them inactive instead of deleting.', 409);
  run('DELETE FROM staff WHERE id=?', id); return { ok: true };
});
on('GET', '/staff/attendance', 'manager', ({ query }) => {
  const day = DAY_RE.test(query.day || '') ? query.day : localDay(Date.now());
  return { day, rows: q(`SELECT s.id, s.name, s.job, s.pay_type, a.status, a.note FROM staff s LEFT JOIN staff_attendance a ON a.staff_id=s.id AND a.day=? WHERE s.active=1 ORDER BY s.name COLLATE NOCASE`, day) };
});
on('POST', '/staff/attendance', 'manager', ({ body }) => {
  if (!DAY_RE.test(body.day || '')) bad('Choose the date');
  return tx(() => {
    for (const m of body.marks || []) {
      if (!q1('SELECT id FROM staff WHERE id=?', +m.staff_id)) continue;
      if (!m.status) { run('DELETE FROM staff_attendance WHERE staff_id=? AND day=?', +m.staff_id, body.day); continue; }
      if (!['present', 'absent', 'half', 'leave'].includes(m.status)) bad('Invalid attendance status');
      run('INSERT INTO staff_attendance(staff_id,day,status,note) VALUES(?,?,?,?) ON CONFLICT(staff_id,day) DO UPDATE SET status=excluded.status, note=excluded.note', +m.staff_id, body.day, m.status, String(m.note || '').slice(0, 100));
    }
    return { ok: true };
  });
});
on('GET', '/staff/attendance/month', 'manager', ({ query }) => {
  const month = monthOf(query.month), n = daysIn(month);
  const staff = q('SELECT id, name, job, pay_type FROM staff WHERE active=1 ORDER BY name COLLATE NOCASE');
  const all = q(`SELECT staff_id, day, status FROM staff_attendance WHERE day LIKE ?`, month + '-%'), g = {};
  for (const a of all) (g[a.staff_id] ||= {})[a.day] = a.status;
  return { month, days: n, staff: staff.map(s => { const m = g[s.id] || {}, v = Object.values(m); return { ...s, marks: m, present: v.filter(x => x === 'present').length, absent: v.filter(x => x === 'absent').length, half: v.filter(x => x === 'half').length, leave: v.filter(x => x === 'leave').length }; }) };
});
function payrollRow(s, month) {
  const n = daysIn(month), at = q(`SELECT status, COUNT(*) AS c FROM staff_attendance WHERE staff_id=? AND day LIKE ? GROUP BY status`, s.id, month + '-%'), c = Object.fromEntries(at.map(x => [x.status, x.c]));
  const present = c.present || 0, absent = c.absent || 0, half = c.half || 0, leave = c.leave || 0, marked = present + absent + half + leave;
  const earned = s.pay_type === 'daily' ? round2(s.rate * (present + 0.5 * half)) : round2(Math.max(0, s.rate - (s.rate / n) * (absent + 0.5 * half)));
  const pay = q(`SELECT kind, COALESCE(SUM(amount),0) AS a, COALESCE(SUM(loan_deduct),0) AS d FROM staff_payments WHERE staff_id=? AND month=? GROUP BY kind`, s.id, month), P = Object.fromEntries(pay.map(x => [x.kind, x]));
  const advances = round2((P.advance || {}).a || 0), bonus = round2((P.bonus || {}).a || 0);
  return { id: s.id, name: s.name, job: s.job, pay_type: s.pay_type, rate: s.rate, days: n, present, absent, half, leave, unmarked: n - marked, earned, advances, paid_salary: round2(((P.salary || {}).a || 0) + ((P.salary || {}).d || 0)), bonus, loan: staffLoan(s.id), due: 0 };
}
on('GET', '/staff/payroll', 'admin', ({ query }) => {
  const month = monthOf(query.month); const rows = q('SELECT * FROM staff WHERE active=1 ORDER BY name COLLATE NOCASE').map(s => payrollRow(s, month));
  for (const r of rows) r.due = round2(r.earned - r.advances - r.paid_salary);
  return { month, rows, totals: { earned: round2(rows.reduce((a, r) => a + r.earned, 0)), due: round2(rows.reduce((a, r) => a + Math.max(r.due, 0), 0)), loans: round2(rows.reduce((a, r) => a + r.loan, 0)) } };
});
const staffCat = () => { const c = q1(`SELECT id FROM expense_categories WHERE name='Staff Salary'`); return c ? c.id : run(`INSERT INTO expense_categories(name) VALUES('Staff Salary')`).lastInsertRowid; };
on('POST', '/staff/payments', 'admin', ({ body, user }) => {
  const s = q1('SELECT * FROM staff WHERE id=?', +body.staff_id); if (!s) bad('Choose the staff member');
  if (!['salary', 'advance', 'bonus'].includes(body.kind)) bad('Invalid payment type');
  const amount = round2(body.amount || 0), ded = round2(body.loan_deduct || 0), day = DAY_RE.test(body.day || '') ? body.day : localDay(Date.now()), month = body.kind === 'advance' || !MONTH_RE.test(body.month || '') ? day.slice(0, 7) : body.month;
  if (!(amount >= 0) || !(ded >= 0) || amount + ded <= 0) bad('Enter the amount');
  if (body.kind !== 'salary' && ded) bad('Loan deduction is only for salary payments');
  if (ded > staffLoan(s.id) + 0.001) bad(`This person's loan balance is only ${staffLoan(s.id)}`);
  if (!EXP_METHODS.includes(body.method || 'Cash')) bad('Choose how it was paid');
  return tx(() => {
    const label = { salary: s.pay_type === 'daily' ? 'Wages' : 'Salary', advance: 'Advance', bonus: 'Bonus' }[body.kind];
    const eid = amount > 0 ? run('INSERT INTO expenses(ts,day,category_id,amount,method,payee,note,user_id) VALUES(?,?,?,?,?,?,?,?)', Date.now(), day, staffCat(), amount, body.method || 'Cash', s.name, `${label} ${month}${body.note ? ' · ' + String(body.note).slice(0, 80) : ''}`, user.id).lastInsertRowid : null;
    const id = run('INSERT INTO staff_payments(ts,day,staff_id,kind,month,amount,loan_deduct,method,note,expense_id,user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)', Date.now(), day, s.id, body.kind, month, amount, ded, body.method || 'Cash', String(body.note || '').slice(0, 100), eid, user.id).lastInsertRowid;
    if (ded > 0) run('INSERT INTO staff_loans(ts,day,staff_id,amount,payment_id,note,user_id) VALUES(?,?,?,?,?,?,?)', Date.now(), day, s.id, -ded, id, `Deducted from ${month} salary`, user.id);
    return { id };
  });
});
on('DELETE', '/staff/payments/:id', 'admin', ({ params }) => { const p = q1('SELECT * FROM staff_payments WHERE id=?', +params.id); if (!p) bad('Not found', 404); tx(() => { if (p.expense_id) run('DELETE FROM expenses WHERE id=?', p.expense_id); run('DELETE FROM staff_payments WHERE id=?', p.id); }); return { ok: true }; });
on('GET', '/staff/payments', 'admin', ({ query }) => {
  const { from, to } = range(query), a = [from, to]; let w = 'p.day BETWEEN ? AND ?'; if (+query.staff_id) { w += ' AND p.staff_id=?'; a.push(+query.staff_id); }
  return q(`SELECT p.*, s.name AS staff_name, u.name AS user_name FROM staff_payments p JOIN staff s ON s.id=p.staff_id LEFT JOIN users u ON u.id=p.user_id WHERE ${w} ORDER BY p.day DESC, p.id DESC`, ...a);
});
on('GET', '/staff/loans', 'admin', () => q('SELECT id, name, job, active FROM staff ORDER BY active DESC, name COLLATE NOCASE').map(s => ({ ...s, loan: staffLoan(s.id) })));
on('GET', '/staff/:id/loans', 'admin', ({ params }) => { const s = q1('SELECT * FROM staff WHERE id=?', +params.id); if (!s) bad('Not found', 404); return { staff: s, balance: staffLoan(s.id), rows: q('SELECT * FROM staff_loans WHERE staff_id=? ORDER BY ts DESC, id DESC', s.id) }; });
on('POST', '/staff/:id/loan', 'admin', ({ params, body, user }) => {
  const s = q1('SELECT * FROM staff WHERE id=?', +params.id); if (!s) bad('Not found', 404);
  const amt = round2(body.amount); if (!(amt > 0)) bad('Enter the amount'); if (!['loan', 'repay'].includes(body.kind)) bad('Invalid type');
  if (body.kind === 'repay' && amt > staffLoan(s.id) + 0.001) bad(`The loan balance is only ${staffLoan(s.id)}`);
  const day = DAY_RE.test(body.day || '') ? body.day : localDay(Date.now());
  run('INSERT INTO staff_loans(ts,day,staff_id,amount,note,user_id) VALUES(?,?,?,?,?,?)', Date.now(), day, s.id, body.kind === 'loan' ? amt : -amt, String(body.note || (body.kind === 'loan' ? 'Loan given' : 'Repayment')).slice(0, 100), user.id);
  return { balance: staffLoan(s.id) };
});
on('DELETE', '/staff/loans/:id', 'admin', ({ params }) => { const l = q1('SELECT * FROM staff_loans WHERE id=?', +params.id); if (!l) bad('Not found', 404); if (l.payment_id) bad('This repayment came from a salary payment. Delete that payment instead.', 409); run('DELETE FROM staff_loans WHERE id=?', l.id); return { ok: true }; });


/* ================================ PRINTING (ESC/POS) ================================ */
const PS_RAW = `param([string]$Printer,[string]$File)
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class RawPrn {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)] public class DOCINFO { [MarshalAs(UnmanagedType.LPStr)] public string pDocName; [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPStr)] public string pDataType; }
  [DllImport("winspool.Drv", EntryPoint="OpenPrinterA", SetLastError=true, CharSet=CharSet.Ansi)] public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterA", SetLastError=true, CharSet=CharSet.Ansi)] public static extern bool StartDocPrinter(IntPtr h, int l, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFO di);
  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool WritePrinter(IntPtr h, IntPtr b, int c, out int w);
  public static string Send(string printer, byte[] data) {
    IntPtr h; if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "Cannot open printer '" + printer + "'. Check the exact name in Windows Settings > Printers.";
    var di = new DOCINFO(); di.pDocName = "POS"; di.pDataType = "RAW";
    if (!StartDocPrinter(h, 1, di)) { ClosePrinter(h); return "StartDoc failed"; }
    StartPagePrinter(h); IntPtr p = Marshal.AllocCoTaskMem(data.Length); Marshal.Copy(data, 0, p, data.Length); int w;
    bool ok = WritePrinter(h, p, data.Length, out w); Marshal.FreeCoTaskMem(p); EndPagePrinter(h); EndDocPrinter(h); ClosePrinter(h);
    return ok ? "OK" : "Write failed";
  }
}
"@
$r = [RawPrn]::Send($Printer, [System.IO.File]::ReadAllBytes($File)); if ($r -ne "OK") { Write-Error $r; exit 1 }
`;
function sendRaw(buf, settings) {
  return new Promise((resolve, reject) => {
    if (settings.printer_type === 'network') {
      const host = String(settings.printer_ip || '').trim(), port = +settings.printer_port || 9100;
      if (!host) return reject(new Error('Enter the printer IP address in System Settings → Printer'));
      const sock = net.connect({ host, port, timeout: 5000 });
      sock.on('connect', () => sock.end(buf));
      sock.on('close', hadErr => { if (!hadErr) resolve(); });
      sock.on('timeout', () => { sock.destroy(); reject(new Error(`Printer at ${host}:${port} did not answer. Check it is on and on the same network.`)); });
      sock.on('error', e => reject(new Error(`Cannot reach printer ${host}:${port} (${e.code || e.message})`)));
    } else {
      if (process.platform !== 'win32') return reject(new Error('Printing to an installed printer works on Windows only. Use "Network (IP)" or the normal print dialog.'));
      const name = String(settings.printer_name || '').trim();
      if (!name) return reject(new Error('Enter the printer name in System Settings → Printer (exactly as shown in Windows)'));
      const dir = path.join(DATA_DIR, 'tmp'); fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, 'job-' + Date.now() + '.bin'), ps = path.join(dir, 'rawprint.ps1');
      fs.writeFileSync(f, buf); fs.writeFileSync(ps, PS_RAW);
      execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps, '-Printer', name, '-File', f], { timeout: 20000, windowsHide: true }, (err, so, se) => {
        try { fs.unlinkSync(f); } catch { }
        if (err) return reject(new Error(String(se || err.message).split('\n').find(l => l.trim()) || 'Print failed'));
        resolve();
      });
    }
  });
}
const ESC = { init: [0x1b, 0x40], left: [0x1b, 0x61, 0], center: [0x1b, 0x61, 1], boldOn: [0x1b, 0x45, 1], boldOff: [0x1b, 0x45, 0], big: [0x1d, 0x21, 0x11], normal: [0x1d, 0x21, 0], cut: [0x1d, 0x56, 0x42, 0], drawer: [0x1b, 0x70, 0, 25, 250] };
const asc = t => String(t ?? '').normalize('NFKD').replace(/[^\x20-\x7e]/g, c => c === '\n' ? '\n' : '').replace(/[\r]/g, '');
function escposDoc(kind, sale, S) {
  const W = Math.max(24, Math.min(64, +S.paper_chars || 42)), out = [];
  const T = t => out.push(...Buffer.from(asc(t) + '\n', 'latin1')), B = a => out.push(...a);
  const LR = (l, r) => { l = asc(l); r = asc(r); const sp = W - r.length - l.length; T(sp >= 1 ? l + ' '.repeat(sp) + r : l.slice(0, Math.max(1, W - r.length - 1)) + ' ' + r); };
  const HR = () => T('-'.repeat(W)), cur = S.currency || 'Rs', pad4 = n => String(n).padStart(4, '0');
  const TYPEN = { dine: 'Dine-in', take: 'Takeaway', deliv: 'Delivery' };
  B(ESC.init);
  if (kind === 'kot') {
    B(ESC.center); B(ESC.big); T('KITCHEN ORDER'); B(ESC.normal); B(ESC.left); HR();
    B(ESC.boldOn); LR('#' + pad4(sale.no), TYPEN[sale.type]); B(ESC.boldOff);
    T(new Date(sale.ts).toLocaleString('en-GB')); if (sale.table_name) T('Table: ' + sale.table_name); if (sale.waiter_name) T('Waiter: ' + sale.waiter_name); HR();
    for (const i of sale.items.filter(x => x.kitchen_status !== 'served')) {
      B(ESC.boldOn); T(`${i.qty} x ${i.name}${i.size ? ' (' + i.size + ')' : ''}`); B(ESC.boldOff);
      if (i.modifiers) T('   + ' + i.modifiers); if (i.note) T('   * ' + i.note);
    }
    if (sale.note) { HR(); T('Note: ' + sale.note); }
    T(''); T(''); B(ESC.cut); return Buffer.from(out);
  }
  B(ESC.center); B(ESC.big); T(S.shop_name); B(ESC.normal); if (S.address) T(S.address); if (S.phone) T(S.phone); B(ESC.left); HR();
  LR('Order #' + pad4(sale.no), TYPEN[sale.type]); T(new Date(sale.ts).toLocaleString('en-GB')); T('Cashier: ' + sale.user_name);
  if (sale.table_name) T('Table: ' + sale.table_name); if (sale.waiter_name) T('Waiter: ' + sale.waiter_name);
  if (sale.customer_name) T('Customer: ' + sale.customer_name + ' ' + (sale.customer_phone || '')); if (sale.type === 'deliv' && sale.customer_address) T(sale.customer_address);
  if (sale.status === 'void') { B(ESC.center); B(ESC.boldOn); T('*** VOID ***'); B(ESC.boldOff); B(ESC.left); }
  HR();
  for (const i of sale.items) {
    T(i.name + (i.size ? ' (' + i.size + ')' : '')); if (i.modifiers) T('  + ' + i.modifiers);
    LR(`  ${i.qty} x ${round2(i.line_total / i.qty)}`, String(i.line_total));
  }
  HR();
  LR('Subtotal', String(round2(sale.subtotal + sale.line_promo)));
  if (sale.line_promo) LR('Promotions', '-' + sale.line_promo); if (sale.discount) LR('Discount', '-' + sale.discount);
  if (sale.service) LR('Service charge', String(sale.service)); if (sale.tax) LR(`${S.tax_label} (${S.tax_rate}%)`, String(sale.tax)); if (sale.delivery) LR('Delivery', String(sale.delivery));
  B(ESC.boldOn); B(ESC.big); LR('TOTAL', cur + ' ' + sale.total); B(ESC.normal); B(ESC.boldOff);
  if (sale.status === 'paid' && sale.method === 'Udhaar') { B(ESC.center); B(ESC.boldOn); T('ON CREDIT (UDHAAR)'); B(ESC.boldOff); B(ESC.left); }
  else if (sale.status === 'paid') { LR(`Paid (${sale.method})`, String(sale.paid)); if (sale.change) LR('Change', String(sale.change)); }
  else { B(ESC.center); T('** NOT PAID **'); B(ESC.left); }
  HR(); B(ESC.center); T(S.footer); T(''); T(''); B(ESC.cut);
  return Buffer.from(out);
}
const printErr = e => { throw new HttpError(502, 'Printer: ' + e.message); };
on('POST', '/print/sale', 'cashier', async ({ body }) => {
  const S = getSettings(), sale = getSale(+body.sale_id), kind = body.kind === 'kot' ? 'kot' : 'receipt';
  let buf = escposDoc(kind, sale, S);
  if (body.drawer && kind === 'receipt') buf = Buffer.concat([Buffer.from(ESC.drawer), buf]);
  try { await sendRaw(buf, S); } catch (e) { printErr(e); }
  return { ok: true };
});
on('POST', '/print/drawer', 'cashier', async () => { try { await sendRaw(Buffer.from([...ESC.init, ...ESC.drawer]), getSettings()); } catch (e) { printErr(e); } return { ok: true }; });
on('POST', '/print/test', 'manager', async ({ body }) => {
  const S = { ...getSettings(), ...Object.fromEntries(['printer_type', 'printer_name', 'printer_ip', 'printer_port', 'paper_chars'].filter(k => body[k] !== undefined).map(k => [k, String(body[k])])) };
  const W = Math.max(24, Math.min(64, +S.paper_chars || 42));
  const buf = Buffer.concat([Buffer.from(ESC.init), Buffer.from(ESC.center), Buffer.from(ESC.big), Buffer.from(asc(S.shop_name) + '\n'), Buffer.from(ESC.normal),
    Buffer.from('PRINTER TEST OK\n' + '-'.repeat(W) + '\n' + '1234567890'.repeat(7).slice(0, W) + '\n\n\n'), Buffer.from(body.drawer ? ESC.drawer : []), Buffer.from(ESC.cut)]);
  try { await sendRaw(buf, S); } catch (e) { printErr(e); }
  return { ok: true };
});


/* ================================ UPDATES (GitHub) + BACKUP COPY (Google Drive folder) ================================ */
const APP_DIR = __dirname, PREV_DIR = path.join(DATA_DIR, 'previous-version'), TMP_DIR = path.join(DATA_DIR, 'tmp');
const GH_API = process.env.GITHUB_API || 'https://api.github.com', GH_RAW = process.env.GITHUB_RAW || 'https://raw.githubusercontent.com', GH_CODELOAD = process.env.GITHUB_CODELOAD || 'https://codeload.github.com';
const appVersion = () => { try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version; } catch { return '0.0.0'; } };
const verCmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; } return 0; };
const secret = k => (q1('SELECT value FROM settings WHERE key=?', 'secret_' + k) || {}).value || '';
let updateInfo = null;   // result of the last check
async function ghFetch(pathname, raw) {
  const S = getSettings(), tok = secret('update_token');
  if (!S.update_repo) bad('Enter the GitHub repository first (Backup & Updates)');
  const go = async t => {
    try {
      return await fetch(GH_API + pathname.replace('{repo}', S.update_repo).replace('{ref}', encodeURIComponent(S.update_branch || 'main')), {
        headers: { 'User-Agent': 'CafeYadgaarPOS', Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(t ? { Authorization: 'Bearer ' + t } : {}) },
        redirect: 'follow', signal: AbortSignal.timeout(60000)
      });
    } catch (e) { throw new HttpError(502, 'Cannot reach GitHub. Check the internet connection on this computer.'); }
  };
  let r = await go(tok);
  if (tok && (r.status === 401 || r.status === 403)) { const r2 = await go(''); if (r2.ok) r = r2; }   // a wrong saved token must not block a public repository
  if (!r.ok && [401, 403, 429].includes(r.status)) {   // GitHub's API limits requests per internet connection; public files can still be downloaded directly
    const ref = encodeURIComponent(S.update_branch || 'main'), alt = pathname.includes('/zipball/') ? `${GH_CODELOAD}/${S.update_repo}/zip/refs/heads/${ref}` : pathname.includes('/contents/package.json') ? `${GH_RAW}/${S.update_repo}/${ref}/package.json` : '';
    if (alt) { try { const r3 = await fetch(alt, { headers: { 'User-Agent': 'CafeYadgaarPOS' }, redirect: 'follow', signal: AbortSignal.timeout(60000) }); if (r3.ok) r = r3; } catch { } }
  }
  if (r.status === 404) throw new HttpError(502, 'GitHub cannot find that repository, branch or package.json. For a private repository, add an access token.');
  if (r.status === 401 || r.status === 403) throw new HttpError(502, 'GitHub refused access. If the repository is public, remove the saved token (Backup & Updates → Remove saved token). If it is private, the token needs read access to the repository contents. Too many checks in a short time can also cause this; wait an hour and try again.');
  if (!r.ok) throw new HttpError(502, 'GitHub error ' + r.status);
  return r;
}
async function checkUpdate() {
  const r = await ghFetch('/repos/{repo}/contents/package.json?ref={ref}', true);
  let pkg; try { pkg = JSON.parse(await r.text()); } catch { throw new HttpError(502, 'package.json in that repository is not valid'); }
  if (pkg.name !== 'cafe-yadgaar-pos') throw new HttpError(502, 'That repository does not look like this POS (package name differs).');
  const cur = appVersion();
  updateInfo = { current: cur, latest: pkg.version, available: verCmp(pkg.version, cur) > 0, checked: Date.now() };
  return updateInfo;
}
const execP = (f, a, o) => new Promise((res, rej) => execFile(f, a, { timeout: 60000, windowsHide: true, ...o }, (e, so, se) => e ? rej(new Error(String(se || e.message).trim().split('\n')[0])) : res(so)));
function unzipTo(zip, dir) {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  return process.platform === 'win32' ? execP('tar.exe', ['-xf', zip, '-C', dir]) : execP('unzip', ['-q', '-o', zip, '-d', dir]);
}
const copyApp = (from, to) => {
  fs.copyFileSync(path.join(from, 'server.js'), path.join(to, 'server.js')); fs.copyFileSync(path.join(from, 'package.json'), path.join(to, 'package.json'));
  fs.rmSync(path.join(to, 'public'), { recursive: true, force: true }); fs.cpSync(path.join(from, 'public'), path.join(to, 'public'), { recursive: true });
};
const RESTARTER = `const {spawn}=require('child_process'),fs=require('fs'),path=require('path'),http=require('http');
const [,, appDir, dataDir, port, prevDir, mode]=process.argv;
const start=()=>spawn(process.execPath,['server.js'],{cwd:appDir,detached:true,stdio:'ignore',windowsHide:true,env:process.env}).unref();
const ping=()=>new Promise(r=>{const q=http.get({host:'127.0.0.1',port,path:'/',timeout:2000},s=>{s.resume();r(s.statusCode===200)});q.on('error',()=>r(false));q.on('timeout',()=>{q.destroy();r(false)})});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  await sleep(2500); start();
  if(mode==='check'){
    let ok=false; for(let i=0;i<20&&!ok;i++){await sleep(1000);ok=await ping();}
    if(!ok){
      try{fs.copyFileSync(path.join(prevDir,'server.js'),path.join(appDir,'server.js'));fs.copyFileSync(path.join(prevDir,'package.json'),path.join(appDir,'package.json'));
        fs.rmSync(path.join(appDir,'public'),{recursive:true,force:true});fs.cpSync(path.join(prevDir,'public'),path.join(appDir,'public'),{recursive:true});
        fs.writeFileSync(path.join(dataDir,'last-update-error.txt'),'The new version did not start, so the previous version was restored automatically. '+new Date().toISOString());}catch(e){}
      await sleep(1500); start();
    }
  }
})();`;
function restartSoon(mode) {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const f = path.join(TMP_DIR, 'restarter.js'); fs.writeFileSync(f, RESTARTER);
  if (process.env.NO_RESTART) return;
  fs.writeFileSync(path.join(DATA_DIR, 'restarting.flag'), String(Date.now()));
  spawn(process.execPath, [f, APP_DIR, DATA_DIR, String(PORT), PREV_DIR, mode], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
  setTimeout(() => process.exit(0), 700);
}
async function applyUpdate(force) {
  const info = await checkUpdate();
  if (!info.available && !force) bad('You already have the latest version (' + info.current + ').', 409);
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const zip = path.join(TMP_DIR, 'update.zip'), dir = path.join(TMP_DIR, 'update-x');
  fs.writeFileSync(zip, Buffer.from(await (await ghFetch('/repos/{repo}/zipball/{ref}')).arrayBuffer()));
  try { await unzipTo(zip, dir); } catch (e) { throw new HttpError(502, 'Could not unpack the download: ' + e.message); }
  const tops = fs.readdirSync(dir), root = tops.length === 1 && fs.statSync(path.join(dir, tops[0])).isDirectory() ? path.join(dir, tops[0]) : dir;
  for (const f of ['server.js', 'package.json', 'public/index.html']) if (!fs.existsSync(path.join(root, f))) bad(`The download is missing ${f}. In the repository, server.js, package.json and the public folder must be at the top level.`, 502);
  let np; try { np = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { bad('package.json in the download is invalid', 502); }
  if (np.name !== 'cafe-yadgaar-pos') bad('The download is not this POS (package name differs).', 502);
  try { await execP(process.execPath, ['--check', path.join(root, 'server.js')]); } catch (e) { throw new HttpError(502, 'The new server.js has an error, update cancelled: ' + e.message); }
  await backup(db, path.join(DATA_DIR, 'backups', `before-update-${appVersion()}-${Date.now()}.db`));
  fs.rmSync(PREV_DIR, { recursive: true, force: true }); fs.mkdirSync(PREV_DIR, { recursive: true }); copyApp(APP_DIR, PREV_DIR);
  copyApp(root, APP_DIR);
  fs.writeFileSync(path.join(DATA_DIR, 'last-update.json'), JSON.stringify({ from: info.current, to: np.version, ts: Date.now() }));
  fs.rmSync(path.join(DATA_DIR, 'last-update-error.txt'), { force: true });
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(zip, { force: true });
  return { from: info.current, to: np.version };
}
/* copy backups to a second folder (e.g. Google Drive for Desktop, a USB drive, a network share) */
let lastCopy = null;
function copyBackupOut(file) {
  const dir = String(getSettings().backup_copy_dir || '').trim();
  if (!dir) return null;
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('Folder not found: ' + dir + ' (is Google Drive running and the folder created?)');
    const dest = path.join(dir, 'cafe-yadgaar-' + path.basename(file)); fs.copyFileSync(file, dest);
    const mine = fs.readdirSync(dir).filter(n => /^cafe-yadgaar-.*\.db$/.test(n)).sort();
    for (const n of mine.slice(0, Math.max(0, mine.length - 30))) fs.unlinkSync(path.join(dir, n));
    lastCopy = { ok: true, ts: Date.now(), msg: 'Copied to ' + dest }; return lastCopy;
  } catch (e) { lastCopy = { ok: false, ts: Date.now(), msg: e.message }; return lastCopy; }
}
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
on('POST', '/logo', 'admin', ({ body }) => {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ''));
  if (!m) bad('Choose a PNG, JPG or WebP image');
  const buf = Buffer.from(m[2], 'base64'); if (buf.length > 700e3) bad('Image is too large. Use a smaller picture.');
  fs.writeFileSync(path.join(DATA_DIR, 'custom-logo.bin'), buf); fs.writeFileSync(path.join(DATA_DIR, 'custom-logo.type'), m[1]);
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'logo_ver', String(Date.now()));
  return { ok: true, logo_ver: String(Date.now()) };
});
on('DELETE', '/logo', 'admin', () => {
  fs.rmSync(path.join(DATA_DIR, 'custom-logo.bin'), { force: true }); fs.rmSync(path.join(DATA_DIR, 'custom-logo.type'), { force: true });
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'logo_ver', String(Date.now()));
  return { ok: true };
});
on('GET', '/update/status', 'admin', () => ({
  version: appVersion(), info: updateInfo, last: readJson(path.join(DATA_DIR, 'last-update.json')),
  error: (() => { try { return fs.readFileSync(path.join(DATA_DIR, 'last-update-error.txt'), 'utf8'); } catch { return null; } })(),
  has_token: !!secret('update_token'), has_previous: fs.existsSync(path.join(PREV_DIR, 'server.js')), copy: lastCopy
}));
on('POST', '/update/config', 'admin', ({ body }) => {
  const t = String(body.token || '').trim();
  if (t) run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'secret_update_token', t);
  else run(`DELETE FROM settings WHERE key='secret_update_token'`);
  return { ok: true, has_token: !!t };
});
on('POST', '/update/check', 'admin', () => checkUpdate());
on('POST', '/update/apply', 'admin', async ({ body }) => { const r = await applyUpdate(!!body.force); restartSoon('check'); return { ...r, restarting: true }; });
on('POST', '/update/rollback', 'admin', () => {
  if (!fs.existsSync(path.join(PREV_DIR, 'server.js'))) bad('There is no previous version saved yet', 409);
  const from = appVersion(); copyApp(PREV_DIR, APP_DIR); fs.writeFileSync(path.join(DATA_DIR, 'last-update.json'), JSON.stringify({ from, to: appVersion(), ts: Date.now(), rollback: true }));
  restartSoon('none'); return { ok: true, to: appVersion(), restarting: true };
});
on('POST', '/backup/copy-now', 'admin', async () => {
  const f = path.join(DATA_DIR, 'backups', `manual-${Date.now()}.db`); await backup(db, f);
  if (!String(getSettings().backup_copy_dir || '').trim()) bad('Enter the backup copy folder first');
  const r = copyBackupOut(f); if (!r.ok) throw new HttpError(502, r.msg); return r;
});
const autoCheck = () => { try { if (getSettings().update_repo && getSettings().update_auto_check === '1') checkUpdate().catch(() => { }); } catch { } };
setInterval(autoCheck, 3 * 3600e3); setTimeout(autoCheck, 30e3);   // look for a new version 30 seconds after the POS starts, then every 3 hours; it only shows a notice, you press Update now

on('POST', '/admin/restore', 'admin', async ({ raw, user, headers }) => {
  const u = q1('SELECT pass_hash FROM users WHERE id=?', user.id);
  if (!checkPw(String(headers['x-password'] || ''), u.pass_hash)) bad('Wrong password', 403);
  if (headers['x-confirm'] !== 'RESTORE') bad('Type RESTORE to confirm');
  if (!raw || raw.length < 4096 || raw.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') bad('That file is not a POS database (.db backup file)');
  const tmp = path.join(DATA_DIR, 'restore-check.db'); fs.writeFileSync(tmp, raw);
  try {
    const t = new DatabaseSync(tmp, { readOnly: true });
    const ok = t.prepare('PRAGMA integrity_check').get(); const names = t.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map(x => x.name);
    for (const need of ['users', 'items', 'sales', 'settings']) if (!names.includes(need)) { t.close(); bad(`This file is not a Cafe Yadgaar POS backup (no "${need}" data)`); }
    const admins = t.prepare(`SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1`).get().n; const info = { sales: t.prepare('SELECT COUNT(*) AS n FROM sales').get().n, items: t.prepare('SELECT COUNT(*) AS n FROM items').get().n };
    t.close();
    if (Object.values(ok)[0] !== 'ok') bad('That backup file is damaged');
    if (!admins) bad('That backup has no active admin user, so nobody could log in');
    const keep = path.join(DATA_DIR, 'backups', `before-restore-${Date.now()}.db`); await backup(db, keep); copyBackupOut(keep);   // your current data is saved first
    for (const x of ['-wal', '-shm']) fs.rmSync(tmp + x, { force: true });
    fs.renameSync(tmp, PENDING); restartSoon('none');
    return { ok: true, restarting: true, ...info, kept: path.basename(keep) };
  } catch (e) { fs.rmSync(tmp, { force: true }); for (const x of ['-wal', '-shm']) fs.rmSync(tmp + x, { force: true }); if (e instanceof HttpError) throw e; bad('Could not read that file as a POS backup'); }
});
on('POST', '/admin/clear-sales', 'admin', async ({ body, user }) => {
  const u = q1('SELECT pass_hash FROM users WHERE id=?', user.id);
  if (!checkPw(String(body.password || ''), u.pass_hash)) bad('Wrong password', 403);
  if (body.confirm !== 'DELETE') bad('Type DELETE to confirm');
  const f = path.join(DATA_DIR, 'backups', `before-clear-${Date.now()}.db`);
  await backup(db, f); copyBackupOut(f);                                   // safety copy first: you can restore this file if you change your mind
  const n = {};
  tx(() => {
    n.sales = q1('SELECT COUNT(*) AS n FROM sales').n;
    run('DELETE FROM return_items'); run('DELETE FROM returns'); run('DELETE FROM sale_items'); run('DELETE FROM sales');
    if (body.udhaar) { n.udhaar = q1('SELECT COUNT(*) AS n FROM udhaar_entries').n; run('DELETE FROM udhaar_entries'); }
    if (body.expenses) { n.expenses = q1('SELECT COUNT(*) AS n FROM expenses').n; run('DELETE FROM expenses'); }
    if (body.stock) { n.stock = q1('SELECT COUNT(*) AS n FROM stock_moves').n; run('DELETE FROM stock_moves'); run('DELETE FROM purchase_items'); run('DELETE FROM purchase_materials'); run('DELETE FROM purchases'); run('DELETE FROM supplier_payments'); }
    if (body.closings) run('DELETE FROM day_closings');
  });
  return { ok: true, deleted: n, backup: path.basename(f) };
});
on('GET', '/backup', 'admin', async () => {
  const f = path.join(DATA_DIR, 'backups', `manual-${Date.now()}.db`);
  await backup(db, f); copyBackupOut(f);
  return { _file: f, _name: `cafe-yadgaar-${localDay(Date.now())}.db` };
});

/* --------------------------------------------------------------- http glue */
function authenticate(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return null;
  const row = q1(`SELECT u.id,u.username,u.name,u.role,u.perms FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1`, token, Date.now());
  if (row) { try { row.perms = row.perms ? JSON.parse(row.perms) : null; } catch { row.perms = null; } }
  return row ? { user: row, token } : null;
}
function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > max) { reject(new HttpError(413, 'File too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1e6) { reject(new HttpError(413, 'Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString())); } catch { reject(new HttpError(400, 'Invalid JSON')); } });
    req.on('error', reject);
  });
}
const json = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };

async function handleApi(req, res, url) {
  const p = url.pathname.slice(4) || '/';
  const matches = routes.filter(r => r.re.test(p));
  if (!matches.length) bad('Not found', 404);
  const route = matches.find(r => r.m === req.method);
  if (!route) bad('Method not allowed', 405);
  let auth = null;
  if (route.role) {
    auth = authenticate(req);
    if (!auth) bad('Please log in', 401);
    const pr = auth.user.perms, mod = pr && auth.user.role !== 'admin' ? modOf(req.method, p) : null;
    if (mod) { if (!pr.includes(mod)) bad('You do not have permission to do that', 403); }   // custom access rights decide for this area
    else if (RANK[auth.user.role] < RANK[route.role]) bad('You do not have permission to do that', 403);
  }
  let raw = null;
  if (p === '/admin/restore') raw = await readRaw(req, 300e6);
  const body = raw ? {} : ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
  const params = route.re.exec(p).groups || {};
  const out = await route.fn({ body, raw, headers: req.headers, params, query: Object.fromEntries(url.searchParams), user: auth && auth.user, token: auth && auth.token, ip: req.socket.remoteAddress });
  if (out && out._file) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${out._name}"` });
    return fs.createReadStream(out._file).pipe(res);
  }
  json(res, 200, out);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/logo') {                                   // the cafe logo (custom upload, else the bundled one)
    const cf = path.join(DATA_DIR, 'custom-logo.bin'), ct = path.join(DATA_DIR, 'custom-logo.type');
    const custom = fs.existsSync(cf) && fs.existsSync(ct);
    res.writeHead(200, { 'Content-Type': custom ? fs.readFileSync(ct, 'utf8') : 'image/jpeg', 'Cache-Control': 'no-cache' });
    return fs.createReadStream(custom ? cf : path.join(PUBLIC_DIR, 'logo.jpg')).pipe(res);
  }
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url); else serveStatic(req, res, url);
  } catch (e) {
    const st = e.status || 500;
    if (st === 500) console.error(e);
    if (!res.headersSent) json(res, st, { error: st === 500 ? 'Server error: ' + e.message : e.message });
  }
});

/* daily automatic backup (keeps the last 14) + session cleanup */
async function autoBackup() {
  try {
    run('DELETE FROM sessions WHERE expires<?', Date.now());
    const dir = path.join(DATA_DIR, 'backups'), f = path.join(dir, `auto-${localDay(Date.now())}.db`);
    if (!fs.existsSync(f)) { await backup(db, f); copyBackupOut(f); }
    const autos = fs.readdirSync(dir).filter(n => n.startsWith('auto-')).sort();
    for (const n of autos.slice(0, Math.max(0, autos.length - 14))) fs.unlinkSync(path.join(dir, n));
  } catch (e) { console.error('Backup failed:', e.message); }
}

if (require.main === module && process.argv[2] === '--reset-password') {   // used by Reset-Password.bat when nobody can log in
  const [, , , un, pw] = process.argv, u = q1('SELECT * FROM users WHERE username=?', String(un || '').trim().toLowerCase());
  if (!u) { console.log('\n  No user named "' + un + '". Users: ' + q('SELECT username FROM users').map(x => x.username).join(', ')); process.exit(1); }
  if (!pw || pw.length < 6) { console.log('\n  The new password must be at least 6 characters.'); process.exit(1); }
  run('UPDATE users SET pass_hash=?, active=1 WHERE id=?', hashPw(pw), u.id); run('DELETE FROM sessions WHERE user_id=?', u.id);
  console.log('\n  Done. User "' + u.username + '" can now log in with the new password.'); process.exit(0);
}
if (require.main === module) {
  server.on('error', e => {
    if (e.code === 'EADDRINUSE') console.log(`\n  The POS server is already running on port ${PORT}.\n  Just open http://localhost:${PORT} in your browser.\n`);
    else console.error(e);
    process.exit(1);
  });
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  Cafe Yadgaar POS is running\n  On this computer:  http://localhost:${PORT}`);
    for (const list of Object.values(os.networkInterfaces()))
      for (const n of list || []) if (n.family === 'IPv4' && !n.internal) console.log(`  Other devices:     http://${n.address}:${PORT}   (same Wi-Fi/LAN)`);
    console.log(`  Database file:     ${DB_FILE}\n`);
  });
  try { fs.rmSync(path.join(DATA_DIR, 'restarting.flag'), { force: true }); } catch { }
  autoBackup(); setInterval(autoBackup, 6 * 3600e3);
}
module.exports = { server, db };
