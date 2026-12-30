using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using TrazaLac.API.Security;
using Xunit;

namespace TrazaLac.Tests
{
    public class SanitizeServerErrorFilterTests
    {
        private sealed class FakeHostEnvironment : IHostEnvironment
        {
            public string EnvironmentName { get; set; } = Environments.Production;
            public string ApplicationName { get; set; } = "TrazaLac.API";
            public string ContentRootPath { get; set; } = ".";
            public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
        }

        private static ResultExecutingContext BuildContext(IActionResult result, string path = "/api/test")
        {
            var httpContext = new DefaultHttpContext();
            httpContext.Request.Method = "GET";
            httpContext.Request.Path = path;
            var actionContext = new ActionContext(httpContext, new RouteData(), new ActionDescriptor());
            return new ResultExecutingContext(actionContext, new List<IFilterMetadata>(), result, controller: new object());
        }

        [Fact]
        public void EnProduccion_Http500_OcultaDetallesSqlYStackTrace()
        {
            var filter = new SanitizeServerErrorResultFilter(
                new FakeHostEnvironment { EnvironmentName = Environments.Production },
                NullLogger<SanitizeServerErrorResultFilter>.Instance);

            var raw500 = new ObjectResult(new
            {
                message = "SqlException: Invalid column name 'TB_SECRETA' at TrazaLac.Infrastructure.Sql",
                stack = "at TrazaLac.API.Controllers.RutasLogisticaController.cs:line 141"
            })
            { StatusCode = 500 };

            var ctx = BuildContext(raw500, "/api/rutas-logistica/planificacion-choferes");
            filter.OnResultExecuting(ctx);

            var serialized = JsonSerializer.Serialize(((ObjectResult)ctx.Result).Value);
            Assert.DoesNotContain("SqlException", serialized);
            Assert.DoesNotContain("TB_SECRETA", serialized);
            Assert.DoesNotContain("line 141", serialized);
            using var doc = JsonDocument.Parse(serialized);
            Assert.Equal(
                SanitizeServerErrorResultFilter.GenericServerErrorMessage,
                doc.RootElement.GetProperty("message").GetString());
            Assert.Equal(
                SanitizeServerErrorResultFilter.GenericServerErrorMessage,
                doc.RootElement.GetProperty("error").GetString());
        }

        [Fact]
        public void EnProduccion_Http400Y403_PreservaMensajesDeValidacionDeNegocio()
        {
            var filter = new SanitizeServerErrorResultFilter(
                new FakeHostEnvironment { EnvironmentName = Environments.Production },
                NullLogger<SanitizeServerErrorResultFilter>.Instance);

            var badRequest = new ObjectResult(new { message = "La tasa BCV debe ser mayor a 0." })
            { StatusCode = 400 };
            var ctx400 = BuildContext(badRequest, "/api/bcv/registrar");
            filter.OnResultExecuting(ctx400);

            var serialized = JsonSerializer.Serialize(((ObjectResult)ctx400.Result).Value);
            Assert.Contains("La tasa BCV debe ser mayor a 0.", serialized);
        }

        [Fact]
        public void EnDesarrollo_Http500_MantieneDetalleParaDiagnosticoLocal()
        {
            var filter = new SanitizeServerErrorResultFilter(
                new FakeHostEnvironment { EnvironmentName = Environments.Development },
                NullLogger<SanitizeServerErrorResultFilter>.Instance);

            var raw500 = new ObjectResult(new { message = "Detalle local dev" }) { StatusCode = 500 };
            var ctx = BuildContext(raw500, "/api/debug");
            filter.OnResultExecuting(ctx);

            var serialized = JsonSerializer.Serialize(((ObjectResult)ctx.Result).Value);
            Assert.Contains("Detalle local dev", serialized);
        }

        [Fact]
        public void NingunControlador_ExponeStackTraceEnRespuestasHttp()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "src", "TrazaLac.API", "Controllers")))
            {
                dir = dir.Parent;
            }
            Assert.NotNull(dir);

            var controllersDir = Path.Combine(dir!.FullName, "src", "TrazaLac.API", "Controllers");
            var files = Directory.GetFiles(controllersDir, "*.cs", SearchOption.AllDirectories);
            Assert.NotEmpty(files);

            foreach (var file in files)
            {
                var content = File.ReadAllText(file);
                Assert.DoesNotContain("ex.StackTrace", content);
                Assert.DoesNotContain(".StackTrace", content);
            }
        }
    }
}
