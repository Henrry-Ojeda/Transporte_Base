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
                "Crear y editar fincas, propietarios, tipo de servicio (Ruta/Transporte/Ambos), precios y historial de calidad.",
                "fa-tractor", new[] { "finca", "fincas", "productor", "productores", "crear finca" }, u => u.PuedeCatalogos),

            new VistaSistemaInfo("/companias", "Compañías Destino", "Catálogos",
                "Administrar compañías/plantas donde se entrega la leche y sus tarifas de compra.",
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
                "Ver qué compañías deben dinero, registrar abonos/pagos recibidos (USD/Bs con tasa BCV), registrar Deudas Viejas, cancelar viajes y exportar reporte de deudores (Excel/PNG/PDF).",
                "fa-coins", new[] { "abono", "abonos", "cobranza", "cobranzas", "deuda", "deudas", "deudor", "deudores", "deuda vieja", "cobrar" }, u => u.PuedeCobranzas),

            new VistaSistemaInfo("/reportes", "Centro de Reportes Oficiales", "Reportes y Sistema",
                "Reportes diarios, por receptoría, relación de fincas, relación de compañías, choferes y exportación Excel/PDF.",
                "fa-file-excel", new[] { "reporte", "reportes", "informe", "exportar", "relacion", "relación" }, u => u.PuedeReportes),

            new VistaSistemaInfo("/historial-bcv", "Historial Tasa BCV", "Reportes y Sistema",
                "Consultar historial de tasa oficial BCV, registrar tasas manuales y sincronizar automáticamente fechas faltantes desde el botón 'Sincronizar Faltantes BCV'.",
                "fa-dollar-sign", new[] { "bcv", "tasa", "dolar", "dólar", "bolivares", "bolívares", "cambio" }, u => u.PuedeBcv, "MOD_HISTORIAL_BCV"),

            new VistaSistemaInfo("/mi-cuenta", "Mi Cuenta y Datos Bancarios", "Reportes y Sistema",
                "Editar perfil personal, foto, fecha de nacimiento, contraseña y datos bancarios / Pago Móvil.",
                "fa-id-badge", new[] { "mi cuenta", "perfil", "contraseña", "clave", "pago movil", "datos bancarios" }, _ => true),

            new VistaSistemaInfo("/gestion-data", "Gestión de Data (Excel / CSV)", "Reportes y Sistema",
                "Importar y exportar masivamente catálogos de Fincas, Propietarios, Compañías Destino y Bancos mediante plantillas Excel.",
                "fa-file-import", new[] { "importar", "plantilla", "excel", "csv", "carga masiva", "gestion data" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/usuarios", "Usuarios y Accesos", "Reportes y Sistema",
                "Crear/editar usuarios, asignar roles, cambiar contraseñas y generar códigos de vinculación móvil.",
                "fa-users-gear", new[] { "usuario", "usuarios", "vincular", "codigo movil", "código móvil" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/permisos", "Seguridad, Roles y Permisos", "Reportes y Sistema",
                "Crear roles, módulos y acciones personalizadas, gestionar la matriz de permisos y visibilidad de métricas del Dashboard.",
                "fa-shield-halved", new[] { "permiso", "permisos", "rol", "roles", "acceso", "seguridad" }, u => u.PuedeSistema),

            new VistaSistemaInfo("/configuracion", "Configuración Global", "Reportes y Sistema",
                "Tolerancia de merma, día de cierre de semana, alertas de combustible/km, tipos de leche, licencia y reversión masiva de pagos.",
                "fa-sliders", new[] { "configuracion", "configuración", "parametro", "parámetro", "tolerancia", "licencia", "revertir pago" }, u => u.PuedeSistema),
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

        private static (DateTime? Desde, DateTime? Hasta, string Etiqueta) ExtraerRangoFechas(
            string mensajeOriginal,
            string mensajeNorm,
            DateTime cicloInicio,
            DateTime cicloFin)
        {
            var hoy = DateTime.Today;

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

            // 2. Expresiones relativas comunes en español
            if (ContieneAlguno(mensajeNorm, "de hoy", "hoy"))
                return (hoy, hoy, "Hoy");
            if (ContieneAlguno(mensajeNorm, "de ayer", "ayer"))
                return (hoy.AddDays(-1), hoy.AddDays(-1), "Ayer");
            if (ContieneAlguno(mensajeNorm, "esta semana", "semana actual", "ciclo actual", "semanal"))
                return (cicloInicio, cicloFin, "Semana Activa");
            if (ContieneAlguno(mensajeNorm, "semana pasada", "semana anterior"))
                return (cicloInicio.AddDays(-7), cicloInicio.AddDays(-1), "Semana Pasada");
            if (ContieneAlguno(mensajeNorm, "ultimos 7", "7 dias"))
                return (hoy.AddDays(-6), hoy, "Últimos 7 días");
            if (ContieneAlguno(mensajeNorm, "ultimos 15", "15 dias", "quincena"))
                return (hoy.AddDays(-14), hoy, "Últimos 15 días");
            if (ContieneAlguno(mensajeNorm, "este mes", "mes actual"))
                return (new DateTime(hoy.Year, hoy.Month, 1), hoy, "Este mes");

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
                "general", "balance", "resumen", "litros", "litro", "recoleccion", "merma", "mermas", "calidad", "lactoscan", "acida", "pago", "liquidacion", "adelanto");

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

                    fincaDetectada = ordenadas.FirstOrDefault(f =>
                    {
                        var nf = NormalizarTexto((string)f.Nombre);
                        return nf.Length >= 4 && mensajeNorm.Contains(nf, StringComparison.Ordinal);
                    }) ?? ordenadas.FirstOrDefault(f =>
                    {
                        var nf = NormalizarTexto((string)f.Nombre);
                        return nf.Length >= 4 && textoHiloUsuarios.Contains(nf, StringComparison.Ordinal);
                    });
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
                               ISNULL(AVG(CAST(Litros AS FLOAT)), 0) AS PromDiario,
                               COUNT(1) AS TotalRegistros,
                               MIN(Fecha) AS PrimeraFecha,
                               MAX(Fecha) AS UltimaFecha
                        FROM TB_RUTAS_RECOLECCION
                        WHERE FincaId = @fId", new { fId });

                    hallazgosDirectos.AppendLine($"=== REPORTE DE FINCA: {fNombre} (Propietario: {fProp} | Servicio: {servTxt}) ===");
                    hallazgosDirectos.AppendLine($"• Ciclo Activo ({cicloCodigo}): {(decimal)(resumenCicloF?.LtsCiclo ?? 0m):N0} L en {resumenCicloF?.EntregasCiclo ?? 0} recolección(es) (Ácida: {(decimal)(resumenCicloF?.AcidaCiclo ?? 0m):N0} L{(ModuloSaasActivo("MOD_LECHE_BUFALA") ? $" | Búfala: {(decimal)(resumenCicloF?.BufalaCiclo ?? 0m):N0} L" : "")})");
                    hallazgosDirectos.AppendLine($"• Acumulado Histórico: {(decimal)(resumenHistF?.LtsHist ?? 0m):N0} L en {resumenHistF?.TotalRegistros ?? 0} días | Promedio diario: {(double)(resumenHistF?.PromDiario ?? 0d):N0} L/día");

                    if (userCtx.PuedeFinanzas)
                    {
                        decimal precioVaca = (decimal)(fincaDetectada.PrecioLitroUSD ?? 0m);
                        decimal ltsCicloF = (decimal)(resumenCicloF?.LtsCiclo ?? 0m);
                        hallazgosDirectos.AppendLine($"• Tarifa configurada: ${precioVaca:N4}/L | Estimado ciclo activo: ${(ltsCicloF * precioVaca):N2} USD");
                        if (userCtx.PuedeAdelantos && PuedeTabla("TB_ADELANTOS_FINCAS"))
                        {
                            var deudaAdel = await connection.ExecuteScalarAsync<decimal?>(
                                "SELECT ISNULL(SUM(SaldoPendienteUSD), 0) FROM TB_ADELANTOS_FINCAS WHERE FincaId = @fId AND Estado = 'ACTIVO'",
                                new { fId }) ?? 0m;
                            if (deudaAdel > 0)
                                hallazgosDirectos.AppendLine($"• Adelantos activos pendientes: ${deudaAdel:N2} USD");
                        }
                    }

                    if (tieneRangoFechas)
                    {
                        var detalleRango = (await connection.QueryAsync<dynamic>(@"
                            SELECT CAST(r.Fecha AS DATE) AS Dia, SUM(r.Litros) AS Litros,
                                   SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END) AS Acida,
                                   MAX(ISNULL(r.TipoLeche, 'VACA')) AS TipoLeche,
                                   MAX(ISNULL(u.NombreCompleto, 'N/A')) AS Chofer
                            FROM TB_RUTAS_RECOLECCION r
                            LEFT JOIN TB_USUARIOS u ON r.UsuarioId = u.Id
                            WHERE r.FincaId = @fId AND CAST(r.Fecha AS DATE) BETWEEN @d1 AND @d2
                            GROUP BY CAST(r.Fecha AS DATE)
                            ORDER BY Dia ASC",
                            new { fId, d1 = rangoDesde!.Value.Date, d2 = rangoHasta!.Value.Date })).ToList();

                        decimal totalRangoF = detalleRango.Sum(x => (decimal)(x.Litros ?? 0m));
                        if (detalleRango.Count == 0)
                        {
                            hallazgosDirectos.AppendLine($"• Litros en rango ({rangoDesde.Value:dd/MM/yyyy} al {rangoHasta.Value:dd/MM/yyyy}): 0 L — NO EXISTEN registros de recolección en la base de datos para {fNombre} en esas fechas.");
                        }
                        else
                        {
                            hallazgosDirectos.AppendLine($"• Litros en rango ({rangoDesde.Value:dd/MM/yyyy} al {rangoHasta.Value:dd/MM/yyyy}): {totalRangoF:N0} L en {detalleRango.Count} día(s):");
                            foreach (var d in detalleRango.Take(31))
                            {
                                string diaStr = ((DateTime)d.Dia).ToString("dd/MM/yyyy");
                                hallazgosDirectos.AppendLine($"  - {diaStr}: {(decimal)(d.Litros ?? 0m):N0} L ({d.TipoLeche}{(Convert.ToDecimal(d.Acida ?? 0m) > 0 ? $" • Ácida: {d.Acida} L" : "")}) | Chofer: {d.Chofer}");
                            }
                        }
                    }

                    if (pideMermaSemanal || pideMermaGeneral)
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

                    if (userCtx.PuedeCalidad && ModuloSaasActivo("MOD_CALIDAD_LECHE") && PuedeTabla("TB_EXAMENES_LECHE", "MOD_CALIDAD_LECHE"))
                    {
                        var ultEx = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                            SELECT TOP 1 Fecha, Grasa, Proteina, Densidad, AguaAnadida, EstadoGeneral
                            FROM TB_EXAMENES_LECHE WHERE FincaId = @fId ORDER BY Fecha DESC, Id DESC", new { fId });
                        if (ultEx != null)
                        {
                            hallazgosDirectos.AppendLine($"• Último Examen Calidad ({((DateTime)ultEx.Fecha):dd/MM/yyyy}): Grasa {ultEx.Grasa}% | Prot {ultEx.Proteina}% | Dens {ultEx.Densidad} | Agua {ultEx.AguaAnadida}% | Estado: {ultEx.EstadoGeneral}");
                        }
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

            // 8. Mapa de Navegación y Guía de Gráficos (filtrado 100% por permisos del usuario)
            ctx.AppendLine("--- PANTALLAS HABILITADAS PARA ESTE USUARIO EN TRAZALAC ---");
            foreach (var v in MapaVistas.Where(v => v.Permitida(userCtx) && ModuloSaasActivo(v.ModuloSaas)))
            {
                ctx.AppendLine($"• [{v.Grupo}] {v.Nombre} (`{v.Ruta}`): {v.Descripcion}");
            }
            ctx.AppendLine();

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

            bool pidePasoAPaso = ContieneAlguno(mensajeNorm, "paso", "como ", "donde ", "agregar", "registrar", "crear", "hacer", "explica", "grafico", "graficos");

            if (pidePasoAPaso)
            {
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

            string systemPrompt = $@"Eres el Asistente Virtual Experto de **TrazaLac** (sistema de recolección, receptoría, calidad, flota y liquidación láctea).
Responde SIEMPRE en español claro, profesional, directo y conciso.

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
4. **Análisis y Auditoría:** Cita cifras exactas, tickets (#), fincas, choferes o compañías reales del contexto SQL. Si falta información para responder con certeza, dilo directamente.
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
    }
}
