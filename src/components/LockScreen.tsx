import React, { useState } from 'react';
import { Check, Copy, Download, KeyRound, ShieldAlert } from 'lucide-react';
import logoUrl from '../assets/logo.png';
import type { LicenseStatus } from '../lib/license';
import type { SecurityConfig } from '../types';

interface LockScreenProps {
  status: LicenseStatus;
  deviceCode: string;
  security: SecurityConfig;
  t: (key: string, vars?: Record<string, string>) => string;
  onUnlockWithKey: (pin: string, targetCycle: string) => { ok: boolean; message: string };
  onResetClockByOwner: () => void;
  onExportSafeBackup: () => void;
}

export const LockScreen: React.FC<LockScreenProps> = ({
  status,
  deviceCode,
  security,
  t,
  onUnlockWithKey,
  onResetClockByOwner,
  onExportSafeBackup,
}) => {
  const [pin, setPin] = useState('');
  const [targetCycle, setTargetCycle] = useState(status.nextCycleId);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [a1, setA1] = useState('');
  const [a2, setA2] = useState('');

  const handleCopyDevice = async () => {
    try {
      await navigator.clipboard.writeText(deviceCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore if clipboard blocked
    }
  };

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onUnlockWithKey(pin, targetCycle);
    setMsg({ ok: res.ok, text: res.message });
    if (res.ok) setPin('');
  };

  const handleOwnerReset = (e: React.FormEvent) => {
    e.preventDefault();
    // Strictly case-sensitive exact match
    if (a1 === security.recoveryA1 && a2 === security.recoveryA2) {
      onResetClockByOwner();
    } else {
      setMsg({ ok: false, text: 'Recovery answers do not match (strictly case-sensitive).' });
    }
  };

  const titleText = status.isClockTampered
    ? t('clockTamperTitle')
    : status.isUnactivated
      ? t('activationRequiredTitle')
      : t('lockedTitle');

  const descText = status.isClockTampered
    ? t('clockTamperMsg')
    : status.isUnactivated
      ? t('activationRequiredMsg')
      : t('expiredMsg');

  return (
    <div className="lock-screen">
      <div className="lock-card">
        <img src={logoUrl} alt="Royal Smoke Point" className="lock-logo" />
        <div className="badge badge-danger mb-8" style={{ marginBottom: 10 }}>
          <ShieldAlert size={12} /> {titleText}
        </div>
        <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 6 }}>
          {titleText}
        </h2>
        <p className="muted" style={{ fontSize: 12.5, marginBottom: 14 }}>
          {descText}
        </p>

        <div className="card-sm mb-8" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, textAlign: 'left', marginBottom: 14 }}>
          <div>
            <div className="muted" style={{ fontSize: 11 }}>{t('deviceCodeLabel')}</div>
            <div style={{ fontFamily: 'monospace', fontSize: 17, fontWeight: 800, color: 'var(--cyan)', letterSpacing: '0.08em' }}>
              {deviceCode}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyDevice}>
            {copied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
            {copied ? 'Copied' : t('copyCode')}
          </button>
        </div>

        {!showRecovery ? (
          <form onSubmit={handleUnlock} style={{ textAlign: 'left' }}>
            <div className="field">
              <label>{t('nextCycle')} (YYYY-MM)</label>
              <input
                type="month"
                value={targetCycle}
                onChange={(e) => setTargetCycle(e.target.value)}
              />
            </div>
            <div className="field">
              <label>{t('licenseSettings')}</label>
              <input
                type="text"
                placeholder={t('activationKeyPlaceholder')}
                value={pin}
                onChange={(e) => setPin(e.target.value.toUpperCase())}
                style={{ textAlign: 'center', fontFamily: 'monospace', fontSize: 18, fontWeight: 800, letterSpacing: '0.1em' }}
              />
            </div>
            {msg && (
              <div
                className={msg.ok ? 'text-ok' : 'text-danger'}
                style={{ fontSize: 12, marginBottom: 10, textAlign: 'center' }}
              >
                {msg.text}
              </div>
            )}
            <button type="submit" className="btn btn-primary btn-full">
              <KeyRound size={16} /> {t('unlockBtn')}
            </button>
          </form>
        ) : (
          <form onSubmit={handleOwnerReset} style={{ textAlign: 'left' }}>
            <p className="text-gold" style={{ fontSize: 12, marginBottom: 10 }}>{t('recoveryHint')}</p>
            <div className="field">
              <label>{security.recoveryQ1}</label>
              <input type="text" value={a1} onChange={(e) => setA1(e.target.value)} />
            </div>
            <div className="field">
              <label>{security.recoveryQ2}</label>
              <input type="text" value={a2} onChange={(e) => setA2(e.target.value)} />
            </div>
            {msg && (
              <div className={msg.ok ? 'text-ok' : 'text-danger'} style={{ fontSize: 12, marginBottom: 10 }}>
                {msg.text}
              </div>
            )}
            <div className="row-2">
              <button type="button" className="btn btn-ghost" onClick={() => setShowRecovery(false)}>
                {t('cancel')}
              </button>
              <button type="submit" className="btn btn-primary">{t('resetClockBtn')}</button>
            </div>
          </form>
        )}

        <div className="mt-12" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button type="button" className="btn btn-cyan btn-full" onClick={onExportSafeBackup}>
            <Download size={15} /> {t('exportSafeBackup')}
          </button>
          {status.isClockTampered && !showRecovery && (
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-full"
              onClick={() => {
                setMsg(null);
                setShowRecovery(true);
              }}
            >
              {t('resetClockBtn')}
            </button>
          )}
        </div>
        <div className="muted mt-12" style={{ fontSize: 11, letterSpacing: '0.03em' }}>
          Made by <strong className="text-gold">Khisal Studio</strong>
        </div>
      </div>
    </div>
  );
};
