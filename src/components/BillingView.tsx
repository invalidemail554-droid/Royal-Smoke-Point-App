import React, { useMemo, useState } from 'react';
import { Lock, Pencil, Plus, Receipt, Search, Trash2 } from 'lucide-react';
import type { AppDatabase, Bill, BillItem, PaymentMethod } from '../types';
import { formatMoney, uid } from '../lib/db';
import { useBackHandler } from '../lib/backHandler';

interface BillingViewProps {
  db: AppDatabase;
  t: (key: string) => string;
  initialBranchId?: string | null;
  initialMode?: 'create' | 'history';
  onUpdateDb: (
    updater: (prev: AppDatabase) => AppDatabase,
    audit?: { action: 'BILL_CREATE' | 'BILL_EDIT' | 'BILL_DELETE'; summary: string }
  ) => void;
  onRequestActionPin: (cb: () => void) => void;
  onOpenReceipt: (bill: Bill) => void;
  onToast: (msg: string, type?: 'ok' | 'danger') => void;
}

export const BillingView: React.FC<BillingViewProps> = ({
  db,
  t,
  initialBranchId,
  initialMode = 'create',
  onUpdateDb,
  onRequestActionPin,
  onOpenReceipt,
  onToast,
}) => {
  const [mode, setMode] = useState<'create' | 'history'>(initialMode);
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [branchId, setBranchId] = useState<string>(initialBranchId || db.branches[0]?.id || '');
  const [items, setItems] = useState<BillItem[]>([]);
  const [pickProductId, setPickProductId] = useState('');
  const [pickQty, setPickQty] = useState('1');
  const [billDiscount, setBillDiscount] = useState('0');
  const [paidAmount, setPaidAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [overrideUnlocked, setOverrideUnlocked] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'pending'>('all');

  useBackHandler(mode !== 'create', () => setMode('create'));

  const subtotal = useMemo(() => items.reduce((s, i) => s + i.lineTotal, 0), [items]);
  const discNum = Math.max(0, Number(billDiscount || 0));
  const total = Math.max(0, subtotal - discNum);
  const paidNum = paidAmount === '' ? total : Math.max(0, Math.min(total, Number(paidAmount)));
  const pendingNum = Math.max(0, total - paidNum);

  const filteredBills = useMemo(() => {
    return db.bills.filter((b) => {
      const q = search.trim().toLowerCase();
      if (q && !b.billNumber.toLowerCase().includes(q) && !b.branchName.toLowerCase().includes(q)) {
        return false;
      }
      if (statusFilter === 'paid' && b.pendingAmount > 0) return false;
      if (statusFilter === 'pending' && b.pendingAmount <= 0) return false;
      return true;
    });
  }, [db.bills, search, statusFilter]);

  const handleAddItem = () => {
    const prod = db.products.find((p) => p.id === pickProductId);
    const qty = Number(pickQty);
    if (!prod || qty <= 0) {
      onToast('Select product and valid quantity.', 'danger');
      return;
    }
    const existing = items.find((i) => i.productId === prod.id);
    if (existing) {
      const newQty = existing.quantity + qty;
      setItems(
        items.map((i) =>
          i.productId === prod.id
            ? { ...i, quantity: newQty, lineTotal: Math.max(0, newQty * i.unitPrice - i.discount) }
            : i
        )
      );
    } else {
      setItems([
        ...items,
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          quantity: qty,
          purchasePrice: prod.purchasePrice,
          defaultSalePrice: prod.salePrice,
          unitPrice: prod.salePrice,
          discount: 0,
          lineTotal: prod.salePrice * qty,
        },
      ]);
    }
    setPickQty('1');
    setPickProductId('');
  };

  const unlockPriceOverride = () => {
    onRequestActionPin(() => {
      setOverrideUnlocked(true);
      onToast('Rate / discount override unlocked for this bill.', 'ok');
    });
  };

  const updateItemField = (productId: string, field: 'quantity' | 'unitPrice' | 'discount', val: number) => {
    setItems(
      items.map((i) => {
        if (i.productId !== productId) return i;
        const next = { ...i, [field]: Math.max(0, val) };
        next.lineTotal = Math.max(0, next.quantity * next.unitPrice - next.discount);
        return next;
      })
    );
  };

  const resetForm = () => {
    setEditingBillId(null);
    setItems([]);
    setBillDiscount('0');
    setPaidAmount('');
    setNote('');
    setOverrideUnlocked(false);
  };

  const handleSaveBill = (e: React.FormEvent) => {
    e.preventDefault();
    const branch = db.branches.find((b) => b.id === branchId);
    if (!branch) {
      onToast('Please add & select a branch first.', 'danger');
      return;
    }
    if (items.length === 0) {
      onToast('Add at least one product to the bill.', 'danger');
      return;
    }

    onRequestActionPin(() => {
      const now = new Date().toISOString();
      let createdOrUpdated!: Bill;

      onUpdateDb(
        (prev) => {
          let nextProducts = [...prev.products];

          // If editing, restore previous bill stock first
          const oldBill = editingBillId ? prev.bills.find((b) => b.id === editingBillId) : null;
          if (oldBill) {
            for (const oldItem of oldBill.items) {
              nextProducts = nextProducts.map((p) =>
                p.id === oldItem.productId ? { ...p, quantity: p.quantity + oldItem.quantity } : p
              );
            }
          }

          // Deduct sold quantities atomically
          for (const item of items) {
            nextProducts = nextProducts.map((p) =>
              p.id === item.productId
                ? { ...p, quantity: Math.max(0, p.quantity - item.quantity), updatedAt: now }
                : p
            );
          }

          const billSeq = prev.settings.nextBillSeq;
          const billNumber = oldBill
            ? oldBill.billNumber
            : `${prev.settings.billPrefix}-${String(billSeq).padStart(4, '0')}`;

          createdOrUpdated = {
            id: oldBill ? oldBill.id : uid('bill'),
            billNumber,
            branchId: branch.id,
            branchName: branch.shopName,
            date: oldBill ? oldBill.date : now,
            items,
            subtotal,
            billDiscount: discNum,
            total,
            paidAmount: paidNum,
            pendingAmount: pendingNum,
            paymentMethod,
            note: note.trim(),
            createdAt: oldBill ? oldBill.createdAt : now,
            updatedAt: now,
          };

          const nextBills = oldBill
            ? prev.bills.map((b) => (b.id === oldBill.id ? createdOrUpdated : b))
            : [createdOrUpdated, ...prev.bills];

          // Sync linked bill payment entry
          const otherPayments = prev.payments.filter((p) => p.billId !== createdOrUpdated.id);
          const nextPayments =
            paidNum > 0
              ? [
                  {
                    id: uid('pay'),
                    branchId: branch.id,
                    branchName: branch.shopName,
                    billId: createdOrUpdated.id,
                    billNumber,
                    amount: paidNum,
                    method: paymentMethod,
                    date: createdOrUpdated.date,
                    note: 'Paid on bill',
                    createdAt: now,
                  },
                  ...otherPayments,
                ]
              : otherPayments;

          return {
            ...prev,
            settings: oldBill ? prev.settings : { ...prev.settings, nextBillSeq: billSeq + 1 },
            products: nextProducts,
            bills: nextBills,
            payments: nextPayments,
          };
        },
        {
          action: editingBillId ? 'BILL_EDIT' : 'BILL_CREATE',
          summary: `${editingBillId ? 'Edited' : 'Created'} bill ${createdOrUpdated?.billNumber || ''} for ${branch.shopName} (${formatMoney(total, db.settings.currency)})`,
        }
      );

      resetForm();
      onToast(editingBillId ? 'Bill updated!' : 'Bill saved & stock deducted!', 'ok');
      onOpenReceipt(createdOrUpdated);
    });
  };

  const handleEditBill = (bill: Bill) => {
    setEditingBillId(bill.id);
    setBranchId(bill.branchId);
    setItems(bill.items.map((i) => ({ ...i })));
    setBillDiscount(String(bill.billDiscount));
    setPaidAmount(String(bill.paidAmount));
    setPaymentMethod(bill.paymentMethod);
    setNote(bill.note || '');
    setOverrideUnlocked(false);
    setMode('create');
  };

  const handleDeleteBill = (bill: Bill) => {
    onRequestActionPin(() => {
      onUpdateDb(
        (prev) => {
          let nextProducts = [...prev.products];
          for (const item of bill.items) {
            nextProducts = nextProducts.map((p) =>
              p.id === item.productId ? { ...p, quantity: p.quantity + item.quantity } : p
            );
          }
          return {
            ...prev,
            products: nextProducts,
            bills: prev.bills.filter((b) => b.id !== bill.id),
            payments: prev.payments.filter((p) => p.billId !== bill.id),
          };
        },
        { action: 'BILL_DELETE', summary: `Deleted bill ${bill.billNumber} (${bill.branchName}) and restored stock` }
      );
      onToast(`Deleted ${bill.billNumber} & restored stock.`, 'ok');
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="seg-tabs">
        <button className={`seg-tab ${mode === 'create' ? 'active' : ''}`} onClick={() => setMode('create')}>
          {editingBillId ? t('edit') : t('createBill')}
        </button>
        <button className={`seg-tab ${mode === 'history' ? 'active' : ''}`} onClick={() => setMode('history')}>
          {t('billsHistory')} ({db.bills.length})
        </button>
      </div>

      {mode === 'create' ? (
        <form onSubmit={handleSaveBill} className="card">
          <div className="section-title">
            <span className="flex gap-6" style={{ alignItems: 'center' }}>
              <Receipt size={16} className="text-gold" /> {editingBillId ? 'Edit Bill' : t('createBill')}
            </span>
            {editingBillId && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>
                {t('cancel')}
              </button>
            )}
          </div>

          <div className="field">
            <label>{t('selectBranch')}</label>
            <select required value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">-- Select Branch --</option>
              {db.branches.map((b) => (
                <option key={b.id} value={b.id}>{b.shopName} ({b.folderName})</option>
              ))}
            </select>
          </div>

          <div className="card-sm mb-8">
            <div className="row-2">
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{t('productName')}</label>
                <select value={pickProductId} onChange={(e) => setPickProductId(e.target.value)}>
                  <option value="">-- Pick Item --</option>
                  {db.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.quantity} {p.unit} • {p.salePrice})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{t('quantity')}</label>
                <div className="flex gap-6">
                  <input type="number" min="1" value={pickQty} onChange={(e) => setPickQty(e.target.value)} />
                  <button type="button" className="btn btn-cyan" onClick={handleAddItem} style={{ flexShrink: 0 }}>
                    <Plus size={16} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {items.length > 0 && (
            <div className="list mb-8">
              <div className="flex-between">
                <span className="muted" style={{ fontSize: 12, fontWeight: 700 }}>Cart ({items.length})</span>
                {!overrideUnlocked ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={unlockPriceOverride}>
                    <Lock size={12} /> Unlock Rate / Discount
                  </button>
                ) : (
                  <span className="badge badge-ok">Rate Override Active</span>
                )}
              </div>

              {items.map((item) => (
                <div key={item.productId} className="card-sm">
                  <div className="flex-between mb-8">
                    <strong>{item.productName}</strong>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => setItems(items.filter((i) => i.productId !== item.productId))}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="row-2">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Qty ({item.unit})</label>
                      <input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={(e) => updateItemField(item.productId, 'quantity', Number(e.target.value))}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Rate {overrideUnlocked ? '(Editable)' : '(Locked)'}</label>
                      <input
                        type="number"
                        min="0"
                        disabled={!overrideUnlocked}
                        value={item.unitPrice}
                        onChange={(e) => updateItemField(item.productId, 'unitPrice', Number(e.target.value))}
                      />
                    </div>
                  </div>
                  <div className="flex-between mt-8" style={{ fontSize: 12 }}>
                    <span className="muted">Default: {item.defaultSalePrice}</span>
                    <strong className="text-gold">{formatMoney(item.lineTotal, db.settings.currency)}</strong>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="card-sm mb-8">
            <div className="row-2">
              <div className="field">
                <label>{t('discount')} {overrideUnlocked ? '' : '(Unlock PIN)'}</label>
                <input
                  type="number"
                  min="0"
                  disabled={!overrideUnlocked}
                  value={billDiscount}
                  onChange={(e) => setBillDiscount(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Method</label>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank</option>
                  <option value="easypaisa">EasyPaisa</option>
                  <option value="jazzcash">JazzCash</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label>{t('paidNow')} (leave blank = full paid)</label>
              <input
                type="number"
                min="0"
                max={total}
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={String(total)}
              />
            </div>

            <div className="field" style={{ marginBottom: 6 }}>
              <label>Note (optional)</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 8 }}>
              <div className="flex-between"><span className="muted">{t('subtotal')}</span><span>{formatMoney(subtotal, db.settings.currency)}</span></div>
              <div className="flex-between"><span className="muted">{t('total')}</span><strong className="text-gold" style={{ fontSize: 17 }}>{formatMoney(total, db.settings.currency)}</strong></div>
              <div className="flex-between"><span className="muted">{t('remainingUdhar')}</span><strong className={pendingNum > 0 ? 'text-danger' : 'text-ok'}>{formatMoney(pendingNum, db.settings.currency)}</strong></div>
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-full">
            <Receipt size={16} /> {t('saveBill')} (5-digit PIN)
          </button>
        </form>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="search-box">
            <Search size={16} />
            <input placeholder={t('searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="chip-row">
            <button className={`chip ${statusFilter === 'all' ? 'active' : ''}`} onClick={() => setStatusFilter('all')}>{t('all')}</button>
            <button className={`chip ${statusFilter === 'pending' ? 'active' : ''}`} onClick={() => setStatusFilter('pending')}>Pending Udhar</button>
            <button className={`chip ${statusFilter === 'paid' ? 'active' : ''}`} onClick={() => setStatusFilter('paid')}>Paid</button>
          </div>
          <div className="list">
            {filteredBills.length === 0 ? (
              <div className="card empty-state">{t('noData')}</div>
            ) : (
              filteredBills.map((bill) => (
                <div key={bill.id} className="card-sm">
                  <div className="flex-between" style={{ cursor: 'pointer' }} onClick={() => onOpenReceipt(bill)}>
                    <div>
                      <div className="item-title">{bill.billNumber} • {bill.branchName}</div>
                      <div className="item-sub">{new Date(bill.date).toLocaleString()}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <strong className="text-gold">{formatMoney(bill.total, db.settings.currency)}</strong>
                      <div>
                        {bill.pendingAmount > 0 ? (
                          <span className="badge badge-danger">Udhar {Math.round(bill.pendingAmount)}</span>
                        ) : (
                          <span className="badge badge-ok">Paid</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-8 mt-8">
                    <button className="btn btn-cyan btn-sm" onClick={() => onOpenReceipt(bill)}>PNG Receipt</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => handleEditBill(bill)}>
                      <Pencil size={12} /> {t('edit')}
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={() => handleDeleteBill(bill)}>
                      <Trash2 size={12} /> {t('delete')}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
