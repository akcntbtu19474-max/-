import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DATA_DIR, DB_PATH, WA_AUTH_DB_PATH } from './config.ts';
import { db } from './db.ts';
import type { BackupFileInfo } from '../shared/types.ts';

export const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
const BACKUP_FILE_REGEX = /^[A-Za-z0-9_-]{4,80}\.db$/;

function ensureBackupsDir(): void {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true, mode: 0o700 });
  }
}

export function resolveSafeBackupPath(fileName: string): string {
  const clean = fileName.trim();
  if (!BACKUP_FILE_REGEX.test(clean) || clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
    throw new Error('שם קובץ גיבוי אינו תקין.');
  }
  const resolved = path.resolve(BACKUPS_DIR, clean);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep)) {
    throw new Error('גישה לנתיב שמחוץ לתיקיית הגיבויים נחסמה.');
  }
  return resolved;
}

export function getDatabaseHealthInfo(): { ok: boolean; sizeBytes: number } {
  try {
    const check = db.prepare('SELECT 1 as ok').get() as { ok: number } | undefined;
    const sizeBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
    return { ok: check?.ok === 1, sizeBytes };
  } catch {
    return { ok: false, sizeBytes: 0 };
  }
}

export function listBackups(): BackupFileInfo[] {
  ensureBackupsDir();
  const entries = fs.readdirSync(BACKUPS_DIR, { withFileTypes: true });
  const items: BackupFileInfo[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !BACKUP_FILE_REGEX.test(entry.name)) continue;
    try {
      const full = resolveSafeBackupPath(entry.name);
      const stat = fs.statSync(full);
      items.push({
        fileName: entry.name,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      });
    } catch {
      // Skip invalid entries
    }
  }

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createDatabaseBackup(label = 'manual'): BackupFileInfo {
  ensureBackupsDir();
  const safeLabel = label.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 'manual';
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `nolimits_${safeLabel}_${ts}.db`;
  const targetPath = resolveSafeBackupPath(fileName);

  // If created in same second, append random suffix
  const finalName = fs.existsSync(targetPath)
    ? `nolimits_${safeLabel}_${ts}_${Math.floor(Math.random() * 1000)}.db`
    : fileName;
  const finalPath = resolveSafeBackupPath(finalName);

  // Best-effort passive WAL checkpoint keeps WAL compact without blocking active readers/writers
  try {
    db.pragma('wal_checkpoint(PASSIVE)');
  } catch {
    // Non-fatal: VACUUM INTO below still produces a consistent WAL snapshot
  }

  // VACUUM INTO creates an atomic, self-contained, consistent snapshot of the live WAL database
  const escapedPath = finalPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escapedPath}'`);

  try {
    fs.chmodSync(finalPath, 0o600);
  } catch {
    // Ignore unsupported chmod
  }

  const integrity = verifyBackupIntegrity(finalName);
  if (!integrity.ok) {
    try {
      fs.unlinkSync(finalPath);
    } catch {
      // Ignore cleanup error
    }
    throw new Error('הגיבוי שנוצר לא עבר בדיקת תקינות (PRAGMA integrity_check).');
  }

  const stat = fs.statSync(finalPath);
  return {
    fileName: finalName,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

/**
 * Takes a consistent, read-only WAL snapshot of wa_auth.db if it exists,
 * without modifying or touching the live authentication database.
 */
export function createAuthDatabaseBackup(label = 'manual'): BackupFileInfo | null {
  if (!fs.existsSync(WA_AUTH_DB_PATH)) {
    return null;
  }
  ensureBackupsDir();
  const safeLabel = label.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 'manual';
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `wa_auth_${safeLabel}_${ts}.db`;
  const targetPath = resolveSafeBackupPath(fileName);
  const finalName = fs.existsSync(targetPath)
    ? `wa_auth_${safeLabel}_${ts}_${Math.floor(Math.random() * 1000)}.db`
    : fileName;
  const finalPath = resolveSafeBackupPath(finalName);

  const authDb = new Database(WA_AUTH_DB_PATH, { readonly: true, fileMustExist: true });
  try {
    const escapedPath = finalPath.replace(/'/g, "''");
    authDb.exec(`VACUUM INTO '${escapedPath}'`);
  } finally {
    authDb.close();
  }

  try {
    fs.chmodSync(finalPath, 0o600);
  } catch {
    // Ignore unsupported chmod
  }

  const integrity = verifyBackupIntegrity(finalName);
  if (!integrity.ok) {
    try {
      fs.unlinkSync(finalPath);
    } catch {
      // Ignore cleanup error
    }
    throw new Error('גיבוי קובץ האימות (wa_auth.db) לא עבר בדיקת תקינות.');
  }

  const stat = fs.statSync(finalPath);
  return {
    fileName: finalName,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

export function deleteDatabaseBackup(fileName: string): boolean {
  const fullPath = resolveSafeBackupPath(fileName);
  if (!fs.existsSync(fullPath)) return false;
  fs.unlinkSync(fullPath);
  return true;
}

export function verifyBackupIntegrity(fileName: string): { ok: boolean; tables: string[] } {
  const fullPath = resolveSafeBackupPath(fileName);
  if (!fs.existsSync(fullPath)) {
    throw new Error('קובץ הגיבוי לא נמצא.');
  }

  const probe = new Database(fullPath, { readonly: true, fileMustExist: true });
  try {
    const check = probe.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    const tableRows = probe
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    return {
      ok: check?.integrity_check === 'ok',
      tables: tableRows.map((r) => r.name),
    };
  } finally {
    probe.close();
  }
}

export function restoreDatabaseFromBackup(fileName: string): {
  restoredFrom: string;
  safetyBackup: BackupFileInfo;
  copiedTables: string[];
} {
  const integrity = verifyBackupIntegrity(fileName);
  if (!integrity.ok) {
    throw new Error('קובץ הגיבוי לא עבר בדיקת תקינות (integrity_check) והשחזור בוטל.');
  }

  // Mandatory safety backup before touching any live data
  const safetyBackup = createDatabaseBackup('pre_restore');
  const fullPath = resolveSafeBackupPath(fileName);

  const backupDb = new Database(fullPath, { readonly: true, fileMustExist: true });
  const liveTableSet = new Set(
    (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name)
  );

  // Restore strictly allowed domain tables inside a single atomic transaction
  const RESTORABLE_TABLES = [
    'bot_settings',
    'blocked_numbers',
    'conversations',
    'messages',
    'conversation_state',
    'handoff_alerts',
    'contact_profiles',
    'conversation_summaries',
    'manager_alert_queue',
    'alert_cooldowns',
    'admin_command_logs',
    'customers',
    'leads',
    'trial_sessions',
    'tasks',
    'task_notes',
    'message_templates',
    'template_send_logs',
    'bot_response_metrics',
    'activity_logs',
    'arbox_config',
    'arbox_sessions',
    'arbox_booking_requests',
    'arbox_payments',
  ];

  const copiedTables: string[] = [];

  try {
    db.pragma('foreign_keys = OFF');
    const tx = db.transaction(() => {
      for (const table of RESTORABLE_TABLES) {
        if (!liveTableSet.has(table) || !integrity.tables.includes(table)) continue;

        const liveCols = (
          db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>
        ).map((c) => c.name);
        const backupCols = new Set(
          (
            backupDb.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>
          ).map((c) => c.name)
        );
        const commonCols = liveCols.filter((c) => backupCols.has(c));
        if (commonCols.length === 0) continue;

        const rows = backupDb
          .prepare(`SELECT ${commonCols.map((c) => `"${c}"`).join(', ')} FROM "${table}"`)
          .all() as Array<Record<string, unknown>>;

        db.prepare(`DELETE FROM "${table}"`).run();
        if (rows.length > 0) {
          const placeholders = commonCols.map(() => '?').join(', ');
          const insertStmt = db.prepare(
            `INSERT INTO "${table}" (${commonCols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`
          );
          for (const row of rows) {
            insertStmt.run(...commonCols.map((c) => row[c]));
          }
        }
        copiedTables.push(table);
      }
    });
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
    backupDb.close();
  }

  return {
    restoredFrom: fileName,
    safetyBackup,
    copiedTables,
  };
}
