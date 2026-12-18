import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff, KeyRound, Loader2, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/auth.api';

export const TwoFactorSettingsCard: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [disableMode, setDisableMode] = useState(false);
  const [passwordActual, setPasswordActual] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    authApi
      .getTwoFactorStatus()
      .then((res) => {
        if (mounted) setEnabled(Boolean(res?.enabled));
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleStartSetup = async () => {
    setBusy(true);
    try {
      const res = await authApi.setupTwoFactor();
      setSetupData(res);
      setCode('');
    } catch (err: any) {
      toast.error(err?.message || 'No se pudo iniciar la configuración 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.trim().length !== 6) {
      toast.error('Ingresa el código de 6 dígitos de Google Authenticator.');
      return;
    }
    setBusy(true);
    try {
      const res = await authApi.enableTwoFactor(code.trim());
      setEnabled(true);
      setSetupData(null);
      setCode('');
      toast.success(res.message || 'Verificación en 2 pasos activada.');
    } catch (err: any) {
      toast.error(err?.message || 'Código inválido o expirado.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordActual || code.trim().length !== 6) {
      toast.error('Ingresa tu contraseña actual y el código de 6 dígitos.');
      return;
    }
    setBusy(true);
    try {
      const res = await authApi.disableTwoFactor(passwordActual, code.trim());
      setEnabled(false);
      setDisableMode(false);
      setPasswordActual('');
      setCode('');
      toast.success(res.message || 'Verificación en 2 pasos desactivada.');
    } catch (err: any) {
      toast.error(err?.message || 'No se pudo desactivar 2FA.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs mt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center border ${
              enabled
                ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            {enabled ? <ShieldCheck className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-extrabold text-slate-900 m-0">
                Verificación en 2 Pasos (Google Authenticator)
              </h3>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  enabled
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {loading ? 'Verificando...' : enabled ? 'Activa' : 'Opcional (Inactiva)'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 mb-0">
              Protege tu cuenta administrativa exigiendo un código de 6 dígitos de tu teléfono al iniciar sesión.
            </p>
          </div>
        </div>

        {!loading && !enabled && !setupData && (
          <button
            type="button"
            disabled={busy}
            onClick={handleStartSetup}
            className="btn btn-primary btn-sm"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            <span>Activar 2FA</span>
          </button>
        )}

        {!loading && enabled && !disableMode && (
          <button
            type="button"
            onClick={() => {
              setDisableMode(true);
              setCode('');
              setPasswordActual('');
            }}
            className="btn btn-outline btn-sm text-rose-600 border-rose-200 hover:bg-rose-50"
          >
            <ShieldOff className="w-4 h-4" />
            <span>Desactivar 2FA</span>
          </button>
        )}
      </div>

      {setupData && (
        <form onSubmit={handleEnable} className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-[170px_1fr] gap-5 items-center">
          <div className="flex flex-col items-center justify-center bg-slate-50 border border-slate-200 rounded-xl p-3">
            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=148x148&data=${encodeURIComponent(setupData.otpauthUrl)}`}
              alt="QR Google Authenticator"
              className="w-36 h-36 rounded-lg bg-white p-1"
            />
          </div>
          <div className="space-y-3">
            <div className="text-xs text-slate-600 leading-relaxed">
              <strong>1.</strong> Abre <b>Google Authenticator</b> en tu teléfono y escanea el código QR (o ingresa la clave manual):
            </div>
            <div className="font-mono text-xs font-bold bg-slate-100 text-slate-800 px-3 py-2 rounded-lg border border-slate-200 select-all inline-block">
              {setupData.secret}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                2. Ingresa el código de 6 dígitos que muestra la app
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  className="w-40 text-center font-mono text-lg font-extrabold tracking-widest border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="submit"
                  disabled={busy || code.length !== 6}
                  className="btn btn-primary btn-sm"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  <span>Confirmar y Activar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSetupData(null)}
                  className="btn btn-outline btn-sm"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {disableMode && (
        <form onSubmit={handleDisable} className="mt-4 pt-4 border-t border-slate-100 space-y-3 max-w-md">
          <p className="text-xs text-rose-700 font-semibold m-0">
            Para desactivar la verificación en 2 pasos, confirma tu contraseña actual y el código vigente de Google Authenticator.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Contraseña actual</label>
              <input
                type="password"
                value={passwordActual}
                onChange={(e) => setPasswordActual(e.target.value)}
                required
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Código 6 dígitos</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                required
                className="w-full font-mono text-center font-bold tracking-widest border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy || !passwordActual || code.length !== 6}
              className="btn btn-sm bg-rose-600 hover:bg-rose-700 text-white border-0"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldOff className="w-4 h-4" />}
              <span>Confirmar Desactivación</span>
            </button>
            <button type="button" onClick={() => setDisableMode(false)} className="btn btn-outline btn-sm">
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
