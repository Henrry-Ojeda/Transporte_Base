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
        public async Task<ResultadoSyncPaqueteDto> SincronizarPaqueteTicketAsync(SincronizarPaqueteTicketDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTableNotificacionesExistsAsync(connection);

            bool esAdminOSuper = rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase) ||
                                 rol.Equals("SUPERVISOR", StringComparison.OrdinalIgnoreCase) ||
                                 rol.Equals("GERENTE", StringComparison.OrdinalIgnoreCase);

            int choferEfectivo = (esAdminOSuper && dto.ChoferId > 0) ? dto.ChoferId : usuarioId;
            if (!esAdminOSuper && dto.ChoferId > 0 && dto.ChoferId != usuarioId)
            {
                throw new UnauthorizedAccessException("No tienes permiso para sincronizar un paquete de otro chofer.");
            }

            var fechaPaquete = dto.Fecha.Date;
            long ticketId = 0;
            bool creadoNuevo = false;

            // CASO 1: El paquete trae un TicketId real (#111111) -> buscarlo y validar estrictamente Chofer + Fecha
            if (dto.TicketId.HasValue && dto.TicketId.Value > 0)
            {
                var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT Id, UsuarioId, Fecha, ProcesoActualId, RutaLogisticaId FROM TB_CONTROL_RUTAS WHERE Id = @id",
                    new { id = dto.TicketId.Value });

                if (viaje == null)
                    throw new InvalidOperationException($"El Ticket #{dto.TicketId.Value} no existe en la base de datos.");

                if ((int)viaje.UsuarioId != choferEfectivo)
                    throw new InvalidOperationException($"El Ticket #{dto.TicketId.Value} pertenece a otro chofer.");

                if (((DateTime)viaje.Fecha).Date != fechaPaquete)
                    throw new InvalidOperationException($"La fecha del Ticket #{dto.TicketId.Value} ({((DateTime)viaje.Fecha):dd/MM/yyyy}) no coincide con la fecha del paquete ({fechaPaquete:dd/MM/yyyy}).");

                if ((int)viaje.ProcesoActualId != 1)
                    throw new InvalidOperationException($"El Ticket #{dto.TicketId.Value} ya no estÃ¡ ABIERTO.");

                ticketId = (long)viaje.Id;

                if (string.Equals(dto.Modo, "RUTA", StringComparison.OrdinalIgnoreCase) && dto.RutaLogisticaId.HasValue && dto.RutaLogisticaId.Value > 0 && viaje.RutaLogisticaId == null)
                {
                    await connection.ExecuteAsync(
                        "UPDATE TB_CONTROL_RUTAS SET RutaLogisticaId = @rutaId, ModifiedAt = GETDATE(), ModifiedBy = @usuarioId WHERE Id = @ticketId",
                        new { rutaId = dto.RutaLogisticaId.Value, usuarioId, ticketId });
                }
            }
            else
            {
                // CASO 2: Ticket creado sin internet (sin #TicketId real)
                // 2.1 Idempotencia por marca [LOCAL:uuid]
                if (!string.IsNullOrWhiteSpace(dto.LocalUuid))
                {
                    var marca = dto.LocalUuid.StartsWith("[LOCAL:") ? dto.LocalUuid : $"[LOCAL:{dto.LocalUuid}]";
                    var existentePorUuid = await connection.QueryFirstOrDefaultAsync<dynamic>(
                        "SELECT TOP 1 Id, UsuarioId, Fecha, ProcesoActualId FROM TB_CONTROL_RUTAS WHERE CHARINDEX(@marca, Observacion) > 0 ORDER BY Id",
                        new { marca });

                    if (existentePorUuid != null)
                    {
                        if ((int)existentePorUuid.UsuarioId != choferEfectivo || ((DateTime)existentePorUuid.Fecha).Date != fechaPaquete)
                            throw new InvalidOperationException("El identificador local corresponde a un ticket de otro chofer o fecha.");

                        ticketId = (long)existentePorUuid.Id;
                    }
                }

                // 2.2 Cada ticket offline trae su propio LocalUuid (idempotencia en 2.1).
                // Un chofer puede tener hasta 2 tickets normales ABIERTOS el mismo día (ej. mañana y tarde, o 2 rutas)
                // sin fusionarlos entre sí; el límite de máximo 2 normales abiertos lo valida CrearNuevoViajeAsync.

                // 2.3 Si no existía por LocalUuid, crear el ticket completo ahora
                if (ticketId <= 0)
                {
                    var obsMarca = !string.IsNullOrWhiteSpace(dto.LocalUuid)
                        ? (dto.LocalUuid.StartsWith("[LOCAL:") ? dto.LocalUuid : $"[LOCAL:{dto.LocalUuid}]")
                        : string.Empty;
                    var obsCompleta = $"{obsMarca} {dto.Observacion ?? "Viaje sincronizado desde App MÃ³vil"}".Trim();

                    var rutasIdsSync = string.Equals(dto.Modo, "RUTA", StringComparison.OrdinalIgnoreCase)
                        ? (dto.RutasLogisticasIds?.Where(id => id > 0).Distinct().ToList() ?? new List<int>())
                        : new List<int>();
                    if (string.Equals(dto.Modo, "RUTA", StringComparison.OrdinalIgnoreCase) && dto.RutaLogisticaId.HasValue && dto.RutaLogisticaId.Value > 0 && !rutasIdsSync.Contains(dto.RutaLogisticaId.Value))
                    {
                        rutasIdsSync.Insert(0, dto.RutaLogisticaId.Value);
                    }

                    var crearDto = new CrearViajeDto
                    {
                        Fecha = fechaPaquete,
                        ConductorId = choferEfectivo,
                        CamionId = dto.CamionId,
                        RutaLogisticaId = rutasIdsSync.Any() ? rutasIdsSync[0] : (string.Equals(dto.Modo, "RUTA", StringComparison.OrdinalIgnoreCase) ? dto.RutaLogisticaId : null),
                        RutasLogisticasIds = rutasIdsSync.Any() ? rutasIdsSync : null,
                        Observacion = obsCompleta
                    };
                    ticketId = await CrearNuevoViajeAsync(crearDto, usuarioId, rol);
                    creadoNuevo = true;
                }
            }

            int fincasSincronizadas = 0;
            if (ticketId > 0 && dto.Fincas != null && dto.Fincas.Any())
            {
                foreach (var f in dto.Fincas)
                {
                    if (f.FincaId <= 0) continue;
                    var fincaDto = new AgregarFincaViajeDto
                    {
                        ControlRutaId = ticketId,
                        ChoferId = choferEfectivo,
                        FincaId = f.FincaId,
                        Litros = f.Litros,
                        EsAcida = f.EsAcida,
                        TipoLeche = f.TipoLeche,
                        EsDiferido = f.EsDiferido,
                        Fecha = fechaPaquete,
                        Hora = f.Hora,
                        Observacion = f.Observacion,
                        FotoComprobante = f.FotoComprobante,
                        Latitud = f.Latitud,
                        Longitud = f.Longitud,
                        PrecisionMetros = f.PrecisionMetros
                    };
                    await AgregarFincaAViajeAsync(fincaDto, usuarioId, rol);
                    fincasSincronizadas++;
                }
            }

            return new ResultadoSyncPaqueteDto
            {
                TicketId = ticketId,
                FincasSincronizadas = fincasSincronizadas,
                CreadoNuevo = creadoNuevo,
                Mensaje = creadoNuevo
                    ? $"Ticket #{ticketId} creado y sincronizado con {fincasSincronizadas} finca(s)."
                    : $"Ticket #{ticketId} validado y actualizado con {fincasSincronizadas} finca(s)."
            };
        }

        /// <summary>
        /// Red de seguridad autocurativa: si un ticket tiene la misma finca registrada más de una vez
        /// con los mismos litros y el mismo tipo de leche, elimina los duplicados conservando el registro
        /// más completo (con foto/evidencia y el Id más reciente) y recalcula TotalLitrosFinca.
        /// </summary>
        private async Task<int> LimpiarDuplicadosExactosTicketAsync(
            SqlConnection connection,
            long controlRutaId,
            int? usuarioId = null,
            SqlTransaction? transaction = null)
        {
            var sqlDedup = @"
                ;WITH Duplicados AS (
                    SELECT
                        Id,
                        ROW_NUMBER() OVER (
                            PARTITION BY FincaId, UPPER(ISNULL(TipoLeche, 'VACA')), ISNULL(EsAcida, 0), Litros
                            ORDER BY
                                CASE WHEN LEN(ISNULL(FotoComprobante, '')) > 0 THEN 0 ELSE 1 END ASC,
                                CASE WHEN LEN(ISNULL(FotosEvidenciaJson, '')) > 2 THEN 0 ELSE 1 END ASC,
                                Id DESC
                        ) AS rn
                    FROM TB_RUTAS_RECOLECCION
                    WHERE ControlRutaId = @controlRutaId
                      AND ISNULL(Litros, 0) > 0
                )
                DELETE FROM TB_RUTAS_RECOLECCION
                WHERE Id IN (SELECT Id FROM Duplicados WHERE rn > 1);";

            int eliminados = await connection.ExecuteAsync(sqlDedup, new { controlRutaId }, transaction: transaction);
            if (eliminados > 0)
            {
                await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET TotalLitrosFinca = (SELECT ISNULL(SUM(Litros), 0) FROM TB_RUTAS_RECOLECCION WHERE ControlRutaId = @controlRutaId),
                        ModifiedAt = GETDATE(),
                        ModifiedBy = ISNULL(@usuarioId, ModifiedBy)
                    WHERE Id = @controlRutaId;",
                    new { controlRutaId, usuarioId },
                    transaction: transaction);
            }
            return eliminados;
        }

        public async Task<long> AgregarFincaAViajeAsync(AgregarFincaViajeDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            await connection.OpenAsync();
            await EnsureTableNotificacionesExistsAsync(connection);
            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @ControlRutaId", new { dto.ControlRutaId });
            if (viaje == null) throw new InvalidOperationException("El Viaje / Ticket no existe.");

            bool esAdminOSuper = rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase) || 
                                 rol.Equals("SUPERVISOR", StringComparison.OrdinalIgnoreCase) ||
                                 rol.Equals("GERENTE", StringComparison.OrdinalIgnoreCase);

            if (!esAdminOSuper && rol.Equals("CHOFER", StringComparison.OrdinalIgnoreCase) && (int)viaje.UsuarioId != usuarioId)
                throw new UnauthorizedAccessException("No tienes permiso para agregar fincas a viajes de otro chofer.");

            if (dto.ChoferId.HasValue && dto.ChoferId.Value > 0 && (int)viaje.UsuarioId != dto.ChoferId.Value)
                throw new InvalidOperationException($"El Ticket #{dto.ControlRutaId} pertenece a otro chofer y no coincide con el paquete.");

            if (dto.Fecha.HasValue && ((DateTime)viaje.Fecha).Date != dto.Fecha.Value.Date)
                throw new InvalidOperationException($"La fecha del registro ({dto.Fecha.Value:dd/MM/yyyy}) no coincide con la fecha del Ticket #{dto.ControlRutaId} ({((DateTime)viaje.Fecha):dd/MM/yyyy}).");

            if ((int)viaje.ProcesoActualId != 1)
                throw new InvalidOperationException("El viaje no estÃ¡ en estado ABIERTO. No se pueden agregar mÃ¡s fincas.");

            // Obtener datos de la finca (incluyendo TipoLeche, TieneDosTiposLeche y PrecioBufalaLitroUSD para regla autoritativa)
            var finca = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT PrecioLitroUSD,
                         PrecioLitroAcidaUSD,
                         ISNULL(PrecioBufalaLitroUSD, 0) AS PrecioBufalaLitroUSD,
                         ISNULL(TieneDosTiposLeche, 0) AS TieneDosTiposLeche,
                         UPPER(ISNULL(NULLIF(LTRIM(RTRIM(TipoLeche)), ''), 'VACA')) AS TipoLecheFinca,
                         PropietarioId,
                         TipoServicioId
                  FROM TB_FINCAS WHERE Id = @FincaId",
                new { dto.FincaId });
            if (finca == null) throw new InvalidOperationException("La finca seleccionada no existe.");

            DateTime fechaEfectiva = dto.Fecha ?? (DateTime)viaje.Fecha;
            bool fincaEsDual = finca.TieneDosTiposLeche != null && Convert.ToBoolean(finca.TieneDosTiposLeche);
            string tipoLecheFinca = Convert.ToString(finca.TipoLecheFinca ?? "VACA");
            string tipoLecheEfectivo = ValidacionRecoleccionHelper.ResolverTipoLecheSegunFinca(
                tipoLecheFinca, fincaEsDual, dto.TipoLeche);

            var tasaActual = await connection.ExecuteScalarAsync<decimal?>("SELECT TOP 1 TasaDolarBs FROM TB_HISTORIAL_BCV ORDER BY Fecha DESC") ?? 1.0m;
            decimal precioBufalaFinca = (decimal)(finca.PrecioBufalaLitroUSD ?? 0.0m);
            decimal precioBase = (tipoLecheEfectivo == "BUFALA" && precioBufalaFinca > 0m)
                ? precioBufalaFinca
                : (decimal)(finca.PrecioLitroUSD ?? 0.0m);
            decimal precioAplicado = dto.EsAcida
                ? (decimal)(finca.PrecioLitroAcidaUSD ?? precioBase)
                : precioBase;
            bool esDiferidoEfectivo = dto.EsDiferido;

            // Resolver CicloId y ChoferId efectivos para cumplir restricciones de NOT NULL en TB_RUTAS_RECOLECCION
            int? efectivoCicloId = (int?)viaje.CicloId;
            if (!efectivoCicloId.HasValue || efectivoCicloId.Value <= 0)
            {
                efectivoCicloId = await connection.ExecuteScalarAsync<int?>(
                    "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS WHERE @fechaEfectiva >= CAST(FechaInicio AS DATE) AND @fechaEfectiva <= CAST(FechaFin AS DATE)",
                    new { fechaEfectiva });
                if (!efectivoCicloId.HasValue || efectivoCicloId.Value <= 0)
                {
                    efectivoCicloId = await connection.ExecuteScalarAsync<int?>(
                        "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS ORDER BY FechaInicio DESC") ?? 1;
                }
            }

            int efectivoChoferId = (int?)viaje.UsuarioId ?? usuarioId;

            DateTime createdAtEfectivo = DateTime.UtcNow.AddHours(-4);
            if (!string.IsNullOrWhiteSpace(dto.Hora))
            {
                var hStr = dto.Hora.Trim()
                    .Replace("a. m.", "AM", StringComparison.OrdinalIgnoreCase)
                    .Replace("p. m.", "PM", StringComparison.OrdinalIgnoreCase)
                    .Replace("a.m.", "AM", StringComparison.OrdinalIgnoreCase)
                    .Replace("p.m.", "PM", StringComparison.OrdinalIgnoreCase);
                if (DateTime.TryParse($"{fechaEfectiva:yyyy-MM-dd} {hStr}", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var parsedDt) ||
                    DateTime.TryParse($"{fechaEfectiva:yyyy-MM-dd} {hStr}", out parsedDt))
                {
                    createdAtEfectivo = parsedDt;
                }
            }

            int? cicloLiquidacionEfectivo = null;
            if (esDiferidoEfectivo && efectivoCicloId.HasValue)
            {
                int sigCiclo = await RutasRepository.ResolveSiguienteCicloAsync(connection, efectivoCicloId.Value);
                if (sigCiclo > 0) cicloLiquidacionEfectivo = sigCiclo;
            }

            // Bloqueo transaccional por (Finca + Fecha) para serializar escrituras concurrentes y garantizar
            // las reglas anti-duplicado diario y bloqueo temporal por otro chofer con ticket abierto.
            long nuevaRutaId;
            bool yaExistiaConLitros = false;
            using (var tx = connection.BeginTransaction())
            {
                var lockResource = $"FINCA_DIA_{dto.FincaId}_{fechaEfectiva:yyyyMMdd}";
                await connection.ExecuteAsync(
                    "EXEC sp_getapplock @Resource = @lockResource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;",
                    new { lockResource },
                    transaction: tx);

                // Unificación dentro del MISMO ticket por (Ticket + Finca + TipoLeche + EsAcida):
                // Si la parada está en 0 litros (planificada) o ya existe con el MISMO TipoLeche y EsAcida, se actualiza;
                // si es distinto TipoLeche (VACA vs BUFALA) o distinta acidez, se inserta un registro separado en el mismo ticket.
                var paradaExistente = await connection.QueryFirstOrDefaultAsync<(long Id, decimal Litros)?>(@"
                    SELECT TOP 1 Id, ISNULL(Litros, 0) AS Litros FROM TB_RUTAS_RECOLECCION WITH (UPDLOCK, HOLDLOCK)
                    WHERE ControlRutaId = @controlRutaId AND FincaId = @fincaId
                      AND (
                            Litros = 0 OR Litros IS NULL
                            OR (UPPER(ISNULL(TipoLeche, 'VACA')) = @tipoLeche AND ISNULL(EsAcida, 0) = @esAcida)
                      )
                    ORDER BY CASE WHEN Litros = 0 OR Litros IS NULL THEN 0 ELSE 1 END ASC, Id DESC",
                    new { controlRutaId = dto.ControlRutaId, fincaId = dto.FincaId, tipoLeche = tipoLecheEfectivo, esAcida = dto.EsAcida },
                    transaction: tx);

                long? paradaExistenteId = paradaExistente?.Id;
                yaExistiaConLitros = paradaExistente.HasValue && paradaExistente.Value.Litros > 0;

                // REGLA 3: Si otro chofer ya recolectó esta finca hoy y su ticket sigue ABIERTO, bloquear hasta que lo cierre/envíe.
                await ValidacionRecoleccionHelper.ValidarFincaBloqueadaPorOtroChoferAbiertoAsync(
                    connection, tx, dto.FincaId, fechaEfectiva, efectivoChoferId, dto.ControlRutaId, esAdminOSuper);

                // REGLA 2: Misma finca puede recolectarse varias veces al día (mañana/tarde), pero NUNCA con los mismos litros exactos
                // (+ mismo tipo de leche y acidez) el mismo día en ningún otro ticket/registro.
                await ValidacionRecoleccionHelper.ValidarDuplicadoDiarioFincaLitrosAsync(
                    connection, tx, dto.FincaId, fechaEfectiva, dto.Litros, tipoLecheEfectivo, dto.EsAcida, excluirRutaId: paradaExistenteId);

                if (paradaExistenteId.HasValue)
                {
                    var sqlUpdateRuta = @"
                        UPDATE TB_RUTAS_RECOLECCION
                        SET Litros = @litros,
                            EsAcida = @esAcida,
                            TipoLeche = @tipoLeche,
                            EsDiferido = @esDiferido,
                            CicloLiquidacionId = @cicloLiquidacionId,
                            LitrosOriginales = CASE WHEN @esDiferido = 1 THEN @litros ELSE LitrosOriginales END,
                            PrecioLitroUSDAplicado = @precioAplicado,
                            TasaDolarBsAplicada = @tasaActual,
                            Observacion = @observacion,
                            FotoComprobante = ISNULL(@fotoComprobante, FotoComprobante),
                            FotosEvidenciaJson = ISNULL(@fotosEvidenciaJson, FotosEvidenciaJson),
                            CreatedAt = CASE WHEN CreatedAt IS NULL OR ISNULL(Litros, 0) = 0 OR CAST(CreatedAt AS DATE) != CAST(@fechaEfectiva AS DATE) THEN @createdAtEfectivo ELSE CreatedAt END,
                            ModifiedAt = @createdAtEfectivo,
                            ModifiedBy = @usuarioId
                        WHERE Id = @paradaExistenteId;

                        -- Limpieza preventiva de duplicados accidentales de la misma finca, MISMO tipo de leche y MISMA acidez en el ticket
                        DELETE FROM TB_RUTAS_RECOLECCION 
                        WHERE ControlRutaId = @controlRutaId 
                          AND FincaId = @fincaId 
                          AND UPPER(ISNULL(TipoLeche, 'VACA')) = @tipoLeche
                          AND ISNULL(EsAcida, 0) = @esAcida
                          AND Id != @paradaExistenteId;";

                    await connection.ExecuteAsync(sqlUpdateRuta, new
                    {
                        litros = dto.Litros,
                        esAcida = dto.EsAcida,
                        tipoLeche = tipoLecheEfectivo,
                        esDiferido = esDiferidoEfectivo,
                        cicloLiquidacionId = cicloLiquidacionEfectivo,
                        precioAplicado,
                        tasaActual,
                        observacion = dto.Observacion,
                        fotoComprobante = dto.FotoComprobante,
                        fotosEvidenciaJson = dto.FotosEvidenciaJson,
                        usuarioId,
                        controlRutaId = dto.ControlRutaId,
                        fincaId = dto.FincaId,
                        paradaExistenteId = paradaExistenteId.Value,
                        fechaEfectiva,
                        createdAtEfectivo
                    }, transaction: tx);
                    nuevaRutaId = paradaExistenteId.Value;
                }
                else
                {
                    var sqlInsertRuta = @"
                        INSERT INTO TB_RUTAS_RECOLECCION
                        (CicloId, Fecha, FincaId, UsuarioId, Litros, EsAcida, TipoLeche, EsDiferido, CicloLiquidacionId, LitrosOriginales, PrecioLitroUSDAplicado, TasaDolarBsAplicada, UuidLocal, Observacion, FotoComprobante, FotosEvidenciaJson, ControlRutaId, CreatedAt, CreatedBy, ModifiedAt, ModifiedBy)
                        VALUES (@cicloId, @fecha, @fincaId, @choferId, @litros, @esAcida, @tipoLeche, @esDiferido, @cicloLiquidacionId, CASE WHEN @esDiferido = 1 THEN @litros ELSE NULL END, @precioAplicado, @tasaActual, @uuidLocal, @observacion, @fotoComprobante, @fotosEvidenciaJson, @controlRutaId, @createdAtEfectivo, @usuarioId, @createdAtEfectivo, @usuarioId);
                        SELECT CAST(SCOPE_IDENTITY() AS BIGINT);";

                    nuevaRutaId = await connection.ExecuteScalarAsync<long>(sqlInsertRuta, new
                    {
                        cicloId = efectivoCicloId.Value,
                        fecha = fechaEfectiva,
                        fincaId = dto.FincaId,
                        choferId = efectivoChoferId,
                        litros = dto.Litros,
                        esAcida = dto.EsAcida,
                        tipoLeche = tipoLecheEfectivo,
                        esDiferido = esDiferidoEfectivo,
                        cicloLiquidacionId = cicloLiquidacionEfectivo,
                        precioAplicado,
                        tasaActual,
                        uuidLocal = Guid.NewGuid().ToString(),
                        observacion = dto.Observacion,
                        fotoComprobante = dto.FotoComprobante,
                        fotosEvidenciaJson = dto.FotosEvidenciaJson,
                        controlRutaId = dto.ControlRutaId,
                        createdAtEfectivo,
                        usuarioId
                    }, transaction: tx);
                }

                // Red de seguridad autocurativa: eliminar duplicados exactos (Finca + Litros + TipoLeche)
                await LimpiarDuplicadosExactosTicketAsync(connection, dto.ControlRutaId, usuarioId, tx);

                // Actualizar total litros finca en el viaje
                await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET TotalLitrosFinca = (SELECT ISNULL(SUM(Litros), 0) FROM TB_RUTAS_RECOLECCION WHERE ControlRutaId = @controlRutaId),
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE Id = @controlRutaId",
                    new { dto.ControlRutaId, usuarioId },
                    transaction: tx);

                tx.Commit();
            }

            // Privacidad GPS: solo registrar coordenadas si el ticket estÃ¡ ABIERTO (ProcesoActualId = 1)
            if (dto.Latitud.HasValue && dto.Longitud.HasValue && (int)viaje.ProcesoActualId == 1)
            {
                try
                {
                    await connection.ExecuteAsync(@"
                        UPDATE TB_RUTAS_RECOLECCION
                        SET Latitud = @lat, Longitud = @lng, GpsCapturadoAt = @gpsAt
                        WHERE Id = @nuevaRutaId;

                        INSERT INTO TB_GPS_PUNTOS_VIAJE (ControlRutaId, UsuarioId, CamionId, FincaId, Latitud, Longitud, PrecisionMetros, Evento, FechaHoraDispositivo, CreatedAt)
                        VALUES (@controlRutaId, @choferId, (SELECT TOP 1 CamionId FROM TB_USUARIOS WHERE Id = @choferId), @fincaId, @lat, @lng, @precision, 'REGISTRO_LITROS', @gpsAt, GETDATE());",
                        new
                        {
                            lat = dto.Latitud.Value,
                            lng = dto.Longitud.Value,
                            precision = dto.PrecisionMetros,
                            gpsAt = createdAtEfectivo,
                            nuevaRutaId,
                            controlRutaId = dto.ControlRutaId,
                            choferId = (int)viaje.UsuarioId,
                            fincaId = dto.FincaId
                        });
                }
                catch { /* No bloquear guardado de litros si falla registro GPS */ }
            }

            // Notificar a supervisores y administradores SOLO cuando la finca es nueva (no en reintentos/actualizaciones idempotentes)
            if (!yaExistiaConLitros)
            try
            {
                var nombreFinca = await connection.ExecuteScalarAsync<string>("SELECT Nombre FROM TB_FINCAS WHERE Id = @fincaId", new { fincaId = dto.FincaId }) ?? $"Finca #{dto.FincaId}";
                var choferNombre = await connection.ExecuteScalarAsync<string>("SELECT NombreCompleto FROM TB_USUARIOS WHERE Id = @id", new { id = (int)viaje.UsuarioId }) ?? "Conductor";
                var ticketCodigo = viaje.CodigoTicket != null ? viaje.CodigoTicket.ToString() : viaje.Id.ToString();

                await EnsureTableNotificacionesExistsAsync(connection);

                var usuariosNotif = (await connection.QueryAsync<int>(@"
                    SELECT DISTINCT u.Id 
                    FROM TB_USUARIOS u
                    LEFT JOIN TB_ROL_PERMISOS rp ON (u.RolId = rp.RolId OR (u.RolId IS NULL AND rp.RolId = (SELECT TOP 1 Id FROM TB_ROLES WHERE Codigo = u.Rol)))
                    LEFT JOIN TB_PERMISOS p ON rp.PermisoId = p.Id
                    WHERE u.Activo = 1
                      AND (UPPER(ISNULL(u.Rol, '')) IN ('ADMIN', 'SUPERADMIN')
                        OR (rp.Concedido = 1 AND p.Codigo = 'ADMINISTRACION_VER'))")).ToList();

                var actorEsAdmin = usuariosNotif.Contains(usuarioId) ||
                    string.Equals(rol, "ADMIN", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(rol, "SUPERADMIN", StringComparison.OrdinalIgnoreCase);

                // Si la acción fue ejecutada por un Administrador (o alguien distinto al chofer), NOTIFICAR AL CHOFER
                if (viaje.UsuarioId != null && (int)viaje.UsuarioId != usuarioId)
                {
                    var insertadasChofer = await connection.ExecuteAsync(@"
                        IF NOT EXISTS (
                            SELECT 1 FROM TB_NOTIFICACIONES_MOVIL WITH (UPDLOCK, HOLDLOCK)
                            WHERE UsuarioId = @UsuarioId
                              AND Tipo = 'FINCA_AGREGADA'
                              AND ReferenciaId = @ReferenciaId
                              AND Titulo = @Titulo
                              AND Mensaje = @Mensaje
                              AND CreatedAt >= DATEADD(hour, -24, GETDATE())
                        )
                        INSERT INTO TB_NOTIFICACIONES_MOVIL (UsuarioId, Tipo, Titulo, Mensaje, FechaOperativa, ReferenciaId, Leido, CreatedAt)
                        VALUES (@UsuarioId, 'FINCA_AGREGADA', @Titulo, @Mensaje, @FechaOperativa, @ReferenciaId, 0, GETDATE())",
                        new
                        {
                            UsuarioId = (int)viaje.UsuarioId,
                            Titulo = $"➕ Finca Agregada a tu Recorrido",
                            Mensaje = $"Se ha incorporado la finca {nombreFinca} a tu recorrido en el Ticket #{ticketCodigo}.",
                            FechaOperativa = fechaEfectiva,
                            ReferenciaId = dto.ControlRutaId
                        });

                    if (insertadasChofer > 0)
                    {
                        DispararPushFcmBackground(
                            new[] { (int)viaje.UsuarioId },
                            $"➕ Finca Agregada a tu Recorrido",
                            $"Se incorporó la finca {nombreFinca} en el Ticket #{ticketCodigo}.",
                            new Dictionary<string, string> { ["tipo"] = "FINCA_AGREGADA", ["ticketId"] = dto.ControlRutaId.ToString(), ["fincaId"] = dto.FincaId.ToString() });
                    }
                }

                // Notificar a Administradores SOLO cuando quien agrega la finca NO es un administrador (fue el chofer)
                if (!actorEsAdmin && usuariosNotif.Any())
                {
                    var totalTicketLts = await connection.ExecuteScalarAsync<decimal>(
                        "SELECT ISNULL(TotalLitrosFinca, 0) FROM TB_CONTROL_RUTAS WHERE Id = @id",
                        new { id = dto.ControlRutaId });
                    var tituloFincaAdmin = $"🥛 Finca en Ticket #{ticketCodigo}";
                    var msgFincaAdmin = $"{choferNombre} añadió {nombreFinca} con {dto.Litros:N0} L (Total ticket: {totalTicketLts:N0} L).";

                    var usuariosInsertados = new List<int>();
                    foreach (var destUserId in usuariosNotif)
                    {
                        var insertadas = await connection.ExecuteAsync(@"
                            IF NOT EXISTS (
                                SELECT 1 FROM TB_NOTIFICACIONES_MOVIL WITH (UPDLOCK, HOLDLOCK)
                                WHERE UsuarioId = @UsuarioId
                                  AND Tipo = 'FINCA_AGREGADA'
                                  AND ReferenciaId = @ReferenciaId
                                  AND Titulo = @Titulo
                                  AND Mensaje = @Mensaje
                                  AND CreatedAt >= DATEADD(hour, -24, GETDATE())
                            )
                            INSERT INTO TB_NOTIFICACIONES_MOVIL (UsuarioId, Tipo, Titulo, Mensaje, FechaOperativa, ReferenciaId, Leido, CreatedAt)
                            VALUES (@UsuarioId, 'FINCA_AGREGADA', @Titulo, @Mensaje, @FechaOperativa, @ReferenciaId, 0, GETDATE())",
                            new
                            {
                                UsuarioId = destUserId,
                                Titulo = tituloFincaAdmin,
                                Mensaje = msgFincaAdmin,
                                FechaOperativa = fechaEfectiva,
                                ReferenciaId = dto.ControlRutaId
                            });
                        if (insertadas > 0)
                        {
                            usuariosInsertados.Add(destUserId);
                        }
                    }

                    if (usuariosInsertados.Count > 0)
                    {
                        DispararPushFcmBackground(
                            usuariosInsertados,
                            tituloFincaAdmin,
                            msgFincaAdmin,
                            new Dictionary<string, string> { ["tipo"] = "FINCA_AGREGADA", ["ticketId"] = dto.ControlRutaId.ToString(), ["fincaId"] = dto.FincaId.ToString() });
                    }
                }
            }
            catch { /* Tolerante */ }

            // Guardar resultado OCR si vino ya verificado online desde App Móvil, o disparar verificación IA en segundo plano si vino de sync offline
            if (!string.IsNullOrWhiteSpace(dto.OcrReciboEstado))
            {
                try
                {
                    await connection.ExecuteAsync(@"
                        UPDATE TB_RUTAS_RECOLECCION
                        SET OcrReciboEstado = @ocrEstado,
                            OcrReciboLitrosDetectados = @ocrLitros,
                            OcrReciboMensaje = @ocrMensaje,
                            OcrReciboVerificadoAt = DATEADD(hour, -4, GETUTCDATE())
                        WHERE Id = @nuevaRutaId",
                        new
                        {
                            ocrEstado = dto.OcrReciboEstado.Trim().ToUpperInvariant(),
                            ocrLitros = dto.OcrReciboLitrosDetectados,
                            ocrMensaje = string.IsNullOrWhiteSpace(dto.OcrReciboMensaje) ? null : (dto.OcrReciboMensaje.Length > 300 ? dto.OcrReciboMensaje.Substring(0, 300) : dto.OcrReciboMensaje),
                            nuevaRutaId
                        });
                }
                catch { /* Tolerante */ }
            }
            else if (!string.IsNullOrWhiteSpace(dto.FotoComprobante) && dto.Litros > 0)
            {
                try
                {
                    var nombreFincaOcr = await connection.ExecuteScalarAsync<string>(
                        "SELECT Nombre FROM TB_FINCAS WHERE Id = @fincaId", new { fincaId = dto.FincaId }) ?? $"Finca #{dto.FincaId}";
                    var ticketCodOcr = viaje.CodigoTicket != null ? viaje.CodigoTicket.ToString() : viaje.Id.ToString();
                    DispararVerificacionOcrReciboBackground(
                        dto.ControlRutaId,
                        nuevaRutaId,
                        dto.FincaId,
                        dto.Litros,
                        dto.FotoComprobante,
                        viaje.UsuarioId != null ? (int)viaje.UsuarioId : usuarioId,
                        nombreFincaOcr,
                        ticketCodOcr,
                        fechaEfectiva);
                }
                catch { /* Tolerante */ }
            }

            return nuevaRutaId;
        }

        private void DispararVerificacionOcrReciboBackground(
            long controlRutaId,
            long rutaId,
            int fincaId,
            decimal litrosRegistrados,
            string fotoComprobante,
            int choferId,
            string? fincaNombre,
            string? ticketCodigo,
            DateTime fechaOperativa)
        {
            if (_geminiOcrService == null || string.IsNullOrWhiteSpace(fotoComprobante) || litrosRegistrados <= 0) return;
            var connStr = _connectionString;
            var ocrSvc = _geminiOcrService;
            var fcmSvc = _fcmService;

            _ = Task.Run(async () =>
            {
                try
                {
                    var res = await ocrSvc.LeerLitrosReciboFincaAsync(
                        fotoComprobante,
                        fincaId,
                        litrosRegistrados,
                        fincaNombre,
                        connStr);

                    if (!res.Activo || string.IsNullOrWhiteSpace(res.Estado)) return;

                    using var conn = new SqlConnection(connStr);
                    await EnsureTableNotificacionesExistsAsync(conn);

                    var msgRecortado = string.IsNullOrWhiteSpace(res.Mensaje)
                        ? null
                        : (res.Mensaje.Length > 300 ? res.Mensaje.Substring(0, 300) : res.Mensaje);

                    await conn.ExecuteAsync(@"
                        UPDATE TB_RUTAS_RECOLECCION
                        SET OcrReciboEstado = @estado,
                            OcrReciboLitrosDetectados = @litrosDet,
                            OcrReciboMensaje = @msg,
                            OcrReciboVerificadoAt = DATEADD(hour, -4, GETUTCDATE())
                        WHERE Id = @rutaId",
                        new
                        {
                            estado = res.Estado,
                            litrosDet = res.LitrosDetectados,
                            msg = msgRecortado,
                            rutaId
                        });

                    // Si los litros y el recibo NO coinciden, enviar NOTIFICACIÓN IMPORTANTE al Chofer (campana + Push FCM)
                    if (string.Equals(res.Estado, "DISCREPANCIA", StringComparison.OrdinalIgnoreCase) && choferId > 0)
                    {
                        var fNom = string.IsNullOrWhiteSpace(fincaNombre) ? $"Finca #{fincaId}" : fincaNombre;
                        var tCod = string.IsNullOrWhiteSpace(ticketCodigo) ? controlRutaId.ToString() : ticketCodigo;
                        var ltsDetTxt = res.LitrosDetectados.HasValue ? $"{res.LitrosDetectados.Value:0.##} L" : "otro valor";
                        var titulo = $"⚠️ Recibo no coincide — {fNom}";
                        var mensaje = $"Ticket #{tCod}: registraste {litrosRegistrados:0.##} L pero el recibo indica {ltsDetTxt}. Por favor verifica y corrige antes de enviar a Receptoría.";

                        var ins = await conn.ExecuteAsync(@"
                            IF NOT EXISTS (
                                SELECT 1 FROM TB_NOTIFICACIONES_MOVIL WITH (UPDLOCK, HOLDLOCK)
                                WHERE UsuarioId = @UsuarioId
                                  AND Tipo = 'OCR_RECIBO_DISCREPANCIA'
                                  AND ReferenciaId = @ReferenciaId
                                  AND Mensaje = @Mensaje
                                  AND CreatedAt >= DATEADD(hour, -24, GETDATE())
                            )
                            INSERT INTO TB_NOTIFICACIONES_MOVIL (UsuarioId, Tipo, Titulo, Mensaje, FechaOperativa, ReferenciaId, Leido, CreatedAt)
                            VALUES (@UsuarioId, 'OCR_RECIBO_DISCREPANCIA', @Titulo, @Mensaje, @FechaOperativa, @ReferenciaId, 0, GETDATE())",
                            new
                            {
                                UsuarioId = choferId,
                                Titulo = titulo,
                                Mensaje = mensaje,
                                FechaOperativa = fechaOperativa,
                                ReferenciaId = controlRutaId
                            });

                        if (ins > 0 && fcmSvc != null && fcmSvc.EstaConfigurado)
                        {
                            var tokens = (await conn.QueryAsync<string>(@"
                                IF OBJECT_ID('TB_PUSH_TOKENS') IS NOT NULL
                                    SELECT DISTINCT Token FROM TB_PUSH_TOKENS WHERE Activo = 1 AND UsuarioId = @choferId",
                                new { choferId })).ToList();

                            var payloadData = new Dictionary<string, string>
                            {
                                ["tipo"] = "OCR_RECIBO_DISCREPANCIA",
                                ["ticketId"] = controlRutaId.ToString(),
                                ["rutaId"] = rutaId.ToString(),
                                ["fincaId"] = fincaId.ToString()
                            };

                            foreach (var tk in tokens)
                            {
                                var (_, invalido, _) = await fcmSvc.EnviarPushAsync(tk, titulo, mensaje, payloadData);
                                if (invalido)
                                {
                                    await conn.ExecuteAsync(
                                        "UPDATE TB_PUSH_TOKENS SET Activo = 0, UpdatedAt = GETDATE() WHERE Token = @tk",
                                        new { tk });
                                }
                            }
                        }
                    }
                }
                catch { /* Nunca bloquear ni romper sincronización offline */ }
            });
        }

        private void DispararPushFcmBackground(
            IEnumerable<int> usuarioIds,
            string titulo,
            string mensaje,
            Dictionary<string, string>? data = null)
        {
            if (_fcmService == null || !_fcmService.EstaConfigurado) return;
            var ids = usuarioIds.Where(id => id > 0).Distinct().ToList();
            if (ids.Count == 0) return;

            var connStr = _connectionString;
            _ = Task.Run(async () =>
            {
                try
                {
                    using var conn = new SqlConnection(connStr);
                    var tokens = (await conn.QueryAsync<string>(@"
                        IF OBJECT_ID('TB_PUSH_TOKENS') IS NOT NULL
                            SELECT DISTINCT Token FROM TB_PUSH_TOKENS WHERE Activo = 1 AND UsuarioId IN @ids",
                        new { ids })).ToList();

                    foreach (var tk in tokens)
                    {
                        var (_, invalido, _) = await _fcmService.EnviarPushAsync(tk, titulo, mensaje, data);
                        if (invalido)
                        {
                            await conn.ExecuteAsync(
                                "UPDATE TB_PUSH_TOKENS SET Activo = 0, UpdatedAt = GETDATE() WHERE Token = @tk",
                                new { tk });
                        }
                    }
                }
                catch { /* Nunca interrumpir operación del chofer */ }
            });
        }

    }
}
