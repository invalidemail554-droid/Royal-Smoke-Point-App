import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { LicenseState } from '../types';
import { evaluateLicenseStatus } from './license';

const REMINDER_BASE_ID = 7000;

/**
 * Requests Android 13+ notification permission on first launch.
 * Gracefully no-ops in browser previews.
 */
export async function requestNotificationPermissionIfNeeded(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display === 'granted') return true;
    const req = await LocalNotifications.requestPermissions();
    return req.display === 'granted';
  } catch {
    return false;
  }
}

/**
 * Schedules daily renewal reminder notifications from the 7th to the 14th
 * of the month matching activeUntil (until that cycle's key is applied).
 */
export async function syncRenewalReminderNotifications(
  license: LicenseState,
  shopName: string,
  deviceCode: string = ''
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const perms = await LocalNotifications.checkPermissions();
    if (perms.display !== 'granted') return;

    // Cancel any previously scheduled renewal reminders
    const pending = await LocalNotifications.getPending();
    const toCancel = pending.notifications
      .filter((n) => n.id >= REMINDER_BASE_ID && n.id < REMINDER_BASE_ID + 20)
      .map((n) => ({ id: n.id }));
    if (toCancel.length > 0) {
      await LocalNotifications.cancel({ notifications: toCancel });
    }

    const status = evaluateLicenseStatus(license, deviceCode);
    if (status.isExpired) return;

    const expiry = new Date(license.activeUntil);
    const now = new Date();
    const notifications = [];

    for (let day = 7; day <= 14; day++) {
      const fireAt = new Date(expiry.getFullYear(), expiry.getMonth(), day, 10, 0, 0);
      if (fireAt.getTime() > now.getTime()) {
        notifications.push({
          id: REMINDER_BASE_ID + day,
          title: `${shopName} — Renewal Reminder`,
          body: `Monthly renewal key (${status.nextCycleId}) is pending. Apply before 15th to avoid app lock.`,
          schedule: { at: fireAt },
        });
      }
    }

    if (notifications.length > 0) {
      await LocalNotifications.schedule({ notifications });
    }
  } catch {
    // Never crash UI if notification API is unavailable
  }
}
