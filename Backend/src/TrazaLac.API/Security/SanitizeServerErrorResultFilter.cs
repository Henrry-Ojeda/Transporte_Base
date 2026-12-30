using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace TrazaLac.API.Security
{
    /// <summary>
    /// Filtro global de seguridad (Pilar 6 / R4):
    /// Intercepta cualquier respuesta HTTP 5xx generada por controladores en entornos
    /// distintos de Development para evitar filtrar ex.Message, nombres de tablas SQL
    /// o stack traces al cliente, registrando el detalle solo en el log del servidor.
    /// Preserva intactos los errores de validación y negocio (400/401/403/404/409/422/429).
    /// </summary>
    public sealed class SanitizeServerErrorResultFilter : IResultFilter
    {
        public const string GenericServerErrorMessage =
            "Ocurrió un error interno en el servidor. Intenta nuevamente o contacta soporte.";

        private readonly IHostEnvironment _env;
        private readonly ILogger<SanitizeServerErrorResultFilter> _logger;

        public SanitizeServerErrorResultFilter(
            IHostEnvironment env,
            ILogger<SanitizeServerErrorResultFilter> logger)
        {
            _env = env;
            _logger = logger;
        }

        public void OnResultExecuting(ResultExecutingContext context)
        {
            if (context.Result is not ObjectResult objectResult)
            {
                return;
            }

            if (objectResult.StatusCode is not >= 500)
            {
                return;
            }

            var path = context.HttpContext?.Request?.Path.Value ?? "(sin ruta)";
            var method = context.HttpContext?.Request?.Method ?? "UNKNOWN";
            string rawSummary;
            try
            {
                rawSummary = objectResult.Value is null
                    ? "(null)"
                    : JsonSerializer.Serialize(objectResult.Value);
                if (rawSummary.Length > 600)
                {
                    rawSummary = rawSummary[..600] + "...";
                }
            }
            catch
            {
                rawSummary = objectResult.Value?.ToString() ?? "(unserializable)";
            }

            _logger.LogError(
                "HTTP {StatusCode} en {Method} {Path}. Detalle interno registrado solo en servidor: {Detail}",
                objectResult.StatusCode,
                method,
                path,
                rawSummary);

            if (!_env.IsDevelopment())
            {
                objectResult.Value = new
                {
                    message = GenericServerErrorMessage,
                    error = GenericServerErrorMessage
                };
            }
        }

        public void OnResultExecuted(ResultExecutedContext context)
        {
        }
    }
}
