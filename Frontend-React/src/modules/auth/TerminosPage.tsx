import React from 'react';
import { Link } from 'react-router-dom';
import { FileText, ArrowLeft, ShieldCheck, Users, Mail, Copyright, Scale } from 'lucide-react';

export const TerminosPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 py-10 px-4">
      <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-10 space-y-6">
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
              <FileText className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 m-0">Términos de Servicio — TrazaLac</h1>
              <p className="text-xs text-slate-500 m-0">Última actualización: Diciembre 2026 · Plataforma SaaS B2B de Trazabilidad Láctea</p>
            </div>
          </div>
          <Link to="/login" className="btn btn-outline btn-sm">
            <ArrowLeft className="w-4 h-4" /> Volver
          </Link>
        </div>

        <section className="space-y-2 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-600" /> 1. Uso exclusivo empresarial (B2B) y mayores de edad
          </h2>
          <p>
            <strong>TrazaLac</strong> (Web, PWA y App Móvil <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">com.trazalac.app</code>) es una plataforma de software empresarial destinada exclusivamente a compañías de transporte, receptorías, fincas y plantas lácteas, así como a sus empleados y contratistas autorizados <strong>mayores de 18 años</strong>.
          </p>
          <p>
            El servicio <strong>no está dirigido a menores de edad</strong> y no recopila intencionalmente datos personales de menores (en cumplimiento con estándares internacionales de protección infantil como COPPA). Las cuentas de acceso son creadas y administradas exclusivamente por cada empresa cliente.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" /> 2. Propiedad de los datos y aislamiento por empresa
          </h2>
          <p>
            Toda la información operativa, contable, fotográfica y de trazabilidad registrada en TrazaLac pertenece exclusivamente a la empresa cliente contratante. Cada empresa opera en una base de datos aislada y administra sus propios roles y permisos de acceso.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Copyright className="w-4 h-4 text-emerald-600" /> 3. Contenido subido, licencias y derechos de autor (DMCA)
          </h2>
          <p>
            Las fotografías de recibos, evidencias operativas, logotipos y documentos cargados por los usuarios son responsabilidad de la empresa cliente, quien declara contar con derechos de uso sobre dichos materiales.
          </p>
          <p>
            Ante cualquier notificación fundada de infracción de derechos de autor o propiedad intelectual (procedimiento tipo DMCA), el equipo de soporte de <strong>2olutionov / TrazaLac</strong> evaluará y retirará o restringirá el acceso al contenido señalado de manera oportuna.
          </p>
          <p className="text-xs text-slate-500">
            Activos visuales y tipografías de la plataforma utilizan exclusivamente licencias comerciales abiertas verificadas (Inter y Outfit bajo SIL Open Font License 1.1; Lucide bajo licencia ISC; Font Awesome Free bajo CC BY 4.0 / MIT).
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Mail className="w-4 h-4 text-emerald-600" /> 4. Notificaciones operativas y comunicaciones
          </h2>
          <p>
            TrazaLac envía notificaciones transaccionales y operativas (alertas de tickets, recibos, liquidaciones, actualizaciones de app y seguridad) estrictamente vinculadas al uso del sistema. Cualquier comunicación promocional o informativa opcional incluirá un mecanismo claro para darse de baja (anti-spam) y podrá desactivarse desde la administración de la empresa.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Scale className="w-4 h-4 text-emerald-600" /> 5. Seguridad, disponibilidad y soporte
          </h2>
          <p>
            El usuario se compromete a resguardar sus credenciales, códigos de vinculación móvil y factores de autenticación (2FA). Queda prohibido intentar el acceso no autorizado a datos de otras empresas, realizar ingeniería inversa abusiva o interferir con la disponibilidad del servicio.
          </p>
        </section>

        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <span>© {new Date().getFullYear()} TrazaLac · 2olutionov</span>
          <Link to="/privacidad" className="text-emerald-700 font-semibold hover:underline">
            Ver Política de Privacidad →
          </Link>
        </div>
      </div>
    </div>
  );
};

export default TerminosPage;
