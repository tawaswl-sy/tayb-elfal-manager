'use strict';
/**
 * migrate.js v2.1
 * يُحوِّل بيانات JSON الحالية → قاعدة البيانات الجديدة
 * يعمل تلقائياً عند أول تشغيل، ولا يتكرر بعدها.
 */

const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');

const USER_DATA   = process.env.MUNICIPALITY_USER_DATA || __dirname;
const CONFIG_FILE = process.env.MUNICIPALITY_CONFIG  || path.join(__dirname, 'config.json');
const EMP_FILE    = process.env.MUNICIPALITY_EMP     || path.join(__dirname, 'employees.json');
const LOG_FILE    = process.env.MUNICIPALITY_LOG     || path.join(__dirname, 'activity.log.json');
const MACH_FILE   = process.env.MUNICIPALITY_MACH    || path.join(__dirname, 'machinery.json');

const { Config, Employees, Machinery, ActivityLog } = require('./database.js');

function runMigration() {
  // Check if already migrated
  if (Config.get('_migrated_v2')) {
    return; // Already done
  }

  console.log('[migrate] Starting migration...');
  let count = 0;

  // 1. Config
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      const old = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      const skip = new Set(['sessions']);
      Object.entries(old).forEach(([k,v]) => { if(!skip.has(k)) Config.set(k,v); });
      Config.set('sessions', {});
      console.log('[migrate] ✅ config.json');
      count++;
    } catch(e) { console.warn('[migrate] ⚠️ config:', e.message); }
  } else {
    // Fresh install defaults
    Config.set('setupDone', false);
    Config.set('municipality', 'بلدية طيب الفال');
    Config.set('governorate', 'دير الزور');
    Config.set('managerName', 'حامد فرحان الحماده');
    Config.set('username', 'admin');
    Config.set('password', crypto.createHash('sha256').update('admin123').digest('hex'));
    Config.set('maxFileMB', 50);
    Config.set('sessions', {});
    console.log('[migrate] ✅ Default config created');
  }

  // 2. Employees
  if (fs.existsSync(EMP_FILE)) {
    try {
      const emps = JSON.parse(fs.readFileSync(EMP_FILE, 'utf8'));
      emps.forEach(emp => Employees.upsert(emp));
      console.log(`[migrate] ✅ ${emps.length} employees`);
      count += emps.length;
    } catch(e) { console.warn('[migrate] ⚠️ employees:', e.message); }
  }

  // 3. Machinery
  if (fs.existsSync(MACH_FILE)) {
    try {
      const machines = JSON.parse(fs.readFileSync(MACH_FILE, 'utf8'));
      machines.forEach(m => {
        const repairs = m.repairs || [];
        const { repairs: _, ...mData } = m;
        Machinery.upsert(mData);
        repairs.forEach(r => Machinery.addRepair(m.id, r));
      });
      console.log(`[migrate] ✅ ${machines.length} machines`);
      count += machines.length;
    } catch(e) { console.warn('[migrate] ⚠️ machinery:', e.message); }
  }

  // 4. Activity Log
  if (fs.existsSync(LOG_FILE)) {
    try {
      const logs = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8'));
      [...logs].reverse().slice(0, 200).forEach(l => {
        ActivityLog.add(l.action||'unknown', l.detail||'', l.user||'');
      });
      console.log(`[migrate] ✅ ${Math.min(logs.length,200)} log entries`);
    } catch(e) { console.warn('[migrate] ⚠️ log:', e.message); }
  }

  Config.set('_migrated_v2', new Date().toISOString());
  ActivityLog.add('system', `هجرة البيانات مكتملة — ${count} سجل`, 'النظام');
  console.log(`[migrate] ✅ Done. ${count} records.`);
}

if (require.main === module) {
  runMigration();
  process.exit(0);
} else {
  try { runMigration(); } catch(e) { console.error('[migrate] Fatal:', e.message); }
}

module.exports = { runMigration };
