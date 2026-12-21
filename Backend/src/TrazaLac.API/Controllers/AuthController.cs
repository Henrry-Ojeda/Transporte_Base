using System;
using System.Collections.Generic;
using System.IdentityModel.Tokens.Jwt;
using System.Linq;
using System.Security.Claims;
using System.Text;
using System.Threading.Tasks;
using Dapper;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using TrazaLac.API.Security;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Security;
using TrazaLac.Infrastructure.Repositories;

namespace TrazaLac.API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    public class AuthController : ControllerBase
    {
        private readonly IAuthRepository _authRepository;
        private readonly IUsuariosRepository _usuariosRepository;
        private readonly ICatalogosRepository _catalogosRepository;
        private readonly IConfiguration _config;
        private readonly TrazaLac.Core.Interfaces.ITenantService _tenantService;

        public AuthController(
            IAuthRepository authRepository, 
            IUsuariosRepository usuariosRepository,
            ICatalogosRepository catalogosRepository,
            IConfiguration config,
            TrazaLac.Core.Interfaces.ITenantService tenantService)
        {
            _authRepository = authRepository;
            _usuariosRepository = usuariosRepository;
            _catalogosRepository = catalogosRepository;
            _config = config;
            _tenantService = tenantService;
        }

        [HttpGet("tenant")]
        [AllowAnonymous]
        public async Task<IActionResult> GetTenantInfo()
        {
            var config = await _catalogosRepository.ObtenerEmpresaConfigAsync();
            return Ok(new
            {
                codigo = _tenantService.GetTenantCode(),
                nombre = _tenantService.GetTenantName(),
                logoUrl = config?.LogoUrl,
                modulos = _tenantService.GetModulosActivos()
            });
        }

        [HttpPost("login")]
        [AllowAnonymous]
        [EnableRateLimiting("auth-strict")]
        public async Task<IActionResult> Login([FromBody] LoginDto dto)
        {
            var user = await _authRepository.ObtenerPorUsernameAsync(dto.Username);
            if (user == null)
            {
                // Verificar si el usuario existe pero está inactivo (despedido/desactivado)
                using var checkDb = new SqlConnection(_tenantService.GetConnectionString());
                var existeInactivo = await checkDb.QueryFirstOrDefaultAsync<bool?>(
                    "SELECT CASE WHEN EXISTS (SELECT 1 FROM TB_USUARIOS WHERE LOWER(Username) = LOWER(@u) AND Activo = 0) THEN 1 ELSE 0 END",
                    new { u = (dto.Username ?? "").Trim() });
                if (existeInactivo == true)
                {
                    return StatusCode(403, new { message = "No tienes permisos para ingresar. Tu usuario está inactivo.", usuarioInactivo = true });
                }
                return Unauthorized(new { message = "Usuario o contraseña inválidos." });
            }

            bool passwordValida = false;
            try
            {
                if (!string.IsNullOrEmpty(user.PasswordHash) &&
                    !string.IsNullOrEmpty(dto.Password) &&
                    (user.PasswordHash.StartsWith("$2a$") || user.PasswordHash.StartsWith("$2b$") || user.PasswordHash.StartsWith("$2y$")))
                {
                    passwordValida = BCrypt.Net.BCrypt.Verify(dto.Password, user.PasswordHash);
                }
            }
            catch
            {
                passwordValida = false;
            }

            if (!passwordValida)
            {
                return Unauthorized(new { message = "Usuario o contraseña inválidos." });
            }

            // Verificación opt-in de Doble Factor (Google Authenticator TOTP) si el usuario lo activó
            try
            {
                using var tfaDb = new SqlConnection(_tenantService.GetConnectionString());
                var tfa = await tfaDb.QueryFirstOrDefaultAsync<(bool TwoFactorEnabled, string? TwoFactorSecret)?>(
                    "SELECT ISNULL(TwoFactorEnabled, 0) AS TwoFactorEnabled, TwoFactorSecret FROM TB_USUARIOS WHERE Id = @id",
                    new { id = user.Id });
                if (tfa.HasValue && tfa.Value.TwoFactorEnabled && !string.IsNullOrWhiteSpace(tfa.Value.TwoFactorSecret))
                {
                    if (string.IsNullOrWhiteSpace(dto.TotpCode))
                    {
                        return Ok(new
                        {
                            requires2FA = true,
                            message = "Ingresa el código de 6 dígitos de Google Authenticator para continuar."
                        });
                    }
                    if (!TotpHelper.VerifyCode(tfa.Value.TwoFactorSecret, dto.TotpCode))
                    {
                        return Unauthorized(new { message = "Código de Google Authenticator inválido o expirado.", requires2FA = true });
                    }
                }
            }
            catch
            {
                // Tolerante si una BD antigua aún no ejecutó Migración 39
            }

            var permisos = (user.Rol == "ADMIN" || user.Rol == "SUPERADMIN")
                ? new[] { "DASHBOARD", "RUTAS_ALL", "MERMAS", "SEMANAS", "LIQUIDACION", "CATALOGOS", "BCV" }
                : (await _authRepository.ObtenerPermisosUsuarioAsync(user.Id));

            var tokenHandler = new JwtSecurityTokenHandler();
            var secretKey = _config["Jwt:SecretKey"] ?? _config["Jwt:Key"] ?? Environment.GetEnvironmentVariable("JWT_SECRET_KEY");
            if (string.IsNullOrWhiteSpace(secretKey) || secretKey.StartsWith("__INYECTAR", StringComparison.OrdinalIgnoreCase))
            {
                if (!Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT")?.Equals("Development", StringComparison.OrdinalIgnoreCase) == true)
                {
                    return StatusCode(500, new { message = "Jwt:SecretKey no está configurado en el servidor." });
                }
                secretKey = "DevLocalOnly_TransporteJwtSecretKey_Minimum32Chars!";
            }
            var key = Encoding.UTF8.GetBytes(secretKey);
            
            string tenantCode = _tenantService.GetTenantCode();
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
                new Claim(ClaimTypes.Name, user.Username),
                new Claim(ClaimTypes.Role, user.Rol),
                new Claim("empresa_codigo", tenantCode)
            };

            if (dto.EsMovil)
            {
                claims.Add(new Claim("dispositivo_movil", "true"));
            }

            foreach (var perm in permisos)
            {
                claims.Add(new Claim("permiso", perm));
            }

            var issuer = _config["Jwt:Issuer"] ?? "TrazaLacAPI";
            var audience = _config["Jwt:Audience"] ?? "TrazaLacApp";

            // Móvil (PWA/Expo): sesión permanente (365 días). Web: respaldo máximo de 12 horas en servidor
            // (el cierre fino por inactividad lo aplica el cliente según Tiempo de Sesión).
            var expiresUtc = dto.EsMovil
                ? DateTime.UtcNow.AddDays(365)
                : DateTime.UtcNow.AddHours(12);

            var tokenDescriptor = new SecurityTokenDescriptor
            {
                Subject = new ClaimsIdentity(claims),
                Expires = expiresUtc,
                Issuer = issuer,
                Audience = audience,
                SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(key), SecurityAlgorithms.HmacSha256Signature)
            };

            var token = tokenHandler.CreateToken(tokenDescriptor);
            var tokenString = tokenHandler.WriteToken(token);

            bool isHijo = !string.IsNullOrEmpty(tenantCode) && !tenantCode.Equals("PRODUCTO_BASE", StringComparison.OrdinalIgnoreCase);
            bool isSuperAdminReal = user.Rol.Equals("SUPERADMIN", StringComparison.OrdinalIgnoreCase);
            string rolDisplay = isHijo && isSuperAdminReal ? "ADMIN" : user.Rol;

            return Ok(new LoginResponseDto
            {
                Id = user.Id,
                Username = user.Username,
                NombreCompleto = user.NombreCompleto,
                Rol = rolDisplay,
                EsSuperAdmin = isSuperAdminReal,
                PermisoCrearViaje = user.PermisoCrearViaje,
                Token = tokenString,
                Permisos = permisos,
                ModulosHabilitados = _tenantService.GetModulosActivos(),
                EmpresaCodigo = tenantCode,
                EmpresaNombre = _tenantService.GetTenantName()
            });
        }

        [HttpGet("me")]
        [Authorize]
        public async Task<IActionResult> GetProfile()
        {
            var username = User.Identity?.Name;
            if (string.IsNullOrEmpty(username)) return Unauthorized();

            var user = await _authRepository.ObtenerPorUsernameAsync(username);
            if (user == null)
            {
                return StatusCode(403, new { message = "No tienes permisos para acceder. Tu usuario está inactivo.", usuarioInactivo = true });
            }

            var permisos = await _authRepository.ObtenerPermisosUsuarioAsync(user.Id);

            string tenantCodeMe = _tenantService.GetTenantCode();
            bool isHijoMe = !string.IsNullOrEmpty(tenantCodeMe) && !tenantCodeMe.Equals("PRODUCTO_BASE", StringComparison.OrdinalIgnoreCase);
            bool isSuperAdminRealMe = user.Rol.Equals("SUPERADMIN", StringComparison.OrdinalIgnoreCase);
            string rolDisplayMe = isHijoMe && isSuperAdminRealMe ? "ADMIN" : user.Rol;

            return Ok(new
            {
                id = user.Id,
                username = user.Username,
                nombreCompleto = user.NombreCompleto,
                rol = rolDisplayMe,
                esSuperAdmin = isSuperAdminRealMe,
                permisoCrearViaje = user.PermisoCrearViaje,
                permisos,
                modulosHabilitados = _tenantService.GetModulosActivos(),
                empresaCodigo = tenantCodeMe,
                empresaNombre = _tenantService.GetTenantName()
            });
        }

        [HttpGet("perfil")]
        [Authorize]
        public async Task<IActionResult> ObtenerMiPerfil()
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (!int.TryParse(userIdStr, out int userId)) return Unauthorized();

            var perfil = await _usuariosRepository.ObtenerPerfilAsync(userId);
            if (perfil == null) return NotFound(new { message = "Perfil de usuario no encontrado." });

            string tenantCodePerfil = _tenantService.GetTenantCode();
            bool isHijoPerfil = !string.IsNullOrEmpty(tenantCodePerfil) && !tenantCodePerfil.Equals("PRODUCTO_BASE", StringComparison.OrdinalIgnoreCase);
            if (isHijoPerfil && string.Equals(perfil.Rol, "SUPERADMIN", StringComparison.OrdinalIgnoreCase))
            {
                perfil.Rol = "ADMIN";
            }
            return Ok(perfil);
        }

        [HttpPut("perfil")]
        [Authorize]
        public async Task<IActionResult> ActualizarMiPerfil([FromBody] ActualizarPerfilDto dto)
        {
            var userIdStr = User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (!int.TryParse(userIdStr, out int userId)) return Unauthorized();

            var (ok, msg) = await _usuariosRepository.ActualizarPerfilAsync(userId, dto);
            if (!ok) return BadRequest(new { message = msg });

            var perfilActualizado = await _usuariosRepository.ObtenerPerfilAsync(userId);
            if (perfilActualizado != null)
            {
                string tenantCodePerfil = _tenantService.GetTenantCode();
                bool isHijoPerfil = !string.IsNullOrEmpty(tenantCodePerfil) && !tenantCodePerfil.Equals("PRODUCTO_BASE", StringComparison.OrdinalIgnoreCase);
                if (isHijoPerfil && string.Equals(perfilActualizado.Rol, "SUPERADMIN", StringComparison.OrdinalIgnoreCase))
                {
                    perfilActualizado.Rol = "ADMIN";
                }
            }
            return Ok(new { success = true, message = msg, perfil = perfilActualizado });
        }

        // =========================================================================
        // VINCULACIÓN SEGURA DE DISPOSITIVOS MÓVILES (DEVICE PAIRING CODE)
        // =========================================================================

        [HttpPost("generar-vinculacion")]
        [Authorize(Roles = "ADMIN,SUPERADMIN")]
        public async Task<IActionResult> GenerarCodigoVinculacion([FromBody] GenerarCodigoVinculacionDto dto)
        {
            var user = await _usuariosRepository.ObtenerUsuarioPorIdAsync(dto.UsuarioId);
            if (user == null) return NotFound(new { message = "Usuario no encontrado." });

            string tenantCode = _tenantService.GetTenantCode();
            string tenantName = _tenantService.GetTenantName();

            // Generar código único criptográficamente seguro de 6 dígitos numéricos (ej. 849215)
            string codigo = System.Security.Cryptography.RandomNumberGenerator.GetInt32(100000, 1000000).ToString();

            // Guardar en DB_SAAS_MASTER desde configuración / variable de entorno (sin credenciales hardcodeadas)
            string masterConn = _config.GetConnectionString("SaasMaster")
                ?? Environment.GetEnvironmentVariable("SAAS_MASTER_CONNECTION")
                ?? throw new InvalidOperationException("ConnectionStrings:SaasMaster o SAAS_MASTER_CONNECTION no está configurada.");
            using var db = new Microsoft.Data.SqlClient.SqlConnection(masterConn);
            
            // Vigencia de 48 horas
            var expira = DateTime.UtcNow.AddHours(48);

            await db.ExecuteAsync(@"
                INSERT INTO TB_DISPOSITIVOS_VINCULACION 
                (CodigoVinculacion, EmpresaCodigo, UsuarioId, Username, NombreCompleto, Rol, CamionId, PlacaCamion, CapacidadLitros, Usado, FechaExpiracion, CreatedAt)
                VALUES 
                (@codigo, @tenantCode, @UsuarioId, @Username, @NombreCompleto, @Rol, @CamionId, @Placa, @CapacidadLitros, 0, @expira, GETDATE())",
                new
                {
                    codigo,
                    tenantCode,
                    UsuarioId = user.Id,
                    Username = user.Username,
                    NombreCompleto = user.NombreCompleto,
                    Rol = user.Rol,
                    CamionId = user.Camion?.Id,
                    Placa = user.Camion?.Placa,
                    CapacidadLitros = user.Camion?.CapacidadLitros ?? 0,
                    expira
                });

            return Ok(new CodigoVinculacionResponseDto
            {
                Codigo = codigo,
                FechaExpiracion = expira,
                NombreCompleto = user.NombreCompleto,
                Username = user.Username,
                Rol = user.Rol,
                EmpresaCodigo = tenantCode,
                EmpresaNombre = tenantName
            });
        }

        [HttpPost("vincular-dispositivo")]
        [AllowAnonymous]
        [EnableRateLimiting("auth-strict")]
        public async Task<IActionResult> VincularDispositivo([FromBody] VincularDispositivoDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto.Codigo))
                return BadRequest(new { message = "El código de vinculación es requerido." });

            string cleanCode = dto.Codigo.Trim().Replace("-", "").Replace(" ", "");

            string masterConn = _config.GetConnectionString("SaasMaster")
                ?? Environment.GetEnvironmentVariable("SAAS_MASTER_CONNECTION")
                ?? throw new InvalidOperationException("ConnectionStrings:SaasMaster o SAAS_MASTER_CONNECTION no está configurada.");
            using var db = new Microsoft.Data.SqlClient.SqlConnection(masterConn);

            var registro = await db.QueryFirstOrDefaultAsync<dynamic>(@"
                SELECT TOP 1 * FROM TB_DISPOSITIVOS_VINCULACION 
                WHERE CodigoVinculacion = @cleanCode AND Usado = 0 AND FechaExpiracion >= GETDATE()",
                new { cleanCode });

            if (registro == null)
            {
                return BadRequest(new { message = "Código de vinculación inválido, expirado o ya utilizado." });
            }

            int vincId = (int)registro.Id;
            string tenantCode = (string)registro.EmpresaCodigo;
            int usuarioId = (int)registro.UsuarioId;
            string username = (string)registro.Username;
            string nombreCompleto = (string)registro.NombreCompleto;
            string rol = (string)registro.Rol;
            int? camionId = (int?)registro.CamionId;
            string? placaCamion = (string?)registro.PlacaCamion;
            decimal capacidadTanqueLitros = Convert.ToDecimal(registro.CapacidadLitros ?? 0);

            // Obtener datos del tenant destino desde DB_SAAS_MASTER
            var empresa = await db.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT Id, NombreComercial, CadenaConexion FROM TB_EMPRESAS WHERE Codigo = @tenantCode",
                new { tenantCode });
            string empresaNombre = empresa?.NombreComercial ?? tenantCode;
            string? tenantConnStr = empresa?.CadenaConexion != null
                ? Multitenancy.TenantService.AdjustConnectionStringForEnvironment((string)empresa.CadenaConexion)
                : null;

            List<string> modulosTenant = new();
            if (empresa?.Id != null)
            {
                int empId = (int)empresa.Id;
                var mods = await db.QueryAsync<string>(
                    "SELECT ModuloCodigo FROM TB_EMPRESA_MODULOS WHERE EmpresaId = @empId AND Habilitado = 1",
                    new { empId });
                modulosTenant = mods.ToList();
            }

            bool permisoCrear = false;
            bool usuarioActivo = true;
            string? logoUrl = null;
            List<string> permisosDb = new();
            if (!string.IsNullOrWhiteSpace(tenantConnStr))
            {
                using var tenantDb = new Microsoft.Data.SqlClient.SqlConnection(tenantConnStr);
                var uEstado = await tenantDb.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT Activo, PermisoCrearViaje FROM TB_USUARIOS WHERE Id = @usuarioId",
                    new { usuarioId });
                usuarioActivo = uEstado != null && (bool)(uEstado.Activo ?? false);
                permisoCrear = uEstado != null && (bool)(uEstado.PermisoCrearViaje ?? false);
                logoUrl = await tenantDb.QueryFirstOrDefaultAsync<string?>(
                    "SELECT TOP 1 LogoUrl FROM TB_EMPRESA_CONFIG");

                // Leer permisos 100% dinámicos desde TB_ROL_PERMISOS / TB_PERMISOS sincronizados con módulos SaaS_Manager
                try
                {
                    var pRows = await tenantDb.QueryAsync<(string PermisoCodigo, string ModuloCodigo)>(@"
                        SELECT DISTINCT p.Codigo AS PermisoCodigo, m.Codigo AS ModuloCodigo
                        FROM TB_USUARIOS u
                        INNER JOIN TB_ROL_PERMISOS rp
                            ON (u.RolId = rp.RolId OR (u.RolId IS NULL AND rp.RolId = (SELECT TOP 1 Id FROM TB_ROLES WHERE Codigo = u.Rol)))
                        INNER JOIN TB_PERMISOS p ON rp.PermisoId = p.Id
                        INNER JOIN TB_MODULOS m ON p.ModuloId = m.Id
                        WHERE u.Id = @usuarioId AND rp.Concedido = 1 AND p.Activo = 1 AND m.Activo = 1",
                        new { usuarioId });
                    permisosDb = pRows
                        .Where(r => SaasModulePermissionMap.IsModuloRbacHabilitado(r.ModuloCodigo, modulosTenant))
                        .Select(r => r.PermisoCodigo)
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .ToList();
                }
                catch { /* fallback tolerante si el tenant aún no tiene TB_ROL_PERMISOS */ }
            }
            else
            {
                var usuarioDb = await _usuariosRepository.ObtenerUsuarioPorIdAsync(usuarioId);
                usuarioActivo = usuarioDb != null && usuarioDb.Activo;
                permisoCrear = usuarioDb?.PermisoCrearViaje ?? false;
                var empresaCfg = await _catalogosRepository.ObtenerEmpresaConfigAsync();
                logoUrl = empresaCfg?.LogoUrl;
                permisosDb = (await _authRepository.ObtenerPermisosUsuarioAsync(usuarioId)).ToList();
            }

            if (!usuarioActivo)
            {
                return StatusCode(403, new { message = "No tienes permisos para acceder. Tu usuario está inactivo.", usuarioInactivo = true });
            }

            var permisos = permisosDb.Count > 0
                ? permisosDb.ToArray()
                : (rol == "ADMIN" || rol == "SUPERADMIN"
                    ? new[] { "ADMIN_TOTAL", "DASHBOARD", "RUTAS_ALL", "MERMAS", "SEMANAS", "LIQUIDACION", "CATALOGOS", "BCV" }
                    : new[] { "RUTAS_CAPTURAR", "RUTAS_VER" });

            // Generar JWT firmado
            var tokenHandler = new JwtSecurityTokenHandler();
            var secretKey = _config["Jwt:SecretKey"] ?? _config["Jwt:Key"] ?? Environment.GetEnvironmentVariable("JWT_SECRET_KEY");
            if (string.IsNullOrWhiteSpace(secretKey) || secretKey.StartsWith("__INYECTAR", StringComparison.OrdinalIgnoreCase))
            {
                if (!Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT")?.Equals("Development", StringComparison.OrdinalIgnoreCase) == true)
                {
                    return StatusCode(500, new { message = "Jwt:SecretKey no está configurado en el servidor." });
                }
                secretKey = "DevLocalOnly_TransporteJwtSecretKey_Minimum32Chars!";
            }
            var key = Encoding.UTF8.GetBytes(secretKey);

            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, usuarioId.ToString()),
                new Claim(ClaimTypes.Name, username),
                new Claim(ClaimTypes.Role, rol),
                new Claim("empresa_codigo", tenantCode),
                new Claim("dispositivo_movil", "true")
            };

            foreach (var perm in permisos)
            {
                claims.Add(new Claim("permiso", perm));
            }

            var tokenDescriptor = new SecurityTokenDescriptor
            {
                Subject = new ClaimsIdentity(claims),
                Expires = DateTime.UtcNow.AddDays(365), // Sesión móvil permanente
                Issuer = _config["Jwt:Issuer"] ?? "TransporteAPI",
                Audience = _config["Jwt:Audience"] ?? "TransporteApp",
                SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(key), SecurityAlgorithms.HmacSha256Signature)
            };

            var token = tokenHandler.CreateToken(tokenDescriptor);
            var tokenString = tokenHandler.WriteToken(token);

            // Marcar código como usado solo cuando toda la consulta fue exitosa
            await db.ExecuteAsync(@"
                UPDATE TB_DISPOSITIVOS_VINCULACION 
                SET Usado = 1, DeviceId = @DeviceId, FechaVinculacion = GETDATE()
                WHERE Id = @vincId",
                new { vincId, DeviceId = dto.DeviceId ?? "App Móvil" });

            return Ok(new VincularDispositivoResponseDto
            {
                Token = tokenString,
                EmpresaCodigo = tenantCode,
                EmpresaNombre = empresaNombre,
                EmpresaLogo = logoUrl,
                Id = usuarioId,
                Username = username,
                NombreCompleto = nombreCompleto,
                Rol = rol,
                PermisoCrearViaje = permisoCrear,
                CamionId = camionId,
                PlacaCamion = placaCamion,
                CapacidadTanqueLitros = capacidadTanqueLitros,
                Permisos = permisos,
                ModulosHabilitados = modulosTenant.Any()
                    ? modulosTenant
                    : (_tenantService.GetModulosActivos().Any() ? _tenantService.GetModulosActivos() : new[] { "MOD_LOGISTICA_RUTAS", "MOD_APP_MOVIL" })
            });
        }

        // ==================== SEGURIDAD 2FA (GOOGLE AUTHENTICATOR OPT-IN) ====================

        [HttpGet("2fa/status")]
        [Authorize]
        public async Task<IActionResult> GetTwoFactorStatus()
        {
            var idClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (!int.TryParse(idClaim, out int userId)) return Unauthorized();

            using var db = new SqlConnection(_tenantService.GetConnectionString());
            var enabled = await db.ExecuteScalarAsync<bool?>(
                "SELECT ISNULL(TwoFactorEnabled, 0) FROM TB_USUARIOS WHERE Id = @userId",
                new { userId }) ?? false;

            return Ok(new { enabled });
        }

        [HttpPost("2fa/setup")]
        [Authorize]
        public async Task<IActionResult> SetupTwoFactor()
        {
            var idClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (!int.TryParse(idClaim, out int userId)) return Unauthorized();

            using var db = new SqlConnection(_tenantService.GetConnectionString());
            var u = await db.QueryFirstOrDefaultAsync<(string Username, bool TwoFactorEnabled)?>(
                "SELECT Username, ISNULL(TwoFactorEnabled, 0) AS TwoFactorEnabled FROM TB_USUARIOS WHERE Id = @userId",
                new { userId });
            if (!u.HasValue) return NotFound(new { message = "Usuario no encontrado." });
            if (u.Value.TwoFactorEnabled)
            {
                return BadRequest(new { message = "La verificación en 2 pasos ya está activa en esta cuenta." });
            }

            var secret = TotpHelper.GenerateBase32Secret();
            await db.ExecuteAsync(
                "UPDATE TB_USUARIOS SET TwoFactorSecret = @secret, TwoFactorEnabled = 0 WHERE Id = @userId",
                new { secret, userId });

            var issuer = $"TrazaLac ({_tenantService.GetTenantName()})";
            var otpauthUrl = TotpHelper.BuildOtpAuthUri(issuer, u.Value.Username, secret);

            return Ok(new { secret, otpauthUrl });
        }

        [HttpPost("2fa/enable")]
        [Authorize]
        [EnableRateLimiting("auth-strict")]
        public async Task<IActionResult> EnableTwoFactor([FromBody] TwoFactorVerifyDto dto)
        {
            var idClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (!int.TryParse(idClaim, out int userId)) return Unauthorized();

            using var db = new SqlConnection(_tenantService.GetConnectionString());
            var secret = await db.ExecuteScalarAsync<string?>(
                "SELECT TwoFactorSecret FROM TB_USUARIOS WHERE Id = @userId",
                new { userId });

            if (string.IsNullOrWhiteSpace(secret))
                return BadRequest(new { message = "Primero genera el código QR de configuración 2FA." });

            if (!TotpHelper.VerifyCode(secret, dto.Code))
                return BadRequest(new { message = "Código de 6 dígitos inválido o expirado. Verifica la hora de tu teléfono." });

            await db.ExecuteAsync(
                "UPDATE TB_USUARIOS SET TwoFactorEnabled = 1 WHERE Id = @userId",
                new { userId });

            return Ok(new { enabled = true, message = "Verificación en 2 pasos (Google Authenticator) activada correctamente." });
        }

        [HttpPost("2fa/disable")]
        [Authorize]
        [EnableRateLimiting("auth-strict")]
        public async Task<IActionResult> DisableTwoFactor([FromBody] TwoFactorDisableDto dto)
        {
            var idClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (!int.TryParse(idClaim, out int userId)) return Unauthorized();

            using var db = new SqlConnection(_tenantService.GetConnectionString());
            var u = await db.QueryFirstOrDefaultAsync<(string? PasswordHash, bool TwoFactorEnabled, string? TwoFactorSecret)?>(
                "SELECT PasswordHash, ISNULL(TwoFactorEnabled, 0) AS TwoFactorEnabled, TwoFactorSecret FROM TB_USUARIOS WHERE Id = @userId",
                new { userId });

            if (!u.HasValue || string.IsNullOrWhiteSpace(u.Value.PasswordHash))
                return Unauthorized(new { message = "Credenciales inválidas." });

            bool okPass = false;
            try
            {
                okPass = !string.IsNullOrWhiteSpace(dto.PasswordActual) && BCrypt.Net.BCrypt.Verify(dto.PasswordActual, u.Value.PasswordHash);
            }
            catch { okPass = false; }

            if (!okPass)
                return BadRequest(new { message = "La contraseña actual es incorrecta." });

            if (u.Value.TwoFactorEnabled && !TotpHelper.VerifyCode(u.Value.TwoFactorSecret, dto.Code))
                return BadRequest(new { message = "El código de Google Authenticator es inválido." });

            await db.ExecuteAsync(
                "UPDATE TB_USUARIOS SET TwoFactorEnabled = 0, TwoFactorSecret = NULL WHERE Id = @userId",
                new { userId });

            return Ok(new { enabled = false, message = "Verificación en 2 pasos desactivada." });
        }

        // ==================== REGISTRO DE ACCESOS / APERTURAS DE APP (WEB, PWA, EXPO) ====================

        public sealed class EventoAperturaAppDto
        {
            public string? Plataforma { get; set; } // EXPO_ANDROID | PWA_MOVIL | WEB
            public string? AppVersion { get; set; }
            public string? TipoEvento { get; set; } // LOGIN | APERTURA_APP | REANUDACION
            public string? Dispositivo { get; set; }
            public DateTime? FechaHoraDispositivo { get; set; }
        }

        public sealed class RegistrarAperturaAppRequest
        {
            public string? Plataforma { get; set; }
            public string? AppVersion { get; set; }
            public string? TipoEvento { get; set; }
            public string? Dispositivo { get; set; }
            public DateTime? FechaHoraDispositivo { get; set; }
            public List<EventoAperturaAppDto>? Lote { get; set; }
        }

        private static async Task EnsureTablaAccesosAppAsync(SqlConnection db)
        {
            const string sql = @"
                IF OBJECT_ID('dbo.TB_REGISTRO_ACCESOS_APP', 'U') IS NULL
                BEGIN
                    CREATE TABLE dbo.TB_REGISTRO_ACCESOS_APP (
                        Id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        UsuarioId INT NOT NULL,
                        Username NVARCHAR(120) NOT NULL,
                        NombreCompleto NVARCHAR(200) NULL,
                        Rol NVARCHAR(60) NULL,
                        Plataforma NVARCHAR(30) NOT NULL,
                        AppVersion NVARCHAR(40) NULL,
                        TipoEvento NVARCHAR(30) NOT NULL DEFAULT 'APERTURA_APP',
                        Dispositivo NVARCHAR(180) NULL,
                        FechaHoraDispositivo DATETIME2 NULL,
                        FechaHoraServidor DATETIME2 NOT NULL DEFAULT DATEADD(HOUR, -4, SYSUTCDATETIME())
                    );
                    CREATE INDEX IX_TB_REGISTRO_ACCESOS_APP_FECHA
                        ON dbo.TB_REGISTRO_ACCESOS_APP (FechaHoraServidor DESC)
                        INCLUDE (UsuarioId, Plataforma, AppVersion, TipoEvento);
                    CREATE INDEX IX_TB_REGISTRO_ACCESOS_APP_USUARIO
                        ON dbo.TB_REGISTRO_ACCESOS_APP (UsuarioId, FechaHoraServidor DESC)
                        INCLUDE (Plataforma, AppVersion, TipoEvento);
                END";
            await db.ExecuteAsync(sql);
        }

        [HttpPost("registrar-apertura")]
        [Authorize]
        public async Task<IActionResult> RegistrarAperturaApp([FromBody] RegistrarAperturaAppRequest req)
        {
            var idClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (!int.TryParse(idClaim, out int userId) || userId <= 0) return Unauthorized();

            var username = User.Identity?.Name ?? "";
            var rol = User.FindFirst(ClaimTypes.Role)?.Value ?? "";

            var eventos = new List<EventoAperturaAppDto>();
            if (req?.Lote != null && req.Lote.Count > 0)
            {
                eventos.AddRange(req.Lote.Take(50));
            }
            else if (req != null)
            {
                eventos.Add(new EventoAperturaAppDto
                {
                    Plataforma = req.Plataforma,
                    AppVersion = req.AppVersion,
                    TipoEvento = req.TipoEvento,
                    Dispositivo = req.Dispositivo,
                    FechaHoraDispositivo = req.FechaHoraDispositivo
                });
            }

            if (eventos.Count == 0) return Ok(new { registrados = 0 });

            using var db = new SqlConnection(_tenantService.GetConnectionString());
            await EnsureTablaAccesosAppAsync(db);

            var infoUser = await db.QueryFirstOrDefaultAsync<(string? Username, string? NombreCompleto, string? Rol)?>(
                "SELECT Username, NombreCompleto, Rol FROM TB_USUARIOS WHERE Id = @userId",
                new { userId });

            string unameFinal = !string.IsNullOrWhiteSpace(infoUser?.Username) ? infoUser.Value.Username! : username;
            string nombreFinal = !string.IsNullOrWhiteSpace(infoUser?.NombreCompleto) ? infoUser.Value.NombreCompleto! : unameFinal;
            string rolFinal = !string.IsNullOrWhiteSpace(infoUser?.Rol) ? infoUser.Value.Rol! : rol;

            int registrados = 0;
            var ahoraVet = DateTime.UtcNow.AddHours(-4);

            foreach (var ev in eventos)
            {
                string plat = (ev.Plataforma ?? "WEB").Trim().ToUpperInvariant();
                if (plat.Length > 30) plat = plat[..30];
                string tipo = (ev.TipoEvento ?? "APERTURA_APP").Trim().ToUpperInvariant();
                if (tipo != "LOGIN" && tipo != "APERTURA_APP" && tipo != "REANUDACION") tipo = "APERTURA_APP";
                string ver = (ev.AppVersion ?? "").Trim();
                if (ver.Length > 40) ver = ver[..40];
                string disp = (ev.Dispositivo ?? "").Trim();
                if (disp.Length > 180) disp = disp[..180];

                DateTime fechaEfectiva = ahoraVet;
                if (ev.FechaHoraDispositivo.HasValue)
                {
                    var d = ev.FechaHoraDispositivo.Value;
                    if (d.Kind == DateTimeKind.Utc) d = d.AddHours(-4);
                    // Aceptar fechas offline razonables (hasta 14 días atrás y no más de 1 hora al futuro)
                    if (d >= ahoraVet.AddDays(-14) && d <= ahoraVet.AddHours(1))
                    {
                        fechaEfectiva = d;
                    }
                }

                // Deduplicación anti-ruido: si ya existe un acceso del mismo usuario+plataforma en ventana de 15 min
                // (excepto LOGIN explícito), omitir para no inflar conteo por cambiar entre WhatsApp y TrazaLac.
                if (tipo != "LOGIN")
                {
                    var yaReciente = await db.ExecuteScalarAsync<int>(@"
                        SELECT COUNT(1)
                        FROM dbo.TB_REGISTRO_ACCESOS_APP
                        WHERE UsuarioId = @userId
                          AND Plataforma = @plat
                          AND ABS(DATEDIFF(MINUTE, FechaHoraServidor, @fechaEfectiva)) < 15",
                        new { userId, plat, fechaEfectiva });
                    if (yaReciente > 0) continue;
                }

                await db.ExecuteAsync(@"
                    INSERT INTO dbo.TB_REGISTRO_ACCESOS_APP
                        (UsuarioId, Username, NombreCompleto, Rol, Plataforma, AppVersion, TipoEvento, Dispositivo, FechaHoraDispositivo, FechaHoraServidor)
                    VALUES
                        (@userId, @unameFinal, @nombreFinal, @rolFinal, @plat, @ver, @tipo, @disp, @fechaDisp, @fechaEfectiva)",
                    new
                    {
                        userId,
                        unameFinal,
                        nombreFinal,
                        rolFinal,
                        plat,
                        ver,
                        tipo,
                        disp,
                        fechaDisp = ev.FechaHoraDispositivo,
                        fechaEfectiva
                    });
                registrados++;
            }

            return Ok(new { registrados });
        }

        [HttpGet("accesos-app")]
        [Authorize]
        [RequirePermission("USUARIOS_VER", "ADMINISTRACION_VER")]
        public async Task<IActionResult> ObtenerAccesosApp(
            [FromQuery] DateTime? fechaInicio = null,
            [FromQuery] DateTime? fechaFin = null,
            [FromQuery] int? usuarioId = null,
            [FromQuery] string? plataforma = null)
        {
            var ahoraVet = DateTime.UtcNow.AddHours(-4);
            var fIni = (fechaInicio ?? ahoraVet.Date.AddDays(-6)).Date;
            var fFinExcl = (fechaFin ?? ahoraVet.Date).Date.AddDays(1);
            var platFiltro = string.IsNullOrWhiteSpace(plataforma) || plataforma.Equals("TODAS", StringComparison.OrdinalIgnoreCase)
                ? null
                : plataforma.Trim().ToUpperInvariant();

            using var db = new SqlConnection(_tenantService.GetConnectionString());
            await EnsureTablaAccesosAppAsync(db);

            var detalle = (await db.QueryAsync<AccesoAppDetalleRow>(@"
                SELECT TOP 1000
                    a.Id,
                    a.UsuarioId,
                    a.Username,
                    ISNULL(u.NombreCompleto, a.NombreCompleto) AS NombreCompleto,
                    ISNULL(u.Rol, a.Rol) AS Rol,
                    a.Plataforma,
                    a.AppVersion,
                    a.TipoEvento,
                    a.Dispositivo,
                    a.FechaHoraServidor,
                    a.FechaHoraDispositivo
                FROM dbo.TB_REGISTRO_ACCESOS_APP a
                LEFT JOIN dbo.TB_USUARIOS u ON u.Id = a.UsuarioId
                WHERE a.FechaHoraServidor >= @fIni
                  AND a.FechaHoraServidor < @fFinExcl
                  AND (@usuarioId IS NULL OR a.UsuarioId = @usuarioId)
                  AND (@platFiltro IS NULL OR a.Plataforma = @platFiltro)
                ORDER BY a.FechaHoraServidor DESC, a.Id DESC",
                new { fIni, fFinExcl, usuarioId, platFiltro })).ToList();

            var resumen = (await db.QueryAsync<AccesoAppResumenRow>(@"
                WITH Base AS (
                    SELECT
                        a.UsuarioId,
                        a.Username,
                        ISNULL(u.NombreCompleto, a.NombreCompleto) AS NombreCompleto,
                        ISNULL(u.Rol, a.Rol) AS Rol,
                        a.Plataforma,
                        a.AppVersion,
                        a.FechaHoraServidor,
                        ROW_NUMBER() OVER (PARTITION BY a.UsuarioId ORDER BY a.FechaHoraServidor DESC, a.Id DESC) AS rn
                    FROM dbo.TB_REGISTRO_ACCESOS_APP a
                    LEFT JOIN dbo.TB_USUARIOS u ON u.Id = a.UsuarioId
                    WHERE a.FechaHoraServidor >= @fIni
                      AND a.FechaHoraServidor < @fFinExcl
                      AND (@usuarioId IS NULL OR a.UsuarioId = @usuarioId)
                      AND (@platFiltro IS NULL OR a.Plataforma = @platFiltro)
                )
                SELECT
                    b.UsuarioId,
                    MAX(b.Username) AS Username,
                    MAX(b.NombreCompleto) AS NombreCompleto,
                    MAX(b.Rol) AS Rol,
                    COUNT(*) AS TotalIngresos,
                    SUM(CASE WHEN b.Plataforma = 'EXPO_ANDROID' THEN 1 ELSE 0 END) AS IngresosExpo,
                    SUM(CASE WHEN b.Plataforma = 'PWA_MOVIL' THEN 1 ELSE 0 END) AS IngresosPwa,
                    SUM(CASE WHEN b.Plataforma = 'WEB' THEN 1 ELSE 0 END) AS IngresosWeb,
                    COUNT(DISTINCT CAST(b.FechaHoraServidor AS DATE)) AS DiasActivos,
                    MAX(b.FechaHoraServidor) AS UltimoIngreso,
                    MAX(CASE WHEN b.rn = 1 THEN b.Plataforma END) AS UltimaPlataforma,
                    MAX(CASE WHEN b.rn = 1 THEN b.AppVersion END) AS UltimaVersion
                FROM Base b
                GROUP BY b.UsuarioId
                ORDER BY TotalIngresos DESC, UltimoIngreso DESC",
                new { fIni, fFinExcl, usuarioId, platFiltro })).ToList();

            int totalIngresos = resumen.Sum(x => x.TotalIngresos);
            int totalExpo = resumen.Sum(x => x.IngresosExpo);
            int totalPwa = resumen.Sum(x => x.IngresosPwa);
            int totalWeb = resumen.Sum(x => x.IngresosWeb);

            return Ok(new
            {
                kpis = new
                {
                    totalIngresos,
                    usuariosActivos = resumen.Count,
                    totalExpo,
                    totalPwa,
                    totalWeb,
                },
                resumenPorUsuario = resumen,
                detalle
            });
        }

        private sealed class AccesoAppDetalleRow
        {
            public long Id { get; set; }
            public int UsuarioId { get; set; }
            public string Username { get; set; } = string.Empty;
            public string? NombreCompleto { get; set; }
            public string? Rol { get; set; }
            public string Plataforma { get; set; } = string.Empty;
            public string? AppVersion { get; set; }
            public string TipoEvento { get; set; } = string.Empty;
            public string? Dispositivo { get; set; }
            public DateTime FechaHoraServidor { get; set; }
            public DateTime? FechaHoraDispositivo { get; set; }
        }

        private sealed class AccesoAppResumenRow
        {
            public int UsuarioId { get; set; }
            public string Username { get; set; } = string.Empty;
            public string? NombreCompleto { get; set; }
            public string? Rol { get; set; }
            public int TotalIngresos { get; set; }
            public int IngresosExpo { get; set; }
            public int IngresosPwa { get; set; }
            public int IngresosWeb { get; set; }
            public int DiasActivos { get; set; }
            public DateTime UltimoIngreso { get; set; }
            public string? UltimaPlataforma { get; set; }
            public string? UltimaVersion { get; set; }
        }
    }
}