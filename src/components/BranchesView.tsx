import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  MessageCircle,
  Pencil,
  Plus,
  Receipt,
  Search,
  Store,
  Wallet,
  RotateCcw,
} from 'lucide-react';
import type { AppDatabase, Bill, Branch, PaymentMethod } from '../types';
import {
  buildWhatsAppReminderUrl,
  compressImageFile,
  formatMoney,
  getBranchSummary,
  uid,
} from '../lib/db';
import { useBackHandler } from '../lib/backHandler';

interface BranchesViewProps {
  db: AppDatabase;
  t: (key: string) => string;
  initialBranchId?: string | null;
  onUpdateDb: (updater: (prev: AppDatabase) => AppDatabase, audit?: { action: 'BRANCH_CHANGE' | 'PAYMENT_ADD'; summary: string }) => void;
  onStartBillForBranch: (branchId: string) => void;
  onOpenReceipt: (bill: Bill) => void;
  onRequestActionPin: (cb: () => void) => void;
  onToast: (msg: string, type?: 'ok' | 'danger') => void;
}

export const BranchesView: React.FC<BranchesViewProps> = ({
  db,
  t,
  initialBranchId,
  onUpdateDb,
  onStartBillForBranch,
  onOpenReceipt,
  onToast,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'udhar' | 'clear'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(initialBranchId || null);
  const [innerTab, setInnerTab] = useState<'bills' | 'payments' | 'stock'>('bills');

  const [editingBranch, setEditingBranch] = useState<Partial<Branch> | null>(null);
  const [payModal, setPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payNote, setPayNote] = useState('');

  // Hardware back button: return to branch list -> close payment modal -> close edit modal
  useBackHandler(Boolean(selectedId), () => setSelectedId(null));
  useBackHandler(payModal, () => setPayModal(false));
  useBackHandler(Boolean(editingBranch), () => setEditingBranch(null));

  const enriched = useMemo(() => {
    return db.branches
      .map((b) => ({ branch: b, summary: getBranchSummary(db, b.id) }))
      .filter(({ branch, summary }) => {
        const q = search.trim().toLowerCase();
        if (q) {
          const hit =
            branch.folderName.toLowerCase().includes(q) ||
            branch.shopName.toLowerCase().includes(q) ||
            branch.phone.toLowerCase().includes(q);
          if (!hit) return false;
        }
        if (filter === 'udhar' && summary.pendingBalance <= 0) return false;
        if (filter === 'clear' && summary.pendingBalance > 0) return false;
        return true;
      })
      .sort((a, b) => b.summary.pendingBalance - a.summary.pendingBalance);
  }, [db, search, filter]);

  const activeBranch = selectedId ? db.branches.find((b) => b.id === selectedId) : null;

  const handleSaveBranch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch?.folderName?.trim() || !editingBranch?.shopName?.trim()) {
      onToast('Folder name and shop name are required.', 'danger');
      return;
    }
    const now = new Date().toISOString();
    if (editingBranch.id) {
      const updated: Branch = {
        ...(editingBranch as Branch),
        updatedAt: now,
      };
      onUpdateDb(
        (prev) => ({
          ...prev,
          branches: prev.branches.map((b) => (b.id === updated.id ? updated : b)),
        }),
        { action: 'BRANCH_CHANGE', summary: `Edited branch: ${updated.shopName}` }
      );
      onToast('Branch updated!', 'ok');
    } else {
      const created: Branch = {
        id: uid('br'),
        folderName: editingBranch.folderName.trim(),
        shopName: editingBranch.shopName.trim(),
        address: editingBranch.address?.trim() || '',
        phone: editingBranch.phone?.trim() || '',
        altPhone: editingBranch.altPhone?.trim() || '',
        iconDataUrl: editingBranch.iconDataUrl,
        createdAt: now,
        updatedAt: now,
      };
      onUpdateDb(
        (prev) => ({ ...prev, branches: [created, ...prev.branches] }),
        { action: 'BRANCH_CHANGE', summary: `Added branch: ${created.shopName}` }
      );
      onToast('Branch added!', 'ok');
    }
    setEditingBranch(null);
  };

  const handleIconPick = async (file?: File) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 140, 0.72);
      setEditingBranch((prev) => ({ ...prev, iconDataUrl: compressed }));
    } catch {
      onToast('Could not compress image.', 'danger');
    }
  };

  const handleSavePayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBranch) return;
    const amt = Number(payAmount);
    if (!amt || amt <= 0) {
      onToast('Enter a valid amount.', 'danger');
      return;
    }
    const now = new Date().toISOString();
    onUpdateDb(
      (prev) => ({
        ...prev,
        payments: [
          {
            id: uid('pay'),
            branchId: activeBranch.id,
            branchName: activeBranch.shopName,
            amount: amt,
            method: payMethod,
            date: now,
            note: payNote.trim(),
            createdAt: now,
          },
          ...prev.payments,
        ],
      }),
      {
        action: 'PAYMENT_ADD',
        summary: `Received ${formatMoney(amt, db.settings.currency)} from ${activeBranch.shopName} (${payMethod})`,
      }
    );
    setPayAmount('');
    setPayNote('');
    setPayModal(false);
    onToast('Payment recorded!', 'ok');
  };

  if (activeBranch) {
    const summary = getBranchSummary(db, activeBranch.id);
    const bills = db.bills.filter((b) => b.branchId === activeBranch.id);
    const payments = db.payments.filter((p) => p.branchId === activeBranch.id);
    const waUrl = buildWhatsAppReminderUrl(
      activeBranch,
      summary.pendingBalance,
      db.settings.currency,
      db.settings.shopName,
      db.settings.language
    );

    const stockAgg = new Map<string, { name: string; unit: string; qty: number; total: number }>();
    for (const bill of bills) {
      for (const item of bill.items) {
        const cur = stockAgg.get(item.productId) || {
          name: item.productName,
          unit: item.unit,
          qty: 0,
          total: 0,
        };
        cur.qty += item.quantity;
        cur.total += item.lineTotal;
        stockAgg.set(item.productId, cur);
      }
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="flex-between">
          <button className="btn btn-ghost btn-sm" onClick={() => setSelectedId(null)}>
            <ArrowLeft size={15} /> {t('back')}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setEditingBranch(activeBranch)}
          >
            <Pencil size={14} /> {t('edit')}
          </button>
        </div>

        <div className="card">
          <div className="flex gap-8" style={{ alignItems: 'center', marginBottom: 12 }}>
            {activeBranch.iconDataUrl ? (
              <img src={activeBranch.iconDataUrl} className="avatar" style={{ width: 52, height: 52 }} alt="" />
            ) : (
              <div className="avatar" style={{ width: 52, height: 52 }}>
                <Store size={24} />
              </div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 17, fontWeight: 800 }}>{activeBranch.shopName}</div>
              <div className="muted" style={{ fontSize: 12 }}>{activeBranch.folderName} • {activeBranch.phone || 'No phone'}</div>
              {activeBranch.address && <div className="muted" style={{ fontSize: 11.5 }}>{activeBranch.address}</div>}
            </div>
          </div>

          <div className="kpi-grid">
            <div className="kpi-card danger">
              <div className="kpi-label">{t('pendingUdhar')}</div>
              <div className="kpi-value">{formatMoney(summary.pendingBalance, db.settings.currency)}</div>
            </div>
            <div className="kpi-card ok">
              <div className="kpi-label">{t('totalPaid')}</div>
              <div className="kpi-value">{formatMoney(summary.totalReceived, db.settings.currency)}</div>
            </div>
            <div className="kpi-card cyan">
              <div className="kpi-label">{t('totalPurchases')}</div>
              <div className="kpi-value">{formatMoney(summary.totalPurchases, db.settings.currency)}</div>
            </div>
            <div className="kpi-card gold">
              <div className="kpi-label">{t('stockSupplied')}</div>
              <div className="kpi-value">{summary.stockSuppliedQty} units</div>
            </div>
          </div>

          <div className="row-2 mt-12">
            <button className="btn btn-primary" onClick={() => onStartBillForBranch(activeBranch.id)}>
              <Receipt size={15} /> {t('newBill')}
            </button>
            <button className="btn btn-ok" onClick={() => setPayModal(true)}>
              <Wallet size={15} /> {t('collectPayment')}
            </button>
          </div>
          {activeBranch.phone && (
            <a
              href={waUrl}
              target="_blank"
              rel="noreferrer"
              className="btn btn-cyan btn-full mt-8"
              style={{ textDecoration: 'none' }}
            >
              <MessageCircle size={15} /> {t('whatsappRemind')}
            </a>
          )}
        </div>

        <div className="seg-tabs">
          <button className={`seg-tab ${innerTab === 'bills' ? 'active' : ''}`} onClick={() => setInnerTab('bills')}>
            {t('billsHistory')} ({bills.length})
          </button>
          <button className={`seg-tab ${innerTab === 'payments' ? 'active' : ''}`} onClick={() => setInnerTab('payments')}>
            {t('paymentsHistory')} ({payments.length})
          </button>
          <button className={`seg-tab ${innerTab === 'stock' ? 'active' : ''}`} onClick={() => setInnerTab('stock')}>
            {t('stockSupplied')}
          </button>
        </div>

        {innerTab === 'bills' && (
          <div className="list">
            {bills.length === 0 ? (
              <div className="card empty-state">{t('noData')}</div>
            ) : (
              bills.map((bill) => (
                <div key={bill.id} className="list-item" onClick={() => onOpenReceipt(bill)}>
                  <div>
                    <div className="item-title">{bill.billNumber}</div>
                    <div className="item-sub">{new Date(bill.date).toLocaleDateString()} • {bill.items.length} items</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 800 }}>{formatMoney(bill.total, db.settings.currency)}</div>
                    {bill.pendingAmount > 0 ? (
                      <span className="badge badge-danger">Udhar: {Math.round(bill.pendingAmount).toLocaleString()}</span>
                    ) : (
                      <span className="badge badge-ok">Paid</span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {innerTab === 'payments' && (
          <div className="list">
            {payments.length === 0 ? (
              <div className="card empty-state">{t('noData')}</div>
            ) : (
              payments.map((p) => (
                <div key={p.id} className="list-item" style={{ cursor: 'default' }}>
                  <div>
                    <div className="item-title text-ok">+ {formatMoney(p.amount, db.settings.currency)}</div>
                    <div className="item-sub">
                      {new Date(p.date).toLocaleDateString()} • {p.method.toUpperCase()}
                      {p.billNumber ? ` • ${p.billNumber}` : ''}
                    </div>
                  </div>
                  {p.note && <div className="muted" style={{ fontSize: 11 }}>{p.note}</div>}
                </div>
              ))
            )}
          </div>
        )}

        {innerTab === 'stock' && (
          <div className="list">
            {stockAgg.size === 0 ? (
              <div className="card empty-state">{t('noData')}</div>
            ) : (
              Array.from(stockAgg.values()).map((row, idx) => (
                <div key={idx} className="list-item" style={{ cursor: 'default' }}>
                  <div>
                    <div className="item-title">{row.name}</div>
                    <div className="item-sub">{row.qty} {row.unit}</div>
                  </div>
                  <div className="text-gold" style={{ fontWeight: 800 }}>
                    {formatMoney(row.total, db.settings.currency)}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {payModal && (
          <div className="modal-backdrop">
            <div className="modal">
              <div className="modal-header">
                <span className="modal-title">{t('collectPayment')} — {activeBranch.shopName}</span>
                <button className="icon-btn" onClick={() => setPayModal(false)}><RotateCcw size={14} /></button>
              </div>
              <form onSubmit={handleSavePayment}>
                <div className="field">
                  <label>Amount ({db.settings.currency}) — Pending: {formatMoney(summary.pendingBalance, db.settings.currency)}</label>
                  <input type="number" min="1" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
                </div>
                <div className="field">
                  <label>Method</label>
                  <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}>
                    <option value="cash">Cash</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="easypaisa">EasyPaisa</option>
                    <option value="jazzcash">JazzCash</option>
                  </select>
                </div>
                <div className="field">
                  <label>Note (optional)</label>
                  <input type="text" value={payNote} onChange={(e) => setPayNote(e.target.value)} />
                </div>
                <div className="row-2">
                  <button type="button" className="btn btn-ghost" onClick={() => setPayModal(false)}>{t('cancel')}</button>
                  <button type="submit" className="btn btn-ok">{t('save')}</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {editingBranch && (
          <BranchModal
            branch={editingBranch}
            t={t}
            onChange={setEditingBranch}
            onIconPick={handleIconPick}
            onSave={handleSaveBranch}
            onClose={() => setEditingBranch(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="flex-between">
        <h2 style={{ fontSize: 17, fontWeight: 800 }}>{t('branches')}</h2>
        <button
          className="btn btn-primary btn-sm"
          onClick={() => setEditingBranch({ folderName: '', shopName: '', address: '', phone: '' })}
        >
          <Plus size={15} /> {t('addBranch')}
        </button>
      </div>

      <div className="search-box">
        <Search size={16} />
        <input
          type="text"
          placeholder={t('searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="chip-row">
        <button className={`chip ${filter === 'all' ? 'active' : ''}`} onClick={() => setFilter('all')}>{t('all')} ({db.branches.length})</button>
        <button className={`chip ${filter === 'udhar' ? 'active' : ''}`} onClick={() => setFilter('udhar')}>{t('hasUdhar')}</button>
        <button className={`chip ${filter === 'clear' ? 'active' : ''}`} onClick={() => setFilter('clear')}>{t('clear')}</button>
      </div>

      <div className="list">
        {enriched.length === 0 ? (
          <div className="card empty-state">
            {t('noData')}
            <div className="mt-8">
              <button
                className="btn btn-cyan btn-sm"
                onClick={() => setEditingBranch({ folderName: '', shopName: '', address: '', phone: '' })}
              >
                <Plus size={14} /> {t('addBranch')}
              </button>
            </div>
          </div>
        ) : (
          enriched.map(({ branch, summary }) => (
            <div key={branch.id} className="list-item" onClick={() => setSelectedId(branch.id)}>
              <div className="list-left">
                {branch.iconDataUrl ? (
                  <img src={branch.iconDataUrl} alt="" className="avatar" />
                ) : (
                  <div className="avatar">{branch.shopName.slice(0, 2).toUpperCase()}</div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div className="item-title">{branch.shopName}</div>
                  <div className="item-sub">{branch.folderName} • {summary.billCount} bills</div>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 800, color: summary.pendingBalance > 0 ? 'var(--danger)' : 'var(--ok)' }}>
                  {formatMoney(summary.pendingBalance, db.settings.currency)}
                </div>
                <div className="item-sub">{summary.pendingBalance > 0 ? t('pendingUdhar') : t('clear')}</div>
              </div>
            </div>
          ))
        )}
      </div>

      {editingBranch && (
        <BranchModal
          branch={editingBranch}
          t={t}
          onChange={setEditingBranch}
          onIconPick={handleIconPick}
          onSave={handleSaveBranch}
          onClose={() => setEditingBranch(null)}
        />
      )}
    </div>
  );
};

interface BranchModalProps {
  branch: Partial<Branch>;
  t: (key: string) => string;
  onChange: (next: Partial<Branch>) => void;
  onIconPick: (file?: File) => void;
  onSave: (e: React.FormEvent) => void;
  onClose: () => void;
}

const BranchModal: React.FC<BranchModalProps> = ({ branch, t, onChange, onIconPick, onSave, onClose }) => (
  <div className="modal-backdrop">
    <div className="modal">
      <div className="modal-header">
        <span className="modal-title">{branch.id ? t('edit') : t('addBranch')}</span>
        <button className="icon-btn" type="button" onClick={onClose}>✕</button>
      </div>
      <form onSubmit={onSave}>
        <div className="field">
          <label>{t('folderName')}</label>
          <input
            required
            value={branch.folderName || ''}
            onChange={(e) => onChange({ ...branch, folderName: e.target.value })}
            placeholder="e.g. Branch-01"
          />
        </div>
        <div className="field">
          <label>{t('shopName')}</label>
          <input
            required
            value={branch.shopName || ''}
            onChange={(e) => onChange({ ...branch, shopName: e.target.value })}
            placeholder="e.g. Ali Mart"
          />
        </div>
        <div className="field">
          <label>{t('phone')} (WhatsApp)</label>
          <input
            value={branch.phone || ''}
            onChange={(e) => onChange({ ...branch, phone: e.target.value })}
            placeholder="03001234567"
          />
        </div>
        <div className="field">
          <label>{t('address')}</label>
          <input
            value={branch.address || ''}
            onChange={(e) => onChange({ ...branch, address: e.target.value })}
          />
        </div>
        <div className="field">
          <label>Folder Icon / Logo (auto-compressed)</label>
          <input type="file" accept="image/*" onChange={(e) => onIconPick(e.target.files?.[0])} />
        </div>
        <div className="row-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn btn-primary">{t('save')}</button>
        </div>
      </form>
    </div>
  </div>
);
