using System;
using System.Collections.Generic;

namespace TrazaLac.Core.DTOs
{
    // =========================================================================
    // 1. Conexión WhatsApp (Evolution API aislada por Tenant)
    // =========================================================================
    public class WhatsAppInstanciaDto
    {
        public int Id { get; set; }
        public string InstanceName { get; set; } = string.Empty;
        public string? NumeroTelefono { get; set; }
        public string EstadoConexion { get; set; } = "DESCONECTADO";
        public bool Activo { get; set; } = true;
        public DateTime? UltimaConexion { get; set; }
        public bool EvolutionConfigurado { get; set; }
        public string? MensajeEstado { get; set; }
    }

    public class ConectarWhatsAppRequestDto
    {
        public string NumeroTelefono { get; set; } = string.Empty;
    }

    public class WhatsAppQrResponseDto
    {
        public string InstanceName { get; set; } = string.Empty;
        public string? NumeroTelefono { get; set; }
        public string EstadoConexion { get; set; } = "DESCONECTADO";
        public string? QrBase64 { get; set; }
        public string? PairingCode { get; set; }
        public string? Mensaje { get; set; }
    }

    public class WhatsAppGrupoDisponibleDto
    {
        public string Jid { get; set; } = string.Empty;
        public string Nombre { get; set; } = string.Empty;
        public int ParticipantesCount { get; set; }
        public bool YaVinculado { get; set; }
        public int? GrupoGastoVinculadoId { get; set; }
    }

    // =========================================================================
    // 2. Grupos de Gastos y Categorías (100% dinámicos por Tenant)
    // =========================================================================
    public class GrupoGastoDto
    {
        public int Id { get; set; }
        public string Nombre { get; set; } = string.Empty;
        public string? WhatsAppGroupJid { get; set; }
        public string? WhatsAppGroupNombre { get; set; }
        public decimal LimiteDiarioUSD { get; set; }
        public decimal? LimiteSemanalUSD { get; set; }
        public int AlertaPorcentaje { get; set; } = 80;
        public string AccionExceso { get; set; } = "ALERTA_ADMIN";
        public bool ExigirFoto { get; set; }
        public bool ResponderEnGrupo { get; set; } = true;
        public bool IncluirEnPyL { get; set; }
        public bool Activo { get; set; } = true;
        public DateTime CreatedAt { get; set; }
        public DateTime? ModifiedAt { get; set; }

        // Métricas en vivo
        public decimal GastoHoyUSD { get; set; }
        public decimal PorcentajeHoy { get; set; }
        public decimal GastoSemanaUSD { get; set; }
        public int CantidadGastosHoy { get; set; }
        public bool? MiembroEnWhatsApp { get; set; }
    }

    public class GuardarGrupoGastoDto
    {
        public string Nombre { get; set; } = string.Empty;
        public string? WhatsAppGroupJid { get; set; }
        public string? WhatsAppGroupNombre { get; set; }
        public decimal LimiteDiarioUSD { get; set; }
        public decimal? LimiteSemanalUSD { get; set; }
        public int AlertaPorcentaje { get; set; } = 80;
        public string AccionExceso { get; set; } = "ALERTA_ADMIN";
        public bool ExigirFoto { get; set; } = false;
        public bool ResponderEnGrupo { get; set; } = true;
        public bool IncluirEnPyL { get; set; } = false;
        public bool Activo { get; set; } = true;
    }

    public class CategoriaGastoDto
    {
        public int Id { get; set; }
        public string Nombre { get; set; } = string.Empty;
        public string Color { get; set; } = "#64748b";
        public bool Activo { get; set; } = true;
    }

    public class GuardarCategoriaGastoDto
    {
        public string Nombre { get; set; } = string.Empty;
        public string Color { get; set; } = "#64748b";
        public bool Activo { get; set; } = true;
    }

    // =========================================================================
    // 3. Libro de Gastos Operativos
    // =========================================================================
    public class GastoOperativoDto
    {
        public long Id { get; set; }
        public int GrupoGastoId { get; set; }
        public string GrupoNombre { get; set; } = string.Empty;
        public int? CategoriaId { get; set; }
        public string? CategoriaNombre { get; set; }
        public string? CategoriaColor { get; set; }
        public int? CicloId { get; set; }
        public DateTime Fecha { get; set; }
        public string Descripcion { get; set; } = string.Empty;
        public string? Proveedor { get; set; }
        public string? NumeroFactura { get; set; }
        public decimal MontoOriginal { get; set; }
        public string MonedaOriginal { get; set; } = "USD";
        public decimal TasaBcvAplicada { get; set; } = 1m;
        public decimal MontoUSD { get; set; }
        public decimal MontoBs { get; set; }
        public string? FotoComprobante { get; set; }
        public string? FotoHashSha256 { get; set; }
        public string? TextoHash { get; set; }
        public string? ReportadoPorNombre { get; set; }
        public string? ReportadoPorTelefono { get; set; }
        public int? UsuarioId { get; set; }
        public string Origen { get; set; } = "WEB";
        public string Estado { get; set; } = "APROBADO";
        public string? WhatsAppMessageId { get; set; }
        public decimal? ConfianzaIA { get; set; }
        public int? AprobadoPor { get; set; }
        public DateTime? FechaAprobacion { get; set; }
        public string? ObservacionAdmin { get; set; }
        public string? ItemsJson { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    public class CrearGastoManualDto
    {
        public int GrupoGastoId { get; set; }
        public int? CategoriaId { get; set; }
        public DateTime? Fecha { get; set; }
        public string Descripcion { get; set; } = string.Empty;
        public string? Proveedor { get; set; }
        public string? NumeroFactura { get; set; }
        public decimal MontoOriginal { get; set; }
        public string MonedaOriginal { get; set; } = "USD"; // USD | BS
        public decimal? MontoUsdUsuario { get; set; }
        public string? FotoComprobante { get; set; }
        public string? ObservacionAdmin { get; set; }
    }

    public class EditarGastoDto
    {
        public int GrupoGastoId { get; set; }
        public int? CategoriaId { get; set; }
        public DateTime? Fecha { get; set; }
        public string Descripcion { get; set; } = string.Empty;
        public string? Proveedor { get; set; }
        public string? NumeroFactura { get; set; }
        public decimal MontoOriginal { get; set; }
        public string MonedaOriginal { get; set; } = "USD";
        public decimal? MontoUsdUsuario { get; set; }
        public string? Estado { get; set; }
        public string? ObservacionAdmin { get; set; }
    }

    public class CambiarEstadoGastoDto
    {
        public string Estado { get; set; } = "APROBADO"; // APROBADO | RECHAZADO | PENDIENTE_REVISION
        public string? ObservacionAdmin { get; set; }
    }

    // =========================================================================
    // 4. Análisis y Reportes de Gastos
    // =========================================================================
    public class ResumenGastosDto
    {
        public decimal TotalPeriodoUSD { get; set; }
        public decimal TotalPeriodoBs { get; set; }
        public decimal TotalHoyUSD { get; set; }
        public int CantidadGastos { get; set; }
        public int CantidadPendientes { get; set; }
        public int CantidadExcedidos { get; set; }
        public int CantidadDuplicados { get; set; }
        public List<ResumenGastoGrupoItemDto> PorGrupo { get; set; } = new();
        public List<ResumenGastoCategoriaItemDto> PorCategoria { get; set; } = new();
        public List<ResumenGastoPersonaItemDto> PorPersona { get; set; } = new();
        public List<ResumenGastoDiaItemDto> SerieDiaria { get; set; } = new();
    }

    public class ResumenGastoGrupoItemDto
    {
        public int GrupoGastoId { get; set; }
        public string GrupoNombre { get; set; } = string.Empty;
        public decimal LimiteDiarioUSD { get; set; }
        public decimal? LimiteSemanalUSD { get; set; }
        public decimal TotalUSD { get; set; }
        public decimal TotalBs { get; set; }
        public decimal GastoHoyUSD { get; set; }
        public int Cantidad { get; set; }
    }

    public class ResumenGastoCategoriaItemDto
    {
        public int? CategoriaId { get; set; }
        public string CategoriaNombre { get; set; } = "Sin categoría";
        public string Color { get; set; } = "#64748b";
        public decimal TotalUSD { get; set; }
        public int Cantidad { get; set; }
    }

    public class ResumenGastoPersonaItemDto
    {
        public string Nombre { get; set; } = string.Empty;
        public string? Telefono { get; set; }
        public decimal TotalUSD { get; set; }
        public int Cantidad { get; set; }
    }

    public class ResumenGastoDiaItemDto
    {
        public string Fecha { get; set; } = string.Empty;
        public decimal TotalUSD { get; set; }
        public int Cantidad { get; set; }
    }

    // =========================================================================
    // 5. Gemini IA Extracción de Gasto (Texto / Foto / Texto + Foto)
    // =========================================================================
    public class GastoItemDetalleDto
    {
        public decimal Cantidad { get; set; } = 1m;
        public string Descripcion { get; set; } = string.Empty;
        public decimal? PrecioUnitario { get; set; }
        public decimal Subtotal { get; set; }
        public string? Moneda { get; set; }
    }

    public class ResultadoAnalisisGastoIaDto
    {
        public bool EsGasto { get; set; }
        public decimal MontoOriginal { get; set; }
        public string MonedaOriginal { get; set; } = "USD"; // USD | BS
        public decimal? MontoUsdUsuario { get; set; }
        public string Descripcion { get; set; } = string.Empty;
        public string? Proveedor { get; set; }
        public string? NumeroFactura { get; set; }
        public string? CategoriaSugerida { get; set; }
        public decimal Confianza { get; set; }
        public string? RazonNoGasto { get; set; }
        public List<GastoItemDetalleDto> Items { get; set; } = new();
        public string? RawJson { get; set; }
    }
}
