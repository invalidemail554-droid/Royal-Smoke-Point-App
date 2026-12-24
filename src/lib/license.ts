import { Device } from '@capacitor/device';
import type { LicenseState } from '../types';

/**
 * Offline Device-Bound Monthly Auth PIN Verification
 * --------------------------------------------------
 * Matches Key Calculator/index.html byte-for-byte.
 * NO generator UI is exposed inside the client APK.
 *
 * Exact Billing Cycle Rule (`cycle_id`):
 * - Fresh install starts LOCKED on Day 1 until activated with a Device-Bound PIN.
 * - `cycle_id = "YYYY-MM"` (e.g. "2027-01") unlocks the exact active window:
 *     2027-01-15 00:00:00.000  -->  2027-02-14 23:59:59.999
 * - Reminder period: 7th through 14th (inclusive) of the expiry month whenever
 *   `lastAppliedCycle < requiredCycleForExpiry`.
 * - Lock triggers on the 15th (`now > activeUntil`).
 * - Pre-expiry advance renewal: entering the valid PIN for the next cycle
 *   before the 15th smoothly extends `activeUntil` to the next month's 14th
 *   without locking, and records `lastAppliedCycle` to block reuse.
 */

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const SECRET_SALT = 'RSP-K9x!2026#Vault$SmokePoint@OfflineKey';
const CLOCK_GRACE_MS = 60 * 60 * 1000; // 1 hour grace buffer for minor drift / timezone sync
const FUTURE_JUMP_WARN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const FALLBACK_DEVICE_KEY = 'rsp_device_fallback_v1';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function normalizePin(pin: string): string {
  return String(pin || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function formatPinDisplay(raw8: string): string {
  const clean = normalizePin(raw8).slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

/** Constant-time string comparison to avoid timing leaks */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function sha256Bytes(bytes: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const l = bytes.length;
  const bitLen = l * 8;
  const padLen = (l + 9 + 63) & ~63;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[l] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 4, bitLen >>> 0, false);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);

  let H0 = 0x6a09e667, H1 = 0xbb67ae85, H2 = 0x3c6ef372, H3 = 0xa54ff53a;
  let H4 = 0x510e527f, H5 = 0x9b05688c, H6 = 0x1f83d9ab, H7 = 0x5be0cd19;
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let i = 0; i < padLen; i += 64) {
    for (let t = 0; t < 16; t++) W[t] = view.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }
    let a = H0, b = H1, c = H2, d = H3, e = H4, f = H5, g = H6, h = H7;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const T1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const T2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + T1) >>> 0; d = c; c = b; b = a; a = (T1 + T2) >>> 0;
    }
    H0 = (H0 + a) >>> 0; H1 = (H1 + b) >>> 0; H2 = (H2 + c) >>> 0; H3 = (H3 + d) >>> 0;
    H4 = (H4 + e) >>> 0; H5 = (H5 + f) >>> 0; H6 = (H6 + g) >>> 0; H7 = (H7 + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  [H0, H1, H2, H3, H4, H5, H6, H7].forEach((val, idx) => ov.setUint32(idx * 4, val, false));
  return out;
}

function hmacSha256(keyStr: string, msgStr: string): Uint8Array {
  const enc = new TextEncoder();
  let key: Uint8Array = enc.encode(keyStr);
  if (key.length > 64) key = sha256Bytes(key);
  const kPad = new Uint8Array(64);
  kPad.set(key);
  const iPad = new Uint8Array(64);
  const oPad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    iPad[i] = kPad[i] ^ 0x36;
    oPad[i] = kPad[i] ^ 0x5c;
  }
  const msg = enc.encode(msgStr);
  const inner = new Uint8Array(64 + msg.length);
  inner.set(iPad);
  inner.set(msg, 64);
  const innerHash = sha256Bytes(inner);
  const outer = new Uint8Array(64 + 32);
  outer.set(oPad);
  outer.set(innerHash, 64);
  return sha256Bytes(outer);
}

/**
 * Derives an unambiguous 8-character Device Code (`XXXX-XXXX`) from the hardware
 * Android ID (via @capacitor/device) or a persistent browser fallback ID.
 */
export async function getDeviceCode(): Promise<string> {
  let rawId = '';
  try {
    const info = await Device.getId();
    rawId = info?.identifier || '';
  } catch {
    rawId = '';
  }
  if (!rawId) {
    try {
      rawId = localStorage.getItem(FALLBACK_DEVICE_KEY) || '';
      if (!rawId) {
        rawId = `WEB-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(FALLBACK_DEVICE_KEY, rawId);
      }
    } catch {
      rawId = 'RSP-OFFLINE-DEVICE';
    }
  }
  const digest = sha256Bytes(new TextEncoder().encode(`RSP-DEV|${rawId.trim()}`));
  let raw8 = '';
  for (let i = 0; i < 8; i++) {
    raw8 += ALPHABET[digest[i] % ALPHABET.length];
  }
  return formatPinDisplay(raw8);
}

function computeExpectedRaw(
  shopCode: string,
  deviceCode: string,
  targetMonth: string,
  secretSalt: string
): string {
  const cleanDev = normalizePin(deviceCode);
  const payload = `${shopCode.trim().toUpperCase()}|${cleanDev}|${targetMonth.trim()}`;
  const mac = hmacSha256(secretSalt, payload);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += ALPHABET[mac[i] % ALPHABET.length];
  }
  return raw;
}

/**
 * Verifies a user-supplied device-bound monthly PIN offline using constant-time comparison.
 */
export function verifyMonthlyPin(
  inputPin: string,
  shopCode: string,
  deviceCode: string,
  targetMonth: string,
  secretSalt: string = SECRET_SALT
): boolean {
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) return false;
  const cleanDev = normalizePin(deviceCode);
  if (cleanDev.length !== 8) return false;
  const actual = normalizePin(inputPin);
  if (actual.length !== 8) return false;
  const expected = computeExpectedRaw(shopCode, cleanDev, targetMonth, secretSalt);
  return constantTimeEqual(actual, expected);
}

/** Returns "YYYY-MM" for a given Date */
export function getYearMonth(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

/** Returns the cycle_id whose window [15th -> next 14th] covers `now` */
export function getActiveCycleForDate(now: Date = new Date()): string {
  const ym = getYearMonth(now);
  return now.getDate() <= 14 ? shiftCycleId(ym, -1) : ym;
}

/** Adds deltaMonths to a "YYYY-MM" cycle_id */
export function shiftCycleId(cycleId: string, deltaMonths: number): string {
  const [y, m] = cycleId.split('-').map(Number);
  const total = y * 12 + (m - 1) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${pad2(nm)}`;
}

/**
 * Exact window end for a cycle_id:
 *   cycle "2027-01" -> activeUntil = 2027-02-14 23:59:59.999 local time
 */
export function getActiveUntilForCycle(cycleId: string): Date {
  const nextCycle = shiftCycleId(cycleId, 1);
  const [y, m] = nextCycle.split('-').map(Number);
  return new Date(y, m - 1, 14, 23, 59, 59, 999);
}

/**
 * Initial license state for a fresh install (Option A — Strict Day-1 Lock):
 * Starts locked until activated with a Device-Bound key for this phone.
 */
export function createInitialLicenseState(now: Date = new Date()): LicenseState {
  return {
    shopCode: 'RSP',
    boundDeviceCode: '',
    lastAppliedCycle: '',
    activeUntil: new Date(0).toISOString(),
    lastSeenTimestamp: now.getTime(),
  };
}

/** Returns the cycle_id required next */
export function getNextRequiredCycle(
  license: LicenseState,
  currentDeviceCode: string = '',
  now: Date = new Date()
): string {
  const cleanDev = normalizePin(currentDeviceCode);
  const isBound =
    Boolean(license.boundDeviceCode) &&
    Boolean(license.lastAppliedCycle) &&
    (!cleanDev || license.boundDeviceCode === cleanDev);
  if (!isBound) {
    return getActiveCycleForDate(now);
  }
  const expiry = new Date(license.activeUntil);
  return isNaN(expiry.getTime()) ? getActiveCycleForDate(now) : getYearMonth(expiry);
}

/** Format ISO date nicely like "14 Feb 2027" */
export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export interface LicenseStatus {
  isUnactivated: boolean;
  isClockTampered: boolean;
  isExpired: boolean;
  isLocked: boolean;
  showReminder: boolean; // true from 7th to 14th when next renewal isn't applied yet
  daysLeft: number;
  nextCycleId: string;
  activeUntilFormatted: string;
  futureJumpWarning: boolean;
}

export function evaluateLicenseStatus(
  license: LicenseState,
  currentDeviceCode: string = '',
  now: Date = new Date()
): LicenseStatus {
  const nowMs = now.getTime();
  const activeUntilDate = new Date(license.activeUntil);
  const activeUntilMs = activeUntilDate.getTime();
  const cleanDev = normalizePin(currentDeviceCode);

  const isUnactivated =
    !license.boundDeviceCode ||
    !license.lastAppliedCycle ||
    (cleanDev.length === 8 && license.boundDeviceCode !== cleanDev);

  const isClockTampered = !isUnactivated && nowMs + CLOCK_GRACE_MS < license.lastSeenTimestamp;
  const futureJumpWarning = !isUnactivated && nowMs - license.lastSeenTimestamp > FUTURE_JUMP_WARN_MS;
  const isExpired = isUnactivated || nowMs > activeUntilMs;
  const isLocked = isClockTampered || isExpired;

  const msLeft = activeUntilMs - nowMs;
  const daysLeft = isUnactivated ? 0 : Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
  const nextCycleId = getNextRequiredCycle(license, currentDeviceCode, now);

  // Reminder runs daily from the 7th through the 14th of the month matching activeUntil
  const sameExpiryMonth =
    now.getFullYear() === activeUntilDate.getFullYear() &&
    now.getMonth() === activeUntilDate.getMonth();
  const showReminder =
    !isExpired &&
    !isClockTampered &&
    sameExpiryMonth &&
    now.getDate() >= 7 &&
    now.getDate() <= 14 &&
    license.lastAppliedCycle < nextCycleId;

  return {
    isUnactivated,
    isClockTampered,
    isExpired,
    isLocked,
    showReminder,
    daysLeft,
    nextCycleId,
    activeUntilFormatted: isUnactivated ? 'Not Activated' : formatShortDate(license.activeUntil),
    futureJumpWarning,
  };
}

export interface RenewalResult {
  ok: boolean;
  reason?: 'INVALID_PIN' | 'ALREADY_APPLIED' | 'INVALID_CYCLE';
  newLicense?: LicenseState;
  appliedCycle?: string;
}

/**
 * Attempts to apply a device-bound monthly renewal PIN (supports Day-1 activation,
 * post-expiry unlock, AND pre-expiry advance renewal).
 */
export function attemptApplyRenewalPin(
  license: LicenseState,
  inputPin: string,
  currentDeviceCode: string,
  targetCycleId?: string,
  now: Date = new Date()
): RenewalResult {
  const cleanPin = normalizePin(inputPin);
  const cleanDev = normalizePin(currentDeviceCode);
  if (cleanPin.length !== 8 || cleanDev.length !== 8) {
    return { ok: false, reason: 'INVALID_PIN' };
  }

  const sameDevice = license.boundDeviceCode === cleanDev;

  const candidates: string[] = [];
  if (targetCycleId && /^\d{4}-\d{2}$/.test(targetCycleId)) {
    candidates.push(targetCycleId);
  } else {
    const nextFromExpiry = getNextRequiredCycle(license, currentDeviceCode, now);
    const activeCal = getActiveCycleForDate(now);
    const nextCal = shiftCycleId(activeCal, 1);
    for (const c of [nextFromExpiry, activeCal, nextCal]) {
      if (!candidates.includes(c)) candidates.push(c);
    }
  }

  for (const cycle of candidates) {
    if (verifyMonthlyPin(cleanPin, license.shopCode, cleanDev, cycle)) {
      if (sameDevice && license.lastAppliedCycle && cycle <= license.lastAppliedCycle) {
        return { ok: false, reason: 'ALREADY_APPLIED' };
      }
      const newActiveUntil = getActiveUntilForCycle(cycle);
      // Keep whichever expiry is later when extending on the same device
      const currentUntil = sameDevice ? new Date(license.activeUntil) : new Date(0);
      const finalUntil =
        newActiveUntil.getTime() > currentUntil.getTime() ? newActiveUntil : currentUntil;

      return {
        ok: true,
        appliedCycle: cycle,
        newLicense: {
          ...license,
          boundDeviceCode: cleanDev,
          lastAppliedCycle: cycle,
          activeUntil: finalUntil.toISOString(),
          lastSeenTimestamp: Math.max(sameDevice ? license.lastSeenTimestamp : 0, now.getTime()),
          activatedAt: now.toISOString(),
        },
      };
    }
  }

  // Explicitly detect if user pasted the previously used cycle key on the same device
  if (
    sameDevice &&
    license.lastAppliedCycle &&
    verifyMonthlyPin(cleanPin, license.shopCode, cleanDev, license.lastAppliedCycle)
  ) {
    return { ok: false, reason: 'ALREADY_APPLIED' };
  }

  return { ok: false, reason: 'INVALID_PIN' };
}
