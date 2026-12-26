import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { AppDatabase, Language } from '../types';
import { formatMoney, getBranchSummary } from './db';
import { evaluateLicenseStatus, formatShortDate } from './license';

const CHANNEL_ID = 'rsp_alerts';

// Fixed non-overlapping ID ranges so cancelling never deletes unrelated alerts
const ID_RENEWAL_START = 7000;   // 7000..7099  (7 days × 3/day)
const ID_LOCKED_NOW = 7100;      // 7100        (instant lock alert)
const ID_LOCKED_DAILY = 7101;    // 7101..7103  (12 PM, 5 PM, 9 PM)
const ID_SUPPLIER_START = 7200;  // 7200..7249  (daily unpaid supplier)
const ID_BRANCH_START = 7300;    // 7300..7349  (daily unpaid branch)
const ID_LOWSTOCK_NOW = 7350;    // 7350..7354  (instant low stock alert)
const ID_LOWSTOCK_START = 7355;  // 7355..7399  (daily 2 PM & 7 PM low stock alerts)
const ALL_MIN_ID = 7000;
const ALL_MAX_ID = 7400;

let channelReady = false;
let lastLockAlertKey = '';
const alertedLowStockMap = new Map<string, number>();

async function ensureHighPriorityChannel(): Promise<void> {
  if (!Capacitor.isNativePlatform() || channelReady) return;
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: 'Royal Smoke Point Alerts',
      description: 'Daily renewal, lock, branch udhar, and supplier payable alerts',
      importance: 5, // MAX/HIGH so notifications always pop up cleanly
      visibility: 1,
      sound: 'default',
      vibration: true,
    });
    channelReady = true;
  } catch {
    // Non-Android or older WebView
  }
}

/**
 * Requests Android 13+ notification permission on first launch
 * and prepares the high-priority alert channel.
 */
export async function requestNotificationPermissionIfNeeded(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const status = await LocalNotifications.checkPermissions();
    const granted =
      status.display === 'granted' ||
      (await LocalNotifications.requestPermissions()).display === 'granted';
    if (granted) {
      await ensureHighPriorityChannel();
    }
    return granted;
  } catch {
    return false;
  }
}

function getTexts(lang: Language) {
  if (lang === 'ru') {
    return {
      renewalTitle: (shop: string) => `${shop} — Renewal Reminder`,
      renewalBody: (cycle: string, expiry: string) =>
        `Cycle ${cycle} ki renewal key abhi nahi lagi. ${expiry} se pehle renew karein taake app lock na ho.`,
      lockedTitle: (shop: string) => `${shop} — App Lock Ho Gaya`,
      lockedExpired: (expiry: string) =>
        `App lock ho gaya hai kyunke monthly renewal (${expiry}) pending hai. Unlock ke liye key lagayein.`,
      lockedClock: () =>
        `App lock ho gaya hai kyunke mobile ki date/time ghalat hai. Sahi tareekh set karein.`,
      supplierTitle: (shop: string) => `${shop} — Supplier Payment Baqi`,
      supplierBody: (amount: string, supplier: string, item: string, date: string) =>
        `${amount} unpaid hai ${supplier} ko — Stock: ${item} (${date}).`,
      branchTitle: (shop: string) => `${shop} — Branch Udhar Baqi`,
      branchBody: (amount: string, branch: string, date: string) =>
        `${branch} se ${amount} abhi collect nahi hue (Bill date: ${date}).`,
      lowStockTitle: (shop: string) => `${shop} — Low Stock Alert`,
      lowStockBody: (name: string, qty: number, unit: string, threshold: number) =>
        `${name} kam reh gaya hai (${qty} ${unit} baqi, limit: ${threshold}).`,
    };
  }
  if (lang === 'ur') {
    return {
      renewalTitle: (shop: string) => `${shop} — تجدید کی یاد دہانی`,
      renewalBody: (cycle: string, expiry: string) =>
        `سائیکل ${cycle} کی چابی ابھی نہیں لگی۔ ایپ لاک ہونے سے بچنے کے لیے ${expiry} سے پہلے تجدید کریں۔`,
      lockedTitle: (shop: string) => `${shop} — ایپ لاک ہے`,
      lockedExpired: (expiry: string) =>
        `ماہانہ تجدید (${expiry}) باقی ہونے کی وجہ سے ایپ لاک ہو گئی ہے۔ ان لاک کرنے کے لیے چابی درج کریں۔`,
      lockedClock: () =>
        `فون کی تاریخ یا وقت غلط ہونے کی وجہ سے ایپ لاک ہو گئی ہے۔ برائے مہربانی صحیح تاریخ سیٹ کریں۔`,
      supplierTitle: (shop: string) => `${shop} — سپلائر ادائیگی باقی`,
      supplierBody: (amount: string, supplier: string, item: string, date: string) =>
        `${supplier} کو ${amount} ادا کرنے باقی ہیں — اسٹاک: ${item} (${date})۔`,
      branchTitle: (shop: string) => `${shop} — برانچ ادھار باقی`,
      branchBody: (amount: string, branch: string, date: string) =>
        `${branch} سے ${amount} ابھی وصول نہیں ہوئے (بل تاریخ: ${date})۔`,
      lowStockTitle: (shop: string) => `${shop} — کم اسٹاک الرٹ`,
      lowStockBody: (name: string, qty: number, unit: string, threshold: number) =>
        `${name} کم رہ گیا ہے (${qty} ${unit} باقی، حد: ${threshold})۔`,
    };
  }
  return {
    renewalTitle: (shop: string) => `${shop} — Renewal Reminder`,
    renewalBody: (cycle: string, expiry: string) =>
      `Monthly renewal key (${cycle}) is pending. Apply before ${expiry} to avoid app lock.`,
    lockedTitle: (shop: string) => `${shop} — App Locked`,
    lockedExpired: (expiry: string) =>
      `App is locked because the monthly renewal (${expiry}) is pending. Enter your renewal key to unlock.`,
    lockedClock: () =>
      `App is locked due to a phone date/time mismatch. Please restore the correct date and time.`,
    supplierTitle: (shop: string) => `${shop} — Supplier Payable Due`,
    supplierBody: (amount: string, supplier: string, item: string, date: string) =>
      `${amount} is unpaid to ${supplier} for ${item} of date ${date}.`,
    branchTitle: (shop: string) => `${shop} — Pending Collection`,
    branchBody: (amount: string, branch: string, date: string) =>
      `${amount} has not been collected from ${branch} (Bill date: ${date}).`,
    lowStockTitle: (shop: string) => `${shop} — Low Stock Alert`,
    lowStockBody: (name: string, qty: number, unit: string, threshold: number) =>
      `${name} is running low (${qty} ${unit} left, threshold: ${threshold}).`,
  };
}

/**
 * Syncs ALL scheduled Android local notifications in the user's preferred language:
 * 1. Renewal Reminders (7 days before expiry, 3× daily: 11 AM, 6 PM, 1 AM)
 * 2. App Lock Notifications (instant on-the-spot + 3× daily: 12 PM, 5 PM, 9 PM)
 * 3. Unpaid Supplier Payables (daily at 12:30 PM)
 * 4. Unpaid Branch Udhar (daily at 11:30 AM)
 */
export async function syncAllNotifications(
  db: AppDatabase,
  deviceCode: string = ''
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const perms = await LocalNotifications.checkPermissions();
    if (perms.display !== 'granted') return;
    await ensureHighPriorityChannel();

    // Clear our previous scheduled notifications so updates never duplicate
    const pending = await LocalNotifications.getPending();
    const toCancel = pending.notifications
      .filter((n) => n.id >= ALL_MIN_ID && n.id < ALL_MAX_ID)
      .map((n) => ({ id: n.id }));
    if (toCancel.length > 0) {
      await LocalNotifications.cancel({ notifications: toCancel });
    }

    const lang = db.settings.language || 'en';
    const shop = db.settings.shopName || 'Royal Smoke Point';
    const currency = db.settings.currency || 'Rs.';
    const tx = getTexts(lang);
    const status = evaluateLicenseStatus(db.license, deviceCode);
    const now = new Date();
    const schedules: Array<{
      id: number;
      title: string;
      body: string;
      channelId: string;
      schedule:
        | { at: Date; allowWhileIdle?: boolean }
        | { on: { hour: number; minute: number }; repeats: boolean; allowWhileIdle?: boolean };
    }> = [];

    // ------------------------------------------------------------------
    // 1. LOCKED: Instant on-the-spot notification + 3× daily (12 PM, 5 PM, 9 PM)
    // ------------------------------------------------------------------
    if (status.isLocked) {
      const reasonBody = status.isClockTampered
        ? tx.lockedClock()
        : tx.lockedExpired(status.activeUntilFormatted);
      const lockKey = `${status.isClockTampered ? 'clock' : 'exp'}|${status.activeUntilFormatted}|${lang}`;

      if (lastLockAlertKey !== lockKey) {
        lastLockAlertKey = lockKey;
        schedules.push({
          id: ID_LOCKED_NOW,
          title: tx.lockedTitle(shop),
          body: reasonBody,
          channelId: CHANNEL_ID,
          schedule: { at: new Date(Date.now() + 1500), allowWhileIdle: true },
        });
      }

      const lockHours = [
        { hour: 12, minute: 0 },
        { hour: 17, minute: 0 },
        { hour: 21, minute: 0 },
      ];
      lockHours.forEach((time, idx) => {
        schedules.push({
          id: ID_LOCKED_DAILY + idx,
          title: tx.lockedTitle(shop),
          body: reasonBody,
          channelId: CHANNEL_ID,
          schedule: { on: time, repeats: true, allowWhileIdle: true },
        });
      });
    } else {
      lastLockAlertKey = '';

      // ------------------------------------------------------------------
      // 2. RENEWAL REMINDERS: 7 days before expiry (7th–14th), 3× daily (11 AM, 6 PM, 1 AM)
      // ------------------------------------------------------------------
      const expiry = new Date(db.license.activeUntil);
      const needsRenewal = db.license.lastAppliedCycle < status.nextCycleId;
      if (needsRenewal) {
        let seq = 0;
        // 14-hr pattern: 11:00 AM, 6:00 PM (18:00), and 1:00 AM (next morning)
        const renewalTimes = [
          { dayOffset: 0, hour: 11, minute: 0 },
          { dayOffset: 0, hour: 18, minute: 0 },
          { dayOffset: 1, hour: 1, minute: 0 },
        ];
        for (let day = 7; day <= 14; day++) {
          for (const rt of renewalTimes) {
            const fireAt = new Date(
              expiry.getFullYear(),
              expiry.getMonth(),
              day + rt.dayOffset,
              rt.hour,
              rt.minute,
              0
            );
            if (fireAt.getTime() > now.getTime() && seq < 90) {
              schedules.push({
                id: ID_RENEWAL_START + seq,
                title: tx.renewalTitle(shop),
                body: tx.renewalBody(status.nextCycleId, status.activeUntilFormatted),
                channelId: CHANNEL_ID,
                schedule: { at: fireAt, allowWhileIdle: true },
              });
              seq++;
            }
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // 3. UNPAID SUPPLIER PAYABLES (daily at 12:30 PM)
    // ------------------------------------------------------------------
    const unpaidStockIns = db.stockIns
      .map((s) => ({ record: s, due: Math.max(0, s.totalCost - s.paidAmount) }))
      .filter((x) => x.due > 0)
      .slice(0, 5);

    unpaidStockIns.forEach((entry, idx) => {
      const itemName = entry.record.items[0]?.productName || 'Stock';
      const dateStr = formatShortDate(entry.record.date);
      schedules.push({
        id: ID_SUPPLIER_START + idx,
        title: tx.supplierTitle(shop),
        body: tx.supplierBody(
          formatMoney(entry.due, currency),
          entry.record.supplierName,
          itemName,
          dateStr
        ),
        channelId: CHANNEL_ID,
        schedule: {
          on: { hour: 12, minute: 30 + idx },
          repeats: true,
          allowWhileIdle: true,
        },
      });
    });

    // ------------------------------------------------------------------
    // 4. UNPAID BRANCH UDHAR (daily at 11:30 AM)
    // ------------------------------------------------------------------
    const unpaidBranches = db.branches
      .map((br) => {
        const summary = getBranchSummary(db, br.id);
        const oldestUnpaidBill = db.bills
          .filter((b) => b.branchId === br.id && b.pendingAmount > 0)
          .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())[0];
        return {
          branch: br,
          pending: summary.pendingBalance,
          billDate: oldestUnpaidBill ? formatShortDate(oldestUnpaidBill.date) : '—',
        };
      })
      .filter((x) => x.pending > 0)
      .slice(0, 5);

    unpaidBranches.forEach((entry, idx) => {
      schedules.push({
        id: ID_BRANCH_START + idx,
        title: tx.branchTitle(shop),
        body: tx.branchBody(
          formatMoney(entry.pending, currency),
          entry.branch.shopName,
          entry.billDate
        ),
        channelId: CHANNEL_ID,
        schedule: {
          on: { hour: 11, minute: 30 + idx },
          repeats: true,
          allowWhileIdle: true,
        },
      });
    });

    // ------------------------------------------------------------------
    // 5. LOW STOCK ALERTS (instant on-the-spot + 2× daily: 2 PM & 7 PM)
    // ------------------------------------------------------------------
    const lowStockItems = db.products
      .filter((p) => p.quantity <= p.lowStockThreshold)
      .slice(0, 5);

    const activeLowIds = new Set(lowStockItems.map((p) => p.id));
    for (const prevId of Array.from(alertedLowStockMap.keys())) {
      if (!activeLowIds.has(prevId)) alertedLowStockMap.delete(prevId);
    }

    lowStockItems.forEach((item, idx) => {
      const prevQty = alertedLowStockMap.get(item.id);
      // Fire instant on-the-spot alert when product newly becomes low or drops further
      if (prevQty === undefined || item.quantity < prevQty) {
        alertedLowStockMap.set(item.id, item.quantity);
        schedules.push({
          id: ID_LOWSTOCK_NOW + idx,
          title: tx.lowStockTitle(shop),
          body: tx.lowStockBody(item.name, item.quantity, item.unit, item.lowStockThreshold),
          channelId: CHANNEL_ID,
          schedule: { at: new Date(Date.now() + 1500 + idx * 400), allowWhileIdle: true },
        });
      }

      // Daily reminders at 2:00 PM (14:00) and 7:00 PM (19:00) until restocked
      const dailyTimes = [
        { hour: 14, minute: idx },
        { hour: 19, minute: idx },
      ];
      dailyTimes.forEach((time, tIdx) => {
        schedules.push({
          id: ID_LOWSTOCK_START + idx * 2 + tIdx,
          title: tx.lowStockTitle(shop),
          body: tx.lowStockBody(item.name, item.quantity, item.unit, item.lowStockThreshold),
          channelId: CHANNEL_ID,
          schedule: { on: time, repeats: true, allowWhileIdle: true },
        });
      });
    });

    if (schedules.length > 0) {
      await LocalNotifications.schedule({ notifications: schedules });
    }
  } catch {
    // Never crash UI if notification API is unavailable
  }
}

/** Backwards-compatible helper name for older imports */
export const syncRenewalReminderNotifications = async (
  _license: unknown,
  _shopName: string,
  _deviceCode?: string
) => {
  // Handled by syncAllNotifications(db, deviceCode)
};
