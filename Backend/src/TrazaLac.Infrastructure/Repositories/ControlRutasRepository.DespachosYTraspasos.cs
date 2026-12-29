using System.Data;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Dapper;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Entities;
using TrazaLac.Core.Services;

namespace TrazaLac.Infrastructure.Repositories
{
    public partial class ControlRutasRepository
    {
        public async Task<long> EnviarDesdeRutaACompaniaAsync(long controlRutaId, EnviarDesdeRutaACompaniaDto dto, int usuarioId)
        {
            using var connection = new SqlConnection(_connectionString);
            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) throw new Exception("Viaje de ruta no encontrado.");

            // Evitar despachos duplicados (idempotencia ante reintentos offline / seÃ±al inestable)
            string estadoActual = Convert.ToString(viaje.Estado ?? "").Trim().ToUpperInvariant();
            int procesoActual = viaje.ProcesoActualId != null ? Convert.ToInt32(viaje.ProcesoActualId) : 1;
            if (estadoActual == "RECEPCIONADO" || estadoActual == "FINALIZADO" || estadoActual == "CERRADO" || procesoActual >= 3)
            {
                throw new InvalidOperationException($"El ticket #{controlRutaId} ya fue recepcionado y despachado a compañía.");
            }

            await ValidarTicketTieneFincasYLitrosAsync(connection, controlRutaId);

            // Priorizar el conductor asignado explícitamente o el usuario operativo que recolectó la ruta
            int choferDespacho = (dto.ChoferId.HasValue && dto.ChoferId.Value > 0)
                ? dto.ChoferId.Value
                : ((viaje.UsuarioId != null && (int)viaje.UsuarioId > 0) ? (int)viaje.UsuarioId : usuarioId);

            if (choferDespacho <= 0)
            {
                throw new InvalidOperationException("Debe especificar un usuario/conductor activo válido para el traslado.");
            }

            // Validación 100% dinámica (Cero Hardcodeo de roles): permite cualquier usuario activo con permisos operativos en TB_ROL_PERMISOS, permiso explícito de viaje o camión asignado
            var esUsuarioOperativoValido = await connection.ExecuteScalarAsync<int>(@"
                SELECT COUNT(1)
                FROM TB_USUARIOS u
                WHERE u.Id = @choferId
                  AND u.Activo = 1
                  AND ISNULL(u.IsDeleted, 0) = 0
                  AND (
                      ISNULL(u.PermisoCrearViaje, 0) = 1
                      OR EXISTS (
                          SELECT 1
                          FROM TB_CAMIONES cam
                          WHERE cam.UsuarioId = u.Id
                            AND cam.Activo = 1
                            AND ISNULL(cam.IsDeleted, 0) = 0
                      )
                      OR EXISTS (
                          SELECT 1
                          FROM TB_ROLES r
                          INNER JOIN TB_ROL_PERMISOS rp ON rp.RolId = r.Id AND rp.Concedido = 1
                          INNER JOIN TB_PERMISOS p ON rp.PermisoId = p.Id AND p.Activo = 1
                          WHERE (r.Id = u.RolId OR (u.RolId IS NULL AND UPPER(r.Codigo) = UPPER(ISNULL(u.Rol, ''))))
                            AND UPPER(p.Codigo) IN (
                                'ADMINISTRACION_VER', 'ADMINISTRACION_CREAR', 'ADMINISTRACION_EDITAR',
                                'RUTAS_VER', 'RUTAS_CREAR', 'RUTAS_EDITAR',
                                'CONTROL_RUTAS_VER', 'CONTROL_RUTAS_CREAR', 'CONTROL_RUTAS_EDITAR',
                                'ENTREGAS_VER', 'ENTREGAS_CREAR', 'ENTREGAS_EDITAR'
                            )
                      )
                  )",
                new { choferId = choferDespacho });
            if (esUsuarioOperativoValido == 0)
            {
                throw new InvalidOperationException("El usuario asignado al traslado está inactivo o no tiene permisos operativos de rutas/entregas.");
            }
            var cicloId = (int?)viaje.CicloId;
            var fecha = (DateTime)viaje.Fecha;
            // Autolimpieza de duplicados exactos (Finca + Litros + TipoLeche) antes de despachar
            int dupLimpiados = await LimpiarDuplicadosExactosTicketAsync(connection, controlRutaId, usuarioId);
            int totalLitrosFinca = dupLimpiados > 0
                ? await connection.ExecuteScalarAsync<int>("SELECT ISNULL(TotalLitrosFinca, 0) FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId })
                : (int)(viaje.TotalLitrosFinca ?? 0);

            var insertSql = @"
                INSERT INTO TB_CONTROL_COMPANIAS 
                (Fecha, UsuarioId, CompaniaId, CicloId, LitrosDespachados, LitrosRecibidosCompania, DiferenciaLitros, PorcentajeMerma, Estado, TipoLeche, Observacion, ControlRutaId, TipoMovimiento, TipoServicioId, LitrosCampoAsignados, FechaSalida, CreatedAt, CreatedBy)
                VALUES 
                (@fecha, @choferDespacho, @companiaId, @cicloId, @litrosDespacho, NULL, 0, 0.00, 'EN VIA', @tipoLeche, @obs, @controlRutaId,
                 CASE WHEN EXISTS (SELECT 1 FROM TB_COMPANIAS c WHERE c.Id = @companiaId AND (ISNULL(c.EsPrincipal, 0) = 1 OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTOR%' OR UPPER(ISNULL(c.Nombre, '')) LIKE '%PLANTA PRINCIPAL%')) THEN 'ENTRADA_SILO' ELSE 'ENTREGA_DIRECTA' END,
                 ISNULL((SELECT TOP 1 TipoServicioId FROM TB_COMPANIAS WHERE Id = @companiaId), 1),
                 @litrosDespacho,
                 GETDATE(), GETDATE(), @usuarioId);
                SELECT CAST(SCOPE_IDENTITY() AS BIGINT);";

            long primerControlCompaniaId = 0;
            int primerCompaniaId = 0;

            if (dto.Destinos != null && dto.Destinos.Count > 0)
            {
                foreach (var d in dto.Destinos)
                {
                    int ltsItem = d.LitrosDespachados > 0 ? d.LitrosDespachados : d.Litros;
                    if (d.CompaniaId <= 0 || ltsItem <= 0) continue;
                    if (primerCompaniaId == 0) primerCompaniaId = d.CompaniaId;

                    var tipoLeche = string.IsNullOrWhiteSpace(d.TipoLeche) ? "VACA" : d.TipoLeche.Trim().ToUpper();
                    var obs = $"Despacho directo desde Ruta de Campo (Ticket #{controlRutaId}). {d.Observacion ?? dto.Observacion}".Trim();
                    var cid = await connection.ExecuteScalarAsync<long>(insertSql, new
                    {
                        fecha,
                        choferDespacho,
                        companiaId = d.CompaniaId,
                        cicloId,
                        litrosDespacho = ltsItem,
                        tipoLeche,
                        obs,
                        controlRutaId,
                        usuarioId
                    });
                    if (primerControlCompaniaId == 0) primerControlCompaniaId = cid;
                }
            }
            else
            {
                int companiaId = dto.CompaniaId ?? 0;
                if (companiaId <= 0) throw new Exception("Debe especificar al menos una compaÃ±Ã­a de destino.");
                int litrosDespacho = dto.LitrosDespachados.HasValue && dto.LitrosDespachados.Value > 0 ? dto.LitrosDespachados.Value : totalLitrosFinca;
                primerCompaniaId = companiaId;

                var tipoLeche = "VACA";
                var obs = $"Despacho directo desde Ruta de Campo (Ticket #{controlRutaId}). {dto.Observacion}".Trim();
                primerControlCompaniaId = await connection.ExecuteScalarAsync<long>(insertSql, new
                {
                    fecha,
                    choferDespacho,
                    companiaId,
                    cicloId,
                    litrosDespacho,
                    tipoLeche,
                    obs,
                    controlRutaId,
                    usuarioId
                });
            }

            // Separar despachos a ReceptorÃ­a (1. Entradas) vs CompaÃ±Ã­as/Queseras externas (2. Salidas)
            int totalDespachadoReceptoria = await connection.ExecuteScalarAsync<int>(@"
                SELECT ISNULL(SUM(cc.LitrosDespachados), 0)
                FROM TB_CONTROL_COMPANIAS cc
                INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                WHERE cc.ControlRutaId = @controlRutaId
                  AND (ISNULL(c.EsPrincipal, 0) = 1
                    OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTORIA%'
                    OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTORÃA%'
                    OR UPPER(ISNULL(c.Nombre, '')) LIKE '%PLANTA PRINCIPAL%')",
                new { controlRutaId });

            int totalDespachadoExterno = await connection.ExecuteScalarAsync<int>(@"
                SELECT ISNULL(SUM(cc.LitrosDespachados), 0)
                FROM TB_CONTROL_COMPANIAS cc
                INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                WHERE cc.ControlRutaId = @controlRutaId
                  AND ISNULL(c.EsPrincipal, 0) = 0
                  AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%RECEPTORIA%'
                  AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%RECEPTORÃA%'
                  AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%PLANTA PRINCIPAL%'",
                new { controlRutaId });

            int totalDespachado = totalDespachadoReceptoria + totalDespachadoExterno;
            if (totalDespachado <= 0) totalDespachado = totalLitrosFinca;
            int dif = totalLitrosFinca - totalDespachado;
            decimal merma = totalLitrosFinca > 0 ? Math.Round((Math.Abs(dif) * 100.0m) / totalLitrosFinca, 2) : 0;

            int? finalCompaniaDestinoId = primerCompaniaId > 0 
                ? primerCompaniaId 
                : ((dto.CompaniaId.HasValue && dto.CompaniaId.Value > 0) ? dto.CompaniaId.Value : (int?)null);

            if (finalCompaniaDestinoId.HasValue && finalCompaniaDestinoId.Value > 0)
            {
                var existeComp = await connection.ExecuteScalarAsync<int>(
                    "SELECT COUNT(1) FROM TB_COMPANIAS WHERE Id = @id", new { id = finalCompaniaDestinoId.Value });
                if (existeComp == 0) finalCompaniaDestinoId = null;
            }
            else
            {
                finalCompaniaDestinoId = null;
            }

            // Si hay leche destinada a ReceptorÃ­a Principal, queda EN_RECEPTORIA (Proceso 2: En Silos / Por Recibir) hasta ser verificada en Planta
            bool tieneEntradaReceptoria = totalDespachadoReceptoria > 0 || (totalLitrosFinca - totalDespachadoExterno) > 0;
            string estadoRuta = tieneEntradaReceptoria ? "EN_RECEPTORIA" : "FINALIZADO";
            int procesoRuta = tieneEntradaReceptoria ? 2 : 4;
            string tipoDestinoRuta = (totalDespachadoReceptoria > 0 && totalDespachadoExterno > 0)
                ? "RECEPTORIA_Y_COMPANIA"
                : (tieneEntradaReceptoria ? "RECEPTORIA" : "COMPANIA_DIRECTA");

            await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET Estado = @estadoRuta,
                    DevueltoReceptoria = 0,
                    TipoDestino = @tipoDestinoRuta,
                    ProcesoActualId = @procesoRuta,
                    CompaniaDestinoId = @companiaId,
                    TotalLitrosReceptoria = 0,
                    LitrosRecibidosReceptoria = CASE WHEN @tieneEntradaReceptoria = 1 THEN NULL ELSE 0 END,
                    LitrosEntregadosCompania = @totalDespachadoExterno,
                    DiferenciaLitros = @dif,
                    DiferenciaCompania = @dif,
                    MermaTotalLitros = @dif,
                    PorcentajeMerma = @merma,
                    FechaLlegadaReceptoria = CASE WHEN @tieneEntradaReceptoria = 1 THEN ISNULL(FechaLlegadaReceptoria, GETDATE()) ELSE FechaLlegadaReceptoria END,
                    FechaEntregaCompania = CASE WHEN @totalDespachadoExterno > 0 THEN GETDATE() ELSE NULL END,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @controlRutaId",
                new
                {
                    estadoRuta,
                    tipoDestinoRuta,
                    procesoRuta,
                    companiaId = finalCompaniaDestinoId,
                    tieneEntradaReceptoria = tieneEntradaReceptoria ? 1 : 0,
                    totalDespachadoExterno,
                    dif,
                    merma,
                    usuarioId,
                    controlRutaId
                });

            // Notificar según reglas de notificaciones configuradas para la empresa
            try
            {
                int? chofId = viaje.UsuarioId != null ? Convert.ToInt32(viaje.UsuarioId) : (int?)null;
                DateTime fechaV = viaje.Fecha != null ? (DateTime)viaje.Fecha : DateTime.Today;
                var chofNom = chofId.HasValue
                    ? (await connection.QueryFirstOrDefaultAsync<string>("SELECT ISNULL(NombreCompleto, Username) FROM TB_USUARIOS WHERE Id = @id", new { id = chofId.Value }) ?? "Chofer")
                    : "Chofer";
                var eventoNotif = tieneEntradaReceptoria
                    ? TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_ENVIADO_RECEPTORIA
                    : TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_TICKET_FINALIZADO;
                var tipoDbNotif = tieneEntradaReceptoria ? "ENVIADO_RECEPTORIA" : "TICKET_FINALIZADO";
                var tituloNotif = tieneEntradaReceptoria
                    ? $"🏭 Ticket #{controlRutaId} enviado a Receptoría"
                    : $"✅ Ticket #{controlRutaId} despachado a Compañía";
                var msgNotif = tieneEntradaReceptoria
                    ? $"{chofNom} envió el Ticket #{controlRutaId} ({totalDespachado:N0} L) hacia Receptoría."
                    : $"{chofNom} completó entrega directa del Ticket #{controlRutaId} ({totalDespachado:N0} L) a Compañía.";

                await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                    _connectionString,
                    _fcmService,
                    eventoNotif,
                    tipoDbNotif,
                    tituloNotif,
                    msgNotif,
                    fechaV,
                    controlRutaId,
                    actorUsuarioId: usuarioId,
                    choferDuenoId: chofId,
                    pushData: new Dictionary<string, string> { ["tipo"] = tipoDbNotif, ["ticketId"] = controlRutaId.ToString() });
            }
            catch { /* tolerante */ }

            // Los choferes ya no requieren permiso de "un solo uso" para crear tickets: no se revoca nada.

            return primerControlCompaniaId;
        }

        public async Task<bool> EliminarDespachoDirectoAsync(long controlCompaniaId, int usuarioId)
        {
            using var connection = new SqlConnection(_connectionString);
            var despacho = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_COMPANIAS WHERE Id = @controlCompaniaId", new { controlCompaniaId });
            if (despacho == null) return false;

            long? controlRutaId = (long?)despacho.ControlRutaId;

            // Eliminar registros de entrega asociados en TB_ENTREGAS_COMPANIA para evitar error de FK
            await connection.ExecuteAsync(@"
                DELETE FROM TB_ENTREGAS_COMPANIA 
                WHERE ControlCompaniaId = @controlCompaniaId
                   OR Observacion LIKE '%Control CompaÃ±Ã­as #' + CAST(@controlCompaniaId AS VARCHAR) + '.%'
                   OR Observacion LIKE '%Control Companias #' + CAST(@controlCompaniaId AS VARCHAR) + '.%'
                   OR Observacion LIKE '%Control CompaÃ±Ã­as #' + CAST(@controlCompaniaId AS VARCHAR) + '%'
                   OR Observacion LIKE '%Control Companias #' + CAST(@controlCompaniaId AS VARCHAR) + '%'",
                new { controlCompaniaId });

            await connection.ExecuteAsync("DELETE FROM TB_CONTROL_COMPANIAS WHERE Id = @controlCompaniaId", new { controlCompaniaId });

            if (controlRutaId.HasValue && controlRutaId.Value > 0)
            {
                var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @id", new { id = controlRutaId.Value });
                if (viaje != null)
                {
                    int totalLitrosFinca = (int)(viaje.TotalLitrosFinca ?? 0);
                    int totalDespachado = await connection.ExecuteScalarAsync<int>(
                        "SELECT ISNULL(SUM(LitrosDespachados), 0) FROM TB_CONTROL_COMPANIAS WHERE ControlRutaId = @id",
                        new { id = controlRutaId.Value });

                    int dif = totalLitrosFinca - totalDespachado;
                    decimal merma = totalLitrosFinca > 0 ? Math.Round((Math.Abs(dif) * 100.0m) / totalLitrosFinca, 2) : 0;

                    await connection.ExecuteAsync(@"
                        UPDATE TB_CONTROL_RUTAS
                        SET TotalLitrosReceptoria = @totalDespachado,
                            LitrosEntregadosCompania = @totalDespachado,
                            DiferenciaLitros = @dif,
                            DiferenciaCompania = @dif,
                            MermaTotalLitros = @dif,
                            PorcentajeMerma = @merma,
                            ModifiedAt = GETDATE(),
                            ModifiedBy = @usuarioId
                        WHERE Id = @id",
                        new { totalDespachado, dif, merma, usuarioId, id = controlRutaId.Value });
                }
            }

            return true;
        }

        public async Task<ResultadoTraspasoDto> TraspasarLecheAViajeAsync(long ticketOrigenId, TraspasarLecheDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var viajeOrigen = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT cr.*, u.NombreCompleto AS NombreConductor 
                  FROM TB_CONTROL_RUTAS cr
                  INNER JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                  WHERE cr.Id = @ticketOrigenId", new { ticketOrigenId });

            if (viajeOrigen == null) throw new InvalidOperationException("El Ticket de origen no existe.");

            string nombreChoferOrigen = (string)viajeOrigen.NombreConductor;

            if (rol == "CHOFER" && (int)viajeOrigen.UsuarioId != usuarioId)
            {
                throw new UnauthorizedAccessException("No tienes permiso para traspasar leche de viajes de otro conductor.");
            }

            int totalFincaOrigen = (int)(viajeOrigen.TotalLitrosFinca ?? 0);
            int litrosATraspasar = (dto.LitrosTraspaso.HasValue && dto.LitrosTraspaso.Value > 0)
                ? dto.LitrosTraspaso.Value
                : totalFincaOrigen;

            if (litrosATraspasar <= 0)
            {
                throw new InvalidOperationException("El volumen a traspasar debe ser mayor a 0 litros.");
            }

            long ticketDestinoId = 0;
            string nombreChoferDestino = "";
            int choferDestinoId = 0;

            if (dto.TicketDestinoId.HasValue && dto.TicketDestinoId.Value > 0)
            {
                // Caso 1: Asignar a un ticket ya creado
                ticketDestinoId = dto.TicketDestinoId.Value;
                if (ticketDestinoId == ticketOrigenId)
                {
                    throw new InvalidOperationException("No se puede traspasar leche al mismo ticket de origen.");
                }

                var viajeDestino = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    @"SELECT cr.*, u.NombreCompleto AS NombreConductor 
                      FROM TB_CONTROL_RUTAS cr
                      INNER JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                      WHERE cr.Id = @ticketDestinoId", new { ticketDestinoId });

                if (viajeDestino == null)
                {
                    throw new InvalidOperationException($"El Ticket de destino #{ticketDestinoId} no existe.");
                }

                choferDestinoId = (int)viajeDestino.UsuarioId;
                nombreChoferDestino = (string)viajeDestino.NombreConductor;

                // Sumar litros al ticket destino en LitrosCargadosAdicional
                int cargadosPrevios = (int)(viajeDestino.LitrosCargadosAdicional ?? 0);
                int nuevosCargados = cargadosPrevios + litrosATraspasar;
                string obsDestinoActual = (string)(viajeDestino.Observacion ?? "");
                string textoTraspaso = $"RecibiÃ³ TRASPASO de +{litrosATraspasar} Lts desde Ticket #{ticketOrigenId} ({nombreChoferOrigen}). {dto.Observacion}".Trim();
                string obsDestinoFinal = string.IsNullOrWhiteSpace(obsDestinoActual)
                    ? textoTraspaso
                    : $"{obsDestinoActual} | {textoTraspaso}".Trim();

                await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET LitrosCargadosAdicional = @nuevosCargados,
                        Observacion = @obsDestinoFinal,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE Id = @ticketDestinoId",
                    new { nuevosCargados, obsDestinoFinal, usuarioId, ticketDestinoId });
            }
            else
            {
                // Caso 2: Crear automÃ¡ticamente el ticket de destino
                if (!dto.ChoferDestinoId.HasValue || dto.ChoferDestinoId.Value <= 0)
                {
                    throw new InvalidOperationException("Debe seleccionar el Chofer de destino para crear el nuevo ticket.");
                }

                choferDestinoId = dto.ChoferDestinoId.Value;
                var choferDestino = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT Id, NombreCompleto FROM TB_USUARIOS WHERE Id = @choferDestinoId AND Activo = 1",
                    new { choferDestinoId });

                if (choferDestino == null)
                {
                    throw new InvalidOperationException("El Chofer de destino seleccionado no es vÃ¡lido o estÃ¡ inactivo.");
                }

                nombreChoferDestino = (string)choferDestino.NombreCompleto;
                DateTime fechaDestino = (dto.FechaDestino ?? (DateTime)viajeOrigen.Fecha).Date;

                var cicloId = await connection.ExecuteScalarAsync<int?>(
                    "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS WHERE @fechaDestino BETWEEN FechaInicio AND FechaFin AND Estado = 'ABIERTO'",
                    new { fechaDestino });

                if (!cicloId.HasValue)
                {
                    cicloId = (int?)viajeOrigen.CicloId;
                }

                string obsNuevoTicket = $"Ticket generado por TRASPASO de {litrosATraspasar} Lts desde Ticket #{ticketOrigenId} (Chofer: {viajeOrigen.NombreConductor}). {dto.Observacion}".Trim();

                var sqlInsertNuevo = @"
                    INSERT INTO TB_CONTROL_RUTAS
                    (Fecha, UsuarioId, CicloId, TotalLitrosFinca, TotalLitrosReceptoria, DiferenciaLitros, PorcentajeMerma, Estado, ProcesoActualId, LitrosCargadosAdicional, TipoDestino, Observacion, CreatedAt, CreatedBy)
                    VALUES (@fechaDestino, @choferDestinoId, @cicloId, 0, 0, 0, 0, 'ABIERTO', 1, @litrosATraspasar, 'RECEPTORIA', @obsNuevoTicket, GETDATE(), @usuarioId);
                    SELECT CAST(SCOPE_IDENTITY() AS BIGINT);";

                ticketDestinoId = await connection.ExecuteScalarAsync<long>(sqlInsertNuevo, new
                {
                    fechaDestino,
                    choferDestinoId,
                    cicloId,
                    litrosATraspasar,
                    obsNuevoTicket,
                    usuarioId
                });
            }

            // Actualizar historial y bitÃ¡cora del ticket destino
            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@ticketDestinoId, 1, GETDATE(), @usuarioId, @obsDestino);",
                new
                {
                    ticketDestinoId,
                    usuarioId,
                    obsDestino = $"RecepciÃ³n de TRASPASO: +{litrosATraspasar} Lts transferidos desde Ticket #{ticketOrigenId} ({nombreChoferOrigen}). {dto.Observacion}".Trim()
                });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                (ControlRutaId, UsuarioId, TipoEntidad, TipoAccion, EntidadId, ValoresAnteriores, ValoresNuevos, Motivo, Fecha)
                VALUES
                (@ticketDestinoId, @usuarioId, 'TICKET', 'TRASPASO_RECIBIDO', @ticketOrigenId, '0 Lts', @valNue, @motivo, GETDATE());",
                new
                {
                    ticketDestinoId,
                    usuarioId,
                    ticketOrigenId,
                    valNue = $"+{litrosATraspasar} Lts recibidos desde Ticket #{ticketOrigenId} ({nombreChoferOrigen})",
                    motivo = dto.Observacion ?? "Traspaso de leche entre choferes"
                });

            // Actualizar Ticket Origen: Finalizar / Traspasar
            int diferenciaOrigen = totalFincaOrigen - litrosATraspasar;
            decimal mermaOrigen = totalFincaOrigen > 0 ? Math.Round((Math.Abs(diferenciaOrigen) * 100.0m) / totalFincaOrigen, 2) : 0;
            string estadoOrigen = "TRASPASADO";
            string obsOrigen = $"Traspaso de {litrosATraspasar} Lts completado hacia Chofer {nombreChoferDestino} (Ticket #{ticketDestinoId}). {dto.Observacion}".Trim();

            await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET TotalLitrosReceptoria = @litrosATraspasar,
                    DiferenciaLitros = @diferenciaOrigen,
                    MermaTotalLitros = @diferenciaOrigen,
                    PorcentajeMerma = @mermaOrigen,
                    TipoDestino = 'TRASPASO_CHOFER',
                    ProcesoActualId = 4,
                    Estado = @estadoOrigen,
                    CerradoPor = @usuarioId,
                    Observacion = ISNULL(Observacion + ' | ', '') + @obsOrigen,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @ticketOrigenId",
                new
                {
                    litrosATraspasar,
                    diferenciaOrigen,
                    mermaOrigen,
                    estadoOrigen,
                    obsOrigen,
                    usuarioId,
                    ticketOrigenId
                });

            // Registrar en historial y bitÃ¡cora del ticket origen
            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@ticketOrigenId, 4, GETDATE(), @usuarioId, @obsHistOrigen);",
                new
                {
                    ticketOrigenId,
                    usuarioId,
                    obsHistOrigen = $"Leche TRASPASADA a Chofer {nombreChoferDestino} (Ticket #{ticketDestinoId}). Volumen: {litrosATraspasar} Lts. {dto.Observacion}".Trim()
                });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                (ControlRutaId, UsuarioId, TipoEntidad, TipoAccion, EntidadId, ValoresAnteriores, ValoresNuevos, Motivo, Fecha)
                VALUES
                (@ticketOrigenId, @usuarioId, 'TICKET', 'TRASPASO_ENVIADO', @ticketDestinoId, @valAnt, @valNue, @motivo, GETDATE());",
                new
                {
                    ticketOrigenId,
                    usuarioId,
                    ticketDestinoId,
                    valAnt = $"{totalFincaOrigen} Lts recolectados en fincas",
                    valNue = $"Traspasados {litrosATraspasar} Lts al Ticket #{ticketDestinoId} ({nombreChoferDestino})",
                    motivo = dto.Observacion ?? "Traspaso de leche a otro chofer"
                });

            return new ResultadoTraspasoDto
            {
                TicketOrigenId = ticketOrigenId,
                TicketDestinoId = ticketDestinoId,
                ChoferOrigenNombre = nombreChoferOrigen,
                ChoferDestinoNombre = nombreChoferDestino,
                LitrosTraspasados = litrosATraspasar,
                Mensaje = $"Se traspasaron exitosamente {litrosATraspasar:N0} Lts del Chofer {nombreChoferOrigen} (Ticket #{ticketOrigenId}) al Chofer {nombreChoferDestino} (Ticket #{ticketDestinoId})."
            };
        }

        public async Task<IEnumerable<ControlCompaniaDto>> ObtenerDespachosDeTicketAsync(long controlRutaId)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT 
                    c.Id,
                    c.Fecha,
                    c.UsuarioId,
                    u.NombreCompleto AS NombreConductor,
                    c.CompaniaId,
                    comp.Nombre AS NombreCompania,
                    c.CicloId,
                    c.LitrosDespachados,
                    c.LitrosRecibidosCompania,
                    c.DiferenciaLitros,
                    c.PorcentajeMerma,
                    c.Estado,
                    c.TipoLeche,
                    c.Observacion,
                    c.FechaSalida,
                    c.FechaEntrega,
                    c.ControlRutaId,
                    c.CreatedAt
                FROM TB_CONTROL_COMPANIAS c
                LEFT JOIN TB_COMPANIAS comp ON c.CompaniaId = comp.Id
                LEFT JOIN TB_USUARIOS u ON c.UsuarioId = u.Id
                WHERE c.ControlRutaId = @controlRutaId
                ORDER BY c.Id ASC";
            var result = await connection.QueryAsync<ControlCompaniaDto>(sql, new { controlRutaId });
            return result;
        }

    }
}
