import type { AppDatabase } from '../types';
import { formatMoney, getBranchSummary, isSameMonth } from './db';

export type ReportPeriodType = 'date' | 'month' | 'year' | 'all';

export interface ReportPeriod {
  type: ReportPeriodType;
  value: string; // YYYY-MM-DD for date, YYYY-MM for month, YYYY for year, '' for all
}

function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function matchesPeriod(iso: string, period: ReportPeriod): boolean {
  if (period.type === 'all') return true;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return false;
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');

  if (period.type === 'date') return `${yyyy}-${mm}-${dd}` === period.value;
  if (period.type === 'month') return isSameMonth(iso, period.value);
  if (period.type === 'year') return yyyy === period.value;
  return true;
}

export function getPeriodLabel(period: ReportPeriod): string {
  if (period.type === 'all') return 'All-Time (Complete Data)';
  if (period.type === 'date') return `Date: ${period.value}`;
  if (period.type === 'month') return `Month: ${period.value}`;
  if (period.type === 'year') return `Year: ${period.value}`;
  return 'Report';
}

export function getReportFilename(period: ReportPeriod, ext: 'html' | 'txt'): string {
  const suffix = period.type === 'all' ? 'All_Time' : period.value || 'Report';
  return `RSP_Report_${suffix}.${ext}`;
}

function collectData(db: AppDatabase, period: ReportPeriod) {
  const bills = db.bills
    .filter((b) => matchesPeriod(b.date, period))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const payments = db.payments
    .filter((p) => matchesPeriod(p.date, period))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const stockIns = db.stockIns
    .filter((s) => matchesPeriod(s.date, period))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const expenses = db.expenses
    .filter((e) => matchesPeriod(e.date, period))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const adjustments = db.adjustments
    .filter((a) => matchesPeriod(a.date, period))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const totalSales = bills.reduce((s, b) => s + b.total, 0);
  const totalCostSold = bills.reduce(
    (s, b) => s + b.items.reduce((c, i) => c + i.purchasePrice * i.quantity, 0),
    0
  );
  const totalPaymentsReceived = payments.reduce((s, p) => s + p.amount, 0);
  const totalStockInCost = stockIns.reduce((s, x) => s + x.totalCost, 0);
  const totalStockInPaid = stockIns.reduce((s, x) => s + x.paidAmount, 0);
  const totalStockInDue = stockIns.reduce((s, x) => s + Math.max(0, x.totalCost - x.paidAmount), 0);
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);
  const totalDamageLoss = adjustments
    .filter((a) => a.type === 'damaged')
    .reduce((s, a) => s + a.lossAmount, 0);
  const grossProfit = totalSales - totalCostSold;
  const netProfit = grossProfit - totalExpenses - totalDamageLoss;
  const netCashFlow = totalPaymentsReceived - totalStockInPaid - totalExpenses;

  const branchReports = db.branches.map((br) => {
    const overall = getBranchSummary(db, br.id);
    const brBills = bills.filter((b) => b.branchId === br.id);
    const brPayments = payments.filter((p) => p.branchId === br.id);
    const brReturns = adjustments.filter((a) => a.type === 'return' && a.branchId === br.id);
    const periodSales = brBills.reduce((s, b) => s + b.total, 0);
    const periodPaid = brPayments.reduce((s, p) => s + p.amount, 0);
    const periodItems = brBills.reduce((s, b) => s + b.items.reduce((q, i) => q + i.quantity, 0), 0);
    return {
      branch: br,
      overall,
      brBills,
      brPayments,
      brReturns,
      periodSales,
      periodPaid,
      periodItems,
    };
  });

  const totalOverallPendingUdhar = branchReports.reduce((s, b) => s + b.overall.pendingBalance, 0);

  return {
    bills,
    payments,
    stockIns,
    expenses,
    adjustments,
    branchReports,
    totals: {
      totalSales,
      totalCostSold,
      totalPaymentsReceived,
      totalStockInCost,
      totalStockInPaid,
      totalStockInDue,
      totalExpenses,
      totalDamageLoss,
      grossProfit,
      netProfit,
      netCashFlow,
      totalOverallPendingUdhar,
    },
  };
}

/**
 * Generates a clean, self-contained, print-ready HTML report (save as PDF via browser print).
 * Excludes all sensitive/technical metadata (no PINs, no security Q&A, no base64 logos).
 */
export function buildReadableReportHtml(db: AppDatabase, period: ReportPeriod): string {
  const cur = db.settings.currency || 'Rs.';
  const shop = db.settings.shopName || 'Royal Smoke Point';
  const label = getPeriodLabel(period);
  const generatedAt = fmtDateTime(new Date().toISOString());
  const { bills, stockIns, expenses, adjustments, branchReports, totals } = collectData(db, period);

  const money = (n: number) => escapeHtml(formatMoney(n, cur));

  const branchesHtml = branchReports.length
    ? branchReports
        .map(({ branch, overall, brBills, brPayments, periodSales, periodPaid, periodItems }) => {
          const isClear = overall.pendingBalance <= 0;
          const statusBadge = isClear
            ? '<span class="badge ok">CLEAR</span>'
            : `<span class="badge due">PENDING: ${money(overall.pendingBalance)}</span>`;

          const paymentRows = brPayments.length
            ? brPayments
                .map(
                  (p) =>
                    `<li><strong>${money(p.amount)}</strong> via ${escapeHtml(p.method.toUpperCase())} on ${escapeHtml(fmtDateTime(p.date))}${p.billNumber ? ` (${escapeHtml(p.billNumber)})` : ''}${p.note ? ` — ${escapeHtml(p.note)}` : ''}</li>`
                )
                .join('')
            : '<li class="muted">No payments in this period.</li>';

          const itemSummary = new Map<string, number>();
          brBills.forEach((b) =>
            b.items.forEach((i) => {
              const key = `${i.productName} (${i.unit})`;
              itemSummary.set(key, (itemSummary.get(key) || 0) + i.quantity);
            })
          );
          const itemsHtml = itemSummary.size
            ? Array.from(itemSummary.entries())
                .map(([name, qty]) => `<li>${escapeHtml(name)}: <strong>${qty}</strong></li>`)
                .join('')
            : '<li class="muted">No stock dispatched in this period.</li>';

          return `
            <div class="branch-card">
              <div class="branch-head">
                <div>
                  <h3>${escapeHtml(branch.shopName)} <span class="muted">(${escapeHtml(branch.folderName)})</span></h3>
                  <div class="meta">${escapeHtml(branch.phone || 'No phone')}${branch.address ? ` • ${escapeHtml(branch.address)}` : ''}</div>
                </div>
                <div>${statusBadge}</div>
              </div>
              <div class="mini-grid">
                <div><span>Period Bills</span><strong>${brBills.length}</strong></div>
                <div><span>Period Sales</span><strong>${money(periodSales)}</strong></div>
                <div><span>Period Paid</span><strong>${money(periodPaid)}</strong></div>
                <div><span>Units Taken</span><strong>${periodItems}</strong></div>
                <div><span>All-Time Paid</span><strong>${money(overall.totalReceived)}</strong></div>
                <div><span>Balance Due</span><strong class="${isClear ? 'ok-txt' : 'due-txt'}">${money(overall.pendingBalance)}</strong></div>
              </div>
              <div class="sub-cols">
                <div>
                  <h4>Stock Taken</h4>
                  <ul>${itemsHtml}</ul>
                </div>
                <div>
                  <h4>Payments Received (Date &amp; Time)</h4>
                  <ul>${paymentRows}</ul>
                </div>
              </div>
            </div>`;
        })
        .join('')
    : '<p class="muted">No branches recorded.</p>';

  const billsRows = bills.length
    ? bills
        .map((b) => {
          const itemsText = b.items
            .map((i) => `${escapeHtml(i.productName)} (${i.quantity} ${escapeHtml(i.unit)} × ${i.unitPrice.toLocaleString()})`)
            .join('<br/>');
          return `
            <tr>
              <td><strong>${escapeHtml(b.billNumber)}</strong><div class="small muted">${escapeHtml(fmtDateTime(b.date))}</div></td>
              <td>${escapeHtml(b.branchName)}</td>
              <td class="small">${itemsText}</td>
              <td class="num">${money(b.total)}</td>
              <td class="num ok-txt">${money(b.paidAmount)}</td>
              <td class="num ${b.pendingAmount > 0 ? 'due-txt' : 'muted'}">${money(b.pendingAmount)}</td>
              <td>${b.pendingAmount > 0 ? '<span class="badge due">PENDING</span>' : '<span class="badge ok">PAID</span>'}</td>
            </tr>`;
        })
        .join('')
    : '<tr><td colspan="7" class="muted center">No bills in this period.</td></tr>';

  const stockInRows = stockIns.length
    ? stockIns
        .map((s) => {
          const due = Math.max(0, s.totalCost - s.paidAmount);
          const item = s.items[0];
          const followUps = (s.supplierPayments || [])
            .map((sp) => `<div class="small muted">+ Paid ${money(sp.amount)} on ${escapeHtml(fmtDateTime(sp.date))}</div>`)
            .join('');
          return `
            <tr>
              <td>${escapeHtml(fmtDateTime(s.date))}</td>
              <td>${escapeHtml(s.supplierName)}</td>
              <td>${escapeHtml(item?.productName || 'Stock')} (${item?.quantity || 0} ${escapeHtml(item?.unit || '')})</td>
              <td class="num">${money(s.totalCost)}</td>
              <td class="num ok-txt">${money(s.paidAmount)}${followUps}</td>
              <td class="num ${due > 0 ? 'due-txt' : 'muted'}">${due > 0 ? money(due) : 'CLEAR'}</td>
            </tr>`;
        })
        .join('')
    : '<tr><td colspan="6" class="muted center">No Stock In purchases in this period.</td></tr>';

  const expenseRows = expenses.length
    ? expenses
        .map(
          (e) => `
            <tr>
              <td>${escapeHtml(fmtDateTime(e.date))}</td>
              <td>${escapeHtml(e.category.toUpperCase())}</td>
              <td>${escapeHtml(e.title)}</td>
              <td class="num due-txt">${money(e.amount)}</td>
            </tr>`
        )
        .join('')
    : '<tr><td colspan="4" class="muted center">No operating expenses in this period.</td></tr>';

  const adjRows = adjustments.length
    ? adjustments
        .map(
          (a) => `
            <tr>
              <td>${escapeHtml(fmtDateTime(a.date))}</td>
              <td><span class="badge ${a.type === 'damaged' ? 'due' : 'ok'}">${escapeHtml(a.type.toUpperCase())}</span></td>
              <td>${escapeHtml(a.productName)} (${a.quantity})</td>
              <td>${escapeHtml(a.branchName || 'Showroom')} — ${escapeHtml(a.reason)}</td>
              <td class="num">${a.type === 'damaged' ? `-${money(a.lossAmount)}` : `+${money(a.creditAmount)}`}</td>
            </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="muted center">No returns or damaged stock entries in this period.</td></tr>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(shop)} — ${escapeHtml(label)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: "Segoe UI", Arial, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 20px; line-height: 1.45; }
    .page { max-width: 1020px; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 14px; padding: 24px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 24px; color: #0f172a; }
    h2 { font-size: 16px; margin: 22px 0 10px; padding-bottom: 5px; border-bottom: 1px solid #cbd5e1; color: #0f172a; }
    h3 { margin: 0; font-size: 15px; }
    h4 { margin: 0 0 6px; font-size: 12.5px; color: #334155; }
    .meta { font-size: 12px; color: #64748b; }
    .print-btn { background: #0f172a; color: #fbbf24; border: none; padding: 10px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; font-size: 13px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 10px; margin-bottom: 10px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; background: #f8fafc; }
    .kpi span { display: block; font-size: 11px; color: #64748b; font-weight: 600; }
    .kpi strong { display: block; font-size: 18px; margin-top: 3px; }
    .branch-card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; margin-bottom: 12px; background: #fff; page-break-inside: avoid; }
    .branch-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 8px; flex-wrap: wrap; }
    .mini-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; background: #f8fafc; padding: 8px; border-radius: 8px; margin-bottom: 10px; font-size: 12px; }
    .mini-grid span { display: block; font-size: 10.5px; color: #64748b; }
    .sub-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
    ul { margin: 0; padding-left: 18px; font-size: 12px; }
    li { margin-bottom: 3px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
    th, td { border: 1px solid #e2e8f0; padding: 7px 8px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; color: #0f172a; }
    .num { text-align: right; white-space: nowrap; }
    .center { text-align: center; }
    .small { font-size: 11px; }
    .muted { color: #64748b; }
    .ok-txt { color: #047857; }
    .due-txt { color: #b91c1c; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 10px; font-weight: 800; }
    .badge.ok { background: #dcfce7; color: #166534; }
    .badge.due { background: #fee2e2; color: #991b1b; }
    .table-wrap { overflow-x: auto; }
    .footer { margin-top: 24px; padding-top: 10px; border-top: 1px dashed #cbd5e1; text-align: center; font-size: 11px; color: #64748b; }
    @media print {
      body { background: #fff; padding: 0; }
      .page { border: none; border-radius: 0; padding: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div>
        <h1>${escapeHtml(shop)} — Business Report</h1>
        <div class="meta"><strong>${escapeHtml(label)}</strong> • Generated: ${escapeHtml(generatedAt)}</div>
      </div>
      <button class="print-btn no-print" onclick="window.print()">Print / Save as PDF</button>
    </div>

    <h2>1. Executive Summary</h2>
    <div class="kpi-grid">
      <div class="kpi"><span>Total Sales</span><strong>${money(totals.totalSales)}</strong></div>
      <div class="kpi"><span>Payments Received</span><strong class="ok-txt">${money(totals.totalPaymentsReceived)}</strong></div>
      <div class="kpi"><span>Total Pending Udhar (All-Time)</span><strong class="due-txt">${money(totals.totalOverallPendingUdhar)}</strong></div>
      <div class="kpi"><span>Stock In Cost</span><strong>${money(totals.totalStockInCost)}</strong></div>
      <div class="kpi"><span>Stock In Paid</span><strong>${money(totals.totalStockInPaid)}</strong></div>
      <div class="kpi"><span>Supplier Payable Due</span><strong class="due-txt">${money(totals.totalStockInDue)}</strong></div>
      <div class="kpi"><span>Daily Operating Expenses</span><strong class="due-txt">${money(totals.totalExpenses)}</strong></div>
      <div class="kpi"><span>Gross Profit (Sold Items)</span><strong>${money(totals.grossProfit)}</strong></div>
      <div class="kpi"><span>Net Profit / Loss</span><strong class="${totals.netProfit >= 0 ? 'ok-txt' : 'due-txt'}">${money(totals.netProfit)}</strong></div>
      <div class="kpi"><span>Net Cash Flow (Pocket)</span><strong class="${totals.netCashFlow >= 0 ? 'ok-txt' : 'due-txt'}">${money(totals.netCashFlow)}</strong></div>
    </div>

    <h2>2. Branch-by-Branch Ledger (${branchReports.length})</h2>
    ${branchesHtml}

    <h2>3. Complete Bills Record (${bills.length})</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Bill # / Date &amp; Time</th><th>Branch</th><th>Items</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Pending</th><th>Status</th></tr>
        </thead>
        <tbody>${billsRows}</tbody>
      </table>
    </div>

    <h2>4. Stock In / Supplier Purchases (${stockIns.length})</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Date &amp; Time</th><th>Supplier</th><th>Product &amp; Qty</th><th class="num">Total Bill</th><th class="num">Paid</th><th class="num">Payable Due</th></tr>
        </thead>
        <tbody>${stockInRows}</tbody>
      </table>
    </div>

    <h2>5. Daily Operating Expenses (${expenses.length})</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Date &amp; Time</th><th>Category</th><th>Title / Note</th><th class="num">Amount</th></tr>
        </thead>
        <tbody>${expenseRows}</tbody>
      </table>
    </div>

    <h2>6. Stock Returns &amp; Damaged Goods (${adjustments.length})</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Date &amp; Time</th><th>Type</th><th>Product (Qty)</th><th>Details</th><th class="num">Impact</th></tr>
        </thead>
        <tbody>${adjRows}</tbody>
      </table>
    </div>

    <div class="footer">
      Generated by ${escapeHtml(shop)} Wholesale Ledger • Made by <strong>Khisal Studio</strong>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Generates a clean plain-text (.txt) report for quick reading / Notepad / WhatsApp notes.
 */
export function buildReadableReportText(db: AppDatabase, period: ReportPeriod): string {
  const cur = db.settings.currency || 'Rs.';
  const shop = db.settings.shopName || 'Royal Smoke Point';
  const label = getPeriodLabel(period);
  const { bills, stockIns, expenses, adjustments, branchReports, totals } = collectData(db, period);
  const money = (n: number) => formatMoney(n, cur);
  const line = '============================================================';
  const sub = '------------------------------------------------------------';

  const out: string[] = [
    line,
    `${shop.toUpperCase()} — BUSINESS REPORT`,
    `Period: ${label}`,
    `Generated: ${fmtDateTime(new Date().toISOString())}`,
    line,
    '',
    '1. EXECUTIVE SUMMARY',
    sub,
    `- Total Sales               : ${money(totals.totalSales)}`,
    `- Payments Received         : ${money(totals.totalPaymentsReceived)}`,
    `- Pending Udhar (All-Time)  : ${money(totals.totalOverallPendingUdhar)}`,
    `- Stock In Total Cost       : ${money(totals.totalStockInCost)}`,
    `- Stock In Paid             : ${money(totals.totalStockInPaid)}`,
    `- Supplier Payable Due      : ${money(totals.totalStockInDue)}`,
    `- Operating Expenses        : ${money(totals.totalExpenses)}`,
    `- Damaged Stock Loss        : ${money(totals.totalDamageLoss)}`,
    `- Gross Profit (Sold Items) : ${money(totals.grossProfit)}`,
    `- Net Profit / Loss         : ${money(totals.netProfit)}`,
    `- Net Cash Flow (Pocket)    : ${money(totals.netCashFlow)}`,
    '',
    `2. BRANCH-BY-BRANCH LEDGER (${branchReports.length})`,
    sub,
  ];

  if (branchReports.length === 0) {
    out.push('- No branches recorded.');
  } else {
    branchReports.forEach(({ branch, overall, brBills, brPayments, periodSales, periodPaid }) => {
      const status = overall.pendingBalance <= 0 ? 'CLEAR' : `PENDING ${money(overall.pendingBalance)}`;
      out.push(`* ${branch.shopName} (${branch.folderName}) — [${status}]`);
      out.push(`  Phone: ${branch.phone || 'N/A'} | Period Bills: ${brBills.length} | Sales: ${money(periodSales)} | Paid: ${money(periodPaid)}`);
      out.push(`  All-Time Received: ${money(overall.totalReceived)} | Current Balance Due: ${money(overall.pendingBalance)}`);
      if (brPayments.length > 0) {
        out.push('  Payments:');
        brPayments.forEach((p) => {
          out.push(`    - ${money(p.amount)} (${p.method.toUpperCase()}) on ${fmtDateTime(p.date)}${p.billNumber ? ` [${p.billNumber}]` : ''}`);
        });
      }
      out.push('');
    });
  }

  out.push(`3. COMPLETE BILLS RECORD (${bills.length})`, sub);
  if (bills.length === 0) {
    out.push('- No bills in this period.');
  } else {
    bills.forEach((b) => {
      const status = b.pendingAmount > 0 ? `PENDING ${money(b.pendingAmount)}` : 'PAID';
      out.push(`- ${b.billNumber} | ${fmtDateTime(b.date)} | ${b.branchName} | Total: ${money(b.total)} | Paid: ${money(b.paidAmount)} | ${status}`);
      b.items.forEach((i) => {
        out.push(`    * ${i.productName}: ${i.quantity} ${i.unit} x ${i.unitPrice} = ${money(i.lineTotal)}`);
      });
    });
  }

  out.push('', `4. STOCK IN / SUPPLIER PURCHASES (${stockIns.length})`, sub);
  if (stockIns.length === 0) {
    out.push('- No Stock In entries in this period.');
  } else {
    stockIns.forEach((s) => {
      const due = Math.max(0, s.totalCost - s.paidAmount);
      const item = s.items[0];
      out.push(`- ${fmtDateTime(s.date)} | ${s.supplierName} | ${item?.productName || 'Stock'} (+${item?.quantity || 0} ${item?.unit || ''})`);
      out.push(`    Total: ${money(s.totalCost)} | Paid: ${money(s.paidAmount)} | Due: ${due > 0 ? money(due) : 'CLEAR'}`);
      (s.supplierPayments || []).forEach((sp) => {
        out.push(`    + Follow-up paid: ${money(sp.amount)} on ${fmtDateTime(sp.date)}`);
      });
    });
  }

  out.push('', `5. DAILY OPERATING EXPENSES (${expenses.length})`, sub);
  if (expenses.length === 0) {
    out.push('- No operating expenses in this period.');
  } else {
    expenses.forEach((e) => {
      out.push(`- ${fmtDateTime(e.date)} | [${e.category.toUpperCase()}] ${e.title}: ${money(e.amount)}`);
    });
  }

  out.push('', `6. RETURNS & DAMAGED GOODS (${adjustments.length})`, sub);
  if (adjustments.length === 0) {
    out.push('- No returns or damaged entries in this period.');
  } else {
    adjustments.forEach((a) => {
      const impact = a.type === 'damaged' ? `-${money(a.lossAmount)}` : `+${money(a.creditAmount)}`;
      out.push(`- ${fmtDateTime(a.date)} | [${a.type.toUpperCase()}] ${a.productName} (${a.quantity}) | ${a.branchName || 'Showroom'} — ${a.reason} (${impact})`);
    });
  }

  out.push('', line, 'End of Report • Made by Khisal Studio', line);
  return out.join('\n');
}
