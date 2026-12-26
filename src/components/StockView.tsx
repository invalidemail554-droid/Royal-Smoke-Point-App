import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, PackagePlus, Plus, RotateCcw, Search, Trash2, Pencil, Wallet } from 'lucide-react';
import type { AppDatabase, Product, StockInRecord, UnitType } from '../types';
import { formatMoney, uid } from '../lib/db';
import { useBackHandler } from '../lib/backHandler';

interface StockViewProps {
  db: AppDatabase;
  t: (key: string) => string;
  initialSubTab?: 'products' | 'categories' | 'stockin' | 'returns';
  onUpdateDb: (
    updater: (prev: AppDatabase) => AppDatabase,
    audit?: { action: 'PRODUCT_CHANGE' | 'PRICE_CHANGE' | 'STOCK_ADJUST' | 'STOCK_IN' | 'RETURN_DAMAGE'; summary: string }
  ) => void;
  onRequestActionPin: (cb: () => void) => void;
  onToast: (msg: string, type?: 'ok' | 'danger') => void;
}

export const StockView: React.FC<StockViewProps> = ({
  db,
  t,
  initialSubTab = 'products',
  onUpdateDb,
  onRequestActionPin,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<'products' | 'categories' | 'stockin' | 'returns'>(initialSubTab);
  const [catFilter, setCatFilter] = useState<string>('all');
  const [lowOnly, setLowOnly] = useState(false);
  const [search, setSearch] = useState('');

  const [editingProduct, setEditingProduct] = useState<Partial<Product> | null>(null);
  const [newCatName, setNewCatName] = useState('');

  // Stock In form
  const [supplier, setSupplier] = useState('');
  const [inMode, setInMode] = useState<'existing' | 'new'>(() => (db.products.length === 0 ? 'new' : 'existing'));
  const [inProductId, setInProductId] = useState('');
  const [inNewName, setInNewName] = useState('');
  const [inNewCatId, setInNewCatId] = useState(db.categories[0]?.id || 'cat_acc');
  const [inNewUnit, setInNewUnit] = useState<UnitType>('piece');
  const [inNewSalePrice, setInNewSalePrice] = useState('');
  const [inQty, setInQty] = useState('');
  const [inCost, setInCost] = useState('');
  const [inPaid, setInPaid] = useState('');
  const [payingStockIn, setPayingStockIn] = useState<StockInRecord | null>(null);
  const [editingStockIn, setEditingStockIn] = useState<StockInRecord | null>(null);
  const [editSinSupplier, setEditSinSupplier] = useState('');
  const [editSinQty, setEditSinQty] = useState('');
  const [editSinCost, setEditSinCost] = useState('');
  const [editSinPaid, setEditSinPaid] = useState('');
  const [supPayAmount, setSupPayAmount] = useState('');
  const [supPayNote, setSupPayNote] = useState('');

  // Return / Damaged form
  const [adjType, setAdjType] = useState<'return' | 'damaged'>('damaged');
  const [adjProductId, setAdjProductId] = useState('');
  const [adjBranchId, setAdjBranchId] = useState('');
  const [adjQty, setAdjQty] = useState('');
  const [adjCredit, setAdjCredit] = useState('');
  const [adjReason, setAdjReason] = useState('');

  // Hardware back button: return to products list -> close edit modal
  useBackHandler(subTab !== 'products', () => setSubTab('products'));
  useBackHandler(Boolean(editingProduct), () => setEditingProduct(null));
  useBackHandler(Boolean(payingStockIn), () => setPayingStockIn(null));
  useBackHandler(Boolean(editingStockIn), () => setEditingStockIn(null));

  // Live Stock In calculations
  const previewUnitCost =
    inMode === 'existing'
      ? Number(inCost || db.products.find((p) => p.id === inProductId)?.purchasePrice || 0)
      : Number(inCost || 0);
  const previewQty = Math.max(0, Number(inQty || 0));
  const previewTotalBill = previewQty * previewUnitCost;
  const previewPaid = inPaid === '' ? previewTotalBill : Math.max(0, Number(inPaid));
  const previewRemaining = Math.max(0, previewTotalBill - previewPaid);

  const unpaidStockIns = useMemo(
    () =>
      db.stockIns
        .map((s) => ({ record: s, due: Math.max(0, s.totalCost - s.paidAmount) }))
        .filter((x) => x.due > 0),
    [db.stockIns]
  );
  const totalSupplierPayable = useMemo(
    () => unpaidStockIns.reduce((sum, x) => sum + x.due, 0),
    [unpaidStockIns]
  );

  const handlePaySupplier = (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingStockIn) return;
    const due = Math.max(0, payingStockIn.totalCost - payingStockIn.paidAmount);
    const amt = Number(supPayAmount);
    if (!amt || amt <= 0) {
      onToast('Enter a valid payment amount.', 'danger');
      return;
    }
    const applied = Math.min(amt, due);
    const now = new Date().toISOString();
    onUpdateDb(
      (prev) => ({
        ...prev,
        stockIns: prev.stockIns.map((s) =>
          s.id === payingStockIn.id
            ? {
                ...s,
                paidAmount: s.paidAmount + applied,
                supplierPayments: [
                  ...(s.supplierPayments || []),
                  { id: uid('spay'), amount: applied, date: now, note: supPayNote.trim() || undefined },
                ],
              }
            : s
        ),
      }),
      {
        action: 'STOCK_IN',
        summary: `Paid ${formatMoney(applied, db.settings.currency)} to supplier ${payingStockIn.supplierName} (${payingStockIn.items[0]?.productName || 'Stock'})`,
      }
    );
    setPayingStockIn(null);
    setSupPayAmount('');
    setSupPayNote('');
    onToast('Supplier payment recorded!', 'ok');
  };

  const openEditStockIn = (record: StockInRecord) => {
    setEditingStockIn(record);
    setEditSinSupplier(record.supplierName);
    setEditSinQty(String(record.items[0]?.quantity ?? 0));
    setEditSinCost(String(record.items[0]?.unitCost ?? 0));
    setEditSinPaid(String(record.paidAmount));
  };

  const handleSaveEditStockIn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStockIn) return;
    const item = editingStockIn.items[0];
    if (!item) return;
    const newQty = Number(editSinQty);
    const newCost = Number(editSinCost);
    if (newQty <= 0 || newCost < 0) {
      onToast('Enter valid quantity and cost.', 'danger');
      return;
    }
    const newTotal = newQty * newCost;
    const newPaid = editSinPaid === '' ? newTotal : Math.max(0, Math.min(newTotal, Number(editSinPaid)));
    const qtyDelta = newQty - item.quantity;

    onRequestActionPin(() => {
      const now = new Date().toISOString();
      onUpdateDb(
        (prev) => ({
          ...prev,
          products: prev.products.map((p) =>
            p.id === item.productId
              ? { ...p, quantity: Math.max(0, p.quantity + qtyDelta), purchasePrice: newCost, updatedAt: now }
              : p
          ),
          stockIns: prev.stockIns.map((s) =>
            s.id === editingStockIn.id
              ? {
                  ...s,
                  supplierName: editSinSupplier.trim() || 'Distributor',
                  totalCost: newTotal,
                  paidAmount: newPaid,
                  items: [{ ...item, quantity: newQty, unitCost: newCost, lineTotal: newTotal }],
                }
              : s
          ),
        }),
        {
          action: 'STOCK_IN',
          summary: `Edited Stock In: ${item.productName} (${item.quantity} → ${newQty}, total ${formatMoney(newTotal, db.settings.currency)})`,
        }
      );
      setEditingStockIn(null);
      onToast('Stock In updated!', 'ok');
    });
  };

  const handleDeleteStockIn = (record: StockInRecord) => {
    const item = record.items[0];
    onRequestActionPin(() => {
      onUpdateDb(
        (prev) => ({
          ...prev,
          products: item
            ? prev.products.map((p) =>
                p.id === item.productId
                  ? { ...p, quantity: Math.max(0, p.quantity - item.quantity) }
                  : p
              )
            : prev.products,
          stockIns: prev.stockIns.filter((s) => s.id !== record.id),
        }),
        {
          action: 'STOCK_IN',
          summary: `Deleted Stock In: ${item?.productName || 'Stock'} (-${item?.quantity || 0}) from ${record.supplierName}`,
        }
      );
      onToast('Stock In deleted & stock rolled back!', 'ok');
    });
  };

  const filteredProducts = useMemo(() => {
    return db.products.filter((p) => {
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (lowOnly && p.quantity > p.lowStockThreshold) return false;
      const q = search.trim().toLowerCase();
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [db.products, catFilter, lowOnly, search]);

  const catName = (id: string) => db.categories.find((c) => c.id === id)?.name || 'Other';

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct?.name?.trim()) {
      onToast('Product name required.', 'danger');
      return;
    }

    const doSave = () => {
      const now = new Date().toISOString();
      if (editingProduct.id) {
        const old = db.products.find((p) => p.id === editingProduct.id);
        const updated: Product = {
          id: editingProduct.id,
          categoryId: editingProduct.categoryId || db.categories[0]?.id || 'cat_acc',
          name: editingProduct.name!.trim(),
          unit: (editingProduct.unit || 'piece') as UnitType,
          quantity: Number(editingProduct.quantity || 0),
          purchasePrice: Number(editingProduct.purchasePrice || 0),
          salePrice: Number(editingProduct.salePrice || 0),
          lowStockThreshold: Number(editingProduct.lowStockThreshold || 5),
          createdAt: old?.createdAt || now,
          updatedAt: now,
        };
        const priceChanged = old && (old.purchasePrice !== updated.purchasePrice || old.salePrice !== updated.salePrice);
        onUpdateDb(
          (prev) => ({
            ...prev,
            products: prev.products.map((p) => (p.id === updated.id ? updated : p)),
          }),
          {
            action: priceChanged ? 'PRICE_CHANGE' : 'STOCK_ADJUST',
            summary: priceChanged
              ? `Price changed for ${updated.name}: ${old.salePrice} → ${updated.salePrice}`
              : `Updated ${updated.name} (qty: ${updated.quantity})`,
          }
        );
        onToast('Product updated!', 'ok');
      } else {
        const created: Product = {
          id: uid('prd'),
          categoryId: editingProduct.categoryId || db.categories[0]?.id || 'cat_acc',
          name: editingProduct.name!.trim(),
          unit: (editingProduct.unit || 'piece') as UnitType,
          quantity: Number(editingProduct.quantity || 0),
          purchasePrice: Number(editingProduct.purchasePrice || 0),
          salePrice: Number(editingProduct.salePrice || 0),
          lowStockThreshold: Number(editingProduct.lowStockThreshold || 5),
          createdAt: now,
          updatedAt: now,
        };
        onUpdateDb(
          (prev) => ({ ...prev, products: [created, ...prev.products] }),
          { action: 'PRODUCT_CHANGE', summary: `Added product: ${created.name}` }
        );
        onToast('Product added!', 'ok');
      }
      setEditingProduct(null);
    };

    if (editingProduct.id) {
      // Require 5-digit Action PIN when editing existing product prices / stock
      onRequestActionPin(doSave);
    } else {
      doSave();
    }
  };

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCatName.trim();
    if (!name) return;
    onUpdateDb(
      (prev) => ({
        ...prev,
        categories: [...prev.categories, { id: uid('cat'), name, createdAt: new Date().toISOString() }],
      }),
      { action: 'PRODUCT_CHANGE', summary: `Added category: ${name}` }
    );
    setNewCatName('');
    onToast('Category added!', 'ok');
  };

  const handleDeleteCategory = (id: string, name: string) => {
    onUpdateDb(
      (prev) => ({
        ...prev,
        categories: prev.categories.filter((c) => c.id !== id),
      }),
      { action: 'PRODUCT_CHANGE', summary: `Deleted category: ${name}` }
    );
  };

  const handleStockIn = (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(inQty);
    if (qty <= 0) {
      onToast('Enter a valid quantity.', 'danger');
      return;
    }
    const now = new Date().toISOString();

    if (inMode === 'new') {
      const cleanName = inNewName.trim();
      const cost = Number(inCost || 0);
      const salePrice = inNewSalePrice === '' ? cost : Number(inNewSalePrice);
      if (!cleanName) {
        onToast('Enter a product name.', 'danger');
        return;
      }
      const totalCost = qty * cost;
      const paid = inPaid === '' ? totalCost : Number(inPaid);

      // If a product with the exact same name already exists, top it up instead of duplicating
      const existing = db.products.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
      const targetId = existing ? existing.id : uid('prd');
      const targetUnit = existing ? existing.unit : inNewUnit;

      onUpdateDb(
        (prev) => ({
          ...prev,
          products: existing
            ? prev.products.map((p) =>
                p.id === existing.id
                  ? {
                      ...p,
                      quantity: p.quantity + qty,
                      purchasePrice: cost,
                      salePrice: inNewSalePrice === '' ? p.salePrice : salePrice,
                      updatedAt: now,
                    }
                  : p
              )
            : [
                {
                  id: targetId,
                  categoryId: inNewCatId || prev.categories[0]?.id || 'cat_acc',
                  name: cleanName,
                  unit: inNewUnit,
                  quantity: qty,
                  purchasePrice: cost,
                  salePrice,
                  lowStockThreshold: 5,
                  createdAt: now,
                  updatedAt: now,
                },
                ...prev.products,
              ],
          stockIns: [
            {
              id: uid('sin'),
              supplierName: supplier.trim() || 'Distributor',
              date: now,
              items: [{ productId: targetId, productName: cleanName, unit: targetUnit, quantity: qty, unitCost: cost, lineTotal: totalCost }],
              totalCost,
              paidAmount: paid,
              createdAt: now,
            },
            ...prev.stockIns,
          ],
        }),
        {
          action: 'STOCK_IN',
          summary: `Stock In (${existing ? 'updated' : 'new'}): +${qty} ${cleanName} from ${supplier.trim() || 'Distributor'} (${formatMoney(totalCost, db.settings.currency)})`,
        }
      );
      setInNewName('');
      setInNewSalePrice('');
      setInQty('');
      setInCost('');
      setInPaid('');
      setSupplier('');
      onToast(existing ? 'Stock topped up!' : 'New product created & stocked in!', 'ok');
      return;
    }

    const prod = db.products.find((p) => p.id === inProductId);
    const cost = Number(inCost || prod?.purchasePrice || 0);
    if (!prod) {
      onToast('Select a product or switch to Type New.', 'danger');
      return;
    }
    const totalCost = qty * cost;
    const paid = inPaid === '' ? totalCost : Number(inPaid);

    onUpdateDb(
      (prev) => ({
        ...prev,
        products: prev.products.map((p) =>
          p.id === prod.id
            ? { ...p, quantity: p.quantity + qty, purchasePrice: cost, updatedAt: now }
            : p
        ),
        stockIns: [
          {
            id: uid('sin'),
            supplierName: supplier.trim() || 'Distributor',
            date: now,
            items: [{ productId: prod.id, productName: prod.name, unit: prod.unit, quantity: qty, unitCost: cost, lineTotal: totalCost }],
            totalCost,
            paidAmount: paid,
            createdAt: now,
          },
          ...prev.stockIns,
        ],
      }),
      {
        action: 'STOCK_IN',
        summary: `Stock In: +${qty} ${prod.name} from ${supplier.trim() || 'Distributor'} (${formatMoney(totalCost, db.settings.currency)})`,
      }
    );
    setInQty('');
    setInCost('');
    setInPaid('');
    setSupplier('');
    onToast('Showroom stock updated!', 'ok');
  };

  const handleAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    const prod = db.products.find((p) => p.id === adjProductId);
    const qty = Number(adjQty);
    if (!prod || qty <= 0) {
      onToast('Select product and valid quantity.', 'danger');
      return;
    }
    const br = db.branches.find((b) => b.id === adjBranchId);
    const credit = adjType === 'return' ? Number(adjCredit || prod.salePrice * qty) : 0;
    const loss = adjType === 'damaged' ? prod.purchasePrice * qty : 0;

    onRequestActionPin(() => {
      const now = new Date().toISOString();
      onUpdateDb(
        (prev) => ({
          ...prev,
          products: prev.products.map((p) =>
            p.id === prod.id
              ? {
                  ...p,
                  quantity: adjType === 'return' ? p.quantity + qty : Math.max(0, p.quantity - qty),
                  updatedAt: now,
                }
              : p
          ),
          adjustments: [
            {
              id: uid('adj'),
              type: adjType,
              productId: prod.id,
              productName: prod.name,
              branchId: adjType === 'return' ? br?.id : undefined,
              branchName: adjType === 'return' ? br?.shopName : undefined,
              quantity: qty,
              creditAmount: credit,
              lossAmount: loss,
              reason: adjReason.trim() || (adjType === 'return' ? 'Branch return' : 'Damaged stock'),
              date: now,
              createdAt: now,
            },
            ...prev.adjustments,
          ],
        }),
        {
          action: 'RETURN_DAMAGE',
          summary: `${adjType.toUpperCase()}: ${qty} ${prod.name}${br ? ` (${br.shopName})` : ''}`,
        }
      );
      setAdjQty('');
      setAdjCredit('');
      setAdjReason('');
      onToast(adjType === 'return' ? 'Return added back to stock!' : 'Damaged stock recorded!', 'ok');
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="seg-tabs">
        <button className={`seg-tab ${subTab === 'products' ? 'active' : ''}`} onClick={() => setSubTab('products')}>{t('products')}</button>
        <button className={`seg-tab ${subTab === 'categories' ? 'active' : ''}`} onClick={() => setSubTab('categories')}>{t('categories')}</button>
        <button className={`seg-tab ${subTab === 'stockin' ? 'active' : ''}`} onClick={() => setSubTab('stockin')}>{t('stockIn')}</button>
        <button className={`seg-tab ${subTab === 'returns' ? 'active' : ''}`} onClick={() => setSubTab('returns')}>{t('returnDamage')}</button>
      </div>

      {subTab === 'products' && (
        <>
          <div className="flex-between">
            <h2 style={{ fontSize: 16, fontWeight: 800 }}>{t('products')} ({filteredProducts.length})</h2>
            <button
              className="btn btn-primary btn-sm"
              onClick={() =>
                setEditingProduct({
                  categoryId: db.categories[0]?.id,
                  name: '',
                  unit: 'piece',
                  quantity: 0,
                  purchasePrice: 0,
                  salePrice: 0,
                  lowStockThreshold: 5,
                })
              }
            >
              <Plus size={15} /> {t('addProduct')}
            </button>
          </div>

          <div className="search-box">
            <Search size={16} />
            <input placeholder={t('searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>

          <div className="chip-row">
            <button className={`chip ${catFilter === 'all' && !lowOnly ? 'active' : ''}`} onClick={() => { setCatFilter('all'); setLowOnly(false); }}>
              {t('all')}
            </button>
            <button className={`chip ${lowOnly ? 'active' : ''}`} onClick={() => setLowOnly(!lowOnly)}>
              ⚠ {t('lowStock')}
            </button>
            {db.categories.map((c) => (
              <button key={c.id} className={`chip ${catFilter === c.id ? 'active' : ''}`} onClick={() => setCatFilter(c.id)}>
                {c.name}
              </button>
            ))}
          </div>

          <div className="list">
            {filteredProducts.length === 0 ? (
              <div className="card empty-state">{t('noData')}</div>
            ) : (
              filteredProducts.map((p) => {
                const isLow = p.quantity <= p.lowStockThreshold;
                return (
                  <div key={p.id} className="list-item" onClick={() => setEditingProduct(p)}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="flex gap-6 wrap" style={{ alignItems: 'center' }}>
                        <span className="item-title">{p.name}</span>
                        {isLow && (
                          <span className="badge badge-danger">
                            <AlertTriangle size={10} /> {t('lowStockBadge')}
                          </span>
                        )}
                      </div>
                      <div className="item-sub">
                        {catName(p.categoryId)} • Kharid: {p.purchasePrice} • Sale: {p.salePrice}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 800, fontSize: 16, color: isLow ? 'var(--danger)' : 'var(--cyan)' }}>
                        {p.quantity}
                      </div>
                      <div className="item-sub">{p.unit}</div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      {subTab === 'categories' && (
        <div className="card">
          <form onSubmit={handleAddCategory} className="flex gap-8 mb-8">
            <input
              placeholder={t('addCategory')}
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" style={{ flexShrink: 0 }}>
              <Plus size={16} />
            </button>
          </form>
          <div className="list mt-8">
            {db.categories.map((c) => (
              <div key={c.id} className="list-item" style={{ cursor: 'default' }}>
                <span className="item-title">{c.name}</span>
                <button className="btn btn-danger btn-sm" onClick={() => handleDeleteCategory(c.id, c.name)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'stockin' && (
        <div className="card">
          <div className="section-title">
            <span className="flex gap-6" style={{ alignItems: 'center' }}><ArrowDownToLine size={16} className="text-gold" /> {t('stockIn')}</span>
          </div>
          <div className="seg-tabs mb-8">
            <button
              type="button"
              className={`seg-tab ${inMode === 'existing' ? 'active' : ''}`}
              onClick={() => setInMode('existing')}
            >
              Select Existing ({db.products.length})
            </button>
            <button
              type="button"
              className={`seg-tab ${inMode === 'new' ? 'active' : ''}`}
              onClick={() => setInMode('new')}
            >
              + Type New Product
            </button>
          </div>

          <form onSubmit={handleStockIn}>
            <div className="field">
              <label>{t('supplierName')}</label>
              <input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="e.g. Metro Distributor" />
            </div>

            {inMode === 'existing' ? (
              <div className="field">
                <label>{t('productName')}</label>
                {db.products.length === 0 ? (
                  <div className="card-sm flex-between" style={{ fontSize: 12 }}>
                    <span className="muted">No products yet.</span>
                    <button type="button" className="btn btn-cyan btn-sm" onClick={() => setInMode('new')}>
                      + Type New Product
                    </button>
                  </div>
                ) : (
                  <select
                    required
                    value={inProductId}
                    onChange={(e) => {
                      setInProductId(e.target.value);
                      const found = db.products.find((p) => p.id === e.target.value);
                      if (found) setInCost(String(found.purchasePrice));
                    }}
                  >
                    <option value="">-- Select Product --</option>
                    {db.products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} (Stock: {p.quantity} {p.unit})</option>
                    ))}
                  </select>
                )}
              </div>
            ) : (
              <>
                <div className="field">
                  <label>{t('productName')} (Write Name)</label>
                  <input
                    required
                    list="rsp-existing-products"
                    value={inNewName}
                    onChange={(e) => setInNewName(e.target.value)}
                    placeholder="e.g. Red Bull 250ml, Marlboro Gold..."
                  />
                  <datalist id="rsp-existing-products">
                    {db.products.map((p) => (
                      <option key={p.id} value={p.name} />
                    ))}
                  </datalist>
                </div>
                <div className="row-2">
                  <div className="field">
                    <label>{t('categories')}</label>
                    <select value={inNewCatId} onChange={(e) => setInNewCatId(e.target.value)}>
                      {db.categories.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>{t('unitType')}</label>
                    <select value={inNewUnit} onChange={(e) => setInNewUnit(e.target.value as UnitType)}>
                      <option value="piece">piece</option>
                      <option value="dabbi">dabbi</option>
                      <option value="carton">carton</option>
                      <option value="box">box</option>
                      <option value="can">can</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            <div className="row-2">
              <div className="field">
                <label>{t('quantity')}</label>
                <input type="number" min="1" required value={inQty} onChange={(e) => setInQty(e.target.value)} />
              </div>
              <div className="field">
                <label>Unit Cost (Kharid)</label>
                <input type="number" min="0" required value={inCost} onChange={(e) => setInCost(e.target.value)} />
              </div>
            </div>
            {inMode === 'new' && (
              <div className="field">
                <label>{t('salePrice')} (optional)</label>
                <input
                  type="number"
                  min="0"
                  value={inNewSalePrice}
                  onChange={(e) => setInNewSalePrice(e.target.value)}
                  placeholder="Wholesale sale price per unit"
                />
              </div>
            )}
            <div className="field">
              <label>Paid Amount (leave blank if full paid)</label>
              <input type="number" min="0" value={inPaid} onChange={(e) => setInPaid(e.target.value)} placeholder={previewTotalBill > 0 ? String(previewTotalBill) : '0'} />
            </div>

            {previewTotalBill > 0 && (
              <div className="card-sm mb-8" style={{ borderColor: previewRemaining > 0 ? 'rgba(248, 113, 113, 0.45)' : 'rgba(52, 211, 153, 0.4)' }}>
                <div className="flex-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
                  <span className="muted">Total Bill ({previewQty} × {previewUnitCost.toLocaleString()})</span>
                  <strong className="text-gold">{formatMoney(previewTotalBill, db.settings.currency)}</strong>
                </div>
                <div className="flex-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
                  <span className="muted">Paid Now</span>
                  <strong className="text-ok">{formatMoney(previewPaid, db.settings.currency)}</strong>
                </div>
                <div className="flex-between" style={{ fontSize: 13.5, borderTop: '1px solid var(--border)', paddingTop: 6, marginTop: 4 }}>
                  <strong>Remaining Payable (To Supplier)</strong>
                  <strong className={previewRemaining > 0 ? 'text-danger' : 'text-ok'}>
                    {previewRemaining > 0 ? formatMoney(previewRemaining, db.settings.currency) : 'Fully Paid'}
                  </strong>
                </div>
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-full">
              <PackagePlus size={16} /> Add to Showroom Stock
            </button>
          </form>

          {unpaidStockIns.length > 0 && (
            <div className="mt-12">
              <div className="section-title">
                <span className="flex gap-6 text-danger" style={{ alignItems: 'center' }}>
                  <Wallet size={15} /> Supplier Payables ({unpaidStockIns.length})
                </span>
                <span className="badge badge-danger">
                  Due: {formatMoney(totalSupplierPayable, db.settings.currency)}
                </span>
              </div>
              <div className="list">
                {unpaidStockIns.map(({ record, due }) => (
                  <div key={record.id} className="card-sm">
                    <div className="flex-between">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="item-title">{record.supplierName} — {record.items[0]?.productName}</div>
                        <div className="item-sub">
                          {new Date(record.date).toLocaleDateString()} • Total: {formatMoney(record.totalCost, db.settings.currency)} • Paid: {formatMoney(record.paidAmount, db.settings.currency)}
                        </div>
                      </div>
                      <strong className="text-danger" style={{ whiteSpace: 'nowrap' }}>
                        {formatMoney(due, db.settings.currency)}
                      </strong>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ok btn-sm btn-full mt-8"
                      onClick={() => {
                        setPayingStockIn(record);
                        setSupPayAmount(String(due));
                        setSupPayNote('');
                      }}
                    >
                      + Pay Supplier ({formatMoney(due, db.settings.currency)} due)
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {db.stockIns.length > 0 && (
            <div className="mt-12">
              <div className="section-title">Recent Purchases</div>
              <div className="list">
                {db.stockIns.slice(0, 8).map((s) => {
                  const due = Math.max(0, s.totalCost - s.paidAmount);
                  return (
                    <div key={s.id} className="card-sm">
                      <div className="flex-between">
                        <div>
                          <div className="item-title">{s.items[0]?.productName} (+{s.items[0]?.quantity})</div>
                          <div className="item-sub">
                            {s.supplierName} • {new Date(s.date).toLocaleDateString()} • Paid: {formatMoney(s.paidAmount, db.settings.currency)}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div className="text-gold" style={{ fontWeight: 800 }}>
                            {formatMoney(s.totalCost, db.settings.currency)}
                          </div>
                          {due > 0 ? (
                            <span className="badge badge-danger">Due: {Math.round(due).toLocaleString()}</span>
                          ) : (
                            <span className="badge badge-ok">Paid</span>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-8 mt-8">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEditStockIn(s)}>
                          <Pencil size={12} /> {t('edit')}
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteStockIn(s)}>
                          <Trash2 size={12} /> {t('delete')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {editingStockIn && (
            <div className="modal-backdrop">
              <div className="modal">
                <div className="modal-header">
                  <span className="modal-title">Edit Stock In — {editingStockIn.items[0]?.productName}</span>
                  <button className="icon-btn" type="button" onClick={() => setEditingStockIn(null)}>✕</button>
                </div>
                <form onSubmit={handleSaveEditStockIn}>
                  <div className="field">
                    <label>{t('supplierName')}</label>
                    <input value={editSinSupplier} onChange={(e) => setEditSinSupplier(e.target.value)} />
                  </div>
                  <div className="row-2">
                    <div className="field">
                      <label>{t('quantity')}</label>
                      <input type="number" min="1" required value={editSinQty} onChange={(e) => setEditSinQty(e.target.value)} />
                    </div>
                    <div className="field">
                      <label>Unit Cost (Kharid)</label>
                      <input type="number" min="0" required value={editSinCost} onChange={(e) => setEditSinCost(e.target.value)} />
                    </div>
                  </div>
                  <div className="field">
                    <label>Paid Amount (Total: {formatMoney(Number(editSinQty || 0) * Number(editSinCost || 0), db.settings.currency)})</label>
                    <input type="number" min="0" value={editSinPaid} onChange={(e) => setEditSinPaid(e.target.value)} />
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, marginBottom: 10 }}>
                    Requires 5-digit Action Security PIN. Showroom stock and supplier payable update automatically.
                  </div>
                  <div className="row-2">
                    <button type="button" className="btn btn-ghost" onClick={() => setEditingStockIn(null)}>{t('cancel')}</button>
                    <button type="submit" className="btn btn-primary">{t('save')}</button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {payingStockIn && (
            <div className="modal-backdrop">
              <div className="modal">
                <div className="modal-header">
                  <span className="modal-title">Pay Supplier — {payingStockIn.supplierName}</span>
                  <button className="icon-btn" type="button" onClick={() => setPayingStockIn(null)}>✕</button>
                </div>
                <form onSubmit={handlePaySupplier}>
                  <div className="card-sm mb-8" style={{ fontSize: 12.5 }}>
                    <div className="flex-between"><span className="muted">Stock</span><strong>{payingStockIn.items[0]?.productName}</strong></div>
                    <div className="flex-between"><span className="muted">Total Bill</span><strong>{formatMoney(payingStockIn.totalCost, db.settings.currency)}</strong></div>
                    <div className="flex-between"><span className="muted">Already Paid</span><strong className="text-ok">{formatMoney(payingStockIn.paidAmount, db.settings.currency)}</strong></div>
                    <div className="flex-between"><span className="muted">Remaining Due</span><strong className="text-danger">{formatMoney(Math.max(0, payingStockIn.totalCost - payingStockIn.paidAmount), db.settings.currency)}</strong></div>
                  </div>
                  <div className="field">
                    <label>Payment Amount ({db.settings.currency})</label>
                    <input
                      type="number"
                      min="1"
                      max={Math.max(1, payingStockIn.totalCost - payingStockIn.paidAmount)}
                      required
                      value={supPayAmount}
                      onChange={(e) => setSupPayAmount(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>Note (optional)</label>
                    <input value={supPayNote} onChange={(e) => setSupPayNote(e.target.value)} placeholder="e.g. Bank transfer / Cash" />
                  </div>
                  <div className="row-2">
                    <button type="button" className="btn btn-ghost" onClick={() => setPayingStockIn(null)}>{t('cancel')}</button>
                    <button type="submit" className="btn btn-ok">{t('save')}</button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'returns' && (
        <div className="card">
          <div className="section-title">
            <span className="flex gap-6" style={{ alignItems: 'center' }}><RotateCcw size={16} className="text-cyan" /> {t('returnDamage')}</span>
          </div>
          <div className="seg-tabs mb-8">
            <button type="button" className={`seg-tab ${adjType === 'damaged' ? 'active' : ''}`} onClick={() => setAdjType('damaged')}>
              {t('damagedGoods')}
            </button>
            <button type="button" className={`seg-tab ${adjType === 'return' ? 'active' : ''}`} onClick={() => setAdjType('return')}>
              {t('branchReturn')}
            </button>
          </div>
          <form onSubmit={handleAdjustment}>
            <div className="field">
              <label>{t('productName')}</label>
              <select required value={adjProductId} onChange={(e) => setAdjProductId(e.target.value)}>
                <option value="">-- Select Product --</option>
                {db.products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} (Stock: {p.quantity})</option>
                ))}
              </select>
            </div>
            {adjType === 'return' && (
              <div className="field">
                <label>{t('selectBranch')}</label>
                <select value={adjBranchId} onChange={(e) => setAdjBranchId(e.target.value)}>
                  <option value="">-- Optional Branch --</option>
                  {db.branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.shopName}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="row-2">
              <div className="field">
                <label>{t('quantity')}</label>
                <input type="number" min="1" required value={adjQty} onChange={(e) => setAdjQty(e.target.value)} />
              </div>
              {adjType === 'return' && (
                <div className="field">
                  <label>Credit Amount</label>
                  <input type="number" min="0" value={adjCredit} onChange={(e) => setAdjCredit(e.target.value)} placeholder="Auto" />
                </div>
              )}
            </div>
            <div className="field">
              <label>Reason / Note</label>
              <input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-cyan btn-full">
              {t('save')} (5-digit PIN)
            </button>
          </form>

          {db.adjustments.length > 0 && (
            <div className="mt-12">
              <div className="section-title">History</div>
              <div className="list">
                {db.adjustments.slice(0, 8).map((a) => (
                  <div key={a.id} className="list-item" style={{ cursor: 'default' }}>
                    <div>
                      <div className="item-title">{a.type.toUpperCase()} — {a.productName} ({a.quantity})</div>
                      <div className="item-sub">{a.reason} • {new Date(a.date).toLocaleDateString()}</div>
                    </div>
                    <span className={a.type === 'damaged' ? 'badge badge-danger' : 'badge badge-ok'}>
                      {a.type === 'damaged' ? `-${formatMoney(a.lossAmount, db.settings.currency)}` : `+${formatMoney(a.creditAmount, db.settings.currency)}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {editingProduct && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <span className="modal-title flex gap-6" style={{ alignItems: 'center' }}>
                <Pencil size={15} className="text-gold" /> {editingProduct.id ? t('edit') : t('addProduct')}
              </span>
              <button className="icon-btn" type="button" onClick={() => setEditingProduct(null)}>✕</button>
            </div>
            <form onSubmit={handleSaveProduct}>
              <div className="field">
                <label>{t('productName')}</label>
                <input required value={editingProduct.name || ''} onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })} />
              </div>
              <div className="row-2">
                <div className="field">
                  <label>{t('categories')}</label>
                  <select value={editingProduct.categoryId || ''} onChange={(e) => setEditingProduct({ ...editingProduct, categoryId: e.target.value })}>
                    {db.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>{t('unitType')}</label>
                  <select value={editingProduct.unit || 'piece'} onChange={(e) => setEditingProduct({ ...editingProduct, unit: e.target.value as UnitType })}>
                    <option value="piece">piece</option>
                    <option value="dabbi">dabbi</option>
                    <option value="carton">carton</option>
                    <option value="box">box</option>
                    <option value="can">can</option>
                  </select>
                </div>
              </div>
              <div className="row-2">
                <div className="field">
                  <label>{t('quantity')}</label>
                  <input type="number" min="0" value={editingProduct.quantity ?? 0} onChange={(e) => setEditingProduct({ ...editingProduct, quantity: Number(e.target.value) })} />
                </div>
                <div className="field">
                  <label>{t('lowThreshold')}</label>
                  <input type="number" min="0" value={editingProduct.lowStockThreshold ?? 5} onChange={(e) => setEditingProduct({ ...editingProduct, lowStockThreshold: Number(e.target.value) })} />
                </div>
              </div>
              <div className="row-2">
                <div className="field">
                  <label>{t('purchasePrice')}</label>
                  <input type="number" min="0" value={editingProduct.purchasePrice ?? 0} onChange={(e) => setEditingProduct({ ...editingProduct, purchasePrice: Number(e.target.value) })} />
                </div>
                <div className="field">
                  <label>{t('salePrice')}</label>
                  <input type="number" min="0" value={editingProduct.salePrice ?? 0} onChange={(e) => setEditingProduct({ ...editingProduct, salePrice: Number(e.target.value) })} />
                </div>
              </div>
              {editingProduct.id && (
                <div className="muted" style={{ fontSize: 11.5, marginBottom: 10 }}>
                  Saving edits to price/stock requires the 5-digit Action Security PIN.
                </div>
              )}
              <div className="row-2">
                <button type="button" className="btn btn-ghost" onClick={() => setEditingProduct(null)}>{t('cancel')}</button>
                <button type="submit" className="btn btn-primary">{t('save')}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
