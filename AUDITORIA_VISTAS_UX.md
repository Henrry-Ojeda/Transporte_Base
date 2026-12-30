# Auditoría Vista por Vista — Reorganización y Optimización UX (`TrazaLac_Base`)

## Personalidad y Criterio Rector
> **Rol activo:** **Experto en Software de Transporte/Logística y Diseño Web (UX/UI)**.
>
> **Cómo se audita cada vista:**
> - **Criterio operativo primero:** cada pantalla tiene **una sola misión clara** dentro del ciclo logístico (Planificar ➔ Recolectar ➔ Recepcionar ➔ Conciliar ➔ Liquidar ➔ Cobrar). Todo lo que pertenezca a otra fase se elimina o se enlaza, nunca se duplica.
> - **Decisión experta, no menús pasivos:** no ofrecer listas abiertas de "opción A / B / C" cuando existe una solución claramente superior. Analizar la vista a fondo, emitir un **veredicto concreto y justificado** (jerarquía visual, densidad de información, redundancias, rendimiento y responsive) y pedir aprobación directa para ejecutar.
> - **Diseño web limpio y de alta densidad útil:** cero barras sobrecargadas, cero bloques repetidos, acciones primarias claras (1 CTA principal + acciones secundarias agrupadas), tablas con `<DataTable />` y selectores con `<SearchableSelect />`.
> - **Vistas + Modales siempre juntos:** cada auditoría revisa obligatoriamente tanto la pantalla principal como **todos los modales** que se abren desde ella (alto contraste en cabeceras oscuras y botones `×`, cero campos/marcas duplicados, grids balanceados sin filas huérfanas y valores vacíos en gris discreto).

**Objetivo:** Revisar el sistema **vista por vista** para simplificar, reorganizar y optimizar cada pantalla de modo que muestre **únicamente lo necesario**, eliminando información repetida entre vistas, reduciendo sobrecarga visual y evitando consultas redundantes.

**Dinámica de trabajo (acordada con el usuario):**
1. Revisamos **una vista a la vez** en orden (o la que indique el usuario).
2. Antes de editar código, diagnosticamos qué tiene la vista hoy, qué información se repite con otras vistas y proponemos qué quitar/reorganizar.
3. Solo al aprobar los cambios de esa vista, los implementamos, verificamos (`npm run build`) y actualizamos su estado aquí.
4. Al retomar cualquier sesión futura, leer este archivo junto a `PLAN.md` para continuar exactamente donde quedamos.

**Estados:** `⬜ Pendiente` · `🔍 En revisión` · `🛠️ En progreso` · `✅ Optimizada` · `⏭️ Sin cambios`

---

## Progreso General: `36 / 36` vistas revisadas — **100% COMPLETADA ✅** *(Grupo 1: 10/10 ✅ · Grupo 2: 7/7 ✅ · Grupo 3: 3/3 ✅ · Grupo 4: 6/6 ✅ · Grupo 5: 7/7 ✅ · Grupo 6: 3/3 ✅)*

### Grupo 1 — Operación Diaria y Control (10 vistas)
| # | Ruta | Archivo | Estado | Resumen / Decisiones |
|---|---|---|---|---|
| 1 | `/dashboard` | `src/modules/dashboard/DashboardPage.tsx` | ✅ Optimizada | 1 bloque dinámico (5 KPIs + barra), 2 tarjetas Compañías, pestaña Gráficos lazy, tarjetas clicables |
| 2 | `/rutas` | `src/modules/operaciones/RecoleccionRutasPage.tsx` | ✅ Optimizada | 1 CTA `+ Iniciar Viaje`, sin pestañas duplicadas, KPIs compactos, acordeón solo-lectura de Finalizados |
| 3 | `/viajes` | `src/modules/operaciones/ViajesTicketsPage.tsx` | ✅ Optimizada | 4 KPIs compactos, sin banner oscuro ni badge `Sistema V2`, reemplazado `+ Iniciar Viaje` por `Rutas en Vivo ↗`, período dinámico (`Semana Activa`, `Este Año`) |
| 4 | `/receptoria` | `src/modules/operaciones/ReceptoriaPage.tsx` | ✅ Optimizada | 2 CTAs en header (+ Entrada Tercero, + Salida/Envío), eliminado dropdown duplicado Vista:, Control Diario sin badges ni fecha repetidos |
| 5 | `/calidad-leche` | `src/modules/operaciones/CalidadLechePage.tsx` | ✅ Optimizada | Alto contraste en badge Principal y KPIs (eliminados `dark:*` conflictivos), check `Fuera de rango` en la misma línea de filtros + `Limpiar` + KPI clicable |
| 6 | `/balance` | `src/modules/operaciones/BalanceLechePage.tsx` | ✅ Optimizada | Eliminado doble buscador, dropdown duplicado de procesos y leyenda repetida; header compacto con selector de semana; 4 tarjetas de proceso compactas; pestaña renombrada a `Control Físico de Tanques` |
| 7 | `/evolucion-fincas` | `src/modules/operaciones/EvolucionFincasPage.tsx` | ✅ Optimizada | Corregido recomendador de cisterna (solo al filtrar 1 ruta + `MarcaModelo · Placa` + carga diferida), KPIs Alza/Descenso clicables, sin badges decorativos ni 404 en consola |
| 8 | `/control-tanques` | `src/modules/operaciones/ControlTanquesPage.tsx` | ✅ Optimizada | Renombrado a `Control Físico de Tanques y Capacidad`; CRUD dinámico de tanques/capacidad (`TB_TANQUES_RECEPTORIA` + modal `Configurar Tanques`); barras de ocupación % y espacio libre en planta |
| 9 | `/logistica` | `src/modules/operaciones/LogisticaRutasPage.tsx` | ✅ Optimizada | Barra de pestañas unificada, `esIntegrado={true}` en Pestaña 2, eliminado botón duplicado a `/planificacion-rutas-choferes` y badges decorativos en Pestaña 1 |
| 10 | `/bufala` | `src/modules/operaciones/BufalaPage.tsx` | ✅ Optimizada | Preselección automática de Semana Activa (sin cargar todo el histórico al entrar), header compacto + botón `Limpiar` |

### Grupo 2 — Catálogos (7 vistas)
| # | Ruta | Archivo | Estado | Resumen / Decisiones |
|---|---|---|---|---|
| 11 | `/fincas` | `src/modules/catalogos/FincasPage.tsx` | ✅ Optimizada | Filtros rápidos `Activas / Inactivas / Todas` (por defecto `Activas`) y `Servicio`, `Precio Prom. Vaca` solo sobre activas con precio >0, KPIs clicables, header compacto |
| 12 | `/propietarios` | `src/modules/catalogos/PropietariosPage.tsx` | ✅ Optimizada | Filtros rápidos `Activos / Inactivos / Todos` (por defecto `Activos`) + `Sin Banco (N)` + `Sin Fincas (N)`, header compacto sin doble `+` |
| 13 | `/conductores` | `src/modules/catalogos/ConductoresPage.tsx` | ✅ Optimizada | Corregida identificación `MarcaModelo` de cisterna, eliminado banner azul duplicado a Usuarios, 4 KPIs compactos y clicables (abre en Activos) |
| 14 | `/camiones` | `src/modules/catalogos/CamionesPage.tsx` | ✅ Optimizada | Corregida lectura/edición de `MarcaModelo` sin duplicar marca, 3 KPIs clicables (`Operativos`, `En Taller`, `Capacidad Flota Activa`), filtro rápido de estado y modal sin año hardcodeado |
| 15 | `/companias` | `src/modules/catalogos/CompaniasPage.tsx` | ✅ Optimizada | Filtro rápido `Operativas / Inactivas / Todas` + filtro y columna **Servicio (`RUTA` / `TRANSPORTE`, `RUTA` por defecto en todas las compañías)** con selector en el modal, ambos modales rediseñados sin `overflow:hidden`, sin doble `+` |
| 16 | `/bancos` | `src/modules/catalogos/BancosPage.tsx` | ✅ Optimizada | Header compacto sin doble `+`, modal rediseñado al sistema unificado (cabecera oscura, fondo sólido, footer separado) |
| 17 | `/empresa` | `src/modules/catalogos/EmpresaPage.tsx` | ✅ Optimizada | Eliminados Tolerancia (módulo `MOD_TOLERANCIA_MERMA` en `/configuracion`) y mockup estático; agregado editor + vista previa en vivo del **Recibo Semanal Personalizado** (`ReciboConfigJson`) conectado a `/liquidaciones` (desglose diario Vaca/Búfala + descarga PNG) |

### Grupo 3 — Flota y Taller (3 vistas)
| # | Ruta | Archivo | Estado | Resumen / Decisiones |
|---|---|---|---|---|
| 18 | `/combustible` | `src/modules/combustible/CombustiblePage.tsx` | ✅ Optimizada | Header compacto (2 CTAs + Actualizar, sin duplicar Ajustar), tanques Gasoil/Gasolina clicables, agregado filtro `<CamionSelect />` + `Limpiar`, y 3 modales unificados (sin `overflow:hidden`, `×` alto contraste, footer separado, cero tecnicismos/hardcodeo) |
| 19 | `/mantenimiento` | `src/modules/mantenimiento/MantenimientoPage.tsx` | ✅ Optimizada | Nueva pestaña **Salud y Evaluación de Flota** por camión activo (viajes, kilometraje, consumo combustible, días en taller, fallas repetidas e índice 0–100 ¿Conservar / Monitorear / Evaluar Venta?), corregido bug `camelCase` en Alertas Preventivas, KPIs precisos y clicables, filtro `Limpiar` y 2 modales rediseñados |
| 20 | `/repuestos` | `src/modules/repuestos/RepuestosPage.tsx` | ✅ Optimizada | Eliminada columna duplicada de categoría, KPIs clicables + filtro rápido `Stock Bajo (N)` + `Limpiar`, filtros de Tipo y `<CamionSelect />` en Kárdex, y 2 modales rediseñados al patrón unificado |

### Grupo 4 — Finanzas, Liquidaciones y Cobranzas (6 vistas)
| # | Ruta | Archivo | Estado | Resumen / Decisiones |
|---|---|---|---|---|
| 21 | `/semanas` | `src/modules/finanzas/SemanasPage.tsx` | ✅ Optimizada | Header limpio (2 CTAs: `+ Nueva Semana` y `Calendario Anual (52 Sem.)` con `Solo Completar Faltantes` integrado en el modal), unificado `PLANTAS RECEPTORAS` ➔ `COMPAÑÍAS DESTINO`, placeholder de año dinámico y botón `×` de alto contraste |
| 22 | `/liquidaciones` | `src/modules/finanzas/LiquidacionesPage.tsx` | ✅ Optimizada | Eliminada triple repetición de la semana, tarjetas `Total/Pagado/Por Pagar` clicables + botón `Limpiar`, recibo visual personalizado desde `/empresa` con desglose diario Vaca/Búfala + `Guardar PDF` / `Guardar PNG` / `Enviar por WhatsApp`, y modales pulidos |
| 23 | `/pagos-nomina` | `src/modules/finanzas/PagosNominaPage.tsx` | ✅ Optimizada | Pestaña **Sueldos y Tabulador** simplificada (`TabuladorNominaPage.tsx` + `TarifasViajesModal.tsx` + Migración `32`): `+ Asignar Sueldo a Usuario`, **Adelantos Pendientes** con amortización automática de cuotas en `Pagar Nómina`, modal **Tarifas por Defecto de Viajes** (Ruta y por cada Compañía), y **detalle editable de viajes por Semana Operativa** para choferes `Por Viajes` / `Mixto` |
| 24 | `/administracion` | `src/modules/finanzas/AdministracionGeneralPage.tsx` | ✅ Optimizada | Header compacto + BCV, eliminado `Precio Transporte ($/L)`, **Esperado vs. Real en Caja** en 5 tarjetas y P&L de 2 columnas, botón **`Detalle`** en Ingresos (modal portal agrupado por compañía/tipo leche con edición inline de precio USD sincronizada con `/abonos-companias` + abonos reales), **Confirmaciones de Entrada y Salida** (3 tramos), corregida merma en viajes `RECEPTORIA_Y_COMPANIA`, abonos reales (`Fecha`/`TipoPago`/`ReferenciaBancaria`), `TRANSPORTE` sin costo compra leche y promedios `Ruta` vs `Transporte` separados |
| 25 | `/adelantos` | `src/modules/finanzas/AdelantosUnificadoPage.tsx` | ✅ Optimizada | Los 9 modales migrados a `createPortal` sin `overflow:hidden` y unificados con cabecera oscura `#0f172a`; `Adelantos Personal` carga todo el personal activo (usuarios + choferes); `Abono Directo` carga todos los adelantos activos (Finca/Receptoría/Personal); `Fincas` y `Receptoría` abren en `Activos`, sin doble `+`, KPIs clicables y botón `Limpiar` |
| 26 | `/abonos-companias` | `src/modules/finanzas/AbonosCompaniasPage.tsx` | ✅ Optimizada | Header compacto limpio (corregido contraste), menú desplegable **Exportar Deudores ▾** (solo compañías `RUTA` con saldo > $0: `Excel` por semana, `Imagen PNG` y `PDF` consolidados 1 fila por compañía + `TOTAL GENERAL`), `Abonar` directo, `Limpiar`, RBAC, BCV por fecha y modales unificados sin `overflow:hidden` |

### Grupo 5 — Reportes y Sistema (7 vistas)
| # | Ruta | Archivo | Estado | Resumen / Decisiones |
|---|---|---|---|---|
| 27 | `/reportes` | `src/modules/sistema/ReportesPage.tsx` | ✅ Optimizada | Header compacto limpio (eliminado banner azul `PARÁMETROS DE BÚSQUEDA`), agregado selector `<SearchableSelect />` de **Semana Operativa** sincronizado con Desde/Hasta + botón `Limpiar`, y los 3 modales (`Detalle Entregas`, `Historial Precios`, `Recibo`) migrados a `createPortal` con `zIndex: 9999` y cabecera oscura `#0f172a` |
| 28 | `/historial-bcv` | `src/modules/sistema/HistorialBcvPage.tsx` | ✅ Optimizada | Nuevo endpoint `POST /api/bcv/sincronizar-faltantes` (consulta `ve.dolarapi.com/v1/historicos/dolares/oficial` y rellena automáticamente todas las fechas faltantes hasta hoy sin duplicar + actualiza cuotas de adelantos activos), botón **`Sincronizar Faltantes BCV`**, corregido bug de fecha local `UTC-4`, nuevo KPI `Variación vs. Tasa Anterior`, eliminada columna estática `USD/VES`, y ambos modales migrados a `createPortal` con cabecera oscura `#0f172a` |
| 29 | `/mi-cuenta` | `src/modules/sistema/MiCuentaPage.tsx` | ✅ Optimizada | Eliminados encabezados y pestañas duplicadas (`esIntegrado={true}`); agregada `FechaNacimiento` en BD/API/UI (con edad calculada) y rediseñadas las tarjetas `Información Personal` y `Seguridad & Contraseña` (sin inputs bloqueados desalineados, botón pill Cambiar/Cancelar y validación en vivo) |
| 30 | `/gestion-data` | `src/modules/data/GestionDataPage.tsx` | ✅ Optimizada | Previsualización migrada a `<DataTable />` con buscador, paginador y pills clicables (`Todos`/`Listos`/`Con errores`); botones contextuales por entidad (`Exportar/Plantilla {entidad}`); dropzone con drag-over y modo compacto al cargar archivo; unificado `Compañías Destino` y formato `$` en `Precio Búfala` |
| 31 | `/usuarios` | `src/modules/sistema/UsuariosPage.tsx` | ✅ Optimizada | Franja de 3 KPIs clicables (`Total`/`Activos`/`Inactivos`) + filtro `<SearchableSelect />` de Rol + `Limpiar`; los 3 modales migrados a `createPortal` sin `overflow:hidden` con botón `×` de alto contraste; campo `Banco` en `<SearchableSelect />` desde catálogo; corregido `@username` y unificado mínimo de 4 caracteres en *Actualizar Contraseña* |
| 32 | `/permisos` | `src/modules/sistema/PermisosPage.tsx` | ✅ Optimizada | 100% dinámico y simple: menú `+ Módulo / Acción` + botón `+ Acción` en cada fila de la Matriz; Nuevo Rol selecciona automáticamente el rol y sincroniza `/usuarios`; Nuevo Módulo crea las 4 acciones base en 1 clic y ya no oculta módulos con 0 permisos; contador `X/Y` + filtros (`Todos`/`Con acceso`/`Sin acceso`) + `Limpiar`; cero hardcodeo en Métricas Dashboard; los 3 modales en `createPortal` con cabecera oscura `#0f172a` |
| 33 | `/configuracion` | `src/modules/sistema/ConfiguracionPage.tsx` | ✅ Optimizada | Unificado a 1 solo CTA `Guardar Parámetros` (eliminados 2 botones duplicados); eliminados fallbacks hardcodeados en *Tipos de Leche* y *Módulos de Navegación* con estados de carga reales; badge dinámico de vigencia real en *Licencia*; tabla de *Revertir Pagos por Semana* migrada a `<DataTable />` con selección múltiple |

### Grupo 6 — App Móvil y Acceso (3 vistas)
| # | Ruta | Archivo | Estado | Resumen / Decisiones |
|---|---|---|---|---|
| 34 | `/movil` | `src/modules/movil/AppMovilPage.tsx` | ⏭️ Sin cambios | PWA móvil legacy en transición hacia App Móvil Expo (decisión de producto: no invertir cambios aquí) |
| 35 | `/login` | `src/modules/auth/LoginPage.tsx` | ✅ Optimizada | Logo dinámico del tenant desde `getTenantInfo()`, contraste completo en Modo Oscuro (título, pestañas e inputs) y `QrDescargaAppModal` migrado a `createPortal` |
| 36 | `/descargar-app` | `src/modules/auth/DescargarAppPage.tsx` | ✅ Optimizada | Logo dinámico del tenant en cabecera y enlace discreto `← Ir al inicio de sesión` |

---

## Bitácora de Decisiones por Vista

### Vista #1 — `/dashboard` (`DashboardPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Eliminado / simplificado:**
  - Colapsados los Bloques 1 (Ruta), 2 (Transporte) y 3 (Consolidado) en **un solo bloque dinámico de 5 tarjetas + 1 barra de balance** gobernado por el filtro `Todos | Ruta | Transporte` (de 15 tarjetas + 3 barras ➔ 5 tarjetas + 1 barra).
  - En *Total Recolectado* (Consolidado) se muestra el desglose discreto `Ruta: X L · Transp: Y L`.
  - Quitada la tarjeta repetida `Total Despachado Receptoría` del Bloque de Compañías (quedan 2 tarjetas: `Total Recibido en Compañías` y `Balance / Variación Compañías`).
  - Separados los gráficos a una 2da pestaña **`Gráficos Analíticos`** con carga diferida (`enabled: vistaTab === 'graficos'` en `dashboardAvanzado`), eliminando el gráfico redundante *Ruta vs. Transporte*.
  - Tarjetas convertidas en atajos clicables hacia `/viajes`, `/balance` y `/receptoria`.

### Vista #2 — `/rutas` (`RecoleccionRutasPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Centro de Operación en Vivo de Camiones en Ruta (Planificación pertenece a `/logistica`; auditoría/edición de cerrados pertenece a `/viajes`).
- **Cambios aplicados:**
  - Eliminada la barra de 3 pestañas duplicadas (`1. Planificación Flota` y `3. Detalle Fincas`) y el botón duplicado `Planificar Flota (15 Días)` del encabezado, reemplazados por accesos discretos `Planificación ↗` (`/logistica?tab=planificacion`) y `Control de Viajes ↗` (`/viajes`).
  - Jerarquía clara en el header: 1 CTA principal **`+ Iniciar Viaje`**, y herramientas SuperAdmin (*Importar Excel* + *Carga Masiva/OCR*) agrupadas en un menú desplegable compacto **`Carga Masiva ▾`**.
  - Franja ejecutiva compacta de 4 KPIs (ganando espacio vertical para ver camiones activos en el primer pantallazo).
  - Separación de **Activos arriba** (tarjetas operativas completas) y **Finalizados del Día abajo en acordeón colapsado** (filas compactas de 1 línea, solo lectura con `MarcaModelo · Placa` y botón `Ver` Timelapse; cero edición en `/rutas`).
  - **Regla operativa transversal (2026-12-05):** Quitada la opción **Diferir Litros** de los formularios de captura de parada en ruta (Web `/rutas` y PWA `/movil`; confirmado ya ausente en Expo `App.tsx`). Se mantiene intacto en `/viajes`, Liquidaciones y Reportes.

### Vista #3 — `/viajes` (`ViajesTicketsPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Auditoría, Trazabilidad, Revisión de Mermas y Edición Contable de Tickets (iniciar/operar viajes en vivo pertenece exclusivamente a `/rutas`).
- **Cambios aplicados:**
  - Eliminado el botón y modal duplicado **`+ Iniciar Nuevo Viaje`** (y la consulta redundante `getRutasLogistica`), reemplazado por un enlace discreto **`Rutas en Vivo ↗`** (`/rutas`).
  - Eliminados el badge `Sistema V2` y el banner oscuro redundante (`Bitácora General de Viajes y Trazabilidad`) para subir la tabla al primer pantallazo.
  - Compactadas las 6 tarjetas glassmorphism en **4 KPIs ejecutivos** (`Viajes y Estado`, `Volumen Origen`, `Volumen Recibido`, `Merma / Balance`).
  - Reemplazado el botón hardcodeado `Todo 2026` por **`Este Año`** dinámico y agregado acceso rápido **`Semana Activa`** conectado a `getCicloActivo()`.

### Vista #4 — `/receptoria` (`ReceptoriaPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Patio de Descarga y Despacho (recibir camiones en silos, registrar entradas de terceros, emitir salidas a compañías y revisar cuadre diario).
- **Cambios aplicados:**
  - Movidos los 2 botones diarios (**`+ Entrada Tercero`** y **`+ Salida / Envío`**) + enlace **`Balance ↗`** (`/balance`) y botón compacto de refrescar al encabezado.
  - Eliminado el desplegable duplicado `Vista:` que competía con las 3 pestañas (`1. Entradas a Silos`, `2. Salidas a Compañías`, `3. Control Diario`).
  - Barra única compacta de filtros (`Fecha + Hoy + Todas + Buscador`) junto a una sola franja de resumen (`Entradas / Salidas / Stock Día`).
  - Mantenida la pestaña `3. Control Diario` para consulta rápida del operador, pero eliminando los 3 badges y el input de Fecha que estaban duplicados dentro de la tarjeta.

### Vista #5 — `/calidad-leche` (`CalidadLechePage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Control de Calidad de Leche (exámenes Lactoscan por Ticket/Finca y perfiles Mín/Máx configurables).
- **Cambios aplicados:**
  - Corregido el bajo contraste de textos (eliminadas clases `dark:*` conflictivas en badge `Principal:`, KPIs, badges de resultado y métricas) para lectura nítida sobre fondo claro; evitado el texto `—%` cuando no hay datos.
  - Alineado el checkbox **`Fuera de rango`** en la **misma línea horizontal** que los filtros (`Desde`, `Hasta`, `Nivel`, `Finca`, `Chofer`, `Resultado`), agregando etiqueta `Resultado` faltante y botón **`Limpiar`** cuando hay filtros activos.
  - Convertida la tarjeta **`Fuera de Rango`** en filtro clicable, compactado el encabezado al estándar del sistema y dinamizado el año del placeholder.

### Vista #6 — `/balance` (`BalanceLechePage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Auditoría volumétrica semanal litro a litro, procesos 1–4, merma consolidada y cuadratura de tanques.
- **Cambios aplicados:**
  - Eliminados el buscador duplicado (`Búsqueda en Vivo`), el dropdown duplicado `Filtrar por Proceso`, los badges repetidos del header y la leyenda redundante sobre la tabla.
  - Header compacto con selector de **Ciclo / Semana** integrado en una sola fila junto a `Exportar` y `Actualizar`.
  - Compactadas las 4 tarjetas de proceso (clicables para filtrar, con botón `Mostrar todos`).
  - Pestaña 2 renombrada de `Formulario Silos-01` a **`Control Físico de Tanques`**.

### Vista #7 — `/evolucion-fincas` (`EvolucionFincasPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Auditoría quincenal de producción por finca y validación de capacidad de cisterna por ruta.
- **Cambios aplicados:**
  - Corregido el **Recomendador de Cisterna**: ahora aparece solo al filtrar una ruta logística específica (evitando falsas alertas de sobrecarga al sumar toda la empresa), muestra `MarcaModelo · Placa` y difiere la consulta de camiones/mantenimientos hasta seleccionar una ruta.
  - Convertidas las tarjetas **`Fincas en Descenso`** y **`Fincas en Alza`** en filtros clicables de la tabla.
  - Eliminados badges decorativos del header, indicador redundante `Solo Fincas Activas`, estado muerto `temporadaManual` y el 404 en consola (`/ciclos/activo` ➔ `finanzasApi.getCicloActivo()`).

### Vista #8 — `/control-tanques` (`ControlTanquesPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Control Físico Diario de Tanques, Capacidad Instalada y Ocupación en Planta (integrado en pestaña 2 de `/balance`).
- **Cambios aplicados:**
  - Eliminado el hardcodeo `Tanque 1..4 + Silo` y el nombre `Formulario Silos-01`.
  - Creada tabla `TB_TANQUES_RECEPTORIA` + columna `LecturasTanquesJson` en `TB_CONTROL_TANQUES_DIARIO` (Migración 30) y endpoints CRUD `/api/receptoria/tanques`.
  - Botón **`⚙ Configurar Tanques`** con modal CRUD (agregar, renombrar, editar capacidad/tipo de leche/orden, activar/desactivar o eliminar tanques) sin agregar ítems al menú lateral.
  - Medidor global de **Capacidad Instalada**, **Ocupación Estimada (%)** y **Espacio Libre Hoy**, más barras de llenado por tanque en Apertura y Cierre.

### Vista #9 — `/logistica` (`LogisticaRutasPage.tsx` + `RutasLogisticaPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Centro de Planificación Logística (Circuitos Base, Planificación Diaria Rutas-Choferes y Mapa GPS).
- **Cambios aplicados:**
  - Barra de pestañas estandarizada y activado `esIntegrado={true}` en `PlanificacionRutasChoferesPage` para eliminar doble encabezado dentro de `/logistica`.
  - Eliminado el botón redundante `Planificación Rutas-Choferes` en Pestaña 1 (que sacaba al usuario del contenedor de pestañas) y los 2 badges decorativos del encabezado, dejando **`+ Nueva Ruta`** como CTA principal único.
  - **Mejora transversal fincas activas (`catalogos.api.ts` + `RutasLogisticaPage.tsx`):** eliminado override de `localStorage` sobre `activo` (BD es única fuente de verdad en todo el sistema); en *Fincas sin Ruta* se eliminó el promedio inventado (`promedioGlobalReferencia`) para mostrar `0 Lts/d` reales y se agregó la columna **Servicio** (`RUTA`, `TRANSPORTE`, `RUTA + TRANSPORTE`).

### Vista #10 — `/bufala` (`BufalaPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Trazabilidad especializada de Leche de Búfala (módulo SaaS `MOD_LECHE_BUFALA`).
- **Cambios aplicados:**
  - Preselección automática de la **Semana Activa** al entrar (manteniendo opción manual `Ver Todos los Ciclos`).
  - Header compacto sin badge decorativo `CONTROL ESPECIALIZADO` y botón **`Limpiar`** automático cuando hay filtros activos.

### Vista #11 — `/fincas` (`FincasPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Catálogo maestro de Fincas Ganaderas, precios por litro y estado operativo.
- **Cambios aplicados:**
  - Agregada barra compacta de filtros rápidos **`Estado: Activas / Inactivas / Todas`** (por defecto `Activas`) y **`Servicio: Todos / Ruta / Transporte / Dual`**.
  - Corregido el cálculo de **`Precio Prom. Vaca`** para promediar exclusivamente fincas activas con `precioLitroUSD > 0`.
  - KPIs `Total Fincas` y `Fincas Activas` clicables y encabezado compacto.
  - **Coordenadas GPS en ambos lados:** siempre disponibles en el modal Crear/Editar (sin bloqueo por `MOD_MAPA_RUTAS`) y visibles en la tabla bajo `NOMBRE FINCA / GPS` con enlace directo a Google Maps + pill rápido `Sin GPS (N)`.

### Vista #12 — `/propietarios` (`PropietariosPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Catálogo de Propietarios/Productores, múltiples cuentas bancarias y agrupación de fincas.
- **Cambios aplicados:**
  - Agregados filtros rápidos **`Activos / Inactivos / Todos`** (por defecto `Activos`), **`Sin Banco (N)`** y **`Sin Fincas (N)`** para auditoría previa a liquidación.
  - Header compacto y eliminado el doble `+` en el botón `Nuevo Propietario`.

### Vista #13 — `/conductores` (`ConductoresPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Directorio operativo de conductores, cisterna habitual, esquema de pago y datos bancarios.
- **Cambios aplicados:**
  - Corregida la visualización del camión asignado para leer `marcaModelo` real desde `TB_CAMIONES`.
  - Eliminado el banner azul gigante repetitivo hacia `/usuarios` (integrado como enlace discreto en el subtítulo).
  - Compactados los 4 KPIs y hechos clicables (`Total`, `Activos`, `Con Cisterna`, `Sin Cisterna`, abriendo en `Activos`).
  - **Modal `Ver Ficha` rediseñado:** alto contraste en cabecera oscura (`C.I:` y botón `×`), deduplicación de marca/modelo (`Mack R-600 Super`), grid 4 cols balanceado y valores vacíos en cursiva gris discreta.

### Vista #14 — `/camiones` (`CamionesPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Catálogo de vehículos cisterna, capacidad, odómetro y estado operativo.
- **Cambios aplicados:**
  - Corregida visualización, búsqueda y edición de `MarcaModelo` (eliminando duplicaciones tipo `Mack Mack`).
  - Agregados 3 KPIs clicables (`Unidades Operativas`, `En Mantenimiento`, `Capacidad Flota Activa`) + filtro rápido de estado.
  - Modal de camión limpiado (año placeholder dinámico).
  - **Rediseño integral de modales (global + vistas #1–#15):** corregida causa raíz en `index.css` (modales `.content-card` ya no se ven grises translúcidos ni oscurecen textos sobre cabeceras oscuras); rediseñados completamente los modales de `CamionesPage`, `ConductoresPage`, `BalanceLechePage` (Stock Inicial), `PropietariosPage` (Asignar Fincas) y `CompaniasPage` (Crear/Editar + Precio).

### Vista #15 — `/companias` (`CompaniasPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Catálogo de Compañías & Plantas Receptoras, tarifas base y ciclo semanal de corte.
- **Cambios aplicados:**
  - Agregado filtro rápido **`Operativas / Inactivas / Todas`** (abre en `Operativas`) y corregido doble `+` en `Nueva Compañía`.
  - Rediseñados ambos modales (`Crear/Editar Compañía` y `Actualizar Precio`) con fondo blanco sólido, cabecera oscura de alto contraste, scroll interno seguro para los `<SearchableSelect />` de ciclo semanal y footer separado.

### Vista #16 — `/bancos` (`BancosPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Catálogo de entidades bancarias nacionales y códigos de 4 dígitos.
- **Cambios aplicados:** Header compacto sin doble `+` y modal `Registrar / Editar Banco` rediseñado al estándar unificado (cabecera oscura, fondo blanco sólido, footer separado).

### Vista #17 — `/empresa` (`EmpresaPage.tsx`) — ✅ Optimizada (2026-12-05)
- **Misión única:** Configuración fiscal, logotipo, tolerancia de merma y previsualización en vivo del membrete.
- **Cambios aplicados:** Eliminado el 2do botón `Guardar` duplicado (dejando 1 solo CTA respetando `canEdit`), eliminados `TB_EMPRESA_CONFIG` y badge decorativo `OFICIAL`, y agrupados `Correo` + `Tolerancia de Merma` en una sola fila.
