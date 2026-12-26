import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  BarChart3,
  Bell,
  Home,
  Moon,
  Package,
  Receipt,
  Search,
  ShieldCheck,
  Store,
  Sun,
  Wallet,
} from 'lucide-react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import logoUrl from './assets/logo.png';
import type { AppDatabase, AppTab, AppTheme, AuditLogEntry, Bill, Language } from './types';
import {
  addAuditLog,
  createBackupPayload,
  downloadTextFile,
  formatMoney,
  getTotalPendingUdhar,
  isSameDay,
  loadDatabase,
  saveDatabase,
} from './lib/db';
import { createTranslator } from './lib/i18n';
import {
  attemptApplyRenewalPin,
  evaluateLicenseStatus,
  formatShortDate,
  getDeviceCode,
} from './lib/license';
import {
  requestNotificationPermissionIfNeeded,
  syncAllNotifications,
} from './lib/notifications';
import { runTopBackHandler } from './lib/backHandler';
import { ActionPinModal } from './components/ActionPinModal';
import { LockScreen } from './components/LockScreen';
import { ReceiptModal } from './components/ReceiptModal';
import { BranchesView } from './components/BranchesView';
import { StockView } from './components/StockView';
import { BillingView } from './components/BillingView';
import { ExpensesView } from './components/ExpensesView';
import { ReportsAndAdminView } from './components/ReportsAndAdminView';

export function App() {
  const [db, setDb] = useState<AppDatabase>(() => loadDatabase());
  const [deviceCode, setDeviceCode] = useState<string>('');
  const [tab, setTab] = useState<AppTab>('home');
  const [toast, setToast] = useState<{ msg: string; type: 'ok' | 'danger' } | null>(null);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<Bill | null>(null);

  const [billBranchPreset, setBillBranchPreset] = useState<string | null>(null);
  const [stockInitialSub, setStockInitialSub] = useState<'products' | 'categories' | 'stockin' | 'returns'>('products');
  const [moreInitialSub, setMoreInitialSub] = useState<'reports' | 'expenses' | 'admin'>('reports');
  const [globalSearch, setGlobalSearch] = useState('');
  const lastBackPressRef = useRef<number>(0);

  useEffect(() => {
    getDeviceCode().then(setDeviceCode);
  }, []);

  const t = useMemo(() => createTranslator(db.settings.language), [db.settings.language]);
  const licenseStatus = useMemo(
    () => evaluateLicenseStatus(db.license, deviceCode),
    [db.license, deviceCode]
  );

  const showToast = useCallback((msg: string, type: 'ok' | 'danger' = 'ok') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 2800);
  }, []);

  // Android hardware / gesture back button handler
  const tabRef = useRef<AppTab>(tab);
  tabRef.current = tab;
  const globalSearchRef = useRef<string>(globalSearch);
  globalSearchRef.current = globalSearch;
  const tRef = useRef(t);
  tRef.current = t;
  const isLockedRef = useRef(licenseStatus.isLocked);
  isLockedRef.current = licenseStatus.isLocked;

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('backButton', () => {
      // 1. Close topmost open modal or step back inside nested screens
      if (runTopBackHandler()) return;
      // 2. Clear global search results if active
      if (globalSearchRef.current.trim()) {
        setGlobalSearch('');
        return;
      }
      // 3. Navigate back to Home from any other tab
      if (!isLockedRef.current && tabRef.current !== 'home') {
        setTab('home');
        return;
      }
      // 4. On Home (or Lock Screen), require double-back within 2s to exit
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        CapApp.exitApp();
      } else {
        lastBackPressRef.current = now;
        showToast(tRef.current('pressBackToExit'), 'ok');
      }
    }).then((h) => {
      handle = h;
    });
    return () => {
      handle?.remove();
    };
  }, [showToast]);

  const activeTheme: AppTheme = db.settings.theme || db.settings.defaultTheme || 'dark';

  // Apply RTL layout direction automatically for Pure Urdu
  useEffect(() => {
    document.documentElement.dir = db.settings.language === 'ur' ? 'rtl' : 'ltr';
    document.documentElement.lang = db.settings.language === 'ur' ? 'ur' : 'en';
  }, [db.settings.language]);

  // Apply Dark / Light theme attribute
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', activeTheme);
  }, [activeTheme]);

  // Persist DB on every update
  useEffect(() => {
    saveDatabase(db);
  }, [db]);

  // First-launch Android 13+ notification permission + debounced sync for ALL alerts
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!db.settings.notificationAsked) {
        await requestNotificationPermissionIfNeeded();
        setDb((prev) => ({
          ...prev,
          settings: { ...prev.settings, notificationAsked: true },
        }));
      }
      await syncAllNotifications(db, deviceCode);
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    db.license.activeUntil,
    db.license.lastAppliedCycle,
    db.license.lastSeenTimestamp,
    db.settings.language,
    db.stockIns,
    db.products,
    db.bills,
    db.payments,
    deviceCode,
  ]);

  // Smart high-water mark: ONLY advance lastSeenTimestamp when unlocked and not jumping unreasonably
  useEffect(() => {
    if (!licenseStatus.isLocked && !licenseStatus.futureJumpWarning) {
      const nowMs = Date.now();
      if (nowMs > db.license.lastSeenTimestamp + 60_000) {
        setDb((prev) => ({
          ...prev,
          license: { ...prev.license, lastSeenTimestamp: nowMs },
        }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const updateDb = useCallback(
    (
      updater: (prev: AppDatabase) => AppDatabase,
      audit?: { action: AuditLogEntry['action']; summary: string }
    ) => {
      setDb((prev) => {
        const next = updater(prev);
        const nowMs = Date.now();
        const safeNext: AppDatabase = {
          ...next,
          license:
            !licenseStatus.isLocked && nowMs > next.license.lastSeenTimestamp
              ? { ...next.license, lastSeenTimestamp: nowMs }
              : next.license,
          auditLogs: audit ? addAuditLog(next, audit.action, audit.summary) : next.auditLogs,
        };
        return safeNext;
      });
    },
    [licenseStatus.isLocked]
  );

  const requestActionPin = useCallback((cb: () => void) => {
    setPendingAction(() => cb);
  }, []);

  const handleApplyRenewalKey = useCallback(
    (pin: string, targetCycle: string): { ok: boolean; message: string } => {
      if (!deviceCode) {
        return { ok: false, message: 'Reading Device ID, please wait a moment...' };
      }
      const res = attemptApplyRenewalPin(db.license, pin, deviceCode, targetCycle);
      if (!res.ok) {
        if (res.reason === 'ALREADY_APPLIED') {
          return { ok: false, message: 'This cycle PIN was already used or belongs to an older cycle.' };
        }
        return { ok: false, message: 'Invalid monthly activation PIN for this cycle.' };
      }
      const nextDate = formatShortDate(res.newLicense!.activeUntil);
      setDb((prev) => ({
        ...prev,
        license: res.newLicense!,
        auditLogs: addAuditLog(
          prev,
          'LICENSE_RENEW',
          `Renewed cycle ${res.appliedCycle} — Active until ${nextDate}`
        ),
      }));
      showToast(`Renewed! Active until ${nextDate}`, 'ok');
      return { ok: true, message: `Success! Active until ${nextDate}.` };
    },
    [db.license, deviceCode, showToast]
  );

  const handleOwnerClockReset = useCallback(() => {
    const nowMs = Date.now();
    setDb((prev) => ({
      ...prev,
      license: { ...prev.license, lastSeenTimestamp: nowMs },
      auditLogs: addAuditLog(prev, 'CLOCK_RESET', 'Owner reset lastSeenTimestamp via security questions'),
    }));
    showToast('Clock reference reset successfully.', 'ok');
  }, [showToast]);

  const handleExportBackup = useCallback(async () => {
    const payload = createBackupPayload(db);
    const json = JSON.stringify(payload, null, 2);
    const filename = `RSP_Backup_${new Date().toISOString().slice(0, 10)}.json`;

    try {
      if (Capacitor.isNativePlatform()) {
        const saved = await Filesystem.writeFile({
          path: filename,
          data: json,
          directory: Directory.Cache,
          encoding: 'utf8' as never,
        });
        await Share.share({
          title: 'Royal Smoke Point Backup',
          url: saved.uri,
          dialogTitle: t('exportBackup'),
        });
      } else {
        downloadTextFile(filename, json, 'application/json');
      }
      setDb((prev) => ({
        ...prev,
        auditLogs: addAuditLog(prev, 'BACKUP_EXPORT', `Exported backup ${filename}`),
      }));
      showToast(`Backup exported: ${filename}`, 'ok');
    } catch {
      downloadTextFile(filename, json, 'application/json');
      showToast(`Backup exported: ${filename}`, 'ok');
    }
  }, [db, showToast, t]);

  // Dashboard metrics
  const todayIso = new Date().toISOString();
  const todaySales = db.bills.filter((b) => isSameDay(b.date, todayIso)).reduce((s, b) => s + b.total, 0);
  const todayCash = db.payments.filter((p) => isSameDay(p.date, todayIso)).reduce((s, p) => s + p.amount, 0);
  const totalUdhar = getTotalPendingUdhar(db);
  const todayExpenses =
    db.expenses.filter((e) => isSameDay(e.date, todayIso)).reduce((s, e) => s + e.amount, 0) +
    db.stockIns.filter((x) => isSameDay(x.date, todayIso)).reduce((s, x) => s + x.paidAmount, 0);
  const lowStockProducts = db.products.filter((p) => p.quantity <= p.lowStockThreshold);
  const totalSupplierPayable = db.stockIns.reduce(
    (sum, s) => sum + Math.max(0, s.totalCost - s.paidAmount),
    0
  );

  const searchHits = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return null;
    return {
      branches: db.branches.filter((b) => b.shopName.toLowerCase().includes(q)).slice(0, 4),
      products: db.products.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 4),
      bills: db.bills
        .filter((b) => b.billNumber.toLowerCase().includes(q) || b.branchName.toLowerCase().includes(q))
        .slice(0, 4),
    };
  }, [db, globalSearch]);

  // Wait briefly for hardware Device ID so we never flash unlocked
  if (!deviceCode) {
    return <div className="lock-screen" />;
  }

  // Lock screen gate (ALWAYS keeps Read-Only Backup Export active!)
  if (licenseStatus.isLocked) {
    return (
      <>
        {toast && <div className={`toast ${toast.type}`}>{toast.msg}</div>}
        <LockScreen
          status={licenseStatus}
          deviceCode={deviceCode}
          security={db.security}
          t={t}
          onUnlockWithKey={handleApplyRenewalKey}
          onResetClockByOwner={handleOwnerClockReset}
          onExportSafeBackup={handleExportBackup}
        />
      </>
    );
  }

  return (
    <div className="app-shell">
      {toast && <div className={`toast ${toast.type}`}>{toast.msg}</div>}

      <header className="topbar">
        <div className="brand-row">
          <img src={logoUrl} alt="RSP" className="brand-logo" />
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">{t('appName')}</div>
            <div className="brand-sub">{t('tagline')}</div>
          </div>
        </div>
        <div className="topbar-actions">
          <select
            className="lang-select"
            value={db.settings.language}
            onChange={(e) =>
              updateDb((prev) => ({
                ...prev,
                settings: { ...prev.settings, language: e.target.value as Language },
              }))
            }
            aria-label={t('language')}
          >
            <option value="en">EN</option>
            <option value="ru">RO</option>
            <option value="ur">اردو</option>
          </select>
          <button
            className="icon-btn"
            title={t('switchTheme')}
            aria-label={t('switchTheme')}
            onClick={() => {
              const next: AppTheme = activeTheme === 'dark' ? 'light' : 'dark';
              updateDb((prev) => ({
                ...prev,
                settings: { ...prev.settings, theme: next },
              }));
            }}
          >
            {activeTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button
            className="icon-btn gold"
            title={t('adminPanel')}
            onClick={() => {
              setMoreInitialSub('admin');
              setTab('more');
            }}
          >
            <ShieldCheck size={17} />
          </button>
        </div>
      </header>

      <main className="main-content">
        {tab === 'home' && (
          <>
            {licenseStatus.showReminder && (
              <div className="banner">
                <div className="flex gap-8" style={{ alignItems: 'flex-start' }}>
                  <Bell size={18} className="text-gold" style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div className="banner-title">{t('renewalReminderTitle')}</div>
                    <div>
                      {t('renewalReminderMsg', {
                        cycle: licenseStatus.nextCycleId,
                        date: licenseStatus.activeUntilFormatted,
                      })}
                    </div>
                  </div>
                </div>
                <button
                  className="btn btn-primary btn-sm"
                  style={{ flexShrink: 0 }}
                  onClick={() => {
                    setMoreInitialSub('admin');
                    setTab('more');
                  }}
                >
                  {t('enterKeyNow')}
                </button>
              </div>
            )}

            {licenseStatus.futureJumpWarning && (
              <div className="banner danger">
                <div>
                  <div className="banner-title">Future Date Detected</div>
                  <div>Phone date looks more than 7 days ahead of the last entry. Please verify your mobile date &amp; time.</div>
                </div>
              </div>
            )}

            <div className="search-box">
              <Search size={16} />
              <input
                placeholder={t('searchPlaceholder')}
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
              />
            </div>

            {searchHits && (
              <div className="card">
                <div className="section-title">Search Results</div>
                {searchHits.branches.length === 0 &&
                searchHits.products.length === 0 &&
                searchHits.bills.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12 }}>No matches found.</div>
                ) : (
                  <div className="list">
                    {searchHits.branches.map((b) => (
                      <div key={b.id} className="list-item" onClick={() => setTab('branches')}>
                        <span className="item-title">🏪 {b.shopName}</span>
                        <span className="badge badge-cyan">Branch</span>
                      </div>
                    ))}
                    {searchHits.products.map((p) => (
                      <div key={p.id} className="list-item" onClick={() => { setStockInitialSub('products'); setTab('stock'); }}>
                        <span className="item-title">📦 {p.name}</span>
                        <span className="muted">{p.quantity} {p.unit}</span>
                      </div>
                    ))}
                    {searchHits.bills.map((b) => (
                      <div key={b.id} className="list-item" onClick={() => setActiveReceipt(b)}>
                        <span className="item-title">🧾 {b.billNumber} — {b.branchName}</span>
                        <span className="text-gold">{formatMoney(b.total, db.settings.currency)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="kpi-grid">
              <div className="kpi-card gold">
                <div className="kpi-label">{t('todaySales')}</div>
                <div className="kpi-value">{formatMoney(todaySales, db.settings.currency)}</div>
              </div>
              <div className="kpi-card ok">
                <div className="kpi-label">{t('todayCash')}</div>
                <div className="kpi-value">{formatMoney(todayCash, db.settings.currency)}</div>
              </div>
              <div className="kpi-card danger">
                <div className="kpi-label">{t('pendingUdhar')}</div>
                <div className="kpi-value">{formatMoney(totalUdhar, db.settings.currency)}</div>
              </div>
              <div className="kpi-card cyan">
                <div className="kpi-label">{t('todayExpenses')}</div>
                <div className="kpi-value">{formatMoney(todayExpenses, db.settings.currency)}</div>
              </div>
            </div>

            {totalSupplierPayable > 0 && (
              <div className="banner danger">
                <div>
                  <div className="banner-title">Supplier Payments Due</div>
                  <div>Unpaid to suppliers: <strong>{formatMoney(totalSupplierPayable, db.settings.currency)}</strong></div>
                </div>
                <button
                  className="btn btn-danger btn-sm"
                  style={{ flexShrink: 0 }}
                  onClick={() => { setStockInitialSub('stockin'); setTab('stock'); }}
                >
                  Pay
                </button>
              </div>
            )}

            <div className="card">
              <div className="section-title">{t('quickActions')}</div>
              <div className="quick-grid">
                <button className="quick-btn" onClick={() => { setBillBranchPreset(null); setTab('billing'); }}>
                  <Receipt size={18} /> {t('newBill')}
                </button>
                <button className="quick-btn" onClick={() => { setStockInitialSub('stockin'); setTab('stock'); }}>
                  <ArrowDownToLine size={18} /> {t('stockIn')}
                </button>
                <button className="quick-btn" onClick={() => { setMoreInitialSub('expenses'); setTab('more'); }}>
                  <Wallet size={18} /> {t('addExpense')}
                </button>
                <button className="quick-btn" onClick={() => setTab('branches')}>
                  <Store size={18} /> {t('collectPayment')}
                </button>
              </div>
            </div>

            {lowStockProducts.length > 0 && (
              <div className="card">
                <div className="section-title">
                  <span className="flex gap-6 text-danger" style={{ alignItems: 'center' }}>
                    <AlertTriangle size={16} /> {t('lowStock')} ({lowStockProducts.length})
                  </span>
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={() => { setStockInitialSub('products'); setTab('stock'); }}
                  >
                    View
                  </button>
                </div>
                <div className="list">
                  {lowStockProducts.slice(0, 4).map((p) => (
                    <div key={p.id} className="list-item" onClick={() => { setStockInitialSub('products'); setTab('stock'); }}>
                      <span className="item-title">{p.name}</span>
                      <span className="badge badge-danger">{p.quantity} {p.unit}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="card-sm flex-between" style={{ fontSize: 12 }}>
              <span className="muted">{t('activeUntil')}: <strong className="text-gold">{licenseStatus.activeUntilFormatted}</strong></span>
              <span className="badge badge-ok">{t('statusActive')}</span>
            </div>
          </>
        )}

        {tab === 'branches' && (
          <BranchesView
            db={db}
            t={t}
            onUpdateDb={updateDb}
            onStartBillForBranch={(brId) => {
              setBillBranchPreset(brId);
              setTab('billing');
            }}
            onOpenReceipt={(bill) => setActiveReceipt(bill)}
            onRequestActionPin={requestActionPin}
            onToast={showToast}
          />
        )}

        {tab === 'stock' && (
          <StockView
            key={stockInitialSub}
            db={db}
            t={t}
            initialSubTab={stockInitialSub}
            onUpdateDb={updateDb}
            onRequestActionPin={requestActionPin}
            onToast={showToast}
          />
        )}

        {tab === 'billing' && (
          <BillingView
            key={billBranchPreset || 'default'}
            db={db}
            t={t}
            initialBranchId={billBranchPreset}
            onUpdateDb={updateDb}
            onRequestActionPin={requestActionPin}
            onOpenReceipt={(bill) => setActiveReceipt(bill)}
            onToast={showToast}
          />
        )}

        {tab === 'more' && (
          <ReportsAndAdminView
            key={moreInitialSub}
            db={db}
            deviceCode={deviceCode}
            t={t}
            initialSubTab={moreInitialSub}
            expensesNode={
              <ExpensesView db={db} t={t} onUpdateDb={updateDb} onToast={showToast} />
            }
            onUpdateDb={updateDb}
            onApplyRenewalKey={handleApplyRenewalKey}
            onExportBackup={handleExportBackup}
            onToast={showToast}
          />
        )}
      </main>

      <nav className="bottom-nav">
        <button className={`nav-item ${tab === 'home' ? 'active' : ''}`} onClick={() => setTab('home')}>
          <Home size={19} />
          <span>{t('home')}</span>
        </button>
        <button className={`nav-item ${tab === 'branches' ? 'active' : ''}`} onClick={() => setTab('branches')}>
          <Store size={19} />
          <span>{t('branches')}</span>
        </button>
        <button className={`nav-item ${tab === 'stock' ? 'active' : ''}`} onClick={() => { setStockInitialSub('products'); setTab('stock'); }}>
          <Package size={19} />
          <span>{t('stock')}</span>
        </button>
        <button className={`nav-item ${tab === 'billing' ? 'active' : ''}`} onClick={() => { setBillBranchPreset(null); setTab('billing'); }}>
          <Receipt size={19} />
          <span>{t('billing')}</span>
        </button>
        <button className={`nav-item ${tab === 'more' ? 'active' : ''}`} onClick={() => { setMoreInitialSub('reports'); setTab('more'); }}>
          <BarChart3 size={19} />
          <span>{t('more')}</span>
        </button>
      </nav>

      {pendingAction && (
        <ActionPinModal
          title={t('actionPinTitle')}
          subtitle={t('actionPinSubtitle')}
          expectedPin={db.security.actionPin}
          verifyLabel={t('verify')}
          cancelLabel={t('cancel')}
          invalidLabel={t('invalidPin')}
          onSuccess={() => {
            const fn = pendingAction;
            setPendingAction(null);
            fn();
          }}
          onCancel={() => setPendingAction(null)}
        />
      )}

      {activeReceipt && (
        <ReceiptModal
          bill={activeReceipt}
          settings={db.settings}
          t={t}
          onClose={() => setActiveReceipt(null)}
          onToast={showToast}
        />
      )}
    </div>
  );
}

export default App;
