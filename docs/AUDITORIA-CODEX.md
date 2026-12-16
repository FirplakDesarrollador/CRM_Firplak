# Auditoría del CRM de Firplak

15 de diciembre de 2026 · Revisión de Codex

Empezaría por proteger las cifras que usa el equipo comercial. Después optimizaría Pronóstico y simplificaría el trabajo del asesor desde el celular.

## Seguimiento de los hallazgos

Cada casilla corresponde a uno de los siete casos detallados en la primera sección. Al resolverlo, anotar la prueba de regresión y el enlace al cambio.

- [x] 1. Separar COP y USD en los informes y el CSV. Prueba: `tests/e2e/ventas.spec.ts` (informe por moneda y CSV). En local, sin publicar.
- [x] 2. Mantener la misma cuenta en la oportunidad y sus cotizaciones. Se bloquea, salvo quien maneja clientes y solo con borradores, que se trasladan. Prueba: `scripts/test-db.mjs` («una oportunidad con cotizaciones no cambia de cuenta…»). En local, sin publicar.
- [ ] 3. Evitar ofertas duplicadas al reintentar el envío directo a SAP.
- [x] 4. Convertir prospectos internacionales con valores en USD. Prueba: `scripts/test-db.mjs` («el hoy de la base…»). En local, sin publicar.
- [x] 5. Distinguir los errores de consulta de una cifra en cero. Prueba: `tests/e2e/sap-ventas.spec.ts` («si la consulta falla al filtrar…»); Pronóstico e Inicio sin prueba automática. En local, sin publicar.
- [x] 6. Unificar el corte de tareas y cierres con la hora de Bogotá. Prueba: `scripts/test-db.mjs` («el hoy de la base…»). En local, sin publicar.
- [x] 7. Evitar la descarga de informes incompletos. Corregido el error de consulta y el aviso de registros faltantes; el resumen sigue calculándose sobre un máximo de 20.000 filas. En local, sin publicar.

## Alcance y resultados

Rama `codex/migraciones-seguras` · [d56785c](https://github.com/FirplakDesarrollador/CRM_Firplak/tree/d56785c8a37897f85453c029944a18fe4fd2526d). Al comparar las ramas, `main` apuntaba a la misma revisión. Se analizó el CRM completo, no solo los cambios de migraciones.

> **264 comprobaciones de base de datos superadas · 156 de 156 pruebas de navegador superadas en 5 min 4 s · Compilación y lint correctos en copia limpia.** Los casos adicionales de esta auditoría detectaron problemas fuera de esa cobertura.

Pruebas en una copia aislada con el código versionado, datos de demostración y servicios simulados. Consulta de producción limitada a lectura, con estadísticas agregadas. Sin escrituras en Supabase de producción, envíos a SAP real, cambios de código en la rama ni pruebas de carga sobre usuarios reales.

Los enlaces de código llevan al commit auditado en GitHub y requieren acceso al repositorio. Las capturas contienen datos de demostración. Las propuestas y los objetivos de rendimiento están pendientes de implementación y validación.

## 01. Funciones que corregiría

Orden sugerido por impacto comercial. Los resultados de laboratorio confirman el comportamiento del código en esas condiciones. No demuestran que hayan ocurrido incidentes con clientes reales.

### 1. Pesos y dólares terminan en una sola suma

**Alta · Motor de informes con datos simulados**

Ejecuté el motor y el exportador de informes de pedidos y cotizaciones con dos filas. Al sumar el total neto de **1.000.000 COP y 1.000 USD** obtuve **1.001.000** en ambos objetos. El CSV tampoco aclara la moneda. El motor acumula el número y el componente de pantalla presenta importes como millones de COP.

**Propuesta.** Separar totales y promedios por moneda de forma predeterminada. Si gerencia necesita un consolidado, definir la TRM y la fecha con Finanzas, mostrar ambas y conservar la moneda original. Si falta la tasa, marcar el consolidado como pendiente. Aplicar la misma regla en pantalla y CSV.

[Motor](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/reports/engine.ts#L85) · [Cotizaciones](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/objects/quotes.ts#L69) · [Pedidos](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/objects/orders.ts#L70) · [Presentación](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/components/reports/ReportResults.tsx#L26)

### 2. Cambiar de cuenta deja una cotización ligada al cliente anterior

**Alta · Base de datos local**

Creé una oportunidad y una cotización para A. Al cambiar la oportunidad a B, del mismo canal y mercado, la base aceptó el cambio y la cotización siguió facturando a A. La regla comprueba la cuenta al crear o cambiar la cotización. Falta la comprobación en sentido inverso.

**Propuesta.** Bloquear el cambio en la base cuando haya documentos vinculados y explicar el motivo en la ficha. Si se requiere trasladar borradores, hacerlo en una única operación que revise contacto, direcciones, precios y moneda. Conservar el historial de documentos emitidos.

[Validación actual](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/supabase/migrations/20261201000100_channels_pricing_billing.sql#L262) · [Campo Cuenta](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/objects/opportunities.ts#L35) · [Prueba existente al cotizar](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/tests/e2e/ventas.spec.ts#L430)

### 3. Reintentar un envío puede duplicar la oferta en SAP

**Alta si se usa el envío directo · SAP simulado**

Simulé que SAP crea la oferta y que falla el guardado del número en el CRM. La función de envío directo devolvió éxito. Al repetir el envío del mismo pedido, el simulador creó una segunda oferta. Esto afecta a la ruta opcional de integración directa. No verifiqué que esté habilitada en producción.

**Propuesta.** Reservar el envío una sola vez por pedido, guardar una referencia única que también pueda consultarse en SAP y comprobar el resultado de la actualización local. Ante un resultado incierto, mostrar «Pendiente de conciliación» y buscar la oferta antes de reenviar.

[Envío y guardado](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/sap/quotations.ts#L45) · [Acción manual](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/sap/actions.ts#L16)

### 4. Convertir un prospecto internacional con valor estimado falla

**Alta · Base de datos local**

Para Internacional y Canal Distribución, convertir con valor 1.000 devolvió «La cuenta es del mercado Internacional: indica el valor en USD». Con cero permitió crear la oportunidad en USD. El formulario pide COP y la función envía el importe al campo de pesos.

**Propuesta.** Resolver la moneda con la cuenta destino, incluso si ya existe. Pedir USD cuando corresponda, guardar el valor original y usar la regla de conversión vigente de oportunidades. Probar las variantes de cuenta nueva y existente.

[Formulario](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/app/(crm)/prospectos/%5Bid%5D/convertir/ConvertForm.tsx#L83) · [Conversión](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/records/phase2-actions.ts#L85) · [Inserción SQL](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/supabase/migrations/20270208000100_business_unit_sap_customers.sql#L177)

### 5. Una consulta fallida puede parecer un cero o conservar cifras anteriores

**Alta · Revisión de código**

Pronóstico convierte una respuesta nula en una serie vacía que suma cero. Ventas SAP aplica la nueva selección antes de terminar la consulta y conserva el resumen anterior si falla. En Inicio, un fallo también puede sustituir la facturación por las ventas ganadas del CRM, con otra etiqueta.

**Propuesta.** Distinguir «sin datos», «cero», «sin acceso» y «error». Confirmar filtros y resultados juntos, descartar respuestas antiguas y ofrecer reintento. Si se conserva el último dato válido, mostrar su hora, fuente y filtros. Validar con errores simulados y cambios rápidos de filtro.

[Pronóstico](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/app/(crm)/pronostico/page.tsx#L482) · [Filtros SAP](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/components/sap/SapSalesExplorer.tsx#L229) · [Inicio](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/app/(crm)/inicio/page.tsx#L40)

### 6. Las tareas de hoy pueden vencer cinco horas antes

**Media · Base local y navegador**

Por la noche en Colombia, el indicador marcó **2 vencidas** y la agenda mostró **1 vencida y 1 para hoy**. Desde las 7 p. m. hasta la medianoche, la fecha UTC del servidor va un día por delante. El cálculo de cierres vencidos usa la misma condición.

**Propuesta.** Calcular el día comercial con `America/Bogota` en ambas capas. Probar a las 18:59, 19:00, 23:59 y 00:00, incluidos cambios de mes y año.

[Contadores](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/supabase/migrations/20261113000100_phase16_revenue_splits.sql#L351) · [Fecha de la interfaz](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/format.ts#L144) · [Tareas](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/components/activities/ActivityItem.tsx#L54)

### 7. El CSV puede parecer completo aunque falten registros

**Media · Exportador con respuestas simuladas**

Con 20.001 filas declaradas y 20.000 devueltas, la interfaz tiene una advertencia, pero la exportación del resumen devolvió éxito y un total de 20.000 sin indicarlo. Al simular un error de consulta devolvió un CSV con solo el encabezado y estado HTTP 200.

**Propuesta.** Detener la descarga si hay un error o faltan filas. Calcular el resumen sobre todo el conjunto autorizado en SQL. Mantener la paginación para el detalle y validar que el recuento coincida con la exportación.

[Límite real](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/records/data.ts#L130) · [Generación del CSV](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/app/api/informes/export/route.ts#L20)

## 02. Dónde se espera más

### Consultas reales a Supabase · 24 horas antes de la revisión

Tiempo de respuesta del origen registrado por la API de Supabase, en milisegundos. La mediana describe la experiencia típica. El p95 es el tiempo por debajo del cual termina aproximadamente el 95 % de las solicitudes. En muestras pequeñas es sensible a unos pocos casos.

| Consulta | Casos | Mediana | p95 | Máximo |
| --- | ---: | ---: | ---: | ---: |
| Pronóstico real | 35 | 1012 | 1945 | 2202 |
| Ventas SAP | 93 | 62 | 1463 | 2992 |
| Perfil del mapa | 32 | 330 | 862 | 950 |
| Salud de clientes | 58 | 51 | 594 | 1722 |
| Indicadores CRM | 27 | 66 | 233 | 302 |

Agregación de `edge_logs` por ruta y `response.origin_time`. Ninguna de estas cinco rutas registró respuestas HTTP 400 o superiores en la muestra. Las rutas pueden atender varias pantallas. Los datos no identifican el tiempo de carga de Vercel, el dispositivo ni el commit que originó cada solicitud.

### Prueba de carga de páginas en Chrome · demo local

| Pantalla | PC con caché ms | Móvil sin caché ms | Transferencia inicial KiB |
| --- | ---: | ---: | ---: |
| Inicio | 42 | 862 | 320 |
| Cuentas | 38 | 871 | 323 |
| Pipeline | 44 | 855 | 311 |
| Indicadores | 48 | 1135 | 382 |
| Pronóstico | 42 | 1031 | 358 |
| Cotización | 40 | 891 | 329 |

**Método.** 54 navegaciones completas después de iniciar sesión como administrador. Por pantalla, una carga inicial y mediana de cinco recargas de escritorio a 1440 × 900. Mediana de tres cargas con caché limpia en móvil simulado a 390 × 844, 4 Mbps de bajada, 1,2 Mbps de subida, 100 ms de latencia configurada y CPU ralentizada cuatro veces.

Compilación optimizada de Next.js con PGlite, sin historial real de SAP y con el *service worker* bloqueado. Medí hasta `loadEventEnd` y estimé la transferencia inicial con las entradas de navegación y recursos. Los indicadores pueden terminar después. Faltan mediciones en dispositivos reales y con usuarios simultáneos. No se deben sumar los tiempos de ambas tablas.

### Qué optimizaría primero

1. **Pronóstico.** El código ya separa la parte pesada y ejecuta consultas en paralelo. La función principal prepara filas del periodo antes de aplicar algunos filtros. Medir cada subconsulta en una réplica con volumen similar a las más de 94.000 líneas SAP observadas y comparar planes con y sin filtros. Probar filtros anticipados donde no cambien los cálculos. Separar la carga de ajustes y vencidos de la cifra principal. [Consulta](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/supabase/migrations/20270202000100_forecast_screen_filters.sql#L52) · [Página](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/app/(crm)/pronostico/page.tsx#L482)
2. **Inicio y ventas SAP.** Para una cifra y su comparación, Inicio pide el tablero completo, incluidos hasta 30 clientes destacados. Medir aciertos y fallos de la caché existente por periodo y filtro. Probar una consulta de resumen pequeña y contrastarla con la actual en frío y con caché. [Llamada actual](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/sap/sales.ts#L73) · [Caché](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/supabase/migrations/20270201000100_sales_cache.sql#L311)
3. **Cálculos repetidos.** Si el plan confirma el costo de la proyección, probar un resumen por día, periodo, permisos y versión de datos. Invalidarlo al importar SAP, modificar oportunidades o ajustes, cambiar permisos y al cambiar el día en Bogotá. Comparar resultado por resultado antes de desplegar.
4. **Móvil.** Indicadores fue la pantalla de mayor transferencia en esta muestra. Medir el peso del mapa con datos SAP de prueba y cargar el detalle al acercarse a la vista si mejora la primera interacción. Medir desde el clic hasta ver la cifra válida, por perfil, red y dispositivo.

> **Metas propuestas para una segunda medición.** Bajar el p95 de Pronóstico de 1.945 a menos de 1.000 ms y el de Ventas SAP de 1.463 a menos de 800 ms. Repetir con filtros, volumen y permisos comparables. Verificar que todos los resultados concuerden y que cada usuario siga viendo solo sus datos.

## 03. Diseño y experiencia de uso

**Conservaría la identidad de Firplak.** La sala de mando oscura distingue el análisis de la operación diaria. Los embudos por mercado y canal, la búsqueda global con Ctrl K y las vistas personalizables tienen utilidad concreta. La oportunidad principal es hacer evidente qué datos se están comparando y qué acción sigue.

### P1 · Aclarar el alcance de los filtros de Indicadores

Al elegir Internacional y USD en la demo, Ventas ganadas y Pipeline abierto mantuvieron las cifras generales de 3.684 y 7.387 millones COP. La moneda aparece en las tarjetas, pero la posición de los controles sugiere que filtran toda la pantalla. Una gerente podría atribuir el resultado general al exterior.

<img src="auditoria-codex-2026-12-15/indicadores-internacional.png" alt="Indicadores de la demo con Internacional y USD activos y cifras CRM en COP">

Vista actual. El filtro de mercado afecta las ventas SAP y las metas que corresponden. Las consultas de CRM reciben fecha y asesor. [Consultas del tablero](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/app/(crm)/indicadores/page.tsx#L76)

> **Propuesta.** Dejar arriba periodo y asesor. Situar mercado y moneda junto a los bloques afectados y rotular «Gestión CRM · Todos los mercados · COP» y «Facturación SAP · Internacional · USD». Si gerencia quiere un filtro único, acordar primero la tasa aplicable y comprobar el mismo alcance en totales y detalle.

### P1 · Dar al asesor una fila legible sin desplazar la tabla

Con 390 px de ancho se ven dos columnas y parte de la tercera. Al buscar el valor y la fecha se pierde el nombre. La tabla comienza cerca del píxel 403. En la demo, los primeros resultados de escritorio ya estaban cerrados. Esto aumenta el tiempo necesario para localizar la próxima venta.

<img src="auditoria-codex-2026-12-15/oportunidades-movil.png" alt="Oportunidades en un móvil, columnas de nombre y cuenta" width="320">

1. Lista actual. La información comercial queda a la derecha.

<img src="auditoria-codex-2026-12-15/oportunidades-desplazada.png" alt="Tras desplazar la tabla, aparecen valor y cierre sin el nombre" width="320">

2. Al deslizar, ya no se identifica el negocio.

<img src="auditoria-codex-2026-12-15/inicio-resumen.png" alt="Inicio con resumen de oportunidades abiertas al final" width="320">

3. La solución ya existe al pie de Inicio. Nombre, cuenta, valor, etapa y cierre caben juntos.

> **Propuesta.** Reutilizar «Mis oportunidades abiertas» como vista compacta móvil. Mostrar búsqueda, filtros activos y «Nueva». Agrupar las demás acciones. Ofrecer «Abiertas por cerrar» como vista inicial para asesores, respetando la última vista elegida. Conservar el modo tabla para comparar columnas.

### P1 · Separar lo vencido de lo que sigue

«Para hoy» incluye vencidas, tareas de hoy y de mañana. Conservaría la agenda arriba y la dividiría en «Vencidas», «Hoy» y «Mañana», con recuentos enlazados al mismo filtro. Una vez preparada la semana, el acceso sin conexión puede ocupar una sola línea.

<img src="auditoria-codex-2026-12-15/inicio-agenda.png" alt="Agenda de la demo que incluye tareas del 13, 15 y 16 de diciembre" width="320">

Agenda del 15 de diciembre. Solo una fila aparece vencida.

<img src="auditoria-codex-2026-12-15/busqueda-vacia.png" alt="Búsqueda sin resultados con mensaje recortado a la izquierda" width="320">

P2 · El mensaje de búsqueda queda recortado tras desplazar la tabla.

### P2 · Recuperar una búsqueda

Al cambiar de consulta, volver a la primera columna y situar el mensaje fuera del área desplazable. Ofrecer «Limpiar búsqueda» y mostrar qué filtros quedan activos.

### P2 · Lectura en el mapa

Para baja visión, revisar especialmente textos de 9–10 px y el contraste de las leyendas. Priorizar rótulos esenciales más grandes y comprobar lectura con zoom y teclado.

### Evaluación de usabilidad · 24 de 40

Valoración heurística del recorrido revisado, de 0 a 4 por criterio. Es un juicio de diseño. Para validarlo, pediría a asesores que encuentren un cierre y a gerencia que identifique cuánto se facturó en USD sin ayuda.

| Criterio | /4 | Evidencia |
| --- | ---: | --- |
| Estado visible | 2 | Filtros con distinto alcance en el tablero. |
| Lenguaje del negocio | 3 | Etapas y canales claros. Agenda con fechas mezcladas. |
| Control | 3 | Vistas y columnas configurables. |
| Consistencia | 3 | La lista móvil pierde el resumen que sí existe en Inicio. |
| Prevención de errores | 2 | Se pueden interpretar totales de mercados diferentes como comparables. |
| Reconocimiento | 2 | Se debe recordar el nombre al deslizar hacia la cifra. |
| Eficiencia | 3 | Búsqueda global y vistas guardadas. |
| Claridad visual | 3 | Identidad definida. Sobran controles antes de la primera fila móvil. |
| Recuperación | 2 | Mensaje de búsqueda vacío recortado. |
| Ayuda contextual | 1 | Escasa explicación de la moneda y el alcance de los filtros. |

La inspección de pantallas (evaluación A) y la revisión automática (evaluación B) se hicieron por separado. Impeccable revisó 89 archivos TSX e indicó 34 avisos de tamaño y 16 de color, con 42 concentrados en SalesMap y SalesMapCard. El color oscuro es deliberado. Los avisos requieren comprobación visual y no equivalen a 50 defectos. Se usaron capturas de Chrome, sin superposición de avisos en vivo.

## 04. Código y mantenimiento

**Qué conservaría.** Las reglas de negocio en la base, las pruebas con migraciones desde cero, la demo aislada, los permisos centralizados y la carga paralela ya resuelven problemas importantes. Mejoraría puntos específicos antes de plantear una reescritura.

- **Pipeline.** Se leen hasta 1.000 tarjetas y luego se calculan los totales con esas filas. Si se supera el límite, el total puede quedar corto. Calcular importes sobre el conjunto completo y paginar por etapa. Resolver permisos por lote respetando equipos y bloqueos, en lugar de una llamada por propietario. Probar con 1.001 oportunidades. [Código](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/app/(crm)/oportunidades/pipeline/page.tsx#L34)
- **Listas e informes.** En Cuentas, la definición trae todos los campos y relaciones aunque se vean pocas columnas. Pedir solo las necesarias, medir el costo del conteo exacto y evitar repetirlo por lote. El motor de informes menciona 5.000 filas, pero el recorrido completo usa 20.000. Dejar un solo criterio y agregar en SQL con los mismos permisos. [Cuentas](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/objects/accounts.ts#L12) · [Selección](https://github.com/FirplakDesarrollador/CRM_Firplak/blob/d56785c8a37897f85453c029944a18fe4fd2526d/src/lib/records/data.ts#L173)
- **Rama y control de calidad.** No encontré flujos versionados en `.github`. Configuraría una revisión obligatoria mediante pull request para `main`, con compilación, lint, pruebas de base y navegador en demo. Comprobar las reglas existentes de la organización antes de duplicarlas.
- **Entorno local.** El lint en la carpeta de trabajo reportó 30 errores y 331 advertencias. En la copia limpia pasó. Limitar el análisis a los archivos del proyecto y excluir las herramientas locales para evitar ruido. Actualizar el resumen de `handoff.md` con pruebas vigentes y archivar el histórico.

## 05. Orden de trabajo propuesto

1. **Confiabilidad comercial.** Añadir las pruebas que reproducen los siete casos. Corregir informes, cuentas, conversión y errores de consulta. Si el envío directo a SAP está activo, incluir la conciliación como prioridad inmediata. Comprobar doble clic, reintento y respuesta perdida en integración simulada.
2. **Decisiones diarias.** Unificar la fecha de Bogotá, aclarar el alcance de Indicadores y probar la lista compacta con asesores. Verificar a 390 px que se identifiquen cliente, valor, etapa y cierre sin deslizar.
3. **Velocidad medible.** Registrar cuándo se ve cada cifra válida, medir planes de Pronóstico y la caché SAP, y repetir las mediciones con el mismo volumen y filtros. Comparar por asesor y dirección con permisos reales reproducidos en un entorno aislado.

Haría cambios pequeños, cada uno con evidencia de antes y después, en ramas de prueba y con revisión antes de integrar en `main`.
