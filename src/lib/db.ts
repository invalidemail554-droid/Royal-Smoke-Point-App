import type {
  AppDatabase,
  AuditLogEntry,
  BackupFilePayload,
  Branch,
} from '../types';
import { createInitialLicenseState } from './license';

export const CURRENT_SCHEMA_VERSION = 1;
export const CURRENT_BACKUP_VERSION = 1;
export const APP_VERSION = '1.1.0';
const STORAGE_KEY = 'rsp_ledger_db_v1';

export function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createSeedDatabase(): AppDatabase {
  const now = new Date().toISOString();
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    settings: {
      shopName: 'Royal Smoke Point',
      currency: 'Rs.',
      instagram: 'https://www.instagram.com/royal_smoke_point/',
      receiptFooter: 'Thank you for doing business with Royal Smoke Point!',
      language: 'en',
      theme: 'dark',
      defaultTheme: 'dark',
      billPrefix: 'RSP',
      nextBillSeq: 1,
      notificationAsked: false,
    },
    security: {
      adminPassword: 'admin5',
      actionPin: '12345',
      recoveryQ1: "What is its Developer's name?",
      recoveryA1: 'Jonga Bonga',
      recoveryQ2: 'Define World.',
      recoveryA2: 'Chai and WiFi',
    },
    license: createInitialLicenseState(),
    branches: [],
    categories: [
      { id: 'cat_cans', name: 'Cans', createdAt: now },
      { id: 'cat_cig', name: 'Cigarettes', createdAt: now },
      { id: 'cat_vapes', name: 'Vapes', createdAt: now },
      { id: 'cat_lighters', name: 'Lighters', createdAt: now },
      { id: 'cat_acc', name: 'Accessories', createdAt: now },
    ],
    products: [],
    bills: [],
    payments: [],
    expenses: [],
    stockIns: [],
    adjustments: [],
    auditLogs: [],
  };
}

/**
 * In-place schema migration engine so future APK updates and older backups
 * always upgrade safely with ZERO data loss.
 */
export function migrateDatabase(raw: unknown): AppDatabase {
  const base = createSeedDatabase();
  if (!raw || typeof raw !== 'object') return base;
  const input = raw as Partial<AppDatabase>;

  const merged: AppDatabase = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    settings: { ...base.settings, ...(input.settings || {}) },
    security: { ...base.security, ...(input.security || {}) },
    license: input.license ? { ...base.license, ...input.license } : base.license,
    branches: Array.isArray(input.branches) ? input.branches : [],
    categories:
      Array.isArray(input.categories) && input.categories.length > 0
        ? input.categories
        : base.categories,
    products: Array.isArray(input.products) ? input.products : [],
    bills: Array.isArray(input.bills) ? input.bills : [],
    payments: Array.isArray(input.payments) ? input.payments : [],
    expenses: Array.isArray(input.expenses) ? input.expenses : [],
    stockIns: Array.isArray(input.stockIns) ? input.stockIns : [],
    adjustments: Array.isArray(input.adjustments) ? input.adjustments : [],
    auditLogs: Array.isArray(input.auditLogs) ? input.auditLogs : [],
  };

  return merged;
}

export function loadDatabase(): AppDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedDatabase();
      saveDatabase(seed);
      return seed;
    }
    const parsed = JSON.parse(raw);
    const migrated = migrateDatabase(parsed);
    if (migrated.schemaVersion !== parsed?.schemaVersion) {
      saveDatabase(migrated);
    }
    return migrated;
  } catch {
    const seed = createSeedDatabase();
    saveDatabase(seed);
    return seed;
  }
}

export function saveDatabase(db: AppDatabase): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

export function addAuditLog(
  db: AppDatabase,
  action: AuditLogEntry['action'],
  summary: string
): AuditLogEntry[] {
  const entry: AuditLogEntry = {
    id: uid('log'),
    action,
    summary,
    timestamp: new Date().toISOString(),
  };
  return [entry, ...db.auditLogs].slice(0, 1000);
}

/**
 * Branch financial summary computed accurately from bills, payments, and returns.
 */
export function getBranchSummary(db: AppDatabase, branchId: string) {
  const branchBills = db.bills.filter((b) => b.branchId === branchId);
  const branchPayments = db.payments.filter((p) => p.branchId === branchId);
  const branchReturns = db.adjustments.filter(
    (a) => a.type === 'return' && a.branchId === branchId
  );

  const totalPurchases = branchBills.reduce((s, b) => s + b.total, 0);
  const totalPaidFromBills = branchBills.reduce((s, b) => s + b.paidAmount, 0);
  const totalStandalonePayments = branchPayments
    .filter((p) => !p.billId)
    .reduce((s, p) => s + p.amount, 0);
  const totalReturnsCredit = branchReturns.reduce((s, r) => s + r.creditAmount, 0);

  const totalReceived = totalPaidFromBills + totalStandalonePayments;
  const pendingBalance = Math.max(0, totalPurchases - totalReceived - totalReturnsCredit);

  const stockSuppliedQty = branchBills.reduce(
    (s, b) => s + b.items.reduce((q, i) => q + i.quantity, 0),
    0
  );

  return {
    totalPurchases,
    totalReceived,
    totalReturnsCredit,
    pendingBalance,
    stockSuppliedQty,
    billCount: branchBills.length,
  };
}

export function getTotalPendingUdhar(db: AppDatabase): number {
  return db.branches.reduce((sum, br) => sum + getBranchSummary(db, br.id).pendingBalance, 0);
}

export function buildWhatsAppReminderUrl(
  branch: Branch,
  pendingBalance: number,
  currency: string,
  shopName: string,
  lang: 'en' | 'ru' | 'ur'
): string {
  const rawPhone = (branch.phone || '').replace(/[^\d]/g, '');
  const phone = rawPhone.startsWith('0') ? `92${rawPhone.slice(1)}` : rawPhone;
  const amt = `${currency} ${pendingBalance.toLocaleString()}`;

  let msg = `Assalam-o-Alaikum ${branch.shopName},\nThis is a polite reminder from ${shopName}. Your current pending balance is ${amt}. Please arrange payment at your convenience. JazakAllah!`;
  if (lang === 'ru') {
    msg = `Assalam-o-Alaikum ${branch.shopName},\nYeh ${shopName} ki taraf se ek polite reminder hai. Aapka baqi pending balance ${amt} hai. Baraye mehrbani apni sahulat ke mutabiq payment bhej dein. Shukriya!`;
  } else if (lang === 'ur') {
    msg = `السلام علیکم ${branch.shopName}،\nیہ ${shopName} کی طرف سے یاد دہانی ہے۔ آپ کا موجودہ باقی بیلنس ${amt} ہے۔ برائے مہربانی ادائیگی کا انتظام فرمائیں۔ شکریہ!`;
  }
  return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
}

export function formatMoney(amount: number, currency = 'Rs.'): string {
  return `${currency} ${Math.round(amount).toLocaleString()}`;
}

export function isSameDay(isoA: string, isoB: string): boolean {
  const a = new Date(isoA);
  const b = new Date(isoB);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function isSameMonth(iso: string, ym: string): boolean {
  const d = new Date(iso);
  const cur = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return cur === ym;
}

/** Compress uploaded image (branch icon/logo) to lightweight base64 data URL */
export function compressImageFile(file: File, maxSize = 160, quality = 0.72): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Invalid image'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export function createBackupPayload(db: AppDatabase): BackupFilePayload {
  return {
    format: 'RSP_BACKUP',
    backupVersion: CURRENT_BACKUP_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    shopName: db.settings.shopName,
    stats: {
      branches: db.branches.length,
      products: db.products.length,
      bills: db.bills.length,
      payments: db.payments.length,
    },
    data: db,
  };
}

export function parseAndMigrateBackup(
  jsonText: string,
  currentDeviceCode?: string
): {
  payload: BackupFilePayload;
  migratedDb: AppDatabase;
} {
  const parsed = JSON.parse(jsonText) as Partial<BackupFilePayload>;
  if (!parsed || parsed.format !== 'RSP_BACKUP' || !parsed.data) {
    throw new Error('Invalid Royal Smoke Point backup file.');
  }
  const migratedDb = migrateDatabase(parsed.data);

  // Enforce strict device binding: a backup from one phone cannot be imported on another
  const backupDevice = (migratedDb.license.boundDeviceCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const currentDevice = (currentDeviceCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (backupDevice && currentDevice && backupDevice !== currentDevice) {
    throw new Error(
      `This backup belongs to another device (${backupDevice}) and cannot be imported on this phone.`
    );
  }

  return {
    payload: {
      format: 'RSP_BACKUP',
      backupVersion: parsed.backupVersion ?? 1,
      schemaVersion: parsed.schemaVersion ?? 1,
      appVersion: parsed.appVersion ?? '1.0.0',
      exportedAt: parsed.exportedAt ?? new Date().toISOString(),
      shopName: parsed.shopName ?? migratedDb.settings.shopName,
      stats: parsed.stats ?? {
        branches: migratedDb.branches.length,
        products: migratedDb.products.length,
        bills: migratedDb.bills.length,
        payments: migratedDb.payments.length,
      },
      data: migratedDb,
    },
    migratedDb,
  };
}

export function downloadTextFile(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
