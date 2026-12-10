using System;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace TrazaLac.Core.Interfaces
{
    public class TenantPlanLimits
    {
        public string PlanNombre { get; set; } = "ESTÁNDAR";
        public int? MaxCamiones { get; set; }
        public int? MaxUsuarios { get; set; }
        public DateTime FechaVencimiento { get; set; }
        public int DiasRestantes => Math.Max(0, (int)(FechaVencimiento.Date - DateTime.Today).TotalDays);
    }

    public interface ITenantService
    {
        string GetConnectionString();
        string GetTenantCode();
        string GetTenantName();
        List<string> GetModulosActivos();
        bool TieneModulo(string moduloCodigo);
        List<string>? GetAiTablasPermitidas();
        bool PuedeConsultarTablaAi(string tabla, string? moduloRequerido = null);
        TenantPlanLimits GetPlanLimits();
    }
}

