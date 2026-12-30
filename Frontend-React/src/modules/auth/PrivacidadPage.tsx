import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, ArrowLeft, MapPin, Camera, Lock, Trash2 } from 'lucide-react';

export const PrivacidadPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 py-10 px-4">
      <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-10 space-y-6">
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 m-0">Política de Privacidad — TrazaLac</h1>
              <p className="text-xs text-slate-500 m-0">Última actualización: Diciembre 2026 · Plataforma SaaS de Trazabilidad Láctea</p>
            </div>
          </div>
          <Link to="/login" className="btn btn-outline btn-sm">
            <ArrowLeft className="w-4 h-4" /> Volver
          </Link>
        </div>

        <section className="space-y-2 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900">1. Finalidad de la aplicación</h2>
          <p>
            <strong>TrazaLac</strong> (Web, PWA y App Móvil Android <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">com.trazalac.app</code>) es una plataforma empresarial B2B utilizada por empresas de transporte, receptorías y plantas lácteas para gestionar la recolección de leche en fincas, entregas en planta, calidad y trazabilidad operativa.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900">2. Permisos del dispositivo y uso de datos</h2>
          <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5">
            <div className="flex items-center gap-2 font-bold text-emerald-950">
              <MapPin className="w-4 h-4 text-emerald-600" /> Ubicación GPS — Política para Teléfonos Personales (Uso Exclusivo Laboral)
            </div>
            <p className="m-0 text-xs sm:text-sm text-slate-700">
              TrazaLac protege estrictamente la privacidad de los conductores que utilizan su <strong>teléfono personal</strong>:
            </p>
            <ul className="m-0 pl-5 space-y-1.5 text-xs sm:text-sm text-slate-700 list-disc">
              <li>
                <strong>Aplica únicamente a Choferes en ruta y Administración:</strong> el GPS se activa solo para personal de ruta (durante un ticket abierto) y administradores (fijación de coordenadas de fincas y supervisión). Para el resto de roles (<strong>Receptoría, Taller y otros operadores</strong>), el GPS <strong>no es obligatorio ni se solicita</strong>.
              </li>
              <li>
                <strong>Solo durante una ruta activa:</strong> el GPS es obligatorio únicamente mientras el conductor tiene un ticket de recolección abierto y en curso.
              </li>
              <li>
                <strong>Apagado automático al finalizar:</strong> al enviar el ticket a Receptoría/Compañía, cerrarlo o eliminarlo, el rastreo en segundo plano se detiene de forma automática e inmediata.
              </li>
              <li>
                <strong>Cero rastreo fuera del trabajo:</strong> cuando no hay un ticket activo, la aplicación <strong>no captura, no guarda ni envía</strong> ninguna dirección ni coordenada (hogar, horarios de descanso o fines de semana). Además, el servidor descarta cualquier coordenada asociada a tickets cerrados.
              </li>
              <li>
                <strong>Permiso en segundo plano en Android:</strong> el sistema operativo solicita permiso de ubicación en segundo plano únicamente para evitar que el GPS se corte al apagar la pantalla o usar WhatsApp/Maps durante la jornada activa.
              </li>
            </ul>
            <p className="m-0 text-xs text-emerald-900 font-semibold">
              Jamás vendemos, cedemos ni compartimos datos de ubicación con terceros ni redes publicitarias.
            </p>
          </div>
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Camera className="w-4 h-4 text-emerald-600" /> Cámara y almacenamiento local
            </div>
            <p className="m-0 text-xs sm:text-sm">
              Se utiliza exclusivamente para fotografiar recibos de recolección, incidencias en fincas, pruebas de calidad y mantenimientos de flota. Las copias temporales en el teléfono se depuran automáticamente una vez sincronizadas con el servidor seguro de la empresa.
            </p>
          </div>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-600" /> 3. Seguridad y aislamiento por empresa
          </h2>
          <p>
            Cada empresa cliente opera con su propia base de datos aislada y credenciales de mínimo privilegio. Todas las comunicaciones se cifran mediante HTTPS/TLS, las contraseñas se protegen con hash BCrypt y existe autenticación opcional en dos pasos (2FA Google Authenticator).
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-600">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-emerald-600" /> 4. Retención y eliminación de datos
          </h2>
          <p>
            Los datos pertenecen exclusivamente a la empresa contratante. Cualquier usuario o administrador puede solicitar la desactivación de su cuenta o la eliminación de sus datos personales a través del administrador de su empresa o escribiendo al soporte oficial de 2olutionov / TrazaLac.
          </p>
        </section>

        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <span>© {new Date().getFullYear()} TrazaLac · 2olutionov</span>
          <Link to="/terminos" className="text-emerald-700 font-semibold hover:underline">
            Ver Términos de Servicio →
          </Link>
        </div>
      </div>
    </div>
  );
};

export default PrivacidadPage;
