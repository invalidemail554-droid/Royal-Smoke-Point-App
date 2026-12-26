export type Language = 'en' | 'ru' | 'ur';

export type AppTheme = 'dark' | 'light';

export type UnitType = 'piece' | 'dabbi' | 'carton' | 'box' | 'can';

export type PaymentMethod = 'cash' | 'bank' | 'easypaisa' | 'jazzcash';

export type ExpenseCategory =
  | 'rent'
  | 'electricity'
  | 'fuel'
  | 'tea'
  | 'staff'
  | 'misc';

export interface SecurityConfig {
  adminPassword: string; // default test: "admin5"
  actionPin: string; // default test: "12345" (5-digit)
  // Strictly case-sensitive recovery Q&A (developer/owner only)
  recoveryQ1: string;
  recoveryA1: string;
  recoveryQ2: string;
  recoveryA2: string;
}

export interface LicenseState {
  shopCode: string; // default "RSP"
  /**
   * Device-bound normalized 8-char code (e.g. "7F3A92C1") for which
   * the current license window was activated. Empty on fresh install.
   */
  boundDeviceCode?: string;
  /**
   * Exact cycle_id rule:
   * - cycle_id "YYYY-MM" (e.g. "2027-01") grants active window:
   *   2027-01-15 00:00:00.000 -> 2027-02-14 23:59:59.999
   * - Reminders run daily from the 7th through the 14th of the month
   *   in which activeUntil expires when lastAppliedCycle < requiredCycleId.
   */
  lastAppliedCycle: string; // e.g. "2026-12"
  activeUntil: string; // ISO date string ending at 23:59:59.999 local time on the 14th
  lastSeenTimestamp: number; // UTC ms high-water mark (updated only while unlocked)
  activatedAt?: string;
}

export interface AppSettings {
  shopName: string;
  currency: string;
  instagram: string;
  receiptFooter: string;
  language: Language;
  theme?: AppTheme;
  defaultTheme?: AppTheme;
  billPrefix: string;
  nextBillSeq: number;
  notificationAsked: boolean;
}

export interface Branch {
  id: string;
  folderName: string;
  shopName: string;
  address: string;
  phone: string; // primary WhatsApp number
  altPhone?: string;
  iconDataUrl?: string; // compressed base64 image
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  createdAt: string;
}

export interface Product {
  id: string;
  categoryId: string;
  name: string;
  unit: UnitType;
  quantity: number;
  purchasePrice: number; // kharid
  salePrice: number; // default wholesale sale price
  lowStockThreshold: number;
  createdAt: string;
  updatedAt: string;
}

export interface BillItem {
  productId: string;
  productName: string;
  unit: UnitType;
  quantity: number;
  purchasePrice: number; // snapshot at sale time for accurate P&L
  defaultSalePrice: number;
  unitPrice: number; // may be overridden via Action PIN without changing master price
  discount: number; // per-line flat discount
  lineTotal: number;
}

export interface Bill {
  id: string;
  billNumber: string; // e.g. RSP-0001
  branchId: string;
  branchName: string;
  date: string; // ISO string
  items: BillItem[];
  subtotal: number;
  billDiscount: number; // overall flat discount
  total: number;
  paidAmount: number;
  pendingAmount: number;
  paymentMethod: PaymentMethod;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRecord {
  id: string;
  branchId: string;
  branchName: string;
  billId?: string;
  billNumber?: string;
  amount: number;
  method: PaymentMethod;
  date: string;
  note?: string;
  createdAt: string;
}

export interface ExpenseRecord {
  id: string;
  category: ExpenseCategory;
  title: string;
  amount: number;
  date: string;
  note?: string;
  createdAt: string;
}

export interface StockInItem {
  productId: string;
  productName: string;
  unit: UnitType;
  quantity: number;
  unitCost: number;
  lineTotal: number;
}

export interface SupplierPaymentEntry {
  id: string;
  amount: number;
  date: string;
  note?: string;
}

export interface StockInRecord {
  id: string;
  supplierName: string;
  date: string;
  items: StockInItem[];
  totalCost: number;
  paidAmount: number;
  supplierPayments?: SupplierPaymentEntry[];
  note?: string;
  createdAt: string;
}

export interface StockAdjustmentRecord {
  id: string;
  type: 'return' | 'damaged' | 'manual';
  productId: string;
  productName: string;
  branchId?: string;
  branchName?: string;
  quantity: number; // positive delta magnitude
  creditAmount: number; // credited to branch ledger if return
  lossAmount: number; // recorded as loss if damaged
  reason: string;
  date: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  action:
    | 'BILL_CREATE'
    | 'BILL_EDIT'
    | 'BILL_DELETE'
    | 'PRICE_CHANGE'
    | 'STOCK_ADJUST'
    | 'STOCK_IN'
    | 'RETURN_DAMAGE'
    | 'PAYMENT_ADD'
    | 'BACKUP_EXPORT'
    | 'BACKUP_RESTORE'
    | 'SECURITY_CHANGE'
    | 'LICENSE_RENEW'
    | 'CLOCK_RESET'
    | 'BRANCH_CHANGE'
    | 'PRODUCT_CHANGE'
    | 'EXPENSE_CHANGE';
  summary: string;
  timestamp: string;
}

export interface AppDatabase {
  schemaVersion: number;
  appVersion: string;
  settings: AppSettings;
  security: SecurityConfig;
  license: LicenseState;
  branches: Branch[];
  categories: Category[];
  products: Product[];
  bills: Bill[];
  payments: PaymentRecord[];
  expenses: ExpenseRecord[];
  stockIns: StockInRecord[];
  adjustments: StockAdjustmentRecord[];
  auditLogs: AuditLogEntry[];
}

export interface BackupFilePayload {
  format: 'RSP_BACKUP';
  backupVersion: number;
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  shopName: string;
  stats: {
    branches: number;
    products: number;
    bills: number;
    payments: number;
  };
  data: AppDatabase;
}

export type AppTab = 'home' | 'branches' | 'stock' | 'billing' | 'more';
