import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Wallet } from 'lucide-react';
import type { AppDatabase, ExpenseCategory } from '../types';
import { formatMoney, isSameDay, isSameMonth, uid } from '../lib/db';
import { getYearMonth } from '../lib/license';

interface ExpensesViewProps {
  db: AppDatabase;
  t: (key: string) => string;
  onUpdateDb: (
    updater: (prev: AppDatabase) => AppDatabase,
    audit?: { action: 'EXPENSE_CHANGE'; summary: string }
  ) => void;
  onToast: (msg: string, type?: 'ok' | 'danger') => void;
}

const EXP_CATS: ExpenseCategory[] = ['rent', 'electricity', 'fuel', 'tea', 'staff', 'misc'];

export const ExpensesView: React.FC<ExpensesViewProps> = ({ db, t, onUpdateDb, onToast }) => {
  const [category, setCategory] = useState<ExpenseCategory>('tea');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [filterMonth, setFilterMonth] = useState(getYearMonth(new Date()));

  const monthExpenses = useMemo(
    () => db.expenses.filter((e) => isSameMonth(e.date, filterMonth)),
    [db.expenses, filterMonth]
  );

  const monthStockIns = useMemo(
    () => db.stockIns.filter((s) => isSameMonth(s.date, filterMonth) && s.paidAmount > 0),
    [db.stockIns, filterMonth]
  );

  const todayManualTotal = db.expenses
    .filter((e) => isSameDay(e.date, new Date().toISOString()))
    .reduce((s, e) => s + e.amount, 0);
  const todayStockInPaid = db.stockIns
    .filter((s) => isSameDay(s.date, new Date().toISOString()))
    .reduce((s, x) => s + x.paidAmount, 0);
  const todayTotal = todayManualTotal + todayStockInPaid;

  const monthManualTotal = monthExpenses.reduce((s, e) => s + e.amount, 0);
  const monthStockInPaid = monthStockIns.reduce((s, x) => s + x.paidAmount, 0);
  const monthStockInDue = db.stockIns
    .filter((s) => isSameMonth(s.date, filterMonth))
    .reduce((sum, s) => sum + Math.max(0, s.totalCost - s.paidAmount), 0);
  const totalUnpaidSuppliers = db.stockIns.reduce(
    (sum, s) => sum + Math.max(0, s.totalCost - s.paidAmount),
    0
  );
  const monthTotal = monthManualTotal + monthStockInPaid;

  const combinedRows = useMemo(() => {
    const manualRows = monthExpenses.map((e) => ({
      id: e.id,
      kind: 'manual' as const,
      title: e.title,
      subtitle: `${e.category.toUpperCase()} • ${new Date(e.date).toLocaleDateString()}`,
      amount: e.amount,
      due: 0,
      date: e.date,
    }));
    const stockRows = db.stockIns
      .filter((s) => isSameMonth(s.date, filterMonth))
      .map((s) => {
        const due = Math.max(0, s.totalCost - s.paidAmount);
        return {
          id: s.id,
          kind: 'stockin' as const,
          title: `Stock In: ${s.items[0]?.productName || 'Purchase'} (+${s.items[0]?.quantity || 0})`,
          subtitle: `AUTO • ${s.supplierName} • ${new Date(s.date).toLocaleDateString()}${due > 0 ? ` • Paid: ${formatMoney(s.paidAmount, db.settings.currency)}` : ''}`,
          amount: s.paidAmount,
          due,
          date: s.date,
        };
      });
    return [...manualRows, ...stockRows].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );
  }, [monthExpenses, db.stockIns, filterMonth, db.settings.currency]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      onToast('Enter a valid expense amount.', 'danger');
      return;
    }
    const label = title.trim() || category.toUpperCase();
    const nowIso = new Date(`${date}T12:00:00`).toISOString();
    onUpdateDb(
      (prev) => ({
        ...prev,
        expenses: [
          {
            id: uid('exp'),
            category,
            title: label,
            amount: amt,
            date: nowIso,
            createdAt: new Date().toISOString(),
          },
          ...prev.expenses,
        ],
      }),
      { action: 'EXPENSE_CHANGE', summary: `Expense: ${label} (${formatMoney(amt, db.settings.currency)})` }
    );
    setTitle('');
    setAmount('');
    onToast('Expense added!', 'ok');
  };

  const handleDelete = (id: string, label: string) => {
    onUpdateDb(
      (prev) => ({ ...prev, expenses: prev.expenses.filter((e) => e.id !== id) }),
      { action: 'EXPENSE_CHANGE', summary: `Deleted expense: ${label}` }
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="kpi-grid">
        <div className="kpi-card danger">
          <div className="kpi-label">{t('todayExpenses')} (incl. Stock In)</div>
          <div className="kpi-value">{formatMoney(todayTotal, db.settings.currency)}</div>
        </div>
        <div className="kpi-card gold">
          <div className="kpi-label">{filterMonth} Total Outflow</div>
          <div className="kpi-value">{formatMoney(monthTotal, db.settings.currency)}</div>
        </div>
        <div className="kpi-card cyan">
          <div className="kpi-label">Stock In Paid ({filterMonth})</div>
          <div className="kpi-value">{formatMoney(monthStockInPaid, db.settings.currency)}</div>
        </div>
        <div className="kpi-card ok">
          <div className="kpi-label">Daily / Operating ({filterMonth})</div>
          <div className="kpi-value">{formatMoney(monthManualTotal, db.settings.currency)}</div>
        </div>
      </div>

      {totalUnpaidSuppliers > 0 && (
        <div className="banner danger">
          <div>
            <div className="banner-title">Supplier Payments Pending</div>
            <div>
              Total unpaid to suppliers: <strong>{formatMoney(totalUnpaidSuppliers, db.settings.currency)}</strong>
              {monthStockInDue > 0 ? ` (${filterMonth}: ${formatMoney(monthStockInDue, db.settings.currency)})` : ''}. Pay from Stock → Stock In.
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleAdd} className="card">
        <div className="section-title">
          <span className="flex gap-6" style={{ alignItems: 'center' }}>
            <Wallet size={16} className="text-gold" /> {t('addExpense')}
          </span>
        </div>
        <div className="row-2">
          <div className="field">
            <label>Category</label>
            <select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
              {EXP_CATS.map((c) => (
                <option key={c} value={c}>{c.toUpperCase()}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Date</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <div className="row-2">
          <div className="field">
            <label>Title / Note</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Shop chai" />
          </div>
          <div className="field">
            <label>Amount ({db.settings.currency})</label>
            <input type="number" min="1" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
        </div>
        <button type="submit" className="btn btn-primary btn-full">
          <Plus size={16} /> {t('addExpense')}
        </button>
      </form>

      <div className="card">
        <div className="flex-between mb-8">
          <span style={{ fontWeight: 800 }}>{t('expenses')}</span>
          <input
            type="month"
            value={filterMonth}
            onChange={(e) => setFilterMonth(e.target.value)}
            style={{ width: 'auto', padding: '6px 10px', fontSize: 12 }}
          />
        </div>
        {combinedRows.length === 0 ? (
          <div className="empty-state">{t('noData')}</div>
        ) : (
          <div className="list">
            {combinedRows.map((row) => (
              <div key={row.id} className="list-item" style={{ cursor: 'default' }}>
                <div>
                  <div className="flex gap-6 wrap" style={{ alignItems: 'center' }}>
                    <span className="item-title">{row.title}</span>
                    {row.kind === 'stockin' && (
                      <span className="badge badge-cyan">STOCK IN</span>
                    )}
                  </div>
                  <div className="item-sub">{row.subtitle}</div>
                </div>
                <div className="flex gap-8" style={{ alignItems: 'center' }}>
                  <div style={{ textAlign: 'right' }}>
                    <strong className="text-danger">{formatMoney(row.amount, db.settings.currency)}</strong>
                    {row.due > 0 && (
                      <div>
                        <span className="badge badge-danger">Payable: {Math.round(row.due).toLocaleString()}</span>
                      </div>
                    )}
                  </div>
                  {row.kind === 'manual' && (
                    <button className="btn btn-danger btn-sm" onClick={() => handleDelete(row.id, row.title)}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
