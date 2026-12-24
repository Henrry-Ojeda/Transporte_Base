using System;
using System.Collections.Generic;
using TrazaLac.Core.DTOs;
using TrazaLac.Infrastructure.Repositories;
using TrazaLac.Infrastructure.Services;
using Xunit;

namespace TrazaLac.Tests
{
    public class ChatRepositoryAnaliticaTests
    {
        [Fact]
        public void ExtraerRangoFechas_Por7DiasPorUnMes_Devuelve28DiasYNoSolo7()
        {
            var hoy = new DateTime(2026, 12, 22);
            var cicloIni = new DateTime(2026, 12, 21);
            var cicloFin = new DateTime(2026, 12, 27);

            string msg = "sacame un promedio de la FINCA CANAIMA por 7 dias por un mes, es decir, 4 promedios de litros de leche del ultimo mes";
            var (desde, hasta, etiqueta) = ChatRepository.ExtraerRangoFechas(msg, msg.ToLowerInvariant(), cicloIni, cicloFin, hoy);

            Assert.Equal(new DateTime(2026, 11, 25), desde);
            Assert.Equal(new DateTime(2026, 12, 22), hasta);
            Assert.Contains("28", etiqueta);
            Assert.Equal(7, ChatRepository.DetectarTamanoBloqueDias(msg.ToLowerInvariant()));
        }

        [Fact]
        public void ExtraerRangoFechas_UltimoMesYUltimas4SemanasYMesPasado()
        {
            var hoy = new DateTime(2026, 12, 22);
            var cicloIni = new DateTime(2026, 12, 21);
            var cicloFin = new DateTime(2026, 12, 27);

            var rMes = ChatRepository.ExtraerRangoFechas("litros del ultimo mes", "litros del ultimo mes", cicloIni, cicloFin, hoy);
            Assert.Equal(new DateTime(2026, 11, 23), rMes.Desde);
            Assert.Equal(hoy, rMes.Hasta);

            var r4Sem = ChatRepository.ExtraerRangoFechas("ultimas 4 semanas", "ultimas 4 semanas", cicloIni, cicloFin, hoy);
            Assert.Equal(new DateTime(2026, 11, 25), r4Sem.Desde);
            Assert.Equal(hoy, r4Sem.Hasta);

            var rPasado = ChatRepository.ExtraerRangoFechas("mes pasado", "mes pasado", cicloIni, cicloFin, hoy);
            Assert.Equal(new DateTime(2026, 11, 1), rPasado.Desde);
            Assert.Equal(new DateTime(2026, 11, 30), rPasado.Hasta);
        }

        [Fact]
        public void CalcularPromediosPorBloques_28DiasEn4BloquesDe7Dias_CalculaExacto()
        {
            var desde = new DateTime(2026, 11, 25);
            var hasta = new DateTime(2026, 12, 22);
            var series = new List<(DateTime Dia, decimal Litros)>();

            // Bloque 1: 7 días x 100 L = 700 L (prom 100/día)
            for (int i = 0; i < 7; i++) series.Add((desde.AddDays(i), 100m));
            // Bloque 2: 5 días x 140 L = 700 L (prom cal 100, prom activo 140)
            for (int i = 7; i < 12; i++) series.Add((desde.AddDays(i), 140m));
            // Bloque 3: 7 días x 200 L = 1400 L (prom 200)
            for (int i = 14; i < 21; i++) series.Add((desde.AddDays(i), 200m));
            // Bloque 4: 0 registros -> 0 L
            var bloques = ChatRepository.CalcularPromediosPorBloques(series, desde, hasta, 7);

            Assert.Equal(4, bloques.Count);
            Assert.Equal(700m, bloques[0].TotalLitros);
            Assert.Equal(100m, bloques[0].PromedioCalendario);
            Assert.Equal(100m, bloques[0].PromedioDiaActivo);

            Assert.Equal(700m, bloques[1].TotalLitros);
            Assert.Equal(5, bloques[1].DiasConRecoleccion);
            Assert.Equal(100m, bloques[1].PromedioCalendario);
            Assert.Equal(140m, bloques[1].PromedioDiaActivo);

            Assert.Equal(1400m, bloques[2].TotalLitros);
            Assert.Equal(200m, bloques[2].PromedioCalendario);

            Assert.Equal(0m, bloques[3].TotalLitros);
            Assert.Equal(0, bloques[3].DiasConRecoleccion);
            Assert.Equal(0m, bloques[3].PromedioDiaActivo);
        }

        [Fact]
        public void CoincideNombreFinca_ReconoceConYSinPrefijoFinca()
        {
            Assert.True(ChatRepository.CoincideNombreFinca("FINCA CANAIMA", "promedio de canaima por un mes"));
            Assert.True(ChatRepository.CoincideNombreFinca("CANAIMA", "promedio de la finca canaima por 7 dias"));
            Assert.True(ChatRepository.CoincideNombreFinca("LA CANAIMA", "litros de finca canaima"));
            Assert.False(ChatRepository.CoincideNombreFinca("EL ROBLE", "promedio de finca canaima"));
        }

        [Fact]
        public void SqlSeguroHelper_AdminTieneAccesoTotalABDNego_PeroBloqueaEscrituraYSecretos()
        {
            var admin = new ChatUserContextDto { EsAdmin = true, PuedeFinanzas = true, PuedeSistema = true, Rol = "ADMIN" };
            Assert.True(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_FINCAS", admin));
            Assert.True(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_RUTAS_RECOLECCION", admin));
            Assert.True(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_GASTOS_OPERATIVOS", admin));
            Assert.True(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_SEGUIMIENTO_FINCAS", admin));
            Assert.False(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_PARAMETROS_SISTEMA", admin));
            Assert.False(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("__SCHEMAVERSIONS", admin));

            var tablas = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "TB_FINCAS", "TB_RUTAS_RECOLECCION", "TB_USUARIOS" };

            var ok = ChatSqlSeguroHelper.ValidarSqlSoloLectura(
                "WITH Sem AS (SELECT FincaId, SUM(Litros) AS Lts FROM TB_RUTAS_RECOLECCION GROUP BY FincaId) SELECT TOP 10 f.Nombre, s.Lts FROM Sem s INNER JOIN TB_FINCAS f ON f.Id = s.FincaId ORDER BY s.Lts DESC",
                tablas,
                admin);
            Assert.True(ok.Valido, ok.Motivo);

            // Bloquea escritura, stacked queries, cross-DB y columnas secretas
            Assert.False(ChatSqlSeguroHelper.ValidarSqlSoloLectura("DELETE FROM TB_FINCAS", tablas, admin).Valido);
            Assert.False(ChatSqlSeguroHelper.ValidarSqlSoloLectura("SELECT * FROM TB_FINCAS; DROP TABLE TB_FINCAS", tablas, admin).Valido);
            Assert.False(ChatSqlSeguroHelper.ValidarSqlSoloLectura("SELECT PasswordHash FROM TB_USUARIOS", tablas, admin).Valido);
            Assert.False(ChatSqlSeguroHelper.ValidarSqlSoloLectura("SELECT TwoFactorSecret FROM TB_USUARIOS", tablas, admin).Valido);
            Assert.False(ChatSqlSeguroHelper.ValidarSqlSoloLectura("SELECT * FROM DB_OTRA.dbo.TB_FINCAS", tablas, admin).Valido);
            Assert.False(ChatSqlSeguroHelper.ValidarSqlSoloLectura("SELECT * FROM TB_PARAMETROS_SISTEMA", tablas, admin).Valido);
        }

        [Fact]
        public void SqlSeguroHelper_NoAdminBloqueaTablasYColumnasFinancieras()
        {
            var chofer = new ChatUserContextDto
            {
                EsAdmin = false,
                Rol = "CHOFER",
                PuedeRutas = true,
                PuedeFinanzas = false,
                PuedeCobranzas = false,
                PuedeLiquidaciones = false,
                PuedeGastos = false
            };

            Assert.True(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_RUTAS_RECOLECCION", chofer));
            Assert.True(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_FINCAS", chofer));
            Assert.False(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_PAGOS_LIQUIDACION", chofer));
            Assert.False(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_ADELANTOS", chofer));
            Assert.False(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_ABONOS_COMPANIAS", chofer));
            Assert.False(ChatSqlSeguroHelper.EsTablaPermitidaParaUsuario("TB_GASTOS_OPERATIVOS", chofer));

            var tablasChofer = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "TB_FINCAS", "TB_RUTAS_RECOLECCION" };
            Assert.True(ChatSqlSeguroHelper.ValidarSqlSoloLectura("SELECT TOP 10 f.Nombre, SUM(r.Litros) AS TotalLitros FROM TB_RUTAS_RECOLECCION r INNER JOIN TB_FINCAS f ON f.Id = r.FincaId GROUP BY f.Nombre", tablasChofer, chofer).Valido);
            Assert.False(ChatSqlSeguroHelper.ValidarSqlSoloLectura("SELECT Nombre, PrecioLitroUSD FROM TB_FINCAS", tablasChofer, chofer).Valido);
            Assert.False(ChatSqlSeguroHelper.ValidarSqlSoloLectura("SELECT * FROM TB_ADELANTOS", tablasChofer, chofer).Valido);
        }
    }
}
