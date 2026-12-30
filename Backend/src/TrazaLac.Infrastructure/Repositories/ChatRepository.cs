using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Infrastructure.Services;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface IChatRepository
    {
        Task<ChatResponseDto> AnalizarDatosSistemaAsync(ChatRequestDto request, ChatUserContextDto userCtx);
        Task<IEnumerable<string>> ObtenerSugerenciasPromptAsync(ChatUserContextDto userCtx, string? rutaActual = null);
    }

    public class ChatRepository : IChatRepository
    {
        private readonly string _connectionString;
        private readonly string _geminiApiKey;
        private readonly TrazaLac.Core.Interfaces.ITenantService? _tenantService;
        private static readonly HttpClient _httpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(45) };

        private record VistaSistemaInfo(
            string Ruta,
            string Nombre,
            string Grupo,
            string Descripcion,
            string Icono,
            string[] Keywords,
            Func<ChatUserContextDto, bool> Permitida,
            string? ModuloSaas = null);

        private static readonly VistaSistemaInfo[] MapaVistas = new[]
        {
            new VistaSistemaInfo("/dashboard", "Tablero Principal (Dashboard)", "Operación Diaria",
                "Resumen general de litros recolectados, entradas a silos, stock, despachos, merma consolidada y pestaña de 5 Gráficos Analíticos (Tendencia Semanal, Desempeño por Chofer, Ruta vs Transporte, Destinos y Leche Ácida).",
                "fa-chart-line", new[] { "dashboard", "tablero", "inicio", "grafico", "gráfico", "graficos", "gráficos", "tendencia", "resumen" }, _ => true),

            new VistaSistemaInfo("/rutas", "Rutas en Vivo (Recolección)", "Operación Diaria",
                "Iniciar viajes de recolección, ver camiones activos en ruta, cargar fincas/litros y consultar viajes finalizados del día.",
                "fa-truck-droplet", new[] { "ruta", "rutas", "iniciar viaje", "recolectar", "recoleccion", "recolección", "camion en vivo" }, u => u.PuedeRutas),

            new VistaSistemaInfo("/viajes", "Control de Viajes y Tickets", "Operación Diaria",
                "Auditar tickets de viaje, editar litros, revisar mermas por ticket, ver fincas diferidas, traspasos de leche, calidad/recibos y bitácora de auditoría.",
                "fa-clipboard-list", new[] { "viaje", "viajes", "ticket", "tickets", "auditoria", "auditoría", "traspaso", "diferido", "merma" }, u => u.PuedeRutas),

            new VistaSistemaInfo("/receptoria", "Receptoría y Despachos", "Operación Diaria",
                "Recibir camiones en silos, medir regla, registrar entradas de terceros, emitir salidas/despachos a compañías destino y cuadre diario.",
                "fa-warehouse", new[] { "receptoria", "receptoría", "silo", "silos", "descarga", "despacho", "salida", "entrada", "tercero" }, u => u.PuedeReceptoria, "MOD_RECEPTORIA"),

            new VistaSistemaInfo("/calidad-leche", "Calidad de Leche (Lactoscan)", "Operación Diaria",
                "Registrar exámenes de calidad Lactoscan S50 (grasa, proteína, densidad, agua añadida, acidez), leer resultados con OCR IA y configurar rangos de parámetros.",
                "fa-flask-vial", new[] { "calidad", "lactoscan", "examen", "grasa", "proteina", "proteína", "agua", "densidad", "acidez" }, u => u.PuedeCalidad, "MOD_CALIDAD_LECHE"),

            new VistaSistemaInfo("/seguimiento-fincas", "Seguimiento y Observaciones de Fincas", "Operación Diaria",
                "Gestionar incidencias y observaciones reportadas en ruta (ABIERTO -> EN_SEGUIMIENTO -> RESUELTO), etiquetas dinámicas, evidencias fotográficas y contacto directo por WhatsApp al propietario.",
                "fa-clipboard-list", new[] { "seguimiento", "incidencia", "incidencias", "observacion", "observaciones", "reincidente", "novedad" }, u => u.PuedeRutas || u.PuedeCatalogos || u.PuedeReportes),

            new VistaSistemaInfo("/balance", "Balance Volumétrico de Leche", "Operación Diaria",
                "Conciliación exacta del ciclo: Stock Inicial + Entradas - Salidas = Stock Final, con Ajuste Inicial y Ajuste Final / Merma en Silo.",
                "fa-scale-balanced", new[] { "balance", "volumetrico", "volumétrico", "stock", "ajuste inicial", "ajuste final", "conciliacion" }, u => u.PuedeReceptoria, "MOD_BALANCE_LECHE"),

            new VistaSistemaInfo("/control-tanques", "Control Físico de Tanques", "Operación Diaria",
                "Mediciones físicas por tanque/silo, capacidad máxima, porcentaje de ocupación, espacio libre y configuración de tanques.",
                "fa-oil-can", new[] { "tanque", "tanques", "capacidad", "ocupacion", "ocupación", "medicion fisica" }, u => u.PuedeReceptoria),

            new VistaSistemaInfo("/evolucion-fincas", "Evolución de Fincas", "Operación Diaria",
                "Gráfico y tabla de evolución histórica de litros por finca, promedio por ruta y recomendador de capacidad de cisterna.",
                "fa-chart-area", new[] { "evolucion", "evolución", "historico finca", "promedio finca", "crecimiento" }, u => u.PuedeRutas || u.PuedeCatalogos),

            new VistaSistemaInfo("/logistica", "Logística y Planificación de Rutas", "Operación Diaria",
                "Armar rutas logísticas, planificar asignaciones de choferes por día, ver mapa de rutas y fincas sin ruta asignada.",
                "fa-route", new[] { "logistica", "logística", "planificacion", "planificación", "mapa", "fincas sin ruta" }, u => u.PuedeRutas),

            new VistaSistemaInfo("/bufala", "Trazabilidad Leche de Búfala", "Operación Diaria",
                "Seguimiento dedicado de recolección, entrega y volumen de leche de búfala por semana operativa.",
                "fa-cow", new[] { "bufala", "búfala" }, u => u.PuedeRutas || u.PuedeReceptoria, "MOD_LECHE_BUFALA"),

            new VistaSistemaInfo("/fincas", "Catálogo de Fincas", "Catálogos",
                "Crear y editar fincas, propietarios, tipo de leche (Solo Vaca, Solo Búfala o Dual), tipo de servicio (Ruta/Transporte/Ambos), coordenadas GPS, precios e historial de calidad.",
                "fa-tractor", new[] { "finca", "fincas", "productor", "productores", "crear finca", "tipo leche" }, u => u.PuedeCatalogos),

            new VistaSistemaInfo("/propietarios", "Catálogo de Propietarios", "Catálogos",
                "Administrar propietarios de fincas, cédula/RIF, teléfono WhatsApp y datos bancarios para liquidaciones.",
                "fa-users", new[] { "propietario", "propietarios", "dueno", "dueño", "duenos", "dueños" }, u => u.PuedeCatalogos),

            new VistaSistemaInfo("/conductores", "Catálogo de Conductores", "Catálogos",
                "Administrar choferes/conductores, licencias, datos de contacto y asignación habitual de camión.",
                "fa-id-card", new[] { "conductor", "conductores", "chofer", "choferes", "licencia" }, u => u.PuedeCatalogos),

            new VistaSistemaInfo("/bancos", "Catálogo de Bancos", "Catálogos",
                "Administrar bancos habilitados para pagos a fincas, nómina y abonos de compañías.",
                "fa-building-columns", new[] { "banco", "bancos", "cuenta bancaria" }, u => u.PuedeCatalogos),

            new VistaSistemaInfo("/companias", "Compañías Destino", "Catálogos",
                "Administrar compañías/plantas donde se entrega la leche, coordenadas GPS y sus tarifas de compra.",
                "fa-industry", new[] { "compania", "compañía", "companias", "compañías", "quesera", "planta" }, u => u.PuedeCatalogos),

            new VistaSistemaInfo("/camiones", "Flota y Camiones", "Flota y Taller",
                "Gestionar camiones cisterna, placas, capacidad, compartimientos y chofer asignado.",
                "fa-truck", new[] { "camion", "camión", "camiones", "flota", "cisterna", "placa" }, u => u.PuedeFlota),

            new VistaSistemaInfo("/combustible", "Control de Combustible", "Flota y Taller",
                "Stock de tanques de gasoil/gasolina, despachos a camiones, entradas de proveedores y alertas de nivel bajo.",
                "fa-gas-pump", new[] { "combustible", "gasoil", "gasolina", "tanque combustible" }, u => u.PuedeFlota, "MOD_COMBUSTIBLE"),

            new VistaSistemaInfo("/mantenimiento", "Mantenimiento y Taller", "Flota y Taller",
                "Registrar tareas al mecánico, mantenimientos preventivos/correctivos, bitácora y alertas por odómetro.",
                "fa-wrench", new[] { "mantenimiento", "taller", "mecanico", "mecánico", "aceite", "odometro", "reparacion" }, u => u.PuedeFlota, "MOD_MANTENIMIENTO"),

            new VistaSistemaInfo("/repuestos", "Inventario de Repuestos", "Flota y Taller",
                "Control de almacén de repuestos, kárdex de entradas/salidas por camión y alertas de stock mínimo.",
                "fa-boxes-stacked", new[] { "repuesto", "repuestos", "almacen", "almacén", "kardex" }, u => u.PuedeFlota, "MOD_REPUESTOS"),

            new VistaSistemaInfo("/semanas", "Semanas Operativas (Ciclos)", "Finanzas",
                "Abrir o cerrar semanas operativas, generar calendario anual de 52 semanas y controlar el ciclo activo.",
                "fa-calendar-week", new[] { "semana", "semanas", "ciclo", "ciclos", "abrir semana", "cerrar semana" }, u => u.PuedeFinanzas),

            new VistaSistemaInfo("/liquidaciones", "Liquidaciones y Pagos a Fincas", "Finanzas",
                "Pre-liquidación semanal de fincas (Vaca y Búfala), marcar pagos, generar recibos PDF/PNG y enviar por WhatsApp.",
                "fa-file-invoice-dollar", new[] { "liquidacion", "liquidación", "liquidaciones", "pagar finca", "pago finca", "recibo" }, u => u.PuedeLiquidaciones),

            new VistaSistemaInfo("/pagos-nomina", "Nómina y Pagos al Personal", "Finanzas",
                "Liquidar pagos a choferes, materas y personal, configurar sueldos/tarifas por viaje y descontar cuotas de adelantos.",
                "fa-money-check-dollar", new[] { "nomina", "nómina", "sueldo", "sueldos", "pagar chofer", "personal", "tabulador" }, u => u.PuedeNomina),

            new VistaSistemaInfo("/administracion", "Administración General (Radiografía P&L)", "Finanzas",
                "Radiografía financiera semanal: Ingresos Esperados vs Real en Caja, detalle editable de precios por compañía, costos, utilidad neta, confirmaciones pendientes y exportación a Excel.",
                "fa-chart-pie", new[] { "administracion", "administración", "radiografia", "radiografía", "utilidad", "ganancia", "caja", "p&l", "ingresos", "egresos" }, u => u.PuedeFinanzas),

            new VistaSistemaInfo("/adelantos", "Adelantos y Préstamos", "Finanzas",
                "Registrar adelantos a Fincas o Personal, configurar cuotas semanales y registrar amortizaciones/abonos directos.",
                "fa-hand-holding-dollar", new[] { "adelanto", "adelantos", "prestamo", "préstamo", "prestamos", "amortizacion", "amortización" }, u => u.PuedeAdelantos),

            new VistaSistemaInfo("/abonos-companias", "Abonos y Cobranzas a Compañías", "Finanzas",
                "Ver qué compañías deben dinero, registrar abonos/pagos recibidos (USD/Bs con tasa BCV), registrar Deudas Viejas, imputación inteligente, WhatsApp y exportar reporte de deudores.",
                "fa-coins", new[] { "abono", "abonos", "cobranza", "cobranzas", "deuda", "deudas", "deudor", "deudores", "deuda vieja", "cobrar" }, u => u.PuedeCobranzas),

            new VistaSistemaInfo("/gastos-operativos", "Gastos WhatsApp (Control de Gastos)", "Reportes y Admin",
                "Conectar WhatsApp mediante código QR (pestaña WhatsApp), sincronizar grupos de gastos (pestaña Grupos), leer facturas automáticamente con OCR IA, clasificar gastos operativos y ver análisis financiero.",
                "fa-brands fa-whatsapp", new[] { "whatsapp", "ws", "wa", "gasto", "gastos", "gastos operativos", "gastos whatsapp", "bot whatsapp", "qr whatsapp", "grupo whatsapp", "factura" }, u => u.PuedeGastos || u.PuedeFinanzas, "MOD_CONTROL_GASTOS"),

            new VistaSistemaInfo("/reportes", "Centro de Reportes Oficiales", "Reportes y Sistema",
                "Reportes diarios, por receptoría, relación de fincas, relación de compañías, choferes y exportación Excel/PDF.",
                "fa-file-excel", new[] { "reporte", "reportes", "informe", "exportar", "relacion", "relación" }, u => u.PuedeReportes),

            new VistaSistemaInfo("/historial-bcv", "Historial Tasa BCV", "Reportes y Sistema",
                "Consultar historial de tasa oficial BCV, registrar tasas manuales y sincronizar automáticamente fechas faltantes desde el botón 'Sincronizar Faltantes BCV'.",
                "fa-dollar-sign", new[] { "bcv", "tasa", "dolar", "dólar", "bolivares", "bolívares", "cambio" }, u => u.PuedeBcv, "MOD_HISTORIAL_BCV"),

            new VistaSistemaInfo("/mi-cuenta", "Mi Cuenta, 2FA y Datos Bancarios", "Reportes y Sistema",
                "Editar perfil personal, foto, contraseña, activar autenticación en dos pasos 2FA (Google Authenticator), configurar tiempo de sesión y datos bancarios / Pago Móvil.",
                "fa-id-badge", new[] { "mi cuenta", "perfil", "contraseña", "clave", "pago movil", "datos bancarios", "2fa", "autenticador", "google authenticator", "biometrico", "sesion", "sesión" }, _ => true),

            new VistaSistemaInfo("/empresa", "Datos y Branding de Empresa", "Reportes y Sistema",
                "Editar nombre comercial, RIF, logotipo, dirección y datos institucionales que aparecen en recibos, PDFs y encabezados.",
                "fa-building-flag", new[] { "empresa", "logo", "logotipo", "rif", "branding", "membrete" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/gestion-data", "Gestión de Data (Excel / CSV)", "Reportes y Sistema",
                "Importar y exportar masivamente catálogos de Fincas, Propietarios, Compañías Destino y Bancos mediante plantillas Excel.",
                "fa-file-import", new[] { "importar", "plantilla", "excel", "csv", "carga masiva", "gestion data" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/usuarios", "Usuarios, Códigos 6D e Historial de Accesos", "Reportes y Sistema",
                "Crear/editar usuarios, asignar roles, cambiar contraseñas, generar códigos de vinculación móvil de 6 dígitos (con envío directo por WhatsApp) y auditar la pestaña Historial de Accesos (Web, PWA y Expo).",
                "fa-users-gear", new[] { "usuario", "usuarios", "vincular", "codigo movil", "código móvil", "codigo 6d", "pin", "historial de accesos", "accesos app", "ingresos" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/permisos", "Seguridad, Módulos, Roles y Permisos", "Reportes y Sistema",
                "Crear/editar roles, activar o desactivar permisos granulares en la matriz (VER/CREAR/EDITAR/ELIMINAR) y controlar visibilidad de tarjetas y módulos por rol.",
                "fa-shield-halved", new[] { "permiso", "permisos", "rol", "roles", "acceso", "seguridad", "matriz", "modulo", "módulo", "modulos", "módulos", "activar permiso" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/configuracion", "Configuración Global (Parámetros y Licencia)", "Reportes y Sistema",
                "Configurar tolerancia de merma, día de cierre de semana, MAX_SEMANAS_ABIERTAS, clave GEMINI_API_KEY, tipos de leche, licencia/módulos SaaS activos y reversión masiva de pagos.",
                "fa-sliders", new[] { "configuracion", "configuración", "parametro", "parámetro", "tolerancia", "licencia", "revertir pago", "gemini", "api key", "activar modulo", "habilitar" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/configuracion?tab=gps", "Control GPS Obligatorio & Verificación OCR IA (Apps)", "Reportes y Sistema",
                "Activar o desactivar por empresa: (1) GPS obligatorio en Apps Móviles (PWA y Expo para Chofer/Admin) y (2) Verificación IA (Gemini OCR) de fotos de recibos de finca y compañía.",
                "fa-satellite-dish", new[] { "gps", "ubicacion", "ubicación", "activar gps", "desactivar gps", "ocr", "recibo ia", "activar ocr", "politica gps", "política gps", "control gps" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/descargar-app", "Descargar App Móvil (APK Expo / PWA)", "Reportes y Sistema",
                "Descargar el instalador APK de TrazaLac para Android o instalar la PWA en iPhone/Android con guía rápida y código QR.",
                "fa-mobile-screen-button", new[] { "descargar app", "apk", "app movil", "app móvil", "pwa", "android", "iphone", "instalar app" }, _ => true),
        };

        public ChatRepository(IConfiguration configuration, TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _tenantService = tenantService;
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? "";
            _geminiApiKey = configuration["Gemini:ApiKey"]
                ?? Environment.GetEnvironmentVariable("Gemini__ApiKey")
                ?? Environment.GetEnvironmentVariable("GEMINI_API_KEY")
                ?? "";
        }

        private bool PuedeTabla(string tabla, string? moduloRequerido = null)
            => _tenantService == null || _tenantService.PuedeConsultarTablaAi(tabla, moduloRequerido);

        private bool ModuloSaasActivo(string? modulo)
        {
            if (string.IsNullOrWhiteSpace(modulo) || _tenantService == null) return true;
            var activos = _tenantService.GetModulosActivos();
            if (activos == null || !activos.Any()) return true;
            return activos.Any(m => string.Equals(m, modulo, StringComparison.OrdinalIgnoreCase));
        }

        private static bool EsPreguntaFinanciera(string? texto)
        {
            if (string.IsNullOrWhiteSpace(texto)) return false;
            var t = NormalizarTexto(texto);
            string[] terminosSensibles =
            {
                "sueldo", "sueldos", "salario", "salarios", "nomina", "pago personal", "cuanto gana", "cuanto cobran",
                "precio", "precios", "tarifa", "tarifas", "valor leche", "valor de la leche", "precio leche", "precio del litro",
                "dolar", "dolares", "usd", "bs", "bolivar", "bolivares", "bcv", "tasa de cambio",
                "abono", "abonos", "deuda", "deudas", "deudor", "deudores", "cobranza", "cuanto deben", "quien debe",
                "liquidacion", "liquidaciones", "pagar finca", "pagos a finca", "adelanto", "adelantos", "prestamo", "prestamos",
                "ganancia", "ganancias", "utilidad", "rentabilidad", "facturado", "caja real", "ingreso", "ingresos", "egreso", "egresos", "costo", "costos", "gasto", "gastos"
            };
            return terminosSensibles.Any(k => t.Contains(k, StringComparison.Ordinal)) || texto.Contains('$');
        }

        private static string NormalizarTexto(string? s)
        {
            if (string.IsNullOrWhiteSpace(s)) return string.Empty;
            var norm = s.Normalize(NormalizationForm.FormD);
            var sb = new StringBuilder(norm.Length);
            foreach (var ch in norm)
            {
                if (CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark)
                    sb.Append(char.ToLowerInvariant(ch));
            }
            return sb.ToString();
        }

        private static bool ContieneAlguno(string textoNormalizado, params string[] keywords)
            => keywords.Any(k => textoNormalizado.Contains(k, StringComparison.Ordinal));

        public Task<IEnumerable<string>> ObtenerSugerenciasPromptAsync(ChatUserContextDto userCtx, string? rutaActual = null)
        {
            var list = new List<string>();
            var ruta = (rutaActual ?? "").Trim().ToLowerInvariant();

            if (ruta.StartsWith("/dashboard") || string.IsNullOrEmpty(ruta) || ruta == "/")
            {
                list.Add("📈 Explícame los gráficos y métricas del Dashboard");
            }
            if (ruta.StartsWith("/fincas") || ruta.StartsWith("/reportes") || ruta.StartsWith("/evolucion-fincas") || ruta.StartsWith("/dashboard") || string.IsNullOrEmpty(ruta) || ruta == "/")
            {
                if (userCtx.PuedeRutas || userCtx.PuedeReportes || userCtx.PuedeCatalogos)
                    list.Add("📋 Pedir reporte de finca");
            }

            if (userCtx.PuedeFinanzas)
            {
                list.Add("📊 Diagnóstico general del ciclo actual");
                if (userCtx.PuedeCobranzas)
                    list.Add("💰 ¿Qué compañías nos deben dinero y dónde registro un abono?");
                if (userCtx.PuedeAdelantos)
                    list.Add("💳 Estado de adelantos pendientes (Fincas y Personal)");
                list.Add("⚠️ Analizar mermas y confirmaciones pendientes");
                if (userCtx.PuedeReportes)
                    list.Add("🗺️ ¿Dónde están los reportes y cómo exportarlos?");
            }
            else
            {
                list.Add("📊 Resumen operativo del ciclo actual (litros y viajes)");
                if (userCtx.PuedeRutas)
                    list.Add("🚛 ¿Dónde veo mis viajes y cómo registro una recolección?");
                if (userCtx.PuedeReceptoria)
                    list.Add("🏭 ¿Cómo recibo un camión en Receptoría y cuadro el balance?");
                if (userCtx.PuedeCalidad)
                    list.Add("🧪 Evaluar calidad de leche y fincas con leche ácida");
                if (userCtx.PuedeFlota)
                    list.Add("🔧 Estado de la flota, combustible y mantenimientos");
                list.Add("🗺️ ¿Qué módulos puedo usar y dónde encuentro cada función?");
            }

            return Task.FromResult<IEnumerable<string>>(list.Take(5).ToList());
        }

        private List<ChatActionDto> DetectarAccionesNavegacion(string mensajeNorm, string? rutaActual, ChatUserContextDto userCtx)
        {
            var permitidas = MapaVistas
                .Where(v => v.Permitida(userCtx) && ModuloSaasActivo(v.ModuloSaas))
                .ToList();

            var puntuadas = new List<(VistaSistemaInfo vista, int score)>();
            foreach (var v in permitidas)
            {
                int score = 0;
                foreach (var kw in v.Keywords)
                {
                    if (mensajeNorm.Contains(NormalizarTexto(kw), StringComparison.Ordinal))
                        score += kw.Contains(' ') ? 3 : 2;
                }
                if (score > 0) puntuadas.Add((v, score));
            }

            return puntuadas
                .OrderByDescending(x => x.score)
                .Take(3)
                .Select(x => new ChatActionDto
                {
                    Label = $"Ir a {x.vista.Nombre}",
                    Ruta = x.vista.Ruta,
                    Icono = x.vista.Icono
                })
                .ToList();
        }

        public record BloquePromedioFinca(
            int NumeroBloque,
            DateTime FechaInicio,
            DateTime FechaFin,
            int DiasCalendario,
            int DiasConRecoleccion,
            decimal TotalLitros,
            decimal PromedioCalendario,
            decimal PromedioDiaActivo);

        public static DateTime HoyVenezuela() => DateTime.UtcNow.AddHours(-4).Date;

        public static string LimpiarPrefijosFinca(string? nombreNorm)
        {
            if (string.IsNullOrWhiteSpace(nombreNorm)) return string.Empty;
            var s = Regex.Replace(nombreNorm.Trim(), @"[^\p{L}\p{N}\s]", " ");
            s = Regex.Replace(s, @"\s+", " ").Trim();
            string[] prefijos = { "finca ", "hacienda ", "hato ", "agropecuaria ", "parcela ", "fundacion ", "la ", "el ", "los ", "las " };
            bool cambio;
            do
            {
                cambio = false;
                foreach (var p in prefijos)
                {
                    if (s.StartsWith(p, StringComparison.Ordinal) && s.Length > p.Length + 2)
                    {
                        s = s.Substring(p.Length).Trim();
                        cambio = true;
                    }
                }
            } while (cambio);
            return s;
        }

        public static bool CoincideNombreFinca(string? nombreFincaDb, string textoNormalizado)
        {
            if (string.IsNullOrWhiteSpace(nombreFincaDb) || string.IsNullOrWhiteSpace(textoNormalizado))
                return false;
            var nf = NormalizarTexto(nombreFincaDb).Trim();
            if (nf.Length >= 4 && textoNormalizado.Contains(nf, StringComparison.Ordinal))
                return true;

            var core = LimpiarPrefijosFinca(nf);
            if (core.Length >= 4 && Regex.IsMatch(textoNormalizado, $@"(?<!\p{{L}}){Regex.Escape(core)}(?!\p{{L}})"))
                return true;

            return false;
        }

        public static int DetectarTamanoBloqueDias(string mensajeNorm)
        {
            if (string.IsNullOrWhiteSpace(mensajeNorm)) return 0;
            var mBloque = Regex.Match(mensajeNorm, @"\b(?:por|cada|de|en bloques de|bloques de|ventanas de)\s+(\d{1,2})\s+dias\b");
            if (mBloque.Success && int.TryParse(mBloque.Groups[1].Value, out int n) && n >= 2 && n <= 30)
                return n;
            if (ContieneAlguno(mensajeNorm, "4 promedios", "cuatro promedios", "por semana", "cada semana", "semanal", "semanales"))
                return 7;
            return 0;
        }

        public static List<BloquePromedioFinca> CalcularPromediosPorBloques(
            IEnumerable<(DateTime Dia, decimal Litros)> registrosPorDia,
            DateTime desde,
            DateTime hasta,
            int bloqueDias = 7)
        {
            var resultado = new List<BloquePromedioFinca>();
            if (bloqueDias < 1) bloqueDias = 7;
            var dInicio = desde.Date;
            var dFin = hasta.Date;
            if (dFin < dInicio) (dInicio, dFin) = (dFin, dInicio);

            var mapa = registrosPorDia
                .GroupBy(x => x.Dia.Date)
                .ToDictionary(g => g.Key, g => g.Sum(x => x.Litros));

            int totalDiasRango = (dFin - dInicio).Days + 1;
            int cantidadBloques = Math.Max(1, totalDiasRango / bloqueDias);
            DateTime inicioAlineado = dFin.AddDays(-(cantidadBloques * bloqueDias - 1));
            if (inicioAlineado < dInicio) inicioAlineado = dInicio;

            for (int i = 0; i < cantidadBloques; i++)
            {
                var bIni = inicioAlineado.AddDays(i * bloqueDias);
                var bFin = bIni.AddDays(bloqueDias - 1);
                if (bFin > dFin) bFin = dFin;
                int diasCal = Math.Max(1, (bFin - bIni).Days + 1);

                decimal sumLts = 0m;
                int diasAct = 0;
                for (var cur = bIni; cur <= bFin; cur = cur.AddDays(1))
                {
                    if (mapa.TryGetValue(cur, out var lts) && lts > 0m)
                    {
                        sumLts += lts;
                        diasAct++;
                    }
                }

                decimal promCal = Math.Round(sumLts / diasCal, 2);
                decimal promAct = diasAct > 0 ? Math.Round(sumLts / diasAct, 2) : 0m;
                resultado.Add(new BloquePromedioFinca(i + 1, bIni, bFin, diasCal, diasAct, sumLts, promCal, promAct));
            }
            return resultado;
        }

        public static (DateTime? Desde, DateTime? Hasta, string Etiqueta) ExtraerRangoFechas(
            string mensajeOriginal,
            string mensajeNorm,
            DateTime cicloInicio,
            DateTime cicloFin,
            DateTime? hoyOverride = null)
        {
            var hoy = (hoyOverride ?? HoyVenezuela()).Date;

            // 1. Fechas explícitas: dd/MM/yyyy, dd-MM-yyyy, dd/MM o yyyy-MM-dd
            var fechas = new List<DateTime>();
            foreach (Match m in Regex.Matches(mensajeOriginal ?? "", @"\b(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)\b"))
            {
                var raw = m.Value;
                if (DateTime.TryParseExact(raw, new[] { "yyyy-MM-dd", "dd/MM/yyyy", "d/M/yyyy", "dd-MM-yyyy", "d-M-yyyy", "dd/MM/yy", "d/M/yy" },
                    CultureInfo.InvariantCulture, DateTimeStyles.None, out var dtFull))
                {
                    fechas.Add(dtFull.Date);
                }
                else if (DateTime.TryParseExact($"{raw}/{hoy.Year}", new[] { "dd/MM/yyyy", "d/M/yyyy", "dd-MM/yyyy", "d-M/yyyy" },
                    CultureInfo.InvariantCulture, DateTimeStyles.None, out var dtShort))
                {
                    fechas.Add(dtShort.Date);
                }
            }
            if (fechas.Count >= 2)
            {
                var d1 = fechas[0] <= fechas[1] ? fechas[0] : fechas[1];
                var d2 = fechas[0] <= fechas[1] ? fechas[1] : fechas[0];
                return (d1, d2, $"{d1:dd/MM/yyyy} al {d2:dd/MM/yyyy}");
            }
            if (fechas.Count == 1)
            {
                return (fechas[0], fechas[0], $"{fechas[0]:dd/MM/yyyy}");
            }

            // 2. Expresiones de períodos amplios PRIMERO (evita que "por 7 dias por un mes" se recorte a 7 días)
            var mMeses = Regex.Match(mensajeNorm, @"\b(?:ultimos?|durante|por)?\s*(\d{1,2})\s+meses\b");
            if (mMeses.Success && int.TryParse(mMeses.Groups[1].Value, out int nMeses) && nMeses >= 1 && nMeses <= 12)
                return (hoy.AddMonths(-nMeses).AddDays(1), hoy, $"Últimos {nMeses} meses");

            var mSemanas = Regex.Match(mensajeNorm, @"\b(?:ultimas?|durante|por)?\s*(\d{1,2})\s+semanas\b");
            if (mSemanas.Success && int.TryParse(mSemanas.Groups[1].Value, out int nSem) && nSem >= 1 && nSem <= 26)
                return (hoy.AddDays(-(nSem * 7 - 1)), hoy, $"Últimas {nSem} semanas ({nSem * 7} días)");

            if (ContieneAlguno(mensajeNorm, "mes pasado", "mes anterior"))
            {
                var iniMesPasado = new DateTime(hoy.Year, hoy.Month, 1).AddMonths(-1);
                var finMesPasado = new DateTime(hoy.Year, hoy.Month, 1).AddDays(-1);
                return (iniMesPasado, finMesPasado, "Mes pasado");
            }

            if (ContieneAlguno(mensajeNorm, "ultimo mes", "ultimos 30 dias", "30 dias", "por un mes", "un mes", "en un mes", "4 promedios", "cuatro promedios"))
            {
                bool pideExacto28 = ContieneAlguno(mensajeNorm, "por 7 dias", "cada 7 dias", "4 promedios", "cuatro promedios");
                return pideExacto28
                    ? (hoy.AddDays(-27), hoy, "Último mes (28 días / 4 bloques de 7 días)")
                    : (hoy.AddDays(-29), hoy, "Último mes (30 días)");
            }

            if (ContieneAlguno(mensajeNorm, "este mes", "mes actual", "mes en curso"))
                return (new DateTime(hoy.Year, hoy.Month, 1), hoy, "Este mes");

            var mesesEs = new (string Nombre, int Mes)[]
            {
                ("enero", 1), ("febrero", 2), ("marzo", 3), ("abril", 4), ("mayo", 5), ("junio", 6),
                ("julio", 7), ("agosto", 8), ("septiembre", 9), ("setiembre", 9), ("octubre", 10), ("noviembre", 11), ("diciembre", 12)
            };
            foreach (var (nombreMes, numMes) in mesesEs)
            {
                if (Regex.IsMatch(mensajeNorm, $@"\b{nombreMes}\b"))
                {
                    int anio = numMes > hoy.Month ? hoy.Year - 1 : hoy.Year;
                    var mAnio = Regex.Match(mensajeNorm, $@"\b{nombreMes}\s+(?:de\s+)?(20\d{{2}})\b");
                    if (mAnio.Success && int.TryParse(mAnio.Groups[1].Value, out int anioExp))
                        anio = anioExp;
                    var dIni = new DateTime(anio, numMes, 1);
                    var dFin = dIni.AddMonths(1).AddDays(-1);
                    if (dFin > hoy) dFin = hoy;
                    return (dIni, dFin, $"{CultureInfo.InvariantCulture.TextInfo.ToTitleCase(nombreMes)} {anio}");
                }
            }

            var mDias = Regex.Match(mensajeNorm, @"\bultimos?\s+(\d{1,3})\s+dias\b");
            if (mDias.Success && int.TryParse(mDias.Groups[1].Value, out int nDias) && nDias >= 1 && nDias <= 365)
                return (hoy.AddDays(-(nDias - 1)), hoy, $"Últimos {nDias} días");

            // 3. Expresiones cortas (quincena, semanas individuales, ayer, hoy)
            if (ContieneAlguno(mensajeNorm, "ultimos 15", "15 dias", "quincena"))
                return (hoy.AddDays(-14), hoy, "Últimos 15 días");
            if (ContieneAlguno(mensajeNorm, "semana pasada", "semana anterior"))
                return (cicloInicio.AddDays(-7), cicloInicio.AddDays(-1), "Semana Pasada");
            if (ContieneAlguno(mensajeNorm, "esta semana", "semana actual", "ciclo actual"))
                return (cicloInicio, cicloFin, "Semana Activa");
            if (ContieneAlguno(mensajeNorm, "ultimos 7", "7 dias"))
                return (hoy.AddDays(-6), hoy, "Últimos 7 días");
            if (ContieneAlguno(mensajeNorm, "de ayer", "ayer"))
                return (hoy.AddDays(-1), hoy.AddDays(-1), "Ayer");
            if (ContieneAlguno(mensajeNorm, "de hoy", "hoy"))
                return (hoy, hoy, "Hoy");

            return (null, null, string.Empty);
        }

        private ChatResponseDto? EvaluarClarificacionGuiada(
            string mensajeNorm,
            string textoHiloUsuarios,
            string? fincaNombre,
            bool tieneRangoFechas,
            string cicloCodigo,
            ChatUserContextDto userCtx,
            List<ChatActionDto> accionesNavegacion)
        {
            // No interrumpir si es pregunta de navegación pura ("¿dónde está...?", "¿cómo hago...?")
            bool esNavegacionPura = ContieneAlguno(mensajeNorm, "donde esta", "donde estan", "donde veo", "donde agrego", "donde registro", "como voy", "como entro", "como registro");
            if (esNavegacionPura) return null;

            string sufijoFinca = !string.IsNullOrWhiteSpace(fincaNombre) ? $" de finca {fincaNombre}" : " de fincas";
            string tituloFinca = !string.IsNullOrWhiteSpace(fincaNombre) ? $"**{fincaNombre}**" : "la(s) finca(s)";

            // CASO 1: Pide "reporte de finca" sin especificar variante (General / Litros / Merma / Calidad)
            bool pideReporteFinca =
                ContieneAlguno(mensajeNorm, "reporte de finca", "reporte finca", "reporte de la finca", "reporte de una finca", "informe de finca", "pedir reporte de finca") ||
                (ContieneAlguno(mensajeNorm, "reporte", "informe") && !string.IsNullOrWhiteSpace(fincaNombre));

            bool especificoTipoReporteFinca = ContieneAlguno(
                mensajeNorm,
                "general", "balance", "resumen", "litros", "litro", "recoleccion", "merma", "mermas", "calidad", "lactoscan", "acida", "pago", "liquidacion", "adelanto", "promedio", "promedios", "media", "evolucion", "tendencia", "semanas", "ultimo mes", "un mes");

            if (pideReporteFinca && !especificoTipoReporteFinca)
            {
                var chips = new List<string>
                {
                    $"📊 Reporte general{sufijoFinca}",
                    $"🥛 Reporte de litros{sufijoFinca}",
                    $"📉 Reporte de merma{sufijoFinca}"
                };
                if (userCtx.PuedeCalidad && ModuloSaasActivo("MOD_CALIDAD_LECHE"))
                    chips.Add($"🧪 Reporte de calidad{sufijoFinca}");

                var sb = new StringBuilder();
                sb.AppendLine($"### 📋 ¿Qué tipo de reporte necesitas para {tituloFinca}?");
                sb.AppendLine("En **TrazaLac** tenemos varias vistas y reportes según lo que quieras revisar:");
                sb.AppendLine("- **📊 General:** balance general (litros del ciclo y acumulado histórico, promedio diario, tipo de servicio" + (userCtx.PuedeFinanzas ? ", tarifa y adelantos pendientes" : "") + ").");
                sb.AppendLine("- **🥛 Litros:** desglose día por día en el rango de fechas que me indiques.");
                sb.AppendLine("- **📉 Merma:** comparativa de campo vs. receptoría (**Semanal** o **General**).");
                if (userCtx.PuedeCalidad && ModuloSaasActivo("MOD_CALIDAD_LECHE"))
                    sb.AppendLine("- **🧪 Calidad:** último examen Lactoscan (grasa, proteína, densidad, agua añadida).");
                sb.AppendLine("\nElige una opción abajo" + (string.IsNullOrWhiteSpace(fincaNombre) ? " (o escríbeme el nombre de la finca específica):" : ":"));

                return new ChatResponseDto
                {
                    Respuesta = sb.ToString(),
                    Sugerencias = chips,
                    Acciones = accionesNavegacion,
                    Timestamp = DateTime.Now
                };
            }

            // CASO 2: Eligió "Litros" (en reporte de finca o consulta de litros) pero NO indicó de qué fecha a qué fecha
            bool pideLitrosSinFecha =
                ContieneAlguno(mensajeNorm, "reporte de litros", "litros de finca", "litros de la finca") ||
                (ContieneAlguno(textoHiloUsuarios, "reporte de finca", "reporte finca", "pedir reporte de finca") &&
                 ContieneAlguno(mensajeNorm, "litros", "litro") &&
                 !ContieneAlguno(mensajeNorm, "general", "merma", "calidad"));

            if (pideLitrosSinFecha && !tieneRangoFechas)
            {
                var chips = new List<string>
                {
                    $"📅 Litros{sufijoFinca} de esta semana",
                    $"📅 Litros{sufijoFinca} de los últimos 7 días",
                    $"📅 Litros{sufijoFinca} de hoy",
                    $"📅 Litros{sufijoFinca} de este mes"
                };

                return new ChatResponseDto
                {
                    Respuesta = $"### 📅 ¿De qué fecha a qué fecha necesitas el reporte de **Litros** para {tituloFinca}?\n\n" +
                                $"Puedes elegir un período rápido abajo (ciclo activo: **{cicloCodigo}**) o escribir el rango exacto, por ejemplo:\n" +
                                $"- *\"Litros{sufijoFinca} del 01/12 al 07/12\"*",
                    Sugerencias = chips,
                    Acciones = accionesNavegacion,
                    Timestamp = DateTime.Now
                };
            }

            // CASO 3: Eligió "Merma" sin especificar si quiere Merma General o Semanal
            bool pideMermaSinAlcance =
                ContieneAlguno(mensajeNorm, "reporte de merma", "merma de finca", "merma de la finca") ||
                (mensajeNorm.Length <= 28 && ContieneAlguno(mensajeNorm, "merma", "mermas"));

            bool especificoAlcanceMerma =
                tieneRangoFechas ||
                ContieneAlguno(mensajeNorm, "general", "historica", "historico", "global", "semanal", "semana", "ciclo", "hoy", "ayer", "ticket", "#");

            if (pideMermaSinAlcance && !especificoAlcanceMerma)
            {
                var chips = new List<string>
                {
                    $"📉 Merma semanal{sufijoFinca} ({cicloCodigo})",
                    $"📉 Merma general{sufijoFinca} (histórica)"
                };

                return new ChatResponseDto
                {
                    Respuesta = $"### 📉 ¿Cómo deseas consultar la **Merma**{(string.IsNullOrWhiteSpace(fincaNombre) ? "" : $" de **{fincaNombre}**")}?\n\n" +
                                $"- **Semanal:** detalle del ciclo activo (**{cicloCodigo}**).\n" +
                                $"- **General:** resumen histórico comparando las últimas semanas.\n\n" +
                                "Selecciona una opción abajo:",
                    Sugerencias = chips,
                    Acciones = accionesNavegacion,
                    Timestamp = DateTime.Now
                };
            }

            // CASO 4: Pide "reporte de compañía" genérico sin especificar variante
            bool pideReporteCompania = ContieneAlguno(mensajeNorm, "reporte de compania", "reporte compania", "reporte de companias", "reporte companias");
            bool especificoTipoComp = ContieneAlguno(mensajeNorm, "deuda", "abono", "cobranza", "despacho", "litros", "general", "resumen");
            if (pideReporteCompania && !especificoTipoComp && (userCtx.PuedeCobranzas || userCtx.PuedeReceptoria))
            {
                var chips = new List<string>
                {
                    "🚚 Despachos a compañías de esta semana",
                    "📊 Resumen general de compañías"
                };
                if (userCtx.PuedeCobranzas)
                    chips.Insert(0, "💰 Deudas y abonos de compañías");

                return new ChatResponseDto
                {
                    Respuesta = "### 🏭 ¿Qué tipo de reporte de **Compañías** necesitas?\n\n" +
                                (userCtx.PuedeCobranzas ? "- **💰 Deudas y Abonos:** saldos por cobrar, pagos recibidos y deudas viejas.\n" : "") +
                                "- **🚚 Despachos:** litros enviados y recibidos por planta.\n" +
                                "- **📊 Resumen General:** comparativa de volumen por destino.",
                    Sugerencias = chips,
                    Acciones = accionesNavegacion,
                    Timestamp = DateTime.Now
                };
            }

            return null;
        }

        public async Task<ChatResponseDto> AnalizarDatosSistemaAsync(ChatRequestDto request, ChatUserContextDto userCtx)
        {
            var mensaje = (request?.Mensaje ?? "").Trim();
            var mensajeNorm = NormalizarTexto(mensaje);
            var rutaActual = (request?.RutaActual ?? "").Trim();

            // ====================================================
            // CORTAFUEGOS ESTRICTO RBAC (CERO FUGAS FINANCIERAS)
            // ====================================================
            if (!userCtx.PuedeFinanzas && EsPreguntaFinanciera(mensaje))
            {
                var accionesSeguras = DetectarAccionesNavegacion(mensajeNorm, rutaActual, userCtx);
                return new ChatResponseDto
                {
                    Respuesta = "🔒 **Acceso Restringido a Información Financiera**\n\n" +
                                "Tu perfil actual no cuenta con permisos para consultar precios de leche, montos en dólares ($), bolívares, tasa BCV, sueldos, adelantos, pagos, abonos ni deudas.\n\n" +
                                "Con gusto puedo ayudarte con:\n" +
                                "- Resumen operativo de litros recolectados, viajes y mermas.\n" +
                                "- Calidad de leche, estado de camiones, combustible o mantenimientos (según tus permisos).\n" +
                                "- Explicación de gráficos y cómo navegar a cualquiera de tus pantallas habilitadas.",
                    Acciones = accionesSeguras,
                    Timestamp = DateTime.Now
                };
            }

            // Detección de intenciones para consultar SOLO lo necesario (rápido y sin volcar 900 filas)
            bool pideGuiaONavegacion = ContieneAlguno(mensajeNorm,
                "como ir", "donde ", "donde esta", "donde estan", "donde agrego", "donde registro", "donde veo", "donde hago",
                "como hago", "como registro", "como agrego", "como creo", "como puedo", "explica", "explicame", "grafico", "graficos", "que hace", "pantalla", "pagina");
            bool pideGeneral = ContieneAlguno(mensajeNorm, "diagnostico", "resumen", "general", "todo", "estado actual", "ciclo actual", "como vamos");
            bool pideFinanzas = userCtx.PuedeFinanzas && (pideGeneral || ContieneAlguno(mensajeNorm,
                "dinero", "caja", "utilidad", "ganancia", "ingreso", "egreso", "abono", "deuda", "deudor", "cobranza", "cobrar", "deben",
                "liquidacion", "pagar", "pago", "nomina", "sueldo", "adelanto", "prestamo", "bcv", "tasa", "dolar", "precio", "factur", "sin precio"));
            bool pideMermasOViajes = pideGeneral || ContieneAlguno(mensajeNorm,
                "merma", "descuadre", "faltante", "sobrante", "viaje", "ticket", "chofer", "conductor", "ruta", "receptoria", "confirmacion", "pendiente", "silo", "tanque", "balance", "litros", "bufala");
            bool pideCalidad = userCtx.PuedeCalidad && (pideGeneral || ContieneAlguno(mensajeNorm, "calidad", "acida", "lactoscan", "grasa", "proteina", "agua", "densidad", "finca", "peor", "problema"));
            bool pideFlota = userCtx.PuedeFlota && ContieneAlguno(mensajeNorm, "flota", "camion", "placa", "combustible", "gasoil", "gasolina", "mantenimiento", "taller", "mecanico", "repuesto", "almacen", "odometro");

            var accionesNavegacion = DetectarAccionesNavegacion(mensajeNorm, rutaActual, userCtx);
            if (!accionesNavegacion.Any() && request?.Historial != null && request.Historial.Count > 0)
            {
                var ultimosNorm = string.Join(" ", request.Historial.TakeLast(2).Select(h => NormalizarTexto(h.Text)));
                accionesNavegacion = DetectarAccionesNavegacion(ultimosNorm, rutaActual, userCtx);
            }

            using var connection = new SqlConnection(_connectionString);
            await connection.OpenAsync();

            var ctx = new StringBuilder();
            ctx.AppendLine("=== SISTEMA TRAZALAC — CONTEXTO EN TIEMPO REAL ===");
            ctx.AppendLine($"Usuario: {userCtx.NombreCompleto} | Rol: {userCtx.Rol} | Pantalla Actual: {(string.IsNullOrWhiteSpace(rutaActual) ? "/dashboard" : rutaActual)}");
            ctx.AppendLine($"Acceso Financiero: {(userCtx.PuedeFinanzas ? "AUTORIZADO" : "BLOQUEADO (PROHIBIDO MENCIONAR PRECIOS, USD, BS, SUELDOS O DEUDAS)")}");
            ctx.AppendLine();

            // 1. Ciclo Activo (siempre ligero)
            dynamic? cicloActivo = null;
            if (PuedeTabla("TB_CICLOS_OPERATIVOS"))
            {
                cicloActivo = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 Id, Codigo, FechaInicio, FechaFin, Estado FROM TB_CICLOS_OPERATIVOS WHERE Estado = 'ABIERTO' ORDER BY Id DESC")
                    ?? await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 Id, Codigo, FechaInicio, FechaFin, Estado FROM TB_CICLOS_OPERATIVOS ORDER BY Id DESC");
            }
            int cicloId = cicloActivo?.Id ?? 0;
            string cicloCodigo = cicloActivo?.Codigo ?? "Sin Ciclo";
            DateTime cicloInicio = cicloActivo?.FechaInicio != null ? ((DateTime)cicloActivo.FechaInicio).Date : DateTime.Today.AddDays(-6);
            DateTime cicloFin = cicloActivo?.FechaFin != null ? ((DateTime)cicloActivo.FechaFin).Date : DateTime.Today;

            // ====================================================
            // 1.5. DETECCIÓN DE FINCA, RANGO DE FECHAS Y CLARIFICACIÓN GUIADA
            // (Conocimiento estructural de TrazaLac: pregunta antes de responder si el pedido es ambiguo)
            // ====================================================
            string textoHiloUsuarios = mensajeNorm;
            if (request?.Historial != null && request.Historial.Count > 0)
            {
                var prevUsers = request.Historial
                    .Where(h => string.Equals(h.Role, "user", StringComparison.OrdinalIgnoreCase))
                    .TakeLast(3)
                    .Select(h => NormalizarTexto(h.Text));
                textoHiloUsuarios = string.Join(" ", prevUsers) + " " + mensajeNorm;
            }

            dynamic? fincaDetectada = null;
            if ((userCtx.PuedeRutas || userCtx.PuedeCatalogos || userCtx.PuedeReportes || userCtx.PuedeReceptoria) && PuedeTabla("TB_FINCAS"))
            {
                try
                {
                    var fincasActivas = (await connection.QueryAsync<dynamic>(@"
                        SELECT f.Id, f.Nombre, ISNULL(p.Nombre, ISNULL(f.Propietario, 'N/A')) AS Propietario,
                               ISNULL(f.TipoServicioId, 1) AS TipoServicioId,
                               ISNULL(f.TrabajaAmbosServicios, 0) AS TrabajaAmbosServicios,
                               ISNULL(f.PrecioLitroUSD, 0) AS PrecioLitroUSD,
                               ISNULL(f.PrecioBufalaLitroUSD, 0) AS PrecioBufalaLitroUSD,
                               ISNULL(f.PrecioTransporteLitroUSD, 0) AS PrecioTransporteLitroUSD,
                               comp.Nombre AS CompaniaNombre
                        FROM TB_FINCAS f
                        LEFT JOIN TB_PROPIETARIOS p ON f.PropietarioId = p.Id
                        LEFT JOIN TB_COMPANIAS comp ON f.CompaniaId = comp.Id
                        WHERE ISNULL(f.IsDeleted, 0) = 0")).ToList();

                    // Priorizar coincidencia en el mensaje actual y luego en el historial reciente (nombre más largo primero)
                    var ordenadas = fincasActivas
                        .Where(f => !string.IsNullOrWhiteSpace((string?)(f.Nombre ?? "")))
                        .OrderByDescending(f => ((string)f.Nombre).Length)
                        .ToList();

                    fincaDetectada = ordenadas.FirstOrDefault(f => CoincideNombreFinca((string)f.Nombre, mensajeNorm))
                                     ?? ordenadas.FirstOrDefault(f => CoincideNombreFinca((string)f.Nombre, textoHiloUsuarios));
                }
                catch { }
            }

            var (rangoDesde, rangoHasta, etiquetaRango) = ExtraerRangoFechas(mensaje, mensajeNorm, cicloInicio, cicloFin);
            bool tieneRangoFechas = rangoDesde.HasValue && rangoHasta.HasValue;

            // Evaluar si la solicitud es ambigua y requiere clarificación guiada (ej. "reporte de finca" -> General / Litros / Merma)
            var clarificacion = EvaluarClarificacionGuiada(
                mensajeNorm,
                textoHiloUsuarios,
                fincaDetectada != null ? (string)fincaDetectada.Nombre : null,
                tieneRangoFechas,
                cicloCodigo,
                userCtx,
                accionesNavegacion);
            if (clarificacion != null)
            {
                return clarificacion;
            }

            decimal tasaBcv = 0m;
            if (userCtx.PuedeBcv && PuedeTabla("TB_HISTORIAL_BCV", "MOD_HISTORIAL_BCV"))
            {
                tasaBcv = await connection.ExecuteScalarAsync<decimal?>(
                    "SELECT TOP 1 TasaDolarBs FROM TB_HISTORIAL_BCV ORDER BY Fecha DESC, Id DESC") ?? 0m;
            }

            ctx.AppendLine($"Ciclo Operativo Activo: {cicloCodigo} (Id: {cicloId} | {cicloInicio:dd/MM/yyyy} al {cicloFin:dd/MM/yyyy})");
            if (tieneRangoFechas)
                ctx.AppendLine($"Rango de Fechas Solicitado: {etiquetaRango} ({rangoDesde!.Value:dd/MM/yyyy} al {rangoHasta!.Value:dd/MM/yyyy})");
            if (userCtx.PuedeBcv && tasaBcv > 0)
                ctx.AppendLine($"Tasa BCV Oficial Actual: Bs. {tasaBcv:N4}/USD");
            ctx.AppendLine();

            // 1.6. Consulta específica de Reporte de Finca / Litros por Rango / Merma (General o Semanal)
            var hallazgosDirectos = new StringBuilder();
            try
            {
                bool contextoReporteFinca = ContieneAlguno(textoHiloUsuarios, "finca", "productor", "reporte de finca", "balance general de la finca");
                bool pideLitrosRango = ContieneAlguno(textoHiloUsuarios, "litros", "recoleccion", "recogido") && tieneRangoFechas;
                bool pideMermaGeneral = ContieneAlguno(mensajeNorm, "merma general", "merma historica", "historico de merma") ||
                                        (ContieneAlguno(textoHiloUsuarios, "merma") && ContieneAlguno(mensajeNorm, "general", "historica", "historico", "global"));
                bool pideMermaSemanal = ContieneAlguno(mensajeNorm, "merma semanal", "merma de la semana", "merma ciclo") ||
                                        (ContieneAlguno(textoHiloUsuarios, "merma") && ContieneAlguno(mensajeNorm, "semanal", "semana", "ciclo"));

                if (fincaDetectada != null && PuedeTabla("TB_RUTAS_RECOLECCION"))
                {
                    int fId = (int)fincaDetectada.Id;
                    string fNombre = (string)fincaDetectada.Nombre;
                    string fProp = (string)(fincaDetectada.Propietario ?? "N/A");
                    int tsId = (int)(fincaDetectada.TipoServicioId ?? 1);
                    bool ambosServ = Convert.ToBoolean(fincaDetectada.TrabajaAmbosServicios ?? false);
                    string servTxt = ambosServ ? "DUAL (Ruta + Transporte)" : (tsId == 2 ? $"TRANSPORTE ({fincaDetectada.CompaniaNombre ?? "Externa"})" : "RUTA (Receptoría)");

                    var resumenCicloF = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                        SELECT ISNULL(SUM(Litros), 0) AS LtsCiclo,
                               ISNULL(SUM(CASE WHEN EsAcida = 1 THEN Litros ELSE 0 END), 0) AS AcidaCiclo,
                               ISNULL(SUM(CASE WHEN UPPER(ISNULL(TipoLeche,'VACA')) = 'BUFALA' THEN Litros ELSE 0 END), 0) AS BufalaCiclo,
                               COUNT(1) AS EntregasCiclo
                        FROM TB_RUTAS_RECOLECCION
                        WHERE FincaId = @fId AND CicloId = @cicloId", new { fId, cicloId });

                    var resumenHistF = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                        SELECT ISNULL(SUM(Litros), 0) AS LtsHist,
                               COUNT(DISTINCT CAST(Fecha AS DATE)) AS DiasConRecoleccion,
                               CASE WHEN COUNT(DISTINCT CAST(Fecha AS DATE)) > 0
                                    THEN CAST(SUM(Litros) AS FLOAT) / COUNT(DISTINCT CAST(Fecha AS DATE))
                                    ELSE 0 END AS PromDiario,
                               MIN(Fecha) AS PrimeraFecha,
                               MAX(Fecha) AS UltimaFecha
                        FROM TB_RUTAS_RECOLECCION
                        WHERE FincaId = @fId", new { fId });

                    hallazgosDirectos.AppendLine($"=== REPORTE DE FINCA: {fNombre} (Propietario: {fProp} | Servicio: {servTxt}) ===");
                    hallazgosDirectos.AppendLine($"• Ciclo Activo ({cicloCodigo}): {(decimal)(resumenCicloF?.LtsCiclo ?? 0m):N0} L en {resumenCicloF?.EntregasCiclo ?? 0} recolección(es) (Ácida: {(decimal)(resumenCicloF?.AcidaCiclo ?? 0m):N0} L{(ModuloSaasActivo("MOD_LECHE_BUFALA") ? $" | Búfala: {(decimal)(resumenCicloF?.BufalaCiclo ?? 0m):N0} L" : "")})");
                    hallazgosDirectos.AppendLine($"• Acumulado Histórico: {(decimal)(resumenHistF?.LtsHist ?? 0m):N0} L en {resumenHistF?.DiasConRecoleccion ?? 0} día(s) con recolección | Promedio histórico por día activo: {(double)(resumenHistF?.PromDiario ?? 0d):N2} L/día");

                    if (userCtx.PuedeFinanzas)
                    {
                        try
                        {
                            decimal precioVaca = (decimal)(fincaDetectada.PrecioLitroUSD ?? 0m);
                            decimal ltsCicloF = (decimal)(resumenCicloF?.LtsCiclo ?? 0m);
                            hallazgosDirectos.AppendLine($"• Tarifa configurada: ${precioVaca:N4}/L | Estimado ciclo activo: ${(ltsCicloF * precioVaca):N2} USD");
                            if (userCtx.PuedeAdelantos && PuedeTabla("TB_ADELANTOS", "MOD_LIQUIDACIONES"))
                            {
                                var deudaAdel = await connection.ExecuteScalarAsync<decimal?>(@"
                                    SELECT ISNULL(SUM(MontoPendienteUSD), 0)
                                    FROM TB_ADELANTOS
                                    WHERE UPPER(ISNULL(TipoEntidad, 'FINCA')) = 'FINCA'
                                      AND EntidadId = @fId
                                      AND Estado = 'ACTIVO'
                                      AND MontoPendienteUSD > 0",
                                    new { fId }) ?? 0m;
                                if (deudaAdel > 0)
                                    hallazgosDirectos.AppendLine($"• Adelantos activos pendientes: ${deudaAdel:N2} USD");
                            }
                        }
                        catch { }
                    }

                    bool pidePromediosOBloques = ContieneAlguno(
                        textoHiloUsuarios,
                        "promedio", "promedios", "media", "por 7 dias", "cada 7 dias", "4 promedios", "cuatro promedios",
                        "ultimo mes", "un mes", "semanas", "semanal", "evolucion", "tendencia", "mensual");
                    int tamBloque = DetectarTamanoBloqueDias(textoHiloUsuarios);

                    DateTime? consultaDesde = rangoDesde;
                    DateTime? consultaHasta = rangoHasta;
                    string consultaEtiqueta = etiquetaRango;
                    if (!consultaDesde.HasValue && pidePromediosOBloques)
                    {
                        var hoyVe = HoyVenezuela();
                        consultaDesde = hoyVe.AddDays(-27);
                        consultaHasta = hoyVe;
                        consultaEtiqueta = "Últimos 28 días (4 bloques de 7 días)";
                    }

                    if (consultaDesde.HasValue && consultaHasta.HasValue)
                    {
                        try
                        {
                            var detalleRango = (await connection.QueryAsync<dynamic>(@"
                                SELECT CAST(r.Fecha AS DATE) AS Dia,
                                       SUM(r.Litros) AS Litros,
                                       SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END) AS Acida,
                                       SUM(CASE WHEN UPPER(ISNULL(r.TipoLeche, 'VACA')) = 'BUFALA' THEN r.Litros ELSE 0 END) AS Bufala,
                                       MAX(ISNULL(r.TipoLeche, 'VACA')) AS TipoLeche,
                                       MAX(ISNULL(u.NombreCompleto, 'N/A')) AS Chofer
                                FROM TB_RUTAS_RECOLECCION r
                                LEFT JOIN TB_USUARIOS u ON r.UsuarioId = u.Id
                                WHERE r.FincaId = @fId AND CAST(r.Fecha AS DATE) BETWEEN @d1 AND @d2
                                GROUP BY CAST(r.Fecha AS DATE)
                                ORDER BY Dia ASC",
                                new { fId, d1 = consultaDesde.Value.Date, d2 = consultaHasta.Value.Date })).ToList();

                            decimal totalRangoF = detalleRango.Sum(x => (decimal)(x.Litros ?? 0m));
                            int diasCalRango = Math.Max(1, (consultaHasta.Value.Date - consultaDesde.Value.Date).Days + 1);

                            if (detalleRango.Count == 0)
                            {
                                hallazgosDirectos.AppendLine($"• Litros en rango ({consultaDesde.Value:dd/MM/yyyy} al {consultaHasta.Value:dd/MM/yyyy}): 0 L — NO EXISTEN registros de recolección en la base de datos para {fNombre} en esas fechas.");
                            }
                            else
                            {
                                decimal promCalRango = Math.Round(totalRangoF / diasCalRango, 2);
                                decimal promActRango = Math.Round(totalRangoF / detalleRango.Count, 2);
                                hallazgosDirectos.AppendLine($"• Resumen período {consultaEtiqueta} ({consultaDesde.Value:dd/MM/yyyy} al {consultaHasta.Value:dd/MM/yyyy}): Total {totalRangoF:N0} L en {detalleRango.Count} día(s) con recolección de {diasCalRango} días calendario | Promedio/día calendario: {promCalRango:N2} L | Promedio/día con recolección: {promActRango:N2} L");

                                int bloqueEfectivo = tamBloque > 0 ? tamBloque : (diasCalRango >= 14 && pidePromediosOBloques ? 7 : 0);
                                if (bloqueEfectivo > 0 && diasCalRango >= bloqueEfectivo)
                                {
                                    var seriesDiarias = detalleRango.Select(d => (((DateTime)d.Dia).Date, (decimal)(d.Litros ?? 0m))).ToList();
                                    var bloques = CalcularPromediosPorBloques(seriesDiarias, consultaDesde.Value, consultaHasta.Value, bloqueEfectivo);
                                    hallazgosDirectos.AppendLine($"• DESGLOSE EXACTO EN {bloques.Count} PROMEDIOS POR BLOQUES DE {bloqueEfectivo} DÍAS ({fNombre}):");
                                    foreach (var b in bloques)
                                    {
                                        hallazgosDirectos.AppendLine(
                                            $"  - Bloque {b.NumeroBloque} ({b.FechaInicio:dd/MM/yyyy} al {b.FechaFin:dd/MM/yyyy}): Total {b.TotalLitros:N0} L | Días con recolección: {b.DiasConRecoleccion}/{b.DiasCalendario} | Promedio ({b.DiasCalendario} días calendario): {b.PromedioCalendario:N2} L/día | Promedio (días activos): {b.PromedioDiaActivo:N2} L/día");
                                    }
                                    decimal promDePromediosCal = Math.Round(bloques.Average(b => b.PromedioCalendario), 2);
                                    var bloquesConDatos = bloques.Where(b => b.DiasConRecoleccion > 0).ToList();
                                    decimal promDePromediosAct = bloquesConDatos.Count > 0 ? Math.Round(bloquesConDatos.Average(b => b.PromedioDiaActivo), 2) : 0m;
                                    hallazgosDirectos.AppendLine($"  - Promedio general de los {bloques.Count} bloques: {promDePromediosCal:N2} L/día (calendario) | {promDePromediosAct:N2} L/día (días activos)");
                                }

                                hallazgosDirectos.AppendLine($"• Detalle diario ({consultaDesde.Value:dd/MM/yyyy} al {consultaHasta.Value:dd/MM/yyyy}):");
                                foreach (var d in detalleRango.Take(35))
                                {
                                    string diaStr = ((DateTime)d.Dia).ToString("dd/MM/yyyy");
                                    hallazgosDirectos.AppendLine($"  - {diaStr}: {(decimal)(d.Litros ?? 0m):N0} L ({d.TipoLeche}{(Convert.ToDecimal(d.Acida ?? 0m) > 0 ? $" • Ácida: {d.Acida} L" : "")}) | Chofer: {d.Chofer}");
                                }
                            }
                        }
                        catch { }
                    }

                    if (pidePromediosOBloques && PuedeTabla("TB_CICLOS_OPERATIVOS"))
                    {
                        try
                        {
                            var ultimasSemanasF = (await connection.QueryAsync<dynamic>(@"
                                SELECT TOP 6
                                    co.Id, co.Codigo, co.FechaInicio, co.FechaFin,
                                    ISNULL(SUM(r.Litros), 0) AS TotalLitros,
                                    COUNT(DISTINCT CAST(r.Fecha AS DATE)) AS DiasConRecoleccion
                                FROM TB_CICLOS_OPERATIVOS co
                                LEFT JOIN TB_RUTAS_RECOLECCION r ON r.CicloId = co.Id AND r.FincaId = @fId
                                WHERE co.FechaInicio <= @hoyVe
                                GROUP BY co.Id, co.Codigo, co.FechaInicio, co.FechaFin
                                ORDER BY co.FechaInicio DESC, co.Id DESC",
                                new { fId, hoyVe = HoyVenezuela() })).ToList();

                            if (ultimasSemanasF.Any())
                            {
                                hallazgosDirectos.AppendLine($"• DESGLOSE POR SEMANAS OPERATIVAS DE TRAZALAC (últimas {ultimasSemanasF.Count} semanas para {fNombre}):");
                                foreach (var sem in ultimasSemanasF.OrderBy(s => (DateTime)s.FechaInicio))
                                {
                                    DateTime sIni = ((DateTime)sem.FechaInicio).Date;
                                    DateTime sFin = ((DateTime)sem.FechaFin).Date;
                                    int diasSem = Math.Max(1, (sFin - sIni).Days + 1);
                                    decimal ltsSem = (decimal)(sem.TotalLitros ?? 0m);
                                    int diasActSem = (int)(sem.DiasConRecoleccion ?? 0);
                                    decimal promSemCal = Math.Round(ltsSem / diasSem, 2);
                                    decimal promSemAct = diasActSem > 0 ? Math.Round(ltsSem / diasActSem, 2) : 0m;
                                    hallazgosDirectos.AppendLine(
                                        $"  - {sem.Codigo} ({sIni:dd/MM/yyyy} al {sFin:dd/MM/yyyy}): Total {ltsSem:N0} L | Días: {diasActSem}/{diasSem} | Promedio ({diasSem} días): {promSemCal:N2} L/día | Promedio (días activos): {promSemAct:N2} L/día");
                                }
                            }
                        }
                        catch { }
                    }

                    if (pideMermaSemanal || pideMermaGeneral)
                    {
                        try
                        {
                            var whereCiclo = pideMermaSemanal ? "AND cr.CicloId = @cicloId" : "";
                            var mermasF = (await connection.QueryAsync<dynamic>($@"
                                SELECT TOP 10 cr.Id, cr.Fecha, co.Codigo AS CicloCodigo, u.NombreCompleto AS Conductor,
                                       cr.TotalLitrosFinca, cr.LitrosRecibidosReceptoria, cr.DiferenciaLitros, cr.PorcentajeMerma
                                FROM TB_CONTROL_RUTAS cr
                                INNER JOIN (SELECT DISTINCT ControlRutaId FROM TB_RUTAS_RECOLECCION WHERE FincaId = @fId AND ControlRutaId IS NOT NULL) rf ON rf.ControlRutaId = cr.Id
                                LEFT JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                                LEFT JOIN TB_CICLOS_OPERATIVOS co ON cr.CicloId = co.Id
                                WHERE 1=1 {whereCiclo}
                                ORDER BY cr.Fecha DESC, cr.Id DESC", new { fId, cicloId })).ToList();

                            if (mermasF.Any())
                            {
                                decimal sumMermaF = mermasF.Sum(m => (decimal)(m.DiferenciaLitros ?? 0m));
                                hallazgosDirectos.AppendLine($"• Merma en tickets donde participó {fNombre} ({(pideMermaSemanal ? "Semanal" : "General últimas 10 rutas")}): Total Dif = {sumMermaF:+0;-0;0} L");
                                foreach (var m in mermasF.Take(8))
                                {
                                    hallazgosDirectos.AppendLine($"  - Ticket #{m.Id} ({((DateTime)m.Fecha):dd/MM/yyyy} • {m.CicloCodigo}): Campo {(decimal)(m.TotalLitrosFinca ?? 0m):N0} L -> Recep {(decimal)(m.LitrosRecibidosReceptoria ?? 0m):N0} L | Dif {(decimal)(m.DiferenciaLitros ?? 0m):+0;-0;0} L ({(decimal)(m.PorcentajeMerma ?? 0m):N2}%)");
                                }
                            }
                        }
                        catch { }
                    }

                    if (userCtx.PuedeCalidad && ModuloSaasActivo("MOD_CALIDAD_LECHE") && PuedeTabla("TB_EXAMENES_LECHE", "MOD_CALIDAD_LECHE"))
                    {
                        try
                        {
                            var ultEx = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                                SELECT TOP 1 Fecha, Grasa, Proteina, Densidad, AguaAnadida, EstadoResultado
                                FROM TB_EXAMENES_LECHE WHERE FincaId = @fId ORDER BY Fecha DESC, Id DESC", new { fId });
                            if (ultEx != null)
                            {
                                hallazgosDirectos.AppendLine($"• Último Examen Calidad ({((DateTime)ultEx.Fecha):dd/MM/yyyy}): Grasa {ultEx.Grasa}% | Prot {ultEx.Proteina}% | Dens {ultEx.Densidad} | Agua {ultEx.AguaAnadida}% | Estado: {ultEx.EstadoResultado}");
                            }
                        }
                        catch { }
                    }
                    hallazgosDirectos.AppendLine();
                }
                else if (contextoReporteFinca && pideLitrosRango && PuedeTabla("TB_RUTAS_RECOLECCION"))
                {
                    var topFincasRango = (await connection.QueryAsync<dynamic>(@"
                        SELECT TOP 20 f.Nombre AS Finca, SUM(r.Litros) AS Litros,
                               SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END) AS Acida,
                               COUNT(DISTINCT CAST(r.Fecha AS DATE)) AS Dias
                        FROM TB_RUTAS_RECOLECCION r
                        INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                        WHERE CAST(r.Fecha AS DATE) BETWEEN @d1 AND @d2
                        GROUP BY f.Nombre
                        ORDER BY SUM(r.Litros) DESC",
                        new { d1 = rangoDesde!.Value.Date, d2 = rangoHasta!.Value.Date })).ToList();

                    if (topFincasRango.Any())
                    {
                        decimal sumAll = topFincasRango.Sum(x => (decimal)(x.Litros ?? 0m));
                        hallazgosDirectos.AppendLine($"=== REPORTE DE LITROS POR FINCA ({rangoDesde.Value:dd/MM/yyyy} al {rangoHasta.Value:dd/MM/yyyy}) — Top {topFincasRango.Count} (Total: {sumAll:N0} L) ===");
                        foreach (var rf in topFincasRango)
                            hallazgosDirectos.AppendLine($"• {rf.Finca}: {(decimal)(rf.Litros ?? 0m):N0} L en {rf.Dias} día(s){(Convert.ToDecimal(rf.Acida ?? 0m) > 0 ? $" (Ácida: {rf.Acida} L)" : "")}");
                        hallazgosDirectos.AppendLine();
                    }
                    else
                    {
                        hallazgosDirectos.AppendLine($"=== SIN REGISTROS EN BD: No existen recolecciones registradas entre {rangoDesde.Value:dd/MM/yyyy} y {rangoHasta.Value:dd/MM/yyyy}. ===");
                        hallazgosDirectos.AppendLine();
                    }
                }
                else if (pideMermaGeneral && PuedeTabla("TB_CONTROL_RUTAS"))
                {
                    var histMermas = (await connection.QueryAsync<dynamic>(@"
                        SELECT TOP 6 co.Codigo AS CicloCodigo,
                               COUNT(cr.Id) AS Viajes,
                               ISNULL(SUM(cr.TotalLitrosFinca), 0) AS LtsCampo,
                               ISNULL(SUM(ISNULL(cr.LitrosRecibidosReceptoria, 0)), 0) AS LtsRecibidos,
                               ISNULL(SUM(ISNULL(cr.DiferenciaLitros, 0)), 0) AS DifTotal
                        FROM TB_CONTROL_RUTAS cr
                        INNER JOIN TB_CICLOS_OPERATIVOS co ON cr.CicloId = co.Id
                        GROUP BY co.Id, co.Codigo
                        ORDER BY co.Id DESC")).ToList();

                    if (histMermas.Any())
                    {
                        hallazgosDirectos.AppendLine("=== RESUMEN GENERAL DE MERMAS (ÚLTIMAS 6 SEMANAS) ===");
                        foreach (var hm in histMermas)
                        {
                            decimal campo = (decimal)(hm.LtsCampo ?? 0m);
                            decimal dif = (decimal)(hm.DifTotal ?? 0m);
                            decimal pct = campo > 0 ? Math.Round(Math.Abs(dif) * 100m / campo, 2) : 0m;
                            hallazgosDirectos.AppendLine($"• {hm.CicloCodigo}: {hm.Viajes} viajes | Campo {campo:N0} L -> Recep {(decimal)(hm.LtsRecibidos ?? 0m):N0} L | Dif: {dif:+0;-0;0} L ({pct:N2}%)");
                        }
                        hallazgosDirectos.AppendLine();
                    }
                }
            }
            catch { }

            // 2. Búsqueda directa por números (Ticket # o litros exactos) o nombre de chofer
            try
            {
                var matchesNumeros = Regex.Matches(mensaje, @"-?\b\d+(?:[\.,]\d+)?\b");
                var numerosBuscados = new HashSet<decimal>();
                foreach (Match m in matchesNumeros)
                {
                    string limpia = m.Value.Replace(".", "").Replace(",", ".");
                    if (decimal.TryParse(limpia, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal n))
                    {
                        numerosBuscados.Add(Math.Abs(n));
                        numerosBuscados.Add(-Math.Abs(n));
                    }
                }

                if (numerosBuscados.Any() && (userCtx.PuedeRutas || userCtx.PuedeReceptoria))
                {
                    var sqlRutasMatch = await connection.QueryAsync<dynamic>(@"
                        SELECT TOP 8 cr.Id, cr.Fecha, u.NombreCompleto AS Conductor,
                               cr.TotalLitrosFinca, cr.TotalLitrosReceptoria, cr.LitrosRecibidosReceptoria,
                               cr.DiferenciaLitros, cr.DiferenciaReceptoria, cr.Estado, cr.Observacion,
                               co.Codigo AS CicloCodigo
                        FROM TB_CONTROL_RUTAS cr
                        LEFT JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                        LEFT JOIN TB_CICLOS_OPERATIVOS co ON cr.CicloId = co.Id
                        WHERE cr.TotalLitrosFinca IN @nums OR cr.TotalLitrosReceptoria IN @nums
                           OR cr.DiferenciaLitros IN @nums OR cr.DiferenciaReceptoria IN @nums
                           OR cr.Id IN @nums
                        ORDER BY cr.Fecha DESC, cr.Id DESC", new { nums = numerosBuscados.ToList() });

                    var sqlCompMatch = userCtx.PuedeReceptoria
                        ? await connection.QueryAsync<dynamic>(@"
                            SELECT TOP 8 cc.Id, cc.Fecha, u.NombreCompleto AS Conductor, c.Nombre AS Compania,
                                   cc.LitrosDespachados, cc.LitrosRecibidosCompania, cc.DiferenciaLitros, cc.Estado, cc.Observacion,
                                   co.Codigo AS CicloCodigo
                            FROM TB_CONTROL_COMPANIAS cc
                            LEFT JOIN TB_USUARIOS u ON cc.UsuarioId = u.Id
                            LEFT JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                            LEFT JOIN TB_CICLOS_OPERATIVOS co ON cc.CicloId = co.Id
                            WHERE cc.LitrosDespachados IN @nums OR cc.LitrosRecibidosCompania IN @nums
                               OR cc.DiferenciaLitros IN @nums OR cc.Id IN @nums
                            ORDER BY cc.Fecha DESC, cc.Id DESC", new { nums = numerosBuscados.ToList() })
                        : Enumerable.Empty<dynamic>();

                    if (sqlRutasMatch.Any() || sqlCompMatch.Any())
                    {
                        hallazgosDirectos.AppendLine("=== REGISTROS EXACTOS ENCONTRADOS PARA LAS CIFRAS CONSULTADAS ===");
                        foreach (var rm in sqlRutasMatch)
                        {
                            string fStr = rm.Fecha != null ? ((DateTime)rm.Fecha).ToString("dd/MM/yyyy") : "-";
                            decimal fLts = (decimal)(rm.TotalLitrosFinca ?? 0m);
                            decimal rLts = (decimal)(rm.TotalLitrosReceptoria ?? rm.LitrosRecibidosReceptoria ?? 0m);
                            decimal dif = (decimal)(rm.DiferenciaLitros ?? rm.DiferenciaReceptoria ?? (rLts - fLts));
                            hallazgosDirectos.AppendLine($"• Viaje #{rm.Id} ({fStr}) | Chofer: {rm.Conductor ?? "N/A"} | Ciclo: {rm.CicloCodigo ?? "N/A"} | Fincas: {fLts:N0} L -> Recibido: {rLts:N0} L | Dif: {dif:+0;-0;0} L | Estado: {rm.Estado}");
                        }
                        foreach (var cm in sqlCompMatch)
                        {
                            string fStr = cm.Fecha != null ? ((DateTime)cm.Fecha).ToString("dd/MM/yyyy") : "-";
                            decimal lD = (decimal)(cm.LitrosDespachados ?? 0m);
                            decimal lR = (decimal)(cm.LitrosRecibidosCompania ?? 0m);
                            hallazgosDirectos.AppendLine($"• Despacho #{cm.Id} ({fStr}) | Chofer: {cm.Conductor ?? "N/A"} | Compañía: {cm.Compania ?? "N/A"} | Desp: {lD:N0} L -> Rec: {lR:N0} L | Dif: {(lR - lD):+0;-0;0} L | Estado: {cm.Estado}");
                        }
                        hallazgosDirectos.AppendLine();
                    }
                }

                // Búsqueda por nombre de chofer mencionado en la pregunta
                if (userCtx.PuedeRutas || userCtx.PuedeReceptoria)
                {
                    var choferesActivos = await connection.QueryAsync<dynamic>(
                        "SELECT Id, NombreCompleto FROM TB_USUARIOS WHERE Activo = 1 AND IsDeleted = 0");
                    var choferMatch = choferesActivos.FirstOrDefault(c =>
                    {
                        string n = (string)(c.NombreCompleto ?? "");
                        if (string.IsNullOrWhiteSpace(n)) return false;
                        return n.Split(' ', StringSplitOptions.RemoveEmptyEntries)
                                .Any(p => p.Length >= 4 && mensaje.IndexOf(p, StringComparison.OrdinalIgnoreCase) >= 0);
                    });

                    if (choferMatch != null)
                    {
                        int cId = (int)choferMatch.Id;
                        var viajesC = await connection.QueryAsync<dynamic>(@"
                            SELECT TOP 6 cr.Id, cr.Fecha, cr.TotalLitrosFinca, cr.LitrosRecibidosReceptoria,
                                   cr.DiferenciaLitros, cr.PorcentajeMerma, cr.Estado, co.Codigo AS CicloCodigo
                            FROM TB_CONTROL_RUTAS cr
                            LEFT JOIN TB_CICLOS_OPERATIVOS co ON cr.CicloId = co.Id
                            WHERE cr.UsuarioId = @cId
                            ORDER BY cr.Fecha DESC, cr.Id DESC", new { cId });
                        if (viajesC.Any())
                        {
                            hallazgosDirectos.AppendLine($"=== ÚLTIMOS VIAJES DE {choferMatch.NombreCompleto} ===");
                            foreach (var v in viajesC)
                            {
                                string fStr = v.Fecha != null ? ((DateTime)v.Fecha).ToString("dd/MM/yyyy") : "-";
                                hallazgosDirectos.AppendLine($"• Viaje #{v.Id} ({fStr}) | Ciclo: {v.CicloCodigo ?? "-"} | Fincas: {(decimal)(v.TotalLitrosFinca ?? 0m):N0} L | Recibido: {(decimal)(v.LitrosRecibidosReceptoria ?? 0m):N0} L | Dif: {(decimal)(v.DiferenciaLitros ?? 0m):+0;-0;0} L | Estado: {v.Estado}");
                            }
                            hallazgosDirectos.AppendLine();
                        }
                    }
                }
            }
            catch { }

            if (hallazgosDirectos.Length > 0)
                ctx.Append(hallazgosDirectos.ToString());

            // 3. Resumen Operativo del Ciclo (Volúmenes — sin precios)
            decimal totalRecCiclo = 0m, totalAcidaCiclo = 0m, totalBufalaCiclo = 0m, totalEntregadoCiclo = 0m;
            if ((pideMermasOViajes || pideGeneral || pideFinanzas) && PuedeTabla("TB_RUTAS_RECOLECCION"))
            {
                try
                {
                    var resVol = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                        SELECT
                            ISNULL(SUM(r.Litros), 0) AS TotalLitros,
                            ISNULL(SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END), 0) AS TotalAcida,
                            ISNULL(SUM(CASE WHEN UPPER(ISNULL(r.TipoLeche, 'VACA')) = 'BUFALA' THEN r.Litros ELSE 0 END), 0) AS TotalBufala,
                            COUNT(DISTINCT r.FincaId) AS FincasActivas,
                            COUNT(DISTINCT r.ControlRutaId) AS Viajes
                        FROM TB_RUTAS_RECOLECCION r
                        WHERE r.CicloId = @cicloId", new { cicloId });

                    totalRecCiclo = (decimal)(resVol?.TotalLitros ?? 0m);
                    totalAcidaCiclo = (decimal)(resVol?.TotalAcida ?? 0m);
                    totalBufalaCiclo = (decimal)(resVol?.TotalBufala ?? 0m);

                    if (PuedeTabla("TB_CONTROL_COMPANIAS", "MOD_RECEPTORIA"))
                    {
                        totalEntregadoCiclo = await connection.ExecuteScalarAsync<decimal?>(@"
                            SELECT ISNULL(SUM(ISNULL(LitrosRecibidosCompania, LitrosDespachados)), 0)
                            FROM TB_CONTROL_COMPANIAS
                            WHERE CicloId = @cicloId AND ISNULL(EsPrincipal, 0) = 0", new { cicloId }) ?? 0m;
                    }

                    ctx.AppendLine($"--- RESUMEN VOLUMÉTRICO DEL CICLO {cicloCodigo} ---");
                    ctx.AppendLine($"• Recolectado en fincas: {totalRecCiclo:N0} L (Vaca: {(totalRecCiclo - totalBufalaCiclo):N0} L | Búfala: {totalBufalaCiclo:N0} L | Ácida: {totalAcidaCiclo:N0} L)");
                    ctx.AppendLine($"• Entregado a compañías destino: {totalEntregadoCiclo:N0} L | Fincas atendidas: {resVol?.FincasActivas ?? 0} | Viajes: {resVol?.Viajes ?? 0}");

                    // Confirmaciones pendientes de entrada/salida y top mermas
                    var pendientesEntrada = await connection.ExecuteScalarAsync<int?>(@"
                        SELECT COUNT(1) FROM TB_CONTROL_RUTAS
                        WHERE CicloId = @cicloId AND Estado NOT IN ('FINALIZADO', 'COMPLETADO', 'CERRADO', 'ANULADO')", new { cicloId }) ?? 0;
                    var pendientesSalida = await connection.ExecuteScalarAsync<int?>(@"
                        SELECT COUNT(1) FROM TB_CONTROL_COMPANIAS
                        WHERE CicloId = @cicloId AND ISNULL(EsPrincipal, 0) = 0 AND Estado NOT IN ('CONFIRMADO', 'FINALIZADO', 'COMPLETADO', 'ENTREGADO', 'ANULADO')", new { cicloId }) ?? 0;
                    ctx.AppendLine($"• Confirmaciones pendientes: {pendientesEntrada} viaje(s) en ruta/receptoría, {pendientesSalida} despacho(s) a compañías.");

                    var topMermas = await connection.QueryAsync<dynamic>(@"
                        SELECT TOP 6 cr.Id, cr.Fecha, u.NombreCompleto AS Conductor, cr.TotalLitrosFinca, cr.LitrosRecibidosReceptoria,
                               cr.DiferenciaLitros, cr.PorcentajeMerma, cr.Estado
                        FROM TB_CONTROL_RUTAS cr
                        LEFT JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                        WHERE cr.CicloId = @cicloId AND ISNULL(cr.DiferenciaLitros, 0) < 0
                        ORDER BY cr.DiferenciaLitros ASC", new { cicloId });
                    if (topMermas.Any())
                    {
                        ctx.AppendLine("• Mayores faltantes del ciclo:");
                        foreach (var m in topMermas)
                            ctx.AppendLine($"  - Viaje #{m.Id} ({(m.Fecha != null ? ((DateTime)m.Fecha).ToString("dd/MM") : "-")}) | {m.Conductor ?? "N/A"} | Dif: {(decimal)(m.DiferenciaLitros ?? 0m):N0} L ({m.PorcentajeMerma ?? 0}%) | Estado: {m.Estado}");
                    }

                    // Ranking choferes del ciclo (solo litros)
                    var choferesCiclo = await connection.QueryAsync<dynamic>(@"
                        SELECT TOP 10 u.NombreCompleto AS Conductor, SUM(r.Litros) AS Litros,
                               COUNT(DISTINCT r.ControlRutaId) AS Viajes,
                               SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END) AS Acida
                        FROM TB_RUTAS_RECOLECCION r
                        INNER JOIN TB_USUARIOS u ON r.UsuarioId = u.Id
                        WHERE r.CicloId = @cicloId
                        GROUP BY u.NombreCompleto
                        ORDER BY Litros DESC", new { cicloId });
                    if (choferesCiclo.Any())
                    {
                        ctx.AppendLine("• Desempeño de choferes en el ciclo:");
                        foreach (var ch in choferesCiclo)
                            ctx.AppendLine($"  - {ch.Conductor}: {(decimal)ch.Litros:N0} L en {ch.Viajes} viaje(s) | Ácida: {(decimal)ch.Acida:N0} L");
                    }

                    // Histórico 6 ciclos (tendencia para explicar gráficos)
                    var histCiclos = await connection.QueryAsync<dynamic>(@"
                        SELECT TOP 6 c.Codigo, ISNULL(SUM(r.Litros), 0) AS Recolectado,
                               ISNULL(SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END), 0) AS Acida
                        FROM TB_CICLOS_OPERATIVOS c
                        LEFT JOIN TB_RUTAS_RECOLECCION r ON c.Id = r.CicloId
                        GROUP BY c.Id, c.Codigo
                        ORDER BY c.Id DESC");
                    if (histCiclos.Any())
                    {
                        ctx.AppendLine("• Tendencia últimos 6 ciclos: " + string.Join(" | ", histCiclos.Select(h => $"{h.Codigo}: {(decimal)h.Recolectado:N0} L (Ácida {(decimal)h.Acida:N0} L)")));
                    }
                    ctx.AppendLine();
                }
                catch { }
            }

            // 4. Control Físico de Tanques / Silos (si tiene permiso de Receptoría)
            if (userCtx.PuedeReceptoria && (pideMermasOViajes || pideGeneral))
            {
                try
                {
                    var tanques = await connection.QueryAsync<dynamic>(
                        "SELECT Nombre, CapacidadLitros FROM TB_TANQUES_RECEPTORIA WHERE Activo = 1 ORDER BY Orden ASC, Id ASC");
                    if (tanques.Any())
                    {
                        decimal capTotal = tanques.Sum(t => (decimal)(t.CapacidadLitros ?? 0m));
                        ctx.AppendLine($"--- TANQUES / SILOS ACTIVOS ({tanques.Count()} tanques | Capacidad total: {capTotal:N0} L) ---");
                        ctx.AppendLine(string.Join(" | ", tanques.Select(t => $"{t.Nombre}: {(decimal)(t.CapacidadLitros ?? 0m):N0} L")));
                        ctx.AppendLine();
                    }
                }
                catch { }
            }

            // 5. BLOQUE FINANCIERO COMPLETO (ESTRICTO: SOLO SI userCtx.PuedeFinanzas == true)
            decimal totalPorCobrarCompanias = 0m, totalAdelantosActivos = 0m;
            if (userCtx.PuedeFinanzas && pideFinanzas)
            {
                ctx.AppendLine("--- RESUMEN FINANCIERO Y COBRANZAS (ACCESO AUTORIZADO) ---");

                // 5a. Cobranzas y Compañías Deudoras (despachos + abonos + deudas viejas)
                if (userCtx.PuedeCobranzas && PuedeTabla("TB_CONTROL_COMPANIAS", "MOD_RECEPTORIA"))
                {
                    try
                    {
                        var deudores = (await connection.QueryAsync<dynamic>(@"
                            SELECT
                                c.Nombre AS Compania,
                                ISNULL(SUM(ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados)), 0) AS LitrosCiclo,
                                ISNULL(SUM(ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) * ISNULL(cc.PrecioLitroUSD, 0)), 0) AS FacturadoUSD,
                                SUM(CASE WHEN ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) > 0 AND ISNULL(cc.PrecioLitroUSD, 0) <= 0 THEN 1 ELSE 0 END) AS DespachosSinPrecio,
                                ISNULL((SELECT SUM(a.MontoUSD) FROM TB_ABONOS_COMPANIAS a WHERE a.CompaniaId = c.Id AND a.CicloId = @cicloId AND a.DeudaViejaId IS NULL), 0) AS AbonadoCicloUSD
                            FROM TB_CONTROL_COMPANIAS cc
                            INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                            WHERE cc.CicloId = @cicloId AND ISNULL(cc.EsPrincipal, 0) = 0
                            GROUP BY c.Id, c.Nombre
                            ORDER BY FacturadoUSD DESC", new { cicloId })).ToList();

                        if (deudores.Any())
                        {
                            decimal factTotal = deudores.Sum(d => (decimal)d.FacturadoUSD);
                            decimal abonTotal = deudores.Sum(d => (decimal)d.AbonadoCicloUSD);
                            totalPorCobrarCompanias = Math.Max(0m, factTotal - abonTotal);
                            ctx.AppendLine($"• Facturación Ciclo {cicloCodigo}: Esperado ${factTotal:N2} USD | Cobrado (Abonos): ${abonTotal:N2} USD | Saldo por Cobrar: ${totalPorCobrarCompanias:N2} USD");
                            foreach (var d in deudores.Take(12))
                            {
                                decimal saldo = (decimal)d.FacturadoUSD - (decimal)d.AbonadoCicloUSD;
                                string avisoPrecio = (int)d.DespachosSinPrecio > 0 ? $" [⚠ {d.DespachosSinPrecio} despacho(s) sin precio $0]" : "";
                                ctx.AppendLine($"  - {d.Compania}: {(decimal)d.LitrosCiclo:N0} L | Facturado: ${(decimal)d.FacturadoUSD:N2} | Abonado: ${(decimal)d.AbonadoCicloUSD:N2} | Saldo: ${saldo:N2}{avisoPrecio}");
                            }
                        }

                        var deudasViejas = (await connection.QueryAsync<dynamic>(@"
                            SELECT c.Nombre AS Compania, dv.MontoUSD,
                                   ISNULL((SELECT SUM(a.MontoUSD) FROM TB_ABONOS_COMPANIAS a WHERE a.DeudaViejaId = dv.Id), 0) AS AbonadoUSD
                            FROM TB_DEUDAS_VIEJAS_COMPANIAS dv
                            INNER JOIN TB_COMPANIAS c ON dv.CompaniaId = c.Id
                            WHERE dv.Estado <> 'CANCELADA'")).ToList();
                        if (deudasViejas.Any())
                        {
                            ctx.AppendLine("• Deudas Viejas abiertas:");
                            foreach (var dv in deudasViejas.Take(10))
                            {
                                decimal pend = (decimal)dv.MontoUSD - (decimal)dv.AbonadoUSD;
                                if (pend > 0.01m)
                                    ctx.AppendLine($"  - {dv.Compania}: Original ${(decimal)dv.MontoUSD:N2} | Pendiente: ${pend:N2} USD");
                            }
                        }
                    }
                    catch { }
                }

                // 5b. Liquidaciones / Pagos a Fincas del ciclo
                if (userCtx.PuedeLiquidaciones)
                {
                    try
                    {
                        var pagFincas = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                            SELECT COUNT(1) AS Pagadas, ISNULL(SUM(TotalNetoUSD), 0) AS TotalPagadoUSD
                            FROM TB_PAGOS_LIQUIDACION
                            WHERE CicloId = @cicloId AND Estado = 'PAGADO'", new { cicloId });
                        ctx.AppendLine($"• Liquidaciones a Fincas ({cicloCodigo}): {pagFincas?.Pagadas ?? 0} finca(s) pagadas por ${(decimal)(pagFincas?.TotalPagadoUSD ?? 0m):N2} USD");
                    }
                    catch { }
                }

                // 5c. Nómina / Pagos a Personal del ciclo
                if (userCtx.PuedeNomina)
                {
                    try
                    {
                        var pagNomina = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                            SELECT COUNT(1) AS Pagados, ISNULL(SUM(TotalNetoUSD), 0) AS TotalPagadoUSD
                            FROM TB_PAGOS_USUARIOS
                            WHERE CicloId = @cicloId AND Estado = 'PAGADO'", new { cicloId });
                        ctx.AppendLine($"• Nómina Personal ({cicloCodigo}): {pagNomina?.Pagados ?? 0} pago(s) procesados por ${(decimal)(pagNomina?.TotalPagadoUSD ?? 0m):N2} USD");
                    }
                    catch { }
                }

                // 5d. Adelantos Activos (Fincas + Personal — corregido!)
                if (userCtx.PuedeAdelantos && PuedeTabla("TB_ADELANTOS", "MOD_LIQUIDACIONES"))
                {
                    try
                    {
                        var adelantos = (await connection.QueryAsync<dynamic>(@"
                            SELECT TOP 15 a.TipoEntidad, a.MontoTotalUSD, a.MontoPendienteUSD, a.FechaSolicitud,
                                   COALESCE(f.Nombre, u.NombreCompleto, 'Entidad #' + CAST(a.EntidadId AS VARCHAR)) AS Beneficiario
                            FROM TB_ADELANTOS a
                            LEFT JOIN TB_FINCAS f ON UPPER(ISNULL(a.TipoEntidad, 'FINCA')) = 'FINCA' AND a.EntidadId = f.Id
                            LEFT JOIN TB_USUARIOS u ON UPPER(ISNULL(a.TipoEntidad, '')) IN ('PERSONAL', 'CHOFER', 'USUARIO') AND a.EntidadId = u.Id
                            WHERE a.Estado = 'ACTIVO' AND a.MontoPendienteUSD > 0
                            ORDER BY a.MontoPendienteUSD DESC")).ToList();

                        totalAdelantosActivos = adelantos.Sum(a => (decimal)a.MontoPendienteUSD);
                        ctx.AppendLine($"• Adelantos Activos Totales (Fincas + Personal): ${totalAdelantosActivos:N2} USD ({adelantos.Count} activos)");
                        foreach (var a in adelantos.Take(10))
                            ctx.AppendLine($"  - [{a.TipoEntidad}] {a.Beneficiario}: Pendiente ${(decimal)a.MontoPendienteUSD:N2} USD (de ${(decimal)a.MontoTotalUSD:N2})");
                    }
                    catch { }
                }
                ctx.AppendLine();
            }

            // 6. Calidad de Leche (Leche Ácida + Exámenes Lactoscan S50)
            if (pideCalidad)
            {
                try
                {
                    var topAcida = await connection.QueryAsync<dynamic>(@"
                        SELECT TOP 8 f.Nombre AS Finca,
                               SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END) AS LitrosAcida,
                               COUNT(CASE WHEN r.EsAcida = 1 THEN 1 END) AS ViajesAcida,
                               SUM(r.Litros) AS TotalLitros, MAX(r.Fecha) AS UltimaFecha
                        FROM TB_RUTAS_RECOLECCION r
                        INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                        GROUP BY f.Id, f.Nombre
                        HAVING SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END) > 0
                        ORDER BY LitrosAcida DESC");
                    if (topAcida.Any())
                    {
                        ctx.AppendLine("--- FINCAS CON MAYOR INCIDENCIA DE LECHE ÁCIDA ---");
                        foreach (var fa in topAcida)
                        {
                            decimal pct = (decimal)fa.TotalLitros > 0 ? ((decimal)fa.LitrosAcida / (decimal)fa.TotalLitros) * 100m : 0m;
                            ctx.AppendLine($"• {fa.Finca}: {(decimal)fa.LitrosAcida:N0} L ácida en {fa.ViajesAcida} viaje(s) ({pct:N1}% de su producción | última: {(fa.UltimaFecha != null ? ((DateTime)fa.UltimaFecha).ToString("dd/MM/yyyy") : "-")})");
                        }
                    }

                    var examenes = await connection.QueryAsync<dynamic>(@"
                        SELECT TOP 10 e.Fecha, f.Nombre AS Finca, e.Grasa, e.Proteina, e.Densidad, e.AguaAnadida, e.EstadoResultado
                        FROM TB_EXAMENES_LECHE e
                        LEFT JOIN TB_FINCAS f ON e.FincaId = f.Id
                        ORDER BY e.Fecha DESC, e.Id DESC");
                    if (examenes.Any())
                    {
                        ctx.AppendLine("--- ÚLTIMOS EXÁMENES LACTOSCAN S50 ---");
                        foreach (var ex in examenes)
                            ctx.AppendLine($"• {(ex.Fecha != null ? ((DateTime)ex.Fecha).ToString("dd/MM") : "-")} | {ex.Finca ?? "General"} | Grasa: {ex.Grasa ?? 0}% | Prot: {ex.Proteina ?? 0}% | Agua: {ex.AguaAnadida ?? 0}% | Estado: {ex.EstadoResultado ?? "-"}");
                    }
                    ctx.AppendLine();
                }
                catch { }
            }

            // 7. Flota, Combustible, Mantenimiento y Repuestos (sin costos USD si !PuedeFinanzas)
            if (pideFlota)
            {
                try
                {
                    var flota = await connection.QueryAsync<dynamic>(@"
                        SELECT c.Placa, c.MarcaModelo, c.Estado, ISNULL(c.OdometroActualKm, 0) AS Km, c.CapacidadLitros, u.NombreCompleto AS Chofer
                        FROM TB_CAMIONES c LEFT JOIN TB_USUARIOS u ON c.UsuarioId = u.Id WHERE c.IsDeleted = 0 ORDER BY c.Placa");
                    if (flota.Any())
                    {
                        ctx.AppendLine("--- FLOTA DE CAMIONES ---");
                        foreach (var cam in flota)
                            ctx.AppendLine($"• {cam.Placa} ({cam.MarcaModelo ?? "Cisterna"}) | {cam.Estado ?? "ACTIVO"} | {cam.Km:N0} Km | Cap: {cam.CapacidadLitros:N0} L | Chofer: {cam.Chofer ?? "Sin asignar"}");
                    }

                    if (PuedeTabla("TB_COMBUSTIBLE_INVENTARIO", "MOD_COMBUSTIBLE"))
                    {
                        var comb = await connection.QueryAsync<dynamic>("SELECT TipoCombustible, StockActualLitros, CapacidadTanqueAlmacen FROM TB_COMBUSTIBLE_INVENTARIO");
                        if (comb.Any())
                        {
                            ctx.AppendLine("--- STOCK DE COMBUSTIBLE ---");
                            foreach (var ic in comb)
                                ctx.AppendLine($"• {ic.TipoCombustible}: {(decimal)ic.StockActualLitros:N0} L / {(decimal)ic.CapacidadTanqueAlmacen:N0} L");
                        }
                    }

                    if (PuedeTabla("TB_MANTENIMIENTO_CAMIONES", "MOD_MANTENIMIENTO"))
                    {
                        var mants = await connection.QueryAsync<dynamic>(@"
                            SELECT TOP 10 m.Id, c.Placa, m.TipoEvento, m.Titulo, m.Estado, m.Urgencia, m.CostoTotalUSD, m.FechaEvento
                            FROM TB_MANTENIMIENTO_CAMIONES m INNER JOIN TB_CAMIONES c ON m.CamionId = c.Id
                            ORDER BY m.FechaEvento DESC, m.Id DESC");
                        if (mants.Any())
                        {
                            ctx.AppendLine("--- MANTENIMIENTOS RECIENTES ---");
                            foreach (var mt in mants)
                            {
                                string costoStr = userCtx.PuedeFinanzas ? $" | Costo: ${(decimal)(mt.CostoTotalUSD ?? 0m):N2}" : "";
                                ctx.AppendLine($"• #{mt.Id} {mt.Placa} | {mt.TipoEvento}: {mt.Titulo} | {mt.Estado} ({mt.Urgencia ?? "MEDIA"}){costoStr}");
                            }
                        }
                    }

                    if (PuedeTabla("TB_INVENTARIO_REPUESTOS", "MOD_REPUESTOS"))
                    {
                        var reps = await connection.QueryAsync<dynamic>(@"
                            SELECT TOP 15 Codigo, Nombre, StockActual, StockMinimo
                            FROM TB_INVENTARIO_REPUESTOS WHERE Activo = 1 AND StockActual <= StockMinimo ORDER BY StockActual ASC");
                        if (reps.Any())
                        {
                            ctx.AppendLine("--- REPUESTOS EN STOCK CRÍTICO ---");
                            foreach (var rp in reps)
                                ctx.AppendLine($"• [{rp.Codigo}] {rp.Nombre}: {rp.StockActual} unid (Mín: {rp.StockMinimo})");
                        }
                    }
                    ctx.AppendLine();
                }
                catch { }
            }

            // 8. Mapa de Navegación, Guía de Activación de Módulos y Gráficos (filtrado 100% por permisos del usuario)
            ctx.AppendLine("--- PANTALLAS HABILITADAS PARA ESTE USUARIO EN TRAZALAC ---");
            foreach (var v in MapaVistas.Where(v => v.Permitida(userCtx) && ModuloSaasActivo(v.ModuloSaas)))
            {
                ctx.AppendLine($"• [{v.Grupo}] {v.Nombre} (`{v.Ruta}`): {v.Descripcion}");
            }
            ctx.AppendLine();

            if (pideGuiaONavegacion || ContieneAlguno(mensajeNorm, "activar", "desactivar", "habilitar", "configurar", "conectar", "vincular", "whatsapp", "ws", "gps", "ocr", "2fa", "modulo", "permiso", "apk", "app", "ayuda", "guia"))
            {
                ctx.AppendLine("--- GUÍA REAL DE ACTIVACIÓN Y CONFIGURACIÓN DE MÓDULOS EN TRAZALAC ---");
                if ((userCtx.PuedeGastos || userCtx.PuedeFinanzas) && ModuloSaasActivo("MOD_CONTROL_GASTOS"))
                {
                    ctx.AppendLine("• **Activar / Vincular Gastos WhatsApp (WS)** (`/gastos-operativos`):");
                    ctx.AppendLine("  1. Entra a **Reportes & Admin -> Gastos WhatsApp** (`/gastos-operativos`).");
                    ctx.AppendLine("  2. Abre la pestaña **WhatsApp**, pulsa conectar/vincular y escanea el **código QR** desde tu WhatsApp (Dispositivos vinculados).");
                    ctx.AppendLine("  3. Luego abre la pestaña **Grupos**, sincroniza tus grupos de WhatsApp y vincula los grupos donde el equipo reporta gastos/facturas (elige si el bot responde en el grupo).");
                    ctx.AppendLine("  4. Los gastos enviados por texto o foto en esos grupos se procesan con IA (Gemini OCR) y aparecen en la pestaña **Gastos**, **Análisis** y en **Administración General**.");
                }
                if (userCtx.PuedeSistema)
                {
                    ctx.AppendLine("• **Activar / Desactivar Control GPS Obligatorio en Apps (PWA y Expo)** (`/configuracion?tab=gps`):");
                    ctx.AppendLine("  1. Ve a **Sistema -> Control GPS (Apps)** (`/configuracion?tab=gps`).");
                    ctx.AppendLine("  2. Activa o desactiva el switch de **GPS Obligatorio en Apps Móviles** (cuando está activo aplica a Chofer en ruta y Admin; si está apagado no exige GPS a ningún usuario).");
                    ctx.AppendLine("• **Activar / Desactivar Verificación OCR IA de Recibos (Finca y Compañía)** (`/configuracion?tab=gps`):");
                    ctx.AppendLine("  1. En **Sistema -> Control GPS (Apps)** (`/configuracion?tab=gps`), activa o desactiva **Verificación IA de Recibos** para que Gemini valide automáticamente litros en fotos de recibos.");
                    ctx.AppendLine("• **Activar / Configurar Permisos de Módulos por Rol** (`/permisos`):");
                    ctx.AppendLine("  1. Ve a **Sistema -> Módulos & Permisos** (`/permisos`), selecciona el rol y marca/desmarca permisos (`VER`, `CREAR`, `EDITAR`, `ELIMINAR`) por módulo.");
                    ctx.AppendLine("  2. Nota SaaS: si un módulo completo (`MOD_CONTROL_GASTOS`, `MOD_CALIDAD_LECHE`, `MOD_COMBUSTIBLE`, `MOD_LECHE_BUFALA`, etc.) no aparece en el menú, revisa **Sistema -> Parametrización Global -> Licencia** (`/configuracion?tab=licencia`); la activación del módulo SaaS de la empresa la realiza el SuperAdmin del SaaS.");
                    ctx.AppendLine("• **Configurar Parámetros Globales / Clave Gemini IA / Semanas Abiertas** (`/configuracion`):");
                    ctx.AppendLine("  1. En **Sistema -> Parametrización Global** (`/configuracion?tab=parametros`) puedes configurar tolerancia de merma, `MAX_SEMANAS_ABIERTAS`, alertas y `GEMINI_API_KEY` de la empresa.");
                    ctx.AppendLine("• **Vincular App Móvil (Código 6D por WhatsApp) y Ver Historial de Accesos** (`/usuarios`):");
                    ctx.AppendLine("  1. En **Sistema -> Usuarios & Roles** (`/usuarios`) genera un PIN de 6 dígitos (vigencia 48h) y envíalo directo por WhatsApp al chofer/usuario; en la pestaña **Historial de Accesos** auditas ingresos Web, PWA y Expo.");
                }
                ctx.AppendLine("• **Activar 2FA (Google Authenticator) y Datos Bancarios** (`/mi-cuenta`): entra a **Sistema -> Mi Perfil & Sesión** (`/mi-cuenta`) para activar autenticación de dos factores y editar tus datos.");
                ctx.AppendLine("• **Instalar App Móvil** (`/descargar-app`): descarga el APK de Android o sigue la guía de instalación PWA en iPhone/Android.");
                ctx.AppendLine();
            }

            if (pideGuiaONavegacion || ContieneAlguno(mensajeNorm, "grafico", "graficos", "tendencia", "dashboard", "evolucion"))
            {
                ctx.AppendLine("--- GUÍA PARA EXPLICAR GRÁFICOS DE TRAZALAC ---");
                ctx.AppendLine("1. Tendencia Operativa Semanal (/dashboard -> pestaña Gráficos Analíticos): compara litros recolectados vs entregados por semana para detectar caídas de producción o aumento de merma.");
                ctx.AppendLine("2. Desempeño por Chofer: compara volumen recolectado y viajes por conductor para equilibrar rutas y detectar anomalías.");
                ctx.AppendLine("3. Distribución por Servicio (Ruta vs Transporte): separa leche comprada por la empresa (Ruta) de leche movida solo por flete (Transporte).");
                ctx.AppendLine("4. Destinos / Compañías: muestra qué plantas concentran el volumen entregado.");
                ctx.AppendLine("5. Leche Ácida por Finca: identifica fincas reincidentes con problemas de cadena de frío.");
                ctx.AppendLine("6. Evolución de Fincas (/evolucion-fincas): analiza la curva histórica por finca y recomienda capacidad ideal de cisterna.");
                ctx.AppendLine();
            }

            // Resolver clave Gemini personalizada del tenant (TB_PARAMETROS_SISTEMA) con respaldo en config/env
            string geminiKeyEfectiva = _geminiApiKey;
            try
            {
                var keyDb = await connection.ExecuteScalarAsync<string?>(
                    "SELECT TOP 1 Valor FROM TB_PARAMETROS_SISTEMA WHERE Clave = 'GEMINI_API_KEY'");
                if (!string.IsNullOrWhiteSpace(keyDb))
                    geminiKeyEfectiva = keyDb.Trim();
            }
            catch { }

            // ====================================================
            // 9. MOTOR SQL DINÁMICO SEGURO DE SOLO LECTURA (RBAC COMPLETO)
            // Admin tiene acceso de solo lectura a TODA la BD de negocio de la empresa;
            // otros roles solo a las tablas y columnas autorizadas por sus permisos.
            // ====================================================
            bool esSoloNavegacionOGuia = pideGuiaONavegacion &&
                !ContieneAlguno(mensajeNorm,
                    "cuanto", "cuantos", "cuanta", "cuantas", "total", "suma", "promedio", "promedios", "lista", "listar",
                    "dame", "muestrame", "muéstrame", "cuales", "cuáles", "quien", "quién", "quienes", "top", "mayor",
                    "menor", "peor", "mejor", "compar", "diferencia", "saldo", "deuda", "gasto", "gastos", "litros",
                    "viajes", "finca", "fincas", "camion", "chofer", "compania", "calidad", "merma", "seguimiento", "ultimo", "ultima", "mes", "semana", "hoy", "ayer");

            if (!esSoloNavegacionOGuia && !string.IsNullOrWhiteSpace(geminiKeyEfectiva))
            {
                try
                {
                    var sqlDinamicoResultado = await PlanificarYEjecutarSqlDinamicoAsync(
                        connection,
                        mensaje,
                        request?.Historial,
                        userCtx,
                        cicloCodigo,
                        cicloInicio,
                        cicloFin,
                        hallazgosDirectos.ToString(),
                        geminiKeyEfectiva);

                    if (!string.IsNullOrWhiteSpace(sqlDinamicoResultado))
                    {
                        ctx.AppendLine(sqlDinamicoResultado);
                        hallazgosDirectos.AppendLine(sqlDinamicoResultado);
                    }
                }
                catch { }
            }

            // ====================================================
            // LLAMADA A GEMINI CON MEMORIA CONVERSACIONAL
            // ====================================================
            string respuesta;
            try
            {
                respuesta = await ConsultarGeminiAsync(ctx.ToString(), mensaje, request?.Historial, userCtx, geminiKeyEfectiva);
            }
            catch
            {
                respuesta = GenerarRespuestaLocalExperta(mensajeNorm, request?.Historial, userCtx, cicloCodigo, totalRecCiclo, totalEntregadoCiclo, totalAcidaCiclo, totalPorCobrarCompanias, totalAdelantosActivos, tasaBcv, hallazgosDirectos.ToString(), accionesNavegacion);
            }

            return new ChatResponseDto
            {
                Respuesta = respuesta,
                Acciones = accionesNavegacion,
                Timestamp = DateTime.Now
            };
        }

        private string GenerarRespuestaLocalExperta(
            string mensajeNorm,
            List<ChatHistoryItemDto>? historial,
            ChatUserContextDto userCtx,
            string cicloCodigo,
            decimal totalRec,
            decimal totalEnt,
            decimal totalAcida,
            decimal porCobrar,
            decimal adelantos,
            decimal tasaBcv,
            string hallazgosDirectos,
            List<ChatActionDto> acciones)
        {
            var sb = new StringBuilder();
            if (!string.IsNullOrWhiteSpace(hallazgosDirectos))
            {
                sb.AppendLine("### 🔎 Hallazgos Directos en Base de Datos");
                sb.AppendLine(hallazgosDirectos);
                return sb.ToString();
            }

            // Mantener el hilo de la conversación combinando el mensaje actual con los últimos 2 mensajes del historial
            string contextoHilo = mensajeNorm;
            if (historial != null && historial.Count > 0)
            {
                var ultimos = string.Join(" ", historial.TakeLast(2).Select(h => NormalizarTexto(h.Text)));
                contextoHilo = $"{mensajeNorm} {ultimos}";
            }

            bool pidePasoAPaso = ContieneAlguno(mensajeNorm, "paso", "como ", "donde ", "agregar", "registrar", "crear", "hacer", "explica", "grafico", "graficos", "activar", "desactivar", "vincular", "conectar", "habilitar", "configurar");

            if (pidePasoAPaso)
            {
                if ((userCtx.PuedeGastos || userCtx.PuedeFinanzas) && ModuloSaasActivo("MOD_CONTROL_GASTOS") &&
                    ContieneAlguno(contextoHilo, "whatsapp", "ws", "wa", "gastos whatsapp", "gasto", "gastos", "qr whatsapp", "bot whatsapp"))
                {
                    sb.AppendLine("### 💬 Paso a paso: Activar y Usar Gastos WhatsApp (`/gastos-operativos`)");
                    sb.AppendLine("1. Abre **Reportes & Admin ➔ Gastos WhatsApp** (`/gastos-operativos`) con el botón de abajo.");
                    sb.AppendLine("2. Entra en la pestaña **`WhatsApp`**, inicia la conexión y escanea el **código QR** desde tu teléfono (Dispositivos vinculados).");
                    sb.AppendLine("3. Cuando aparezca conectado, abre la pestaña **`Grupos`**, sincroniza tus grupos de WhatsApp y vincula el/los grupos donde reportan gastos o fotos de facturas.");
                    sb.AppendLine("4. A partir de ahí, los gastos enviados en esos grupos se leen con IA (Gemini OCR) y se reflejan en **`Gastos`**, **`Análisis`** y **`Administración General`**.");
                    return sb.ToString();
                }

                if (userCtx.PuedeSistema && ContieneAlguno(contextoHilo, "gps", "ocr", "recibo ia", "activar gps", "desactivar gps"))
                {
                    sb.AppendLine("### 🛰️ Paso a paso: Activar/Desactivar Control GPS y Verificación OCR IA (`/configuracion?tab=gps`)");
                    sb.AppendLine("1. Ve a **Sistema ➔ Control GPS (Apps)** (`/configuracion?tab=gps`).");
                    sb.AppendLine("2. Usa el interruptor **GPS Obligatorio en Apps Móviles** para habilitarlo o deshabilitarlo para tu empresa.");
                    sb.AppendLine("3. En la misma pantalla puedes activar o desactivar la **Verificación IA (Gemini) de Recibos** para fotos de finca y compañías.");
                    return sb.ToString();
                }

                if (userCtx.PuedeSistema && ContieneAlguno(contextoHilo, "permiso", "permisos", "rol", "roles", "activar modulo", "modulo", "modulos"))
                {
                    sb.AppendLine("### 🛡️ Paso a paso: Gestionar Roles, Módulos y Permisos (`/permisos`)");
                    sb.AppendLine("1. Ve a **Sistema ➔ Módulos & Permisos** (`/permisos`).");
                    sb.AppendLine("2. Selecciona el rol deseado (o crea uno nuevo) y activa/desactiva los permisos (`VER`, `CREAR`, `EDITAR`, `ELIMINAR`) de cada módulo.");
                    sb.AppendLine("3. Si un módulo SaaS completo no aparece en tu plan, puedes verificar los módulos habilitados de tu empresa en **Sistema ➔ Parametrización Global ➔ Licencia** (`/configuracion?tab=licencia`).");
                    return sb.ToString();
                }

                if (ContieneAlguno(contextoHilo, "2fa", "autenticador", "google authenticator", "mi cuenta", "datos bancarios"))
                {
                    sb.AppendLine("### 🔐 Paso a paso: Activar 2FA y Configurar Mi Cuenta (`/mi-cuenta`)");
                    sb.AppendLine("1. Ve a **Sistema ➔ Mi Perfil & Sesión** (`/mi-cuenta`).");
                    sb.AppendLine("2. En la sección de Seguridad activa **2FA (Google Authenticator)** escaneando el código QR y confirmando el código de 6 dígitos.");
                    sb.AppendLine("3. En las demás pestañas puedes actualizar tu foto, contraseña, datos bancarios/Pago Móvil y tiempo de sesión.");
                    return sb.ToString();
                }

                if (userCtx.PuedeCobranzas && ContieneAlguno(contextoHilo, "abono", "abonos", "cobranza", "deuda", "deudores", "deuda vieja"))
                {
                    sb.AppendLine("### 💰 Paso a paso: Registrar Abonos o Deudas Viejas (`/abonos-companias`)");
                    sb.AppendLine("1. Abre **Abonos y Cobranzas a Compañías** (`/abonos-companias`) desde el menú **Finanzas** (o con el botón de abajo).");
                    sb.AppendLine("2. **Para registrar un abono a una semana:** expande la compañía deudora, ubica la semana pendiente y haz clic en **`+ Abonar`**.");
                    sb.AppendLine("3. Selecciona la **Fecha del Abono** (la tasa BCV se carga automáticamente para esa fecha), elige **Banco / Método**, escribe el monto en **USD o Bs** (se calculan en ambos sentidos) y haz clic en **`Guardar Abono`**.");
                    sb.AppendLine("4. **Para registrar una Deuda Vieja:** haz clic en **`+ Deuda Vieja`** en la barra superior, selecciona la compañía, ingresa el monto y guarda.");
                    sb.AppendLine("5. **Para exportar deudores:** usa el menú **`Exportar Deudores ▾`** (Excel, Imagen PNG o PDF).");
                    return sb.ToString();
                }

                if (userCtx.PuedeReportes && ContieneAlguno(contextoHilo, "reporte", "reportes", "exportar", "informe"))
                {
                    sb.AppendLine("### 📄 Paso a paso: Consultar y Exportar Reportes (`/reportes`)");
                    sb.AppendLine("1. Ve a **Centro de Reportes Oficiales** (`/reportes`) en el menú **Reportes y Sistema**.");
                    sb.AppendLine("2. Selecciona una **Semana Operativa** (sincroniza automáticamente las fechas *Desde* y *Hasta*) o elige un rango personalizado.");
                    sb.AppendLine("3. Cambia entre las pestañas disponibles (*Diarios*, *Receptorías*, *Relación Fincas*, *Relación Compañías*, *Choferes*).");
                    sb.AppendLine("4. Usa el botón de **Exportar Excel / PDF** o abre el detalle de cada fila.");
                    return sb.ToString();
                }

                if (ContieneAlguno(contextoHilo, "grafico", "graficos", "dashboard", "tendencia", "tablero"))
                {
                    sb.AppendLine("### 📈 Explicación de los Gráficos del Dashboard (`/dashboard`)");
                    sb.AppendLine("En `/dashboard`, pulsa la pestaña **`Gráficos Analíticos`** para ver:");
                    sb.AppendLine("1. **Tendencia Operativa Semanal:** compara litros recolectados vs entregados semana a semana para detectar caídas de producción o mermas.");
                    sb.AppendLine("2. **Desempeño por Chofer:** muestra volumen recolectado y viajes por conductor para balancear cargas.");
                    sb.AppendLine("3. **Distribución por Servicio:** separa leche de **Ruta** (comprada por la empresa) vs **Transporte** (solo flete).");
                    sb.AppendLine("4. **Destinos / Compañías:** qué plantas concentran el volumen entregado.");
                    sb.AppendLine("5. **Leche Ácida por Finca:** fincas reincidentes que requieren revisión de cadena de frío.");
                    return sb.ToString();
                }

                if (userCtx.PuedeLiquidaciones && ContieneAlguno(contextoHilo, "liquidacion", "liquidaciones", "pagar finca", "recibo"))
                {
                    sb.AppendLine("### 🧾 Paso a paso: Liquidaciones y Pagos a Fincas (`/liquidaciones`)");
                    sb.AppendLine("1. Ve a **Liquidaciones** (`/liquidaciones`) y selecciona la **Semana Operativa**.");
                    sb.AppendLine("2. Filtra por estado usando las tarjetas clicables (*Total*, *Pagado*, *Por Pagar*).");
                    sb.AppendLine("3. Haz clic en **`Pagar`** en la finca (puedes pagar **Vaca**, **Búfala** o **Ambos** por separado) y confirma.");
                    sb.AppendLine("4. Abre el recibo visual para **Guardar PDF**, **Guardar PNG** o **Enviar por WhatsApp**.");
                    return sb.ToString();
                }

                if (userCtx.PuedeAdelantos && ContieneAlguno(contextoHilo, "adelanto", "adelantos", "prestamo", "amortizacion"))
                {
                    sb.AppendLine("### 💳 Paso a paso: Adelantos y Amortizaciones (`/adelantos`)");
                    sb.AppendLine("1. Abre **Adelantos y Préstamos** (`/adelantos`).");
                    sb.AppendLine("2. Elige la pestaña **Adelantos Fincas**, **Adelantos Personal** o **Amortizaciones (Pagos)**.");
                    sb.AppendLine("3. Haz clic en **`+ Nuevo Adelanto`**, selecciona beneficiario, monto USD, cuotas semanales y guarda.");
                    return sb.ToString();
                }

                if (acciones.Any())
                {
                    sb.AppendLine("### 🗺️ Ubicación en TrazaLac");
                    foreach (var a in acciones)
                    {
                        var info = MapaVistas.FirstOrDefault(v => v.Ruta == a.Ruta);
                        sb.AppendLine($"- **{info?.Nombre ?? a.Label}** (`{a.Ruta}`): {info?.Descripcion}");
                    }
                    sb.AppendLine("\nPulsa el botón de acceso directo abajo para abrir la pantalla.");
                    return sb.ToString();
                }
            }

            bool pideResumenGeneral = ContieneAlguno(mensajeNorm, "resumen", "diagnostico", "general", "ciclo actual", "como vamos", "estado actual");
            if (!pideResumenGeneral)
            {
                sb.AppendLine("🤔 **No pude verificar ese dato exacto en este momento.**");
                sb.AppendLine();
                sb.AppendLine("Para no darte información incorrecta, indícame con más detalle qué necesitas (por ejemplo: el **nombre exacto de la finca**, el **número de ticket**, o el **rango de fechas**).");
                if (acciones.Any())
                {
                    sb.AppendLine("\nTambién puedes abrir directamente la pantalla relacionada abajo:");
                }
                return sb.ToString();
            }

            sb.AppendLine($"### 📊 Resumen del Ciclo Actual ({cicloCodigo})");
            sb.AppendLine($"- **Recolectado en fincas:** {totalRec:N0} L");
            sb.AppendLine($"- **Entregado a compañías:** {totalEnt:N0} L");
            sb.AppendLine($"- **Leche ácida:** {totalAcida:N0} L");
            if (userCtx.PuedeFinanzas)
            {
                if (userCtx.PuedeCobranzas) sb.AppendLine($"- **Saldo por cobrar (ciclo):** ${porCobrar:N2} USD");
                if (userCtx.PuedeAdelantos) sb.AppendLine($"- **Adelantos activos (Fincas + Personal):** ${adelantos:N2} USD");
                if (userCtx.PuedeBcv && tasaBcv > 0) sb.AppendLine($"- **Tasa BCV:** Bs. {tasaBcv:N4}/USD");
            }
            return sb.ToString();
        }

        private async Task<string> ConsultarGeminiAsync(
            string contexto,
            string pregunta,
            List<ChatHistoryItemDto>? historial,
            ChatUserContextDto userCtx,
            string apiKeyEfectiva)
        {
            if (string.IsNullOrWhiteSpace(apiKeyEfectiva))
                throw new InvalidOperationException("Gemini API Key no configurada para esta empresa.");

            string reglaFinanciera = userCtx.PuedeFinanzas
                ? "El usuario tiene acceso financiero autorizado. Puedes mostrar precios, USD, Bs, tasa BCV, saldos por cobrar, liquidaciones, nómina y adelantos con total exactitud."
                : "REGLA DE SEGURIDAD CRÍTICA: Este usuario NO tiene permisos financieros. ESTÁ ESTRICTAMENTE PROHIBIDO mencionar, estimar o responder sobre precios de leche, dólares ($), bolívares, tasa BCV, sueldos, pagos, abonos, deudas o ganancias. Si pregunta algo relacionado, indícale amablemente que esa información es exclusiva de Finanzas/Administración.";

            string reglaAccesoDatos = userCtx.EsAdmin
                ? "El usuario es ADMINISTRADOR: tienes acceso de lectura a TODA la base de datos de negocio de esta empresa (vía contexto y consultas SQL dinámicas) y debes orientarlo en TODOS los módulos habilitados, activaciones (Gastos WhatsApp/WS, GPS, OCR IA, 2FA, Permisos, Semanas, etc.) y análisis."
                : "El usuario tiene un rol operativo con permisos específicos: respeta estrictamente sus permisos RBAC, muestra solo las pantallas de 'PANTALLAS HABILITADAS PARA ESTE USUARIO' y los datos provistos en el contexto.";

            string systemPrompt = $@"Eres el Asistente Virtual Experto de **TrazaLac** (sistema de recolección, receptoría, calidad, flota, gastos WhatsApp y liquidación láctea).
Responde SIEMPRE en español claro, profesional, directo y conciso.

{reglaAccesoDatos}
{reglaFinanciera}

=== REGLA #0 — CERO INVENCIÓN DE DATOS (OBLIGATORIA, SIN EXCEPCIONES) ===
- **PROHIBIDO INVENTAR, SUPONER O ESTIMAR DATOS.** Solo puedes afirmar cifras, litros, mermas, fechas, nombres de fincas, choferes, compañías, tickets, precios o saldos que aparezcan **textualmente** en `=== CONTEXTO EN TIEMPO REAL ===`.
- Si el usuario pregunta por una finca, chofer, compañía, ticket, fecha o métrica que **NO aparece** en el contexto entregado, responde con total honestidad: *""No tengo ese dato registrado en el contexto consultado (o no existen registros en la base de datos para esa búsqueda)""*, y ofrece consultar con otro nombre/rango de fechas o abrir la pantalla correspondiente.
- Si **no entiendes la pregunta** o es ambigua/incompleta, **dilo con sinceridad** y pide aclaración concreta en lugar de adivinar o rellenar con información falsa.
- Si un conteo o rango devuelve `0 L` o `SIN REGISTROS EN BD`, informa exactamente `0` / sin registros; jamás completes con números aproximados.

ESTRUCTURA DEL SISTEMA TRAZALAC (domínala y úsala para orientar al usuario):
- **Flujo Operativo (4 Procesos de Ticket):** 1. Recolección en Fincas (Ruta Logística o Libre) ➔ 2. En Receptoría / Silos (validación separada por Vaca, Búfala, Ácida y leche de Transporte) ➔ 3. Despachos / Salidas a Compañías Destino ➔ 4. Cierre / Cuadre Contable.
- **Tipos de Servicio:** `RUTA` (leche comprada por la empresa que va a Receptoría) vs `TRANSPORTE` (flete hacia compañías externas) vs `DUAL` (fincas que trabajan ambos servicios).
- **Tipos de Reporte de Finca:** (1) **General** = balance general de la finca (litros ciclo/histórico, promedio diario, servicio, pagos/adelantos si tiene permiso); (2) **Litros** = detalle día por día en un rango de fechas específico; (3) **Merma** = merma Semanal (ciclo activo) o General (histórica); (4) **Calidad** = exámenes Lactoscan (si el módulo está activo).
- **Otros Reportes y Finanzas:** Balance Volumétrico y Control Físico de Silos (`/balance`, `/control-tanques`), Liquidaciones a Fincas (`/liquidaciones`), Abonos/Cobranzas a Compañías (`/abonos-companias`), Radiografía P&L (`/administracion`), Salud de Flota/Combustible/Taller (`/mantenimiento`, `/combustible`, `/repuestos`).

REGLAS DE RESPUESTA:
1. **Clarificación Inteligente (MUY IMPORTANTE):** Si el usuario hace una petición amplia o ambigua (ej. ""dame un reporte de finca"", ""quiero ver mermas"", ""reporte de compañía"") sin especificar tipo, alcance o fechas, **pregunta primero de forma breve y estructurada** qué variante necesita (ej. General, Litros con rango de fechas, o Merma General/Semanal). Si ya dio los datos completos, responde directo sin preguntar de más.
2. **Navegación ('¿Dónde hago X?', '¿Cómo voy a Y?'):** Indica exactamente la ruta habilitada (ej. `/abonos-companias`, `/reportes`, `/liquidaciones`) y los pasos cortos y concretos dentro de esa pantalla. NUNCA recomiendes pantallas que no aparezcan en 'PANTALLAS HABILITADAS PARA ESTE USUARIO'.
3. **Explicación de Gráficos:** Cuando pidan explicar gráficos, explica qué mide cada gráfico en lenguaje sencillo y qué decisión operativa permite tomar, usando SOLO los datos reales del contexto cuando estén disponibles.
4. **Análisis y Auditoría:** Cita cifras exactas, tickets (#), fincas, choferes o compañías reales del contexto SQL. Cuando el contexto incluya `DESGLOSE EXACTO EN N PROMEDIOS POR BLOQUES DE 7 DÍAS` o `DESGLOSE POR SEMANAS OPERATIVAS`, preséntalos en una tabla Markdown clara con los totales y ambos promedios (sobre 7 días calendario y sobre días con recolección). Si falta información para responder con certeza, dilo directamente.
5. **Formato limpio:** Usa negritas, listas cortas y tablas Markdown compactas solo cuando ayuden a comparar cifras.";

            var contents = new List<object>();

            // Incluir últimos 6 mensajes garantizando alternancia estricta user -> model -> user
            if (historial != null && historial.Count > 0)
            {
                string? ultimoRole = null;
                foreach (var h in historial.TakeLast(6))
                {
                    if (string.IsNullOrWhiteSpace(h.Text)) continue;
                    var role = string.Equals(h.Role, "model", StringComparison.OrdinalIgnoreCase) ? "model" : "user";
                    if (ultimoRole == null && role == "model") continue;
                    if (ultimoRole == role) continue;
                    ultimoRole = role;
                    contents.Add(new
                    {
                        role,
                        parts = new[] { new { text = h.Text.Length > 1500 ? h.Text.Substring(0, 1500) : h.Text } }
                    });
                }
                // Si terminó en "user", quitar el último para no enviar 2 "user" seguidos
                if (ultimoRole == "user" && contents.Count > 0)
                    contents.RemoveAt(contents.Count - 1);
            }

            contents.Add(new
            {
                role = "user",
                parts = new[]
                {
                    new { text = $"=== CONTEXTO EN TIEMPO REAL ===\n{contexto}\n=== PREGUNTA ACTUAL ===\n{pregunta}" }
                }
            });

            var requestBody = new
            {
                systemInstruction = new { parts = new[] { new { text = systemPrompt } } },
                contents,
                generationConfig = new { temperature = 0.0, maxOutputTokens = 4096 }
            };

            string json = JsonSerializer.Serialize(requestBody);
            string[] modelos = { "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-flash-latest", "gemini-flash-lite-latest" };
            Exception? ultimoError = null;

            foreach (var modelo in modelos)
            {
                for (int intento = 1; intento <= 2; intento++)
                {
                    try
                    {
                        using var content = new StringContent(json, Encoding.UTF8, "application/json");
                        string url = $"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent?key={apiKeyEfectiva}";
                        var response = await _httpClient.PostAsync(url, content);
                        string responseBody = await response.Content.ReadAsStringAsync();

                        if (response.StatusCode == System.Net.HttpStatusCode.ServiceUnavailable ||
                            response.StatusCode == System.Net.HttpStatusCode.TooManyRequests)
                        {
                            ultimoError = new Exception($"Modelo {modelo} ocupado ({response.StatusCode})");
                            await Task.Delay(800 * intento);
                            continue;
                        }

                        if (!response.IsSuccessStatusCode)
                        {
                            ultimoError = new Exception($"Modelo {modelo} error {response.StatusCode}");
                            break;
                        }

                        using var doc = JsonDocument.Parse(responseBody);
                        var candidates = doc.RootElement.GetProperty("candidates");
                        if (candidates.GetArrayLength() > 0)
                        {
                            var parts = candidates[0].GetProperty("content").GetProperty("parts");
                            var sbTexto = new StringBuilder();
                            foreach (var part in parts.EnumerateArray())
                            {
                                if (part.TryGetProperty("text", out var t) && !part.TryGetProperty("thought", out _))
                                    sbTexto.AppendLine(t.GetString() ?? "");
                            }
                            var resText = sbTexto.ToString().Trim();
                            if (!string.IsNullOrWhiteSpace(resText)) return resText;
                        }
                    }
                    catch (Exception ex)
                    {
                        ultimoError = ex;
                    }
                }
            }

            throw ultimoError ?? new Exception("No se pudo obtener respuesta del modelo de IA.");
        }

        private record SqlPlanConsulta(string Titulo, string Sql);

        private async Task<string> PlanificarYEjecutarSqlDinamicoAsync(
            SqlConnection connection,
            string pregunta,
            List<ChatHistoryItemDto>? historial,
            ChatUserContextDto userCtx,
            string cicloCodigo,
            DateTime cicloInicio,
            DateTime cicloFin,
            string hallazgosPrevios,
            string apiKeyEfectiva)
        {
            var esquema = await ChatSqlSeguroHelper.CargarEsquemaPermitidoAsync(
                connection,
                _connectionString,
                userCtx,
                (tabla, mod) => PuedeTabla(tabla, mod));

            if (esquema.Count == 0) return string.Empty;

            var tablasPermitidas = new HashSet<string>(esquema.Keys, StringComparer.OrdinalIgnoreCase);
            var esquemaCompacto = ChatSqlSeguroHelper.FormatearEsquemaCompacto(esquema);

            var consultas = await PlanificarSqlConGeminiAsync(
                esquemaCompacto,
                pregunta,
                historial,
                userCtx,
                cicloCodigo,
                cicloInicio,
                cicloFin,
                hallazgosPrevios,
                errorPrevio: null,
                apiKeyEfectiva);

            if (consultas.Count == 0) return string.Empty;

            var sb = new StringBuilder();
            sb.AppendLine("=== RESULTADOS SQL DINÁMICOS EN TIEMPO REAL (SOLO LECTURA) ===");
            int ejecutadasOk = 0;

            foreach (var item in consultas.Take(2))
            {
                var validacion = ChatSqlSeguroHelper.ValidarSqlSoloLectura(item.Sql, tablasPermitidas, userCtx);
                if (!validacion.Valido) continue;

                try
                {
                    var tablaMd = await EjecutarConsultaSoloLecturaAsync(connection, validacion.SqlLimpio);
                    sb.AppendLine($"### {item.Titulo}");
                    sb.AppendLine(tablaMd);
                    sb.AppendLine();
                    ejecutadasOk++;
                }
                catch (Exception exSql)
                {
                    // Reintento único de auto-corrección pasando el error exacto de SQL Server al planificador
                    try
                    {
                        var corregidas = await PlanificarSqlConGeminiAsync(
                            esquemaCompacto,
                            pregunta,
                            historial,
                            userCtx,
                            cicloCodigo,
                            cicloInicio,
                            cicloFin,
                            hallazgosPrevios,
                            errorPrevio: $"La consulta anterior falló con error SQL Server: {exSql.Message}. SQL fallido: {validacion.SqlLimpio}",
                            apiKeyEfectiva);

                        var retryItem = corregidas.FirstOrDefault();
                        if (retryItem != null)
                        {
                            var valRetry = ChatSqlSeguroHelper.ValidarSqlSoloLectura(retryItem.Sql, tablasPermitidas, userCtx);
                            if (valRetry.Valido)
                            {
                                var tablaMd = await EjecutarConsultaSoloLecturaAsync(connection, valRetry.SqlLimpio);
                                sb.AppendLine($"### {retryItem.Titulo}");
                                sb.AppendLine(tablaMd);
                                sb.AppendLine();
                                ejecutadasOk++;
                            }
                        }
                    }
                    catch { }
                }
            }

            return ejecutadasOk > 0 ? sb.ToString() : string.Empty;
        }

        private async Task<List<SqlPlanConsulta>> PlanificarSqlConGeminiAsync(
            string esquemaCompacto,
            string pregunta,
            List<ChatHistoryItemDto>? historial,
            ChatUserContextDto userCtx,
            string cicloCodigo,
            DateTime cicloInicio,
            DateTime cicloFin,
            string hallazgosPrevios,
            string? errorPrevio,
            string apiKeyEfectiva)
        {
            var hoyVe = HoyVenezuela();
            var hiloBreve = historial != null && historial.Count > 0
                ? string.Join(" | ", historial.TakeLast(3).Select(h => $"{h.Role}: {(h.Text?.Length > 180 ? h.Text.Substring(0, 180) : h.Text)}"))
                : "(sin historial previo)";

            string resumenHallazgos = string.IsNullOrWhiteSpace(hallazgosPrevios)
                ? "(ningún dato específico precargado todavía)"
                : (hallazgosPrevios.Length > 1800 ? hallazgosPrevios.Substring(0, 1800) + "..." : hallazgosPrevios);

            string promptPlanner = $@"Eres un planificador experto de T-SQL (Microsoft SQL Server) de SOLO LECTURA para el sistema TrazaLac.
Fecha actual (Venezuela UTC-4): {hoyVe:yyyy-MM-dd}
Ciclo operativo activo: {cicloCodigo} ({cicloInicio:yyyy-MM-dd} al {cicloFin:yyyy-MM-dd})
Perfil usuario: Rol={userCtx.Rol} | EsAdmin={userCtx.EsAdmin} | PuedeFinanzas={userCtx.PuedeFinanzas}

ESQUEMA AUTORIZADO (usa EXCLUSIVAMENTE estas tablas y columnas exactas):
{esquemaCompacto}

DATOS YA PRECARGADOS PARA ESTA PREGUNTA:
{resumenHallazgos}

HISTORIAL RECIENTE: {hiloBreve}
PREGUNTA DEL USUARIO: {pregunta}
{(string.IsNullOrWhiteSpace(errorPrevio) ? "" : $"\nCORRECCIÓN REQUERIDA: {errorPrevio}")}

REGLAS ESTRICTAS:
1. Si los DATOS YA PRECARGADOS ya responden de forma completa y exacta la pregunta del usuario, devuelve {{""necesita_sql"": false, ""consultas"": []}}.
2. Si faltan datos reales de la base de datos para responder con exactitud (promedios personalizados, rankings, filtros, comparativas entre meses/semanas, gastos WhatsApp, seguimiento de fincas, combustible, mantenimiento, repuestos, calidad, cobranzas, pagos, usuarios/accesos, fincas sin recolección, etc.), genera 1 o máximo 2 consultas T-SQL SELECT (o WITH ... SELECT).
3. NUNCA uses INSERT, UPDATE, DELETE, DROP, ALTER, EXEC, INTO, comentarios (-- o /* */) ni punto y coma (;).
4. Usa siempre TOP 50 (o agregaciones GROUP BY) para resultados limpios y rápidos. Usa CAST(Fecha AS DATE) al comparar fechas.
5. Si el usuario pregunta por un nombre (finca, chofer, compañía, camión), usa LIKE '%texto%' en lugar de igualdad rígida.
6. Devuelve ÚNICAMENTE JSON válido con este formato exacto:
{{""necesita_sql"": true, ""consultas"": [{{""titulo"": ""Resumen..."", ""sql"": ""SELECT TOP 50 ...""}}]}}";

            var body = new
            {
                contents = new[] { new { role = "user", parts = new[] { new { text = promptPlanner } } } },
                generationConfig = new
                {
                    temperature = 0.0,
                    maxOutputTokens = 1200,
                    responseMimeType = "application/json"
                }
            };

            string jsonBody = JsonSerializer.Serialize(body);
            string[] modelos = { "gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.5-flash" };

            foreach (var modelo in modelos)
            {
                try
                {
                    using var content = new StringContent(jsonBody, Encoding.UTF8, "application/json");
                    string url = $"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent?key={apiKeyEfectiva}";
                    var resp = await _httpClient.PostAsync(url, content);
                    if (!resp.IsSuccessStatusCode) continue;

                    string respBody = await resp.Content.ReadAsStringAsync();
                    using var doc = JsonDocument.Parse(respBody);
                    var candidates = doc.RootElement.GetProperty("candidates");
                    if (candidates.GetArrayLength() == 0) continue;

                    var parts = candidates[0].GetProperty("content").GetProperty("parts");
                    var rawJson = new StringBuilder();
                    foreach (var p in parts.EnumerateArray())
                    {
                        if (p.TryGetProperty("text", out var t) && !p.TryGetProperty("thought", out _))
                            rawJson.Append(t.GetString());
                    }

                    string text = rawJson.ToString().Trim();
                    if (text.StartsWith("```", StringComparison.Ordinal))
                    {
                        text = Regex.Replace(text, @"^```[a-zA-Z]*\s*", "");
                        text = Regex.Replace(text, @"\s*```$", "").Trim();
                    }

                    using var planDoc = JsonDocument.Parse(text);
                    var root = planDoc.RootElement;
                    bool necesita = root.TryGetProperty("necesita_sql", out var necEl) && necEl.ValueKind == JsonValueKind.True;
                    if (!necesita) return new List<SqlPlanConsulta>();

                    var list = new List<SqlPlanConsulta>();
                    if (root.TryGetProperty("consultas", out var arr) && arr.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var el in arr.EnumerateArray())
                        {
                            string tit = el.TryGetProperty("titulo", out var tEl) ? (tEl.GetString() ?? "Consulta SQL") : "Consulta SQL";
                            string sql = el.TryGetProperty("sql", out var sEl) ? (sEl.GetString() ?? "") : "";
                            if (!string.IsNullOrWhiteSpace(sql))
                                list.Add(new SqlPlanConsulta(tit, sql));
                        }
                    }
                    return list;
                }
                catch { }
            }
            return new List<SqlPlanConsulta>();
        }

        private static async Task<string> EjecutarConsultaSoloLecturaAsync(SqlConnection connection, string sqlValidado)
        {
            var filas = new List<IDictionary<string, object>>();
            try
            {
                await connection.ExecuteAsync("SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SET ROWCOUNT 60;", commandTimeout: 5);
                var rawRows = await connection.QueryAsync(sqlValidado, commandTimeout: 8);
                foreach (var row in rawRows)
                {
                    if (row is IDictionary<string, object> dict)
                        filas.Add(dict);
                }
            }
            finally
            {
                try { await connection.ExecuteAsync("SET ROWCOUNT 0;", commandTimeout: 5); } catch { }
            }

            if (filas.Count == 0)
                return "(Sin registros en la base de datos para esta consulta)";

            var cols = filas[0].Keys.Take(12).ToList();
            var sb = new StringBuilder();
            sb.AppendLine("| " + string.Join(" | ", cols) + " |");
            sb.AppendLine("| " + string.Join(" | ", cols.Select(_ => "---")) + " |");

            foreach (var row in filas.Take(50))
            {
                var vals = cols.Select(c =>
                {
                    row.TryGetValue(c, out var v);
                    if (v == null || v == DBNull.Value) return "-";
                    if (v is DateTime dt) return dt.TimeOfDay == TimeSpan.Zero ? dt.ToString("dd/MM/yyyy") : dt.ToString("dd/MM/yyyy HH:mm");
                    if (v is decimal dec) return dec.ToString("N2", CultureInfo.InvariantCulture);
                    if (v is double dbl) return dbl.ToString("N2", CultureInfo.InvariantCulture);
                    var s = Convert.ToString(v, CultureInfo.InvariantCulture) ?? "-";
                    s = s.Replace("|", "/").Replace("\r", " ").Replace("\n", " ").Trim();
                    return s.Length > 90 ? s.Substring(0, 90) + "…" : s;
                });
                sb.AppendLine("| " + string.Join(" | ", vals) + " |");
            }

            if (filas.Count > 50)
                sb.AppendLine($"*(Mostrando 50 de {filas.Count} filas devueltas)*");

            return sb.ToString();
        }
    }
}
