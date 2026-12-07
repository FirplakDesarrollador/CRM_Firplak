# Agente de sincronización SAP → CRM

El Service Layer de SAP Business One solo responde dentro de la red de Firplak (oficina o VPN), y el CRM
corre en la nube. Este programa corre en un equipo dentro de la red, lee SAP y deja una copia de solo
lectura en el CRM. **Nunca escribe en SAP.**

Qué trae, de lunes a viernes a las 7, 9, 11, 13, 15 y 17 horas:

- De cada cuenta del CRM que tiene **Código SAP**: saldo de cartera, cupo, todos los pedidos de venta
  abiertos, todas las facturas abiertas y las diez facturas más recientes.
- De cada producto activo del CRM (por su Referencia): inventario por bodega y listas de precios.
- El **maestro de clientes**: canal (grupo de cliente), zona, territorio y subgrupo de cada cliente de SAP, para
  clasificar el Pronóstico por zona, canal, subgrupo y país. De cada pedido abierto trae además su segmento.
- De **toda la compañía**, sean o no cuentas del CRM: las líneas abiertas de los pedidos de venta y las
  entregas sin facturar (cliente, vendedor, fecha, valor sin IVA y el Tipo de facturación del pedido,
  `U_TipoFacturacion`: los «Sin POD» se facturan al despachar). Con eso el Pronóstico muestra la capa
  «Pedidos y entregas abiertos». Cada corrida reemplaza la anterior completa; si falla, queda la anterior.
  En el mismo lote van las **facturas y notas crédito posteriores al archivo de ventas** (tope de 15 días),
  para que lo facturado hoy no desaparezca del Pronóstico mientras se regenera el archivo.

Además revisa **cada minuto, todos los días**, si el CRM le dejó una solicitud (Configuración → SAP →
«Importar productos desde SAP»): la vista previa o la importación de artículos. La atiende, deja el
resultado en el CRM y termina. Trae la lista completa del filtro (hasta 1.000 artículos, con su grupo de
artículo) para que la persona elija; al importar crea o actualiza, por Referencia, solo los artículos
elegidos, con la Familia y la Planta que se eligieron en el CRM y el Grupo de Artículo de SAP. No cambia precios.
Los kits de SAP (listas de materiales de venta) llegan con sus componentes: al importar un kit entran
también sus componentes, enlazados con su cantidad. La planta nunca se toma de SAP: la elige la persona.

Al final de cada sincronización sube también las **ventas reales**: los CSV mensuales de ventas netas
(`Ventas SAP AAAA-MM.csv`) de la carpeta indicada en `ventasCsvDir` de la configuración. Solo el año en
curso y el anterior, y solo los meses cuyo archivo cambió. `node agente-sap/agente.mjs ventas` las sube
en el momento. Si `ventasCsvDir` está vacío, no hace nada.

Si a esa hora el equipo está apagado, dormido o fuera de la red, la corrida se salta o falla, y el CRM
sigue mostrando la copia anterior con su hora. Cada corrida queda registrada en Configuración → SAP.

## Instalación (macOS)

1. **Configuración** (sin contraseñas). Copia `config.ejemplo.json` a `~/.firplak-crm/agente-sap.json`
   y complétalo: URL del Service Layer, base de datos y usuario de SAP; URL y clave pública (anon) del
   CRM; y el correo del usuario técnico del agente. `sapCertificadoAutofirmado: true` acepta el
   certificado autofirmado **solo** para el servidor de SAP.
2. **Contraseñas, en el Llavero de macOS.** Cada comando pide la contraseña y no la muestra:

   ```bash
   security add-generic-password -U -s firplak-crm-agente-sap -a sap -w
   ```

   ```bash
   security add-generic-password -U -s firplak-crm-agente-sap -a crm -w
   ```

   La primera es la del usuario de SAP; la segunda, la del usuario técnico del agente en el CRM.
3. **Prueba** (no guarda nada):

   ```bash
   node agente-sap/agente.mjs probar
   ```

4. **Primera corrida a mano y luego dejarlo solo:**

   ```bash
   node agente-sap/agente.mjs correr --ahora
   ```

   ```bash
   node agente-sap/agente.mjs instalar
   ```

`instalar` copia el agente a `~/.firplak-crm/agente-sap/` (con su única dependencia) y las tareas
programadas corren desde ahí, no desde el repositorio: así un cambio de rama o de carpeta del proyecto no
las deja sin programa. **Después de cambiar el agente en el repositorio, vuelve a correr `instalar`** para
que la copia instalada se actualice.

Otros comandos: `atender` (atiende ahora las solicitudes pendientes), `muestra` (lee de SAP un cliente y un artículo y dice qué campos llegan, sin guardar nada ni mostrar valores; acepta un código de cliente y uno de artículo), `monedas <código>` (dice en qué moneda maneja SAP a un cliente y qué valores en moneda extranjera traen sus documentos, sin guardar nada), `buscar <texto>` (busca artículos de venta en SAP por código o por descripción, como la lista para importar, y muestra los diez primeros), `estado` (si está instalado) y `desinstalar` (deja de correr solo).
Registro: `~/Library/Logs/Firplak CRM agente SAP.log`.

## Seguridad

- Las contraseñas solo viven en el Llavero del equipo. No van en archivos, en el repositorio ni en el CRM.
- El usuario técnico del agente tiene el perfil «Integración SAP»: no ve clientes ni negocios. Solo
  puede pedir la lista de códigos por sincronizar, guardar la copia, tomar las solicitudes, crear o
  actualizar productos y cargar las ventas, por nueve funciones de la base.
- El agente solo hace `GET` contra SAP (además del inicio y cierre de sesión), con una sola sesión por
  corrida.
- Lo ideal es un usuario de SAP de solo lectura dedicado al CRM.

## Pasarlo a otro equipo

Repite la instalación en el equipo nuevo y corre `desinstalar` en el anterior. No hay nada más que mover.
