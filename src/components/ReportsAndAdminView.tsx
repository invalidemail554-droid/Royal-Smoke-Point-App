import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  FileText,
  History,
  KeyRound,
  Lock,
  Printer,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { AppDatabase, AppTheme, Language } from '../types';
import {
  APP_VERSION,
  CURRENT_SCHEMA_VERSION,
  downloadTextFile,
  formatMoney,
  getBranchSummary,
  isSameMonth,
  parseAndMigrateBackup,
} from '../lib/db';
import {
  buildReadableReportHtml,
  buildReadableReportText,
  getReportFilename,
  type ReportPeriodType,
} from '../lib/reportExport';
import { evaluateLicenseStatus, getYearMonth } from '../lib/license';
import { useBackHandler } from '../lib/backHandler';

interface ReportsAndAdminViewProps {
  db: AppDatabase;
  deviceCode: string;
  t: (key: string, vars?: Record<string, string>) => string;
  initialSubTab?: 'reports' | 'expenses' | 'admin';
  expensesNode: React.ReactNode;
  onUpdateDb: (updater: (prev: AppDatabase) => AppDatabase, audit?: { action: 'SECURITY_CHANGE' | 'BACKUP_RESTORE'; summary: string }) => void;
  onApplyRenewalKey: (pin: string, targetCycle: string) => { ok: boolean; message: string };
  onExportBackup: () => void;
  onToast: (msg: string, type?: 'ok' | 'danger') => void;
}

export const ReportsAndAdminView: React.FC<ReportsAndAdminViewProps> = ({
  db,
  deviceCode,
  t,
  initialSubTab = 'reports',
  expensesNode,
  onUpdateDb,
  onApplyRenewalKey,
  onExportBackup,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<'reports' | 'expenses' | 'admin'>(initialSubTab);
  const [reportMonth, setReportMonth] = useState(getYearMonth(new Date()));

  // Admin Gate state
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [adminPassInput, setAdminPassInput] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);
  const [recA1, setRecA1] = useState('');
  const [recA2, setRecA2] = useState('');
  const [adminSection, setAdminSection] = useState<'license' | 'security' | 'backup' | 'export' | 'audit' | 'prefs'>('license');

  // Human-readable report export state
  const [exportType, setExportType] = useState<ReportPeriodType>('month');
  const [exportDate, setExportDate] = useState(new Date().toISOString().slice(0, 10));
  const [exportMonth, setExportMonth] = useState(getYearMonth(new Date()));
  const [exportYear, setExportYear] = useState(String(new Date().getFullYear()));

  // License renewal form (always accessible inside Admin Panel even BEFORE expiry!)
  const licenseStatus = evaluateLicenseStatus(db.license, deviceCode);
  const [renewCycle, setRenewCycle] = useState(licenseStatus.nextCycleId);
  const [renewPin, setRenewPin] = useState('');
  const [renewMsg, setRenewMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Security edit form
  const [newAdminPass, setNewAdminPass] = useState(db.security.adminPassword);
  const [newActionPin, setNewActionPin] = useState(db.security.actionPin);

  useBackHandler(subTab !== 'reports', () => setSubTab('reports'));
  useBackHandler(showRecovery, () => setShowRecovery(false));

  // Monthly Report Analytics
  const analytics = useMemo(() => {
    const bills = db.bills.filter((b) => isSameMonth(b.date, reportMonth));
    const payments = db.payments.filter((p) => isSameMonth(p.date, reportMonth));
    const expenses = db.expenses.filter((e) => isSameMonth(e.date, reportMonth));
    const stockIns = db.stockIns.filter((s) => isSameMonth(s.date, reportMonth));
    const damaged = db.adjustments.filter((a) => a.type === 'damaged' && isSameMonth(a.date, reportMonth));

    let totalRevenue = 0;
    let totalCost = 0;
    let stockDispatched = 0;
    const totalCashCollected = payments.reduce((s, p) => s + p.amount, 0);
    const totalStockInPaid = stockIns.reduce((s, x) => s + x.paidAmount, 0);
    const totalStockInCost = stockIns.reduce((s, x) => s + x.totalCost, 0);

    const branchMap = new Map<string, { name: string; revenue: number; profit: number; received: number; pending: number }>();
    const prodMap = new Map<string, { name: string; qty: number; revenue: number; profit: number }>();

    for (const br of db.branches) {
      const s = getBranchSummary(db, br.id);
      branchMap.set(br.id, { name: br.shopName, revenue: 0, profit: 0, received: 0, pending: s.pendingBalance });
    }

    for (const p of payments) {
      const row = branchMap.get(p.branchId) || { name: p.branchName, revenue: 0, profit: 0, received: 0, pending: 0 };
      row.received += p.amount;
      branchMap.set(p.branchId, row);
    }

    for (const bill of bills) {
      totalRevenue += bill.total;
      let billProfit = 0;
      for (const item of bill.items) {
        const lineCost = item.purchasePrice * item.quantity;
        const lineProfit = item.lineTotal - lineCost;
        totalCost += lineCost;
        billProfit += lineProfit;
        stockDispatched += item.quantity;

        const pm = prodMap.get(item.productId) || { name: item.productName, qty: 0, revenue: 0, profit: 0 };
        pm.qty += item.quantity;
        pm.revenue += item.lineTotal;
        pm.profit += lineProfit;
        prodMap.set(item.productId, pm);
      }
      billProfit -= bill.billDiscount;
      const bm = branchMap.get(bill.branchId) || { name: bill.branchName, revenue: 0, profit: 0, received: 0, pending: 0 };
      bm.revenue += bill.total;
      bm.profit += billProfit;
      branchMap.set(bill.branchId, bm);
    }

    const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);
    const totalDamageLoss = damaged.reduce((s, d) => s + d.lossAmount, 0);
    const totalOutflow = totalExpenses + totalStockInPaid;
    const grossProfit = totalRevenue - totalCost;
    const netProfit = grossProfit - totalExpenses - totalDamageLoss;
    const netCashFlow = totalCashCollected - totalOutflow;

    const branchesArr = Array.from(branchMap.values());
    const topBranchRev = [...branchesArr].sort((a, b) => b.revenue - a.revenue)[0];
    const topBranchProfit = [...branchesArr].sort((a, b) => b.profit - a.profit)[0];

    const prodsArr = Array.from(prodMap.values());
    const bestProduct = [...prodsArr].sort((a, b) => b.profit - a.profit)[0];
    const worstProduct = [...prodsArr].sort((a, b) => a.profit - b.profit)[0];

    return {
      totalRevenue,
      totalCashCollected,
      totalStockInPaid,
      totalStockInCost,
      totalOutflow,
      grossProfit,
      totalExpenses,
      totalDamageLoss,
      netProfit,
      netCashFlow,
      stockDispatched,
      branchesArr,
      topBranchRev,
      topBranchProfit,
      bestProduct,
      worstProduct,
    };
  }, [db, reportMonth]);

  const handleAdminLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (adminPassInput === db.security.adminPassword) {
      setAdminUnlocked(true);
      setAdminPassInput('');
    } else {
      onToast(t('invalidPin'), 'danger');
    }
  };

  const handleRecovery = (e: React.FormEvent) => {
    e.preventDefault();
    // STRICTLY case-sensitive exact match
    if (recA1 === db.security.recoveryA1 && recA2 === db.security.recoveryA2) {
      setAdminUnlocked(true);
      setShowRecovery(false);
      setRecA1('');
      setRecA2('');
      onToast('Owner recovery verified! Please update your password/PIN.', 'ok');
    } else {
      onToast('Incorrect answers (strictly case-sensitive).', 'danger');
    }
  };

  const handleSaveSecurity = (e: React.FormEvent) => {
    e.preventDefault();
    if (newAdminPass.trim().length < 4 || !/^\d{5}$/.test(newActionPin)) {
      onToast('Admin password min 4 chars, Action PIN must be exactly 5 digits.', 'danger');
      return;
    }
    onUpdateDb(
      (prev) => ({
        ...prev,
        security: {
          ...prev.security,
          adminPassword: newAdminPass.trim(),
          actionPin: newActionPin,
        },
      }),
      { action: 'SECURITY_CHANGE', summary: 'Updated Admin Password / 5-digit Action PIN' }
    );
    onToast('Security credentials updated!', 'ok');
  };

  const handleRenewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onApplyRenewalKey(renewPin, renewCycle);
    setRenewMsg({ ok: res.ok, text: res.message });
    if (res.ok) setRenewPin('');
  };

  const handleExportReadable = async (format: 'html' | 'txt') => {
    const value =
      exportType === 'date'
        ? exportDate
        : exportType === 'month'
          ? exportMonth
          : exportType === 'year'
            ? exportYear
            : '';
    const period = { type: exportType, value };
    const filename = getReportFilename(period, format);
    const content =
      format === 'html'
        ? buildReadableReportHtml(db, period)
        : buildReadableReportText(db, period);
    const mime = format === 'html' ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8';

    try {
      if (Capacitor.isNativePlatform()) {
        const saved = await Filesystem.writeFile({
          path: filename,
          data: content,
          directory: Directory.Cache,
          encoding: 'utf8' as never,
        });
        await Share.share({
          title: `Royal Smoke Point Report (${filename})`,
          url: saved.uri,
          dialogTitle: format === 'html' ? 'Open in Browser & Save as PDF' : 'Share TXT Report',
        });
      } else if (format === 'html') {
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const win = window.open(url, '_blank');
        if (!win) downloadTextFile(filename, content, mime);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      } else {
        downloadTextFile(filename, content, mime);
      }
      onToast(`Exported ${filename}`, 'ok');
    } catch {
      downloadTextFile(filename, content, mime);
      onToast(`Exported ${filename}`, 'ok');
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so selecting the same file again still triggers onChange
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const { payload, migratedDb } = parseAndMigrateBackup(text, deviceCode);
      const ok = window.confirm(
        `Restore backup from ${new Date(payload.exportedAt).toLocaleString()}?\nBranches: ${payload.stats.branches}, Products: ${payload.stats.products}, Bills: ${payload.stats.bills}\nBackup Version: v${payload.backupVersion}`
      );
      if (!ok) return;
      onUpdateDb(() => migratedDb, {
        action: 'BACKUP_RESTORE',
        summary: `Restored backup v${payload.backupVersion} (${payload.stats.bills} bills)`,
      });
      onToast('Backup restored with zero data loss!', 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid backup file.', 'danger');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="seg-tabs">
        <button className={`seg-tab ${subTab === 'reports' ? 'active' : ''}`} onClick={() => setSubTab('reports')}>
          <BarChart3 size={13} style={{ verticalAlign: -2 }} /> {t('reports')}
        </button>
        <button className={`seg-tab ${subTab === 'expenses' ? 'active' : ''}`} onClick={() => setSubTab('expenses')}>
          {t('expenses')}
        </button>
        <button className={`seg-tab ${subTab === 'admin' ? 'active' : ''}`} onClick={() => setSubTab('admin')}>
          <ShieldCheck size={13} style={{ verticalAlign: -2 }} /> {t('adminPanel')}
        </button>
      </div>

      {subTab === 'expenses' && expensesNode}

      {subTab === 'reports' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="flex-between">
            <h2 style={{ fontSize: 16, fontWeight: 800 }}>{t('reports')}</h2>
            <input
              type="month"
              value={reportMonth}
              onChange={(e) => setReportMonth(e.target.value)}
              style={{ width: 'auto', padding: '6px 10px', fontSize: 12 }}
            />
          </div>

          <div className="kpi-grid">
            <div className="kpi-card gold">
              <div className="kpi-label">Monthly Sales</div>
              <div className="kpi-value">{formatMoney(analytics.totalRevenue, db.settings.currency)}</div>
            </div>
            <div className="kpi-card cyan">
              <div className="kpi-label">{t('grossProfit')} (Sold Items)</div>
              <div className="kpi-value">{formatMoney(analytics.grossProfit, db.settings.currency)}</div>
            </div>
            <div className="kpi-card danger">
              <div className="kpi-label">Expenses + Stock In Paid</div>
              <div className="kpi-value">{formatMoney(analytics.totalOutflow, db.settings.currency)}</div>
            </div>
            <div className={`kpi-card ${analytics.netProfit >= 0 ? 'ok' : 'danger'}`}>
              <div className="kpi-label">{t('netProfit')}</div>
              <div className="kpi-value">{formatMoney(analytics.netProfit, db.settings.currency)}</div>
            </div>
          </div>

          <div className="card">
            <div className="section-title">Cash Flow &amp; Stock In Breakdown</div>
            <div className="flex-between mb-8">
              <span className="muted">Cash Collected (Branches)</span>
              <strong className="text-ok">{formatMoney(analytics.totalCashCollected, db.settings.currency)}</strong>
            </div>
            <div className="flex-between mb-8">
              <span className="muted">Stock In Paid (Suppliers)</span>
              <strong className="text-danger">- {formatMoney(analytics.totalStockInPaid, db.settings.currency)}</strong>
            </div>
            <div className="flex-between mb-8">
              <span className="muted">Daily Operating Expenses</span>
              <strong className="text-danger">- {formatMoney(analytics.totalExpenses, db.settings.currency)}</strong>
            </div>
            {analytics.totalDamageLoss > 0 && (
              <div className="flex-between mb-8">
                <span className="muted">Damaged Stock Loss</span>
                <strong className="text-danger">- {formatMoney(analytics.totalDamageLoss, db.settings.currency)}</strong>
              </div>
            )}
            <div className="flex-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 8 }}>
              <strong>Net Cash Flow (Pocket)</strong>
              <strong className={analytics.netCashFlow >= 0 ? 'text-ok' : 'text-danger'}>
                {formatMoney(analytics.netCashFlow, db.settings.currency)}
              </strong>
            </div>
            <div className="muted mt-8" style={{ fontSize: 11.5 }}>
              Note: Net Profit uses sold-item cost (COGS) so unsold showroom stock is not double-counted as a loss. Net Cash Flow shows actual cash in/out including Stock In supplier payments.
            </div>
          </div>

          <div className="card">
            <div className="flex-between mb-8">
              <span className="muted">{t('stockDispatched')}</span>
              <strong>{analytics.stockDispatched} units</strong>
            </div>
            <div className="flex-between mb-8">
              <span className="muted">{t('topBranchRev')}</span>
              <strong className="text-gold">{analytics.topBranchRev?.name || '—'}</strong>
            </div>
            <div className="flex-between mb-8">
              <span className="muted">{t('topBranchProfit')}</span>
              <strong className="text-cyan">{analytics.topBranchProfit?.name || '—'}</strong>
            </div>
            <div className="flex-between mb-8">
              <span className="muted">{t('bestProduct')}</span>
              <strong className="text-ok">{analytics.bestProduct?.name || '—'}</strong>
            </div>
            <div className="flex-between">
              <span className="muted">{t('worstProduct')}</span>
              <strong className="text-danger">{analytics.worstProduct?.name || '—'}</strong>
            </div>
          </div>

          <div className="card">
            <div className="section-title">Branch Breakdown ({reportMonth})</div>
            {analytics.branchesArr.length === 0 ? (
              <div className="empty-state">{t('noData')}</div>
            ) : (
              <div className="list">
                {analytics.branchesArr.map((br, idx) => (
                  <div key={idx} className="list-item" style={{ cursor: 'default' }}>
                    <div>
                      <div className="item-title">{br.name}</div>
                      <div className="item-sub">Received: {formatMoney(br.received, db.settings.currency)}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="text-danger" style={{ fontWeight: 800 }}>
                        Udhar: {formatMoney(br.pending, db.settings.currency)}
                      </div>
                      <div className="item-sub">Profit: {formatMoney(br.profit, db.settings.currency)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'admin' && (
        !adminUnlocked ? (
          <div className="card">
            <div className="section-title">
              <span className="flex gap-6" style={{ alignItems: 'center' }}><Lock size={16} className="text-gold" /> {t('adminGateTitle')}</span>
            </div>
            {!showRecovery ? (
              <form onSubmit={handleAdminLogin}>
                <div className="field">
                  <label>{t('adminGateSubtitle')}</label>
                  <input
                    type="password"
                    value={adminPassInput}
                    onChange={(e) => setAdminPassInput(e.target.value)}
                    placeholder="••••••"
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-full">{t('verify')}</button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-full mt-8"
                  onClick={() => setShowRecovery(true)}
                >
                  {t('forgotPin')}
                </button>
              </form>
            ) : (
              <form onSubmit={handleRecovery}>
                <p className="text-gold" style={{ fontSize: 12, marginBottom: 10 }}>{t('recoveryHint')}</p>
                <div className="field">
                  <label>{db.security.recoveryQ1}</label>
                  <input value={recA1} onChange={(e) => setRecA1(e.target.value)} />
                </div>
                <div className="field">
                  <label>{db.security.recoveryQ2}</label>
                  <input value={recA2} onChange={(e) => setRecA2(e.target.value)} />
                </div>
                <div className="row-2">
                  <button type="button" className="btn btn-ghost" onClick={() => setShowRecovery(false)}>{t('cancel')}</button>
                  <button type="submit" className="btn btn-primary">{t('verify')}</button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="chip-row">
              <button className={`chip ${adminSection === 'license' ? 'active' : ''}`} onClick={() => setAdminSection('license')}>
                <KeyRound size={12} style={{ verticalAlign: -2 }} /> License
              </button>
              <button className={`chip ${adminSection === 'security' ? 'active' : ''}`} onClick={() => setAdminSection('security')}>Security</button>
              <button className={`chip ${adminSection === 'backup' ? 'active' : ''}`} onClick={() => setAdminSection('backup')}>Backup</button>
              <button className={`chip ${adminSection === 'export' ? 'active' : ''}`} onClick={() => setAdminSection('export')}>
                <FileText size={12} style={{ verticalAlign: -2 }} /> Export
              </button>
              <button className={`chip ${adminSection === 'audit' ? 'active' : ''}`} onClick={() => setAdminSection('audit')}>
                <History size={12} style={{ verticalAlign: -2 }} /> Audit
              </button>
              <button className={`chip ${adminSection === 'prefs' ? 'active' : ''}`} onClick={() => setAdminSection('prefs')}>Prefs</button>
            </div>

            {adminSection === 'license' && (
              <div className="card">
                <div className="section-title">
                  <span>{t('licenseSettings')}</span>
                  <span className={licenseStatus.isLocked ? 'badge badge-danger' : 'badge badge-ok'}>
                    {licenseStatus.isLocked ? t('statusLocked') : t('statusActive')}
                  </span>
                </div>
                <div className="card-sm mb-8" style={{ fontSize: 12.5 }}>
                  <div className="flex-between mb-8">
                    <span className="muted">{t('deviceCodeLabel')}</span>
                    <strong className="text-cyan" style={{ fontFamily: 'monospace' }}>{deviceCode}</strong>
                  </div>
                  <div className="flex-between mb-8"><span className="muted">{t('activeUntil')}</span><strong className="text-gold">{licenseStatus.activeUntilFormatted}</strong></div>
                  <div className="flex-between mb-8"><span className="muted">{t('lastCycle')}</span><strong>{db.license.lastAppliedCycle || '—'}</strong></div>
                  <div className="flex-between"><span className="muted">{t('nextCycle')}</span><strong className="text-cyan">{licenseStatus.nextCycleId}</strong></div>
                </div>
                <form onSubmit={handleRenewSubmit}>
                  <div className="field">
                    <label>Cycle Month (YYYY-MM)</label>
                    <input type="month" value={renewCycle} onChange={(e) => setRenewCycle(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Activation / Pre-Expiry Renewal PIN</label>
                    <input
                      value={renewPin}
                      onChange={(e) => setRenewPin(e.target.value.toUpperCase())}
                      placeholder="XXXX-XXXX"
                      style={{ textAlign: 'center', fontFamily: 'monospace', fontSize: 17, fontWeight: 800 }}
                    />
                  </div>
                  {renewMsg && (
                    <div className={renewMsg.ok ? 'text-ok' : 'text-danger'} style={{ fontSize: 12, marginBottom: 10 }}>
                      {renewMsg.text}
                    </div>
                  )}
                  <button type="submit" className="btn btn-primary btn-full">Apply Renewal PIN</button>
                </form>
                <p className="muted mt-8" style={{ fontSize: 11.5 }}>
                  Pre-expiry renewal is always available here. Entering the next cycle key before the 15th extends smoothly from your current expiry date without locking.
                </p>
              </div>
            )}

            {adminSection === 'security' && (
              <form onSubmit={handleSaveSecurity} className="card">
                <div className="section-title">{t('securitySettings')}</div>
                <div className="field">
                  <label>Admin Password / 6-digit PIN</label>
                  <input value={newAdminPass} onChange={(e) => setNewAdminPass(e.target.value)} />
                </div>
                <div className="field">
                  <label>5-Digit Action Security PIN</label>
                  <input
                    maxLength={5}
                    inputMode="numeric"
                    value={newActionPin}
                    onChange={(e) => setNewActionPin(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-full">{t('save')}</button>
              </form>
            )}

            {adminSection === 'backup' && (
              <div className="card">
                <div className="section-title">{t('backupRestore')}</div>
                <button className="btn btn-primary btn-full mb-8" onClick={onExportBackup}>
                  <Download size={16} /> {t('exportBackup')} (.json)
                </button>
                <label className="btn btn-cyan btn-full" style={{ cursor: 'pointer' }}>
                  <Upload size={16} /> {t('importBackup')} (.json / .rspbak)
                  <input
                    type="file"
                    accept="application/json,application/octet-stream,.json,.rspbak,*/*"
                    style={{ display: 'none' }}
                    onChange={handleImportBackup}
                  />
                </label>
                <p className="muted mt-8" style={{ fontSize: 11.5 }}>
                  App v{APP_VERSION} • Database Schema v{CURRENT_SCHEMA_VERSION}. Accepts both <strong>.json</strong> and <strong>.rspbak</strong> backups. Backups are device-bound and strictly locked to this phone&apos;s Device ID.
                </p>
              </div>
            )}

            {adminSection === 'export' && (
              <div className="card">
                <div className="section-title">
                  <span className="flex gap-6" style={{ alignItems: 'center' }}>
                    <FileText size={16} className="text-gold" /> Readable Business Report Export
                  </span>
                </div>
                <p className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
                  Export a clean, organized report for self-analysis — includes Summary, Branch Ledgers (with payment dates &amp; times), Bills, Stock In, Expenses, and Returns. Security Q&amp;A, PINs, and logo images are excluded.
                </p>

                <div className="field">
                  <label>Select Period</label>
                  <select value={exportType} onChange={(e) => setExportType(e.target.value as ReportPeriodType)}>
                    <option value="date">Specific Date</option>
                    <option value="month">Specific Month</option>
                    <option value="year">Full Year</option>
                    <option value="all">All-Time (Complete Data)</option>
                  </select>
                </div>

                {exportType === 'date' && (
                  <div className="field">
                    <label>Date</label>
                    <input type="date" value={exportDate} onChange={(e) => setExportDate(e.target.value)} />
                  </div>
                )}

                {exportType === 'month' && (
                  <div className="field">
                    <label>Month</label>
                    <input type="month" value={exportMonth} onChange={(e) => setExportMonth(e.target.value)} />
                  </div>
                )}

                {exportType === 'year' && (
                  <div className="field">
                    <label>Year</label>
                    <input
                      type="number"
                      min="2020"
                      max="2100"
                      value={exportYear}
                      onChange={(e) => setExportYear(e.target.value)}
                    />
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-full"
                    onClick={() => handleExportReadable('html')}
                  >
                    <Printer size={16} /> Export HTML / PDF Report (.html)
                  </button>
                  <button
                    type="button"
                    className="btn btn-cyan btn-full"
                    onClick={() => handleExportReadable('txt')}
                  >
                    <FileText size={16} /> Export Plain Text Report (.txt)
                  </button>
                </div>
                <p className="muted mt-8" style={{ fontSize: 11.5 }}>
                  Tip: Open the <strong>.html</strong> report in Chrome/browser and tap <strong>&quot;Print / Save as PDF&quot;</strong> for a crisp PDF.
                </p>
              </div>
            )}

            {adminSection === 'audit' && (
              <div className="card">
                <div className="section-title">{t('auditLog')} ({db.auditLogs.length})</div>
                {db.auditLogs.length === 0 ? (
                  <div className="empty-state">{t('noData')}</div>
                ) : (
                  <div className="list" style={{ maxHeight: 380, overflowY: 'auto' }}>
                    {db.auditLogs.map((log) => (
                      <div key={log.id} className="card-sm">
                        <div className="flex-between">
                          <span className="badge badge-cyan">{log.action}</span>
                          <span className="muted" style={{ fontSize: 10.5 }}>{new Date(log.timestamp).toLocaleString()}</span>
                        </div>
                        <div style={{ fontSize: 12.5, marginTop: 4 }}>{log.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {adminSection === 'prefs' && (
              <div className="card">
                <div className="section-title">Preferences</div>
                <div className="field">
                  <label>{t('language')}</label>
                  <select
                    value={db.settings.language}
                    onChange={(e) =>
                      onUpdateDb((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, language: e.target.value as Language },
                      }))
                    }
                  >
                    <option value="en">Pure English</option>
                    <option value="ru">Roman Urdu (Hinglish)</option>
                    <option value="ur">اردو (RTL)</option>
                  </select>
                </div>
                <div className="field">
                  <label>{t('defaultTheme')}</label>
                  <select
                    value={db.settings.defaultTheme || db.settings.theme || 'dark'}
                    onChange={(e) => {
                      const next = e.target.value as AppTheme;
                      onUpdateDb((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, defaultTheme: next, theme: next },
                      }));
                    }}
                  >
                    <option value="dark">{t('darkTheme')}</option>
                    <option value="light">{t('lightTheme')}</option>
                  </select>
                </div>
                <div className="field">
                  <label>Receipt Footer</label>
                  <input
                    value={db.settings.receiptFooter}
                    onChange={(e) =>
                      onUpdateDb((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, receiptFooter: e.target.value },
                      }))
                    }
                  />
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  Shop Code: <strong>{db.license.shopCode}</strong> • App v{APP_VERSION} • Schema v{CURRENT_SCHEMA_VERSION}
                </div>
                <div className="muted mt-8" style={{ fontSize: 11.5, textAlign: 'center', borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                  Made by <strong className="text-gold">Khisal Studio</strong>
                </div>
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
};
