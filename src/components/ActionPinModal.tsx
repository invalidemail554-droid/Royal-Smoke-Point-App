import React, { useState } from 'react';
import { Lock, X } from 'lucide-react';
import { useBackHandler } from '../lib/backHandler';

interface ActionPinModalProps {
  title: string;
  subtitle: string;
  expectedPin: string;
  verifyLabel: string;
  cancelLabel: string;
  invalidLabel: string;
  onSuccess: () => void;
  onCancel: () => void;
}

export const ActionPinModal: React.FC<ActionPinModalProps> = ({
  title,
  subtitle,
  expectedPin,
  verifyLabel,
  cancelLabel,
  invalidLabel,
  onSuccess,
  onCancel,
}) => {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  useBackHandler(true, onCancel);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pin === expectedPin) {
      setErr('');
      onSuccess();
    } else {
      setErr(invalidLabel);
      setPin('');
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 360 }}>
        <div className="modal-header">
          <div className="flex gap-8" style={{ alignItems: 'center' }}>
            <Lock size={18} className="text-gold" />
            <span className="modal-title">{title}</span>
          </div>
          <button className="icon-btn" type="button" onClick={onCancel}>
            <X size={16} />
          </button>
        </div>
        <p className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>{subtitle}</p>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="•••••"
              style={{ textAlign: 'center', fontSize: 22, letterSpacing: '0.35em', fontWeight: 800 }}
            />
          </div>
          {err && <div className="text-danger" style={{ fontSize: 12, marginBottom: 10 }}>{err}</div>}
          <div className="row-2">
            <button type="button" className="btn btn-ghost" onClick={onCancel}>{cancelLabel}</button>
            <button type="submit" className="btn btn-primary">{verifyLabel}</button>
          </div>
        </form>
      </div>
    </div>
  );
};
