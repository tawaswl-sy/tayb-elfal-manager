'use strict';
/**
 * database.js v2.1
 * Pure JavaScript storage — works in Node.js AND Electron without any native modules
 * Uses JSON files with atomic writes for data safety
 * Same API as before — drop-in replacement
 */

const path = require('path');
const fs   = require('fs');
const crypto = require('crypto');

// ── DB Path (directory for JSON files) ──
function getDbDir() {
  // 1. Electron sets this env var → use it
  if (process.env.MUNICIPALITY_DB_PATH)
    return path.dirname(process.env.MUNICIPALITY_DB_PATH);
  // 2. Running via Electron (app is packaged or dev)
  try {
    const { app } = require('electron');
    if (app) return app.getPath('userData');
  } catch(e) {}
  // 3. Standalone node server.js → AppData/Roaming/municipality-manager
  const os = require('os');
  const appData = process.env.APPDATA
    || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'municipality-manager');
}

const DB_DIR  = getDbDir();
const DB_PATH = process.env.MUNICIPALITY_DB_PATH
  || path.join(DB_DIR, 'municipality.db.json');

// Ensure directory exists
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

console.log('[DB] Using pure JS storage:', DB_DIR);

// ════════════════════════════════════════════
// STORAGE ENGINE — Atomic JSON
// ════════════════════════════════════════════
let _store = null;

function loadStore() {
  if (_store) return _store;
  const p = DB_PATH;
  if (fs.existsSync(p)) {
    try { _store = JSON.parse(fs.readFileSync(p, 'utf8')); }
    catch(e) { _store = null; }
  }
  if (!_store) {
    _store = {
      config: {},
      employees: [],
      machinery: [],
      repairs: [],
      activity_log: [],
      _nextLogId: 1
    };
  }
  return _store;
}

function saveStore() {
  if (!_store) return;
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  // Atomic write: write to temp file then rename
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(_store, null, 2), 'utf8');
  fs.renameSync(tmp, DB_PATH);
}

function open() { return loadStore(); }

// ════════════════════════════════════════════
// CONFIG
// ════════════════════════════════════════════
const Config = {
  get(key, defaultVal) {
    const s = loadStore();
    const v = s.config[key];
    return v !== undefined ? v : defaultVal;
  },
  set(key, value) {
    const s = loadStore();
    s.config[key] = value;
    saveStore();
  },
  delete(key) {
    const s = loadStore();
    delete s.config[key];
    saveStore();
  },
  all() {
    return Object.assign({}, loadStore().config);
  }
};

// ════════════════════════════════════════════
// EMPLOYEES
// ════════════════════════════════════════════
const Employees = {
  all() {
    return [...loadStore().employees];
  },
  get(id) {
    return loadStore().employees.find(e => e.id === id) || null;
  },
  upsert(emp) {
    const s = loadStore();
    if (!emp.id) {
      emp.id = 'EMP-' + Date.now() + '-' + Math.random().toString(36).slice(2,6);
      emp.createdAt = new Date().toISOString();
    }
    const idx = s.employees.findIndex(e => e.id === emp.id);
    if (idx >= 0) s.employees[idx] = emp;
    else s.employees.push(emp);
    saveStore();
    return emp;
  },
  delete(id) {
    const s = loadStore();
    const before = s.employees.length;
    s.employees = s.employees.filter(e => e.id !== id);
    saveStore();
    return before - s.employees.length;
  },
  search(q) {
    const lq = q.toLowerCase();
    return loadStore().employees.filter(e =>
      (e.firstName||'').toLowerCase().includes(lq) ||
      (e.lastName||'').toLowerCase().includes(lq) ||
      (e.dept||'').toLowerCase().includes(lq)
    );
  },
  stats() {
    const emps = loadStore().employees;
    const out = { active:0, leave:0, retired:0, terminated:0, total: emps.length };
    emps.forEach(e => { if(out[e.status] !== undefined) out[e.status]++; });
    return out;
  }
};

// ════════════════════════════════════════════
// MACHINERY
// ════════════════════════════════════════════
const Machinery = {
  all() {
    const s = loadStore();
    return s.machinery.map(m => ({
      ...m,
      repairs: s.repairs.filter(r => r.machine_id === m.id)
        .sort((a,b) => (b.rep_date||'').localeCompare(a.rep_date||''))
    }));
  },
  get(id) {
    const s = loadStore();
    const m = s.machinery.find(x => x.id === id);
    if (!m) return null;
    return {
      ...m,
      repairs: s.repairs.filter(r => r.machine_id === id)
        .sort((a,b) => (b.rep_date||'').localeCompare(a.rep_date||''))
    };
  },
  upsert(m) {
    const s = loadStore();
    if (!m.id) {
      m.id = 'MACH-' + Date.now() + '-' + Math.random().toString(36).slice(2,6);
      m.createdAt = new Date().toISOString();
      if (!m.repairs) m.repairs = [];
    }
    const { repairs, ...mData } = m;
    const idx = s.machinery.findIndex(x => x.id === m.id);
    if (idx >= 0) s.machinery[idx] = mData;
    else s.machinery.push(mData);
    saveStore();
    return m;
  },
  delete(id) {
    const s = loadStore();
    s.machinery = s.machinery.filter(m => m.id !== id);
    s.repairs   = s.repairs.filter(r => r.machine_id !== id);
    saveStore();
    return 1;
  },
  addRepair(machineId, repair) {
    const s = loadStore();
    if (!repair.id) {
      repair.id = 'REP-' + Date.now() + '-' + Math.random().toString(36).slice(2,6);
      repair.createdAt = new Date().toISOString();
    }
    repair.machine_id = machineId;
    s.repairs.push(repair);
    saveStore();
    return repair;
  },
  deleteRepair(repairId) {
    const s = loadStore();
    const before = s.repairs.length;
    s.repairs = s.repairs.filter(r => r.id !== repairId);
    saveStore();
    return before - s.repairs.length;
  },
  stats() {
    const machines = loadStore().machinery;
    const out = { working:0, maintenance:0, broken:0, retired:0, total: machines.length, totalRepairs: loadStore().repairs.length };
    machines.forEach(m => { if(out[m.status] !== undefined) out[m.status]++; });
    return out;
  }
};

// ════════════════════════════════════════════
// ACTIVITY LOG
// ════════════════════════════════════════════
const ActivityLog = {
  add(action, detail, user) {
    try {
      const s = loadStore();
      s.activity_log.unshift({
        id: s._nextLogId++,
        ts: new Date().toISOString(),
        action: action || '',
        detail: detail || '',
        user: user || 'النظام'
      });
      // Keep max 500 entries
      if (s.activity_log.length > 500) s.activity_log = s.activity_log.slice(0, 500);
      saveStore();
    } catch(e) { /* non-critical */ }
  },
  get(limit, actionFilter) {
    let logs = [...loadStore().activity_log];
    if (actionFilter) logs = logs.filter(l => l.action === actionFilter);
    if (limit) logs = logs.slice(0, limit);
    return logs;
  },
  clear() {
    const s = loadStore();
    s.activity_log = [];
    saveStore();
  },
  stats() {
    const logs = loadStore().activity_log;
    const today = new Date().toISOString().split('T')[0];
    return {
      total:   logs.length,
      uploads: logs.filter(l => l.action === 'upload').length,
      deletes: logs.filter(l => l.action === 'delete').length,
      today:   logs.filter(l => l.ts && l.ts.startsWith(today)).length,
    };
  }
};

// ════════════════════════════════════════════
// EXPORTS
// ════════════════════════════════════════════
module.exports = { open, Config, Employees, Machinery, ActivityLog, DB_PATH };
