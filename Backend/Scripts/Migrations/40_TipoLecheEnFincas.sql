-- Migración 40: Columna explícita TipoLeche en TB_FINCAS ('VACA' | 'BUFALA' | 'AMBOS')
-- Corrige pérdida visual y funcional de fincas configuradas como "Solo Búfala".

IF COL_LENGTH('dbo.TB_FINCAS', 'TipoLeche') IS NULL
BEGIN
    ALTER TABLE dbo.TB_FINCAS
    ADD TipoLeche NVARCHAR(20) NOT NULL
        CONSTRAINT DF_TB_FINCAS_TipoLeche DEFAULT 'VACA';
END
GO

UPDATE dbo.TB_FINCAS
SET TipoLeche = CASE
    WHEN ISNULL(TieneDosTiposLeche, 0) = 1 THEN 'AMBOS'
    WHEN ISNULL(PrecioBufalaLitroUSD, 0) > 0 AND ISNULL(PrecioLitroUSD, 0) <= 0 THEN 'BUFALA'
    ELSE UPPER(ISNULL(NULLIF(LTRIM(RTRIM(TipoLeche)), ''), 'VACA'))
END
WHERE TipoLeche IS NULL
   OR LTRIM(RTRIM(TipoLeche)) = ''
   OR (ISNULL(TieneDosTiposLeche, 0) = 1 AND UPPER(TipoLeche) <> 'AMBOS');
GO
