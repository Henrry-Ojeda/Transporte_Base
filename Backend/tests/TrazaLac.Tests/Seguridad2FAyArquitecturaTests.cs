using System;
using System.IO;
using TrazaLac.Core.Security;
using Xunit;

namespace TrazaLac.Tests
{
    public class Seguridad2FAyArquitecturaTests
    {
        [Fact]
        public void TotpHelper_GeneraYVerificaCodigoEnVentanaActual()
        {
            var secret = TotpHelper.GenerateBase32Secret();
            Assert.False(string.IsNullOrWhiteSpace(secret));
            Assert.True(secret.Length >= 32);

            var ahora = new DateTimeOffset(2026, 12, 18, 12, 0, 15, TimeSpan.Zero);
            var codigo = TotpHelper.ComputeCode(secret, ahora);

            Assert.Equal(6, codigo.Length);
            Assert.True(TotpHelper.VerifyCode(secret, codigo, ahora));
            // Tolerancia ±1 paso (30 s)
            Assert.True(TotpHelper.VerifyCode(secret, codigo, ahora.AddSeconds(25)));
            // Fuera de ventana (±2 pasos) debe rechazarse
            Assert.False(TotpHelper.VerifyCode(secret, codigo, ahora.AddSeconds(120)));
            // Código manipulado debe rechazarse
            var invalido = codigo == "000000" ? "111111" : "000000";
            Assert.False(TotpHelper.VerifyCode(secret, invalido, ahora));
        }

        [Fact]
        public void TotpHelper_CumpleVectorOficialRFC6238()
        {
            // Vector estándar RFC 6238 SHA1 para clave ASCII "12345678901234567890" (Base32: GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ)
            // en t = 59s -> 287082 (6 dígitos de 94287082)
            const string rfcSecret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
            var t59 = DateTimeOffset.FromUnixTimeSeconds(59);
            var code = TotpHelper.ComputeCode(rfcSecret, t59);
            Assert.Equal("287082", code);
            Assert.True(TotpHelper.VerifyCode(rfcSecret, "287082", t59, allowedDriftSteps: 0));
        }

        [Fact]
        public void TotpHelper_BuildOtpAuthUri_ConstruyeFormatoValido()
        {
            var uri = TotpHelper.BuildOtpAuthUri("TrazaLac (Vergel)", "admin", "JBSWY3DPEHPK3PXP");
            Assert.StartsWith("otpauth://totp/", uri);
            Assert.Contains("secret=JBSWY3DPEHPK3PXP", uri);
            Assert.Contains("digits=6", uri);
            Assert.Contains("period=30", uri);
        }

        [Fact]
        public void AuthController_NoPermiteComparacionContrasenaTextoPlano()
        {
            var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", ".."));
            var authPath = Path.Combine(root, "src", "TrazaLac.API", "Controllers", "AuthController.cs");
            Assert.True(File.Exists(authPath), $"No se encontró {authPath}");
            var content = File.ReadAllText(authPath);
            Assert.DoesNotContain("dto.Password == user.PasswordHash", content);
            Assert.Contains("BCrypt.Net.BCrypt.Verify", content);
        }

        [Fact]
        public void ActualizacionAppPushWorker_FiltraEstrictamenteProductoTransporte()
        {
            var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", ".."));
            var workerPath = Path.Combine(root, "src", "TrazaLac.API", "Services", "ActualizacionAppPushWorker.cs");
            Assert.True(File.Exists(workerPath), $"No se encontró {workerPath}");
            var content = File.ReadAllText(workerPath);
            Assert.Contains("PROD_TRANSPORTE", content);
        }
    }
}
