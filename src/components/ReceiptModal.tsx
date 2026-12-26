import React, { useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Download, Share2, X } from 'lucide-react';
import { useBackHandler } from '../lib/backHandler';
import logoUrl from '../assets/logo.png';
import type { AppSettings, Bill } from '../types';
import { formatMoney } from '../lib/db';

interface ReceiptModalProps {
  bill: Bill;
  settings: AppSettings;
  previousBalance?: number;
  t: (key: string) => string;
  onClose: () => void;
  onToast: (msg: string, type?: 'ok' | 'danger') => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  bill,
  settings,
  t,
  onClose,
  onToast,
}) => {
  const receiptRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  useBackHandler(true, onClose);

  const capturePngDataUrl = async (): Promise<string> => {
    const el = receiptRef.current;
    if (!el) throw new Error('Receipt element not ready');
    // Force exact measured dimensions so html-to-image SVG foreignObject never wraps/overlaps
    const rect = el.getBoundingClientRect();
    const width = Math.ceil(rect.width) || 360;
    const height = Math.ceil(el.scrollHeight || rect.height);
    return await toPng(el, {
      cacheBust: true,
      pixelRatio: 2.5,
      backgroundColor: '#ffffff',
      width,
      height,
      style: {
        width: `${width}px`,
        height: `${height}px`,
        margin: '0',
        transform: 'none',
      },
    });
  };

  const handleSavePng = async () => {
    setBusy(true);
    try {
      const dataUrl = await capturePngDataUrl();
      const filename = `${bill.billNumber}.png`;

      if (Capacitor.isNativePlatform()) {
        const base64 = dataUrl.split(',')[1];
        await Filesystem.writeFile({
          path: `Download/${filename}`,
          data: base64,
          directory: Directory.ExternalStorage,
        });
        onToast(`Saved: Download/${filename}`, 'ok');
      } else {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        onToast(`Downloaded ${filename}`, 'ok');
      }
    } catch {
      onToast('Could not save PNG receipt.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleSharePng = async () => {
    setBusy(true);
    try {
      const dataUrl = await capturePngDataUrl();
      const filename = `${bill.billNumber}.png`;

      if (Capacitor.isNativePlatform()) {
        const base64 = dataUrl.split(',')[1];
        const saved = await Filesystem.writeFile({
          path: filename,
          data: base64,
          directory: Directory.Cache,
        });
        await Share.share({
          title: `${settings.shopName} - ${bill.billNumber}`,
          text: `Bill ${bill.billNumber} | Total: ${formatMoney(bill.total, settings.currency)} | Pending: ${formatMoney(bill.pendingAmount, settings.currency)}`,
          url: saved.uri,
          dialogTitle: t('shareReceipt'),
        });
      } else if (navigator.share && navigator.canShare) {
        const blob = await (await fetch(dataUrl)).blob();
        const file = new File([blob], filename, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: bill.billNumber,
            text: `${settings.shopName} Receipt ${bill.billNumber}`,
          });
        } else {
          await handleSavePng();
        }
      } else {
        await handleSavePng();
      }
    } catch {
      onToast('Share cancelled or unavailable.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 420 }}>
        <div className="modal-header">
          <span className="modal-title">{bill.billNumber}</span>
          <button className="icon-btn" type="button" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div ref={receiptRef} className="receipt-paper">
          <div className="receipt-header">
            <img src={logoUrl} alt={settings.shopName} className="receipt-logo" />
            <div style={{ fontSize: 18, fontWeight: 800, color: '#0b162a', lineHeight: 1.25 }}>
              {settings.shopName}
            </div>
            <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
              Wholesale Digital Receipt
            </div>
          </div>

          <table className="receipt-meta-table">
            <tbody>
              <tr>
                <td>
                  <strong>Bill #:</strong> {bill.billNumber}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {new Date(bill.date).toLocaleDateString()}
                </td>
              </tr>
              <tr>
                <td>
                  <strong>Customer:</strong> {bill.branchName}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap', textTransform: 'uppercase' }}>
                  {bill.paymentMethod}
                </td>
              </tr>
            </tbody>
          </table>

          <table className="receipt-table">
            <thead>
              <tr>
                <th style={{ width: '42%' }}>Item</th>
                <th style={{ width: '22%', textAlign: 'center' }}>Qty</th>
                <th style={{ width: '18%', textAlign: 'right' }}>Rate</th>
                <th style={{ width: '18%', textAlign: 'right' }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {bill.items.map((item, idx) => (
                <tr key={idx}>
                  <td style={{ wordBreak: 'break-word' }}>{item.productName}</td>
                  <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                    {item.quantity} {item.unit}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {item.unitPrice.toLocaleString()}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {item.lineTotal.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <table className="receipt-totals-table">
            <tbody>
              <tr>
                <td className="label">Subtotal</td>
                <td className="value">{formatMoney(bill.subtotal, settings.currency)}</td>
              </tr>
              {bill.billDiscount > 0 && (
                <tr>
                  <td className="label">Discount</td>
                  <td className="value">- {formatMoney(bill.billDiscount, settings.currency)}</td>
                </tr>
              )}
              <tr className="total-row">
                <td className="label">Total</td>
                <td className="value">{formatMoney(bill.total, settings.currency)}</td>
              </tr>
              <tr className="paid-row">
                <td className="label">Paid Now</td>
                <td className="value">{formatMoney(bill.paidAmount, settings.currency)}</td>
              </tr>
              <tr className={bill.pendingAmount > 0 ? 'udhar-row' : 'clear-row'}>
                <td className="label">Remaining (Udhar)</td>
                <td className="value">{formatMoney(bill.pendingAmount, settings.currency)}</td>
              </tr>
            </tbody>
          </table>

          {bill.note && (
            <div style={{ fontSize: 11.5, color: '#334155', marginTop: 10, lineHeight: 1.4 }}>
              <strong>Note:</strong> {bill.note}
            </div>
          )}

          <div className="receipt-footer">
            <div>{settings.receiptFooter}</div>
            <div style={{ marginTop: 3 }}>@royal_smoke_point</div>
            <div style={{ marginTop: 4, fontSize: 10, color: '#64748b' }}>Made by Khisal Studio</div>
          </div>
        </div>

        <div className="row-2 mt-12">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={handleSavePng}>
            <Download size={15} /> {t('savePng')}
          </button>
          <button type="button" className="btn btn-cyan" disabled={busy} onClick={handleSharePng}>
            <Share2 size={15} /> {t('shareReceipt')}
          </button>
        </div>
      </div>
    </div>
  );
};
