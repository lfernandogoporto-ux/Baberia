# Auditoría — Bunny Barber Studio (30/11/2026)

## Cómo funciona el sistema

| Pieza | Qué es |
|---|---|
| **Web / app (PWA)** | React + Vite. Se instala en el celular como app y abre sin internet (muestra lo último cargado). |
| **Base de datos y cuentas** | Supabase (PostgreSQL + Auth + Storage). Toda la lógica delicada (reservar, cobrar, sellos, fila) vive en funciones SQL, no en el navegador. |
| **Seguridad de datos** | RLS (reglas por fila): cada persona solo ve lo que le corresponde según su rol (admin, barbero, recepción, cliente). |
| **Recordatorios** | Función `send-reminders` de Supabase, llamada por `pg_cron` cada 5 minutos, envía notificaciones push. |

**Recorrido del cliente:** portada → `/reservar` (barbero → servicios → horario → datos) → el horario queda *retenido* unos minutos mientras confirma → `/reserva/:id` con su boleto, calendario, recordatorio, pago con QR y cancelación. Con cuenta (`/cuenta`) ve sus próximas citas, historial, tarjeta de sellos y datos.

**Recorrido del equipo:** `/login` → `/app` (agenda del día en vivo, fila, cobro) · Clientes · Caja · Ingresos · Más (equipo, negocio, inventario, asistencia, galería, pantalla del local, QR).

## Resultado de la revisión

| Área | Estado | Detalle |
|---|---|---|
| Pruebas unitarias | ✅ | 43 de 43 pasan (validaciones, fechas de Bolivia, dinero, comisiones, calendario). |
| Compilación | ✅ | TypeScript sin errores; compilación de producción correcta. |
| Consola del navegador | ✅ | Sin errores en las páginas públicas. |
| Conexión a Supabase | ✅ | Responde: 4 servicios activos, 1 barbero, ajustes del local. |
| Seguridad (RLS) | ✅ | Probado como visitante anónimo, solo lectura: no puede ver perfiles, clientes, citas, pagos, gastos, productos, secretos ni comprobantes. Solo ve lo público (servicios y ajustes sin datos sensibles). |
| Cabeceras de seguridad | ✅ | CSP estricta, HSTS, X-Frame-Options, etc. ya listas para Vercel/Netlify. |
| **Reservas reales** | ⚠️ **Bloqueado** | El barbero **no tiene horario cargado**: 0 horarios libres en los próximos días y la portada dice "Hoy no hay atención". Nadie puede reservar hasta configurarlo. |
| Datos del local | ⚠️ | Faltan dirección, WhatsApp, teléfono, Instagram, enlace de Maps, texto "sobre nosotros", QR de pago y fotos de galería. La web se ve más completa con ellos. |
| Velocidad de carga | ✅ Corregido | Antes todo iba en un solo archivo de 651 KB; ahora la primera carga pesa 314 KB (99 KB comprimido) y el panel del equipo se descarga aparte. |
| Diálogos "¿Seguro?" | ✅ Corregido | Usaban la ventana nativa del navegador; ahora usan un diálogo con el diseño de la marca. |
| Publicación en internet | ⏳ Pendiente | Sigue corriendo solo en este computador (ver README). |

No se ejecutaron las pruebas de base de datos (`supabase/tests/database.test.sql`) ni de carga, porque escriben en la base real y necesitan el editor SQL de Supabase.

## Qué se rediseñó

- **Portada** como sitio web completo: barra de navegación fija, portada a pantalla completa con la moneda de la marca, cifras, servicios en tarjetas con íconos, "cómo funciona", equipo, galería y opiniones (si hay), tarjeta de sellos, horario y ubicación, llamado final y pie de página.
- **Reserva**: pasos con nombre, tarjetas para elegir barbero y servicios, y un **resumen fijo al costado** en computadora (barbero, servicios, duración, hora y total).
- **Reserva confirmada**: diseño de **boleto** con las acciones (calendario, recordatorio, pago QR, cancelar) en una columna lateral.
- **Cuenta del cliente**: cabecera con iniciales y cifras (próximas, visitas, sellos) y pestañas.
- **Entrar / crear cuenta** (clientes y equipo): pantalla dividida con panel de marca.
- **Panel del equipo** en computadora: **barra lateral** con todas las secciones; en el celular sigue la barra inferior de siempre.
- Tarjeta de sellos, fila y perfil con el mismo encabezado del sitio.

## Panel del administrador (`/app/panel`)

Es la pantalla donde llega el administrador al entrar, y la primera opción del menú. Se actualiza sola cuando cambian citas, pagos o la fila.

- **Para atender**: barberos sin horario, comprobantes por verificar, gente en la fila, productos por acabarse, caja sin cerrar (después de las 18:00) y datos que le faltan a la página pública. Cada aviso lleva a la pantalla donde se resuelve.
- **Cifras clave**: cobrado hoy (comparado con el mismo día de la semana pasada), ingresos del mes (comparados con el mes pasado a la misma fecha), ganancia del mes, citas de hoy, ticket promedio y clientes nuevos.
- **Gráfico** de ingresos de los últimos 30 días, con el detalle de cada día al pasar el dedo o el mouse.
- **Agenda de hoy**, **ranking del equipo**, **servicios más pedidos** y **resumen del mes**: finanzas, con reserva o sin reserva, porcentaje de faltas y calificación.

Usa solo funciones y tablas que ya existen, así que no hizo falta cambiar la base de datos.

## Control de asistencia del equipo (`/app/asistencia`)

**Formas de marcar** (se elige en Asistencia → Configurar):

| Forma | Qué necesita | Seguridad |
|---|---|---|
| **QR en una pantalla** (recomendada) | Una TV con navegador, una tablet, un celular viejo o el celular de recepción abiertos en `/marcar`. El QR cambia cada 30 s. | Alta: una foto del QR deja de servir en segundos. Además se puede pedir la ubicación. |
| **QR impreso** | Solo una hoja pegada en el local. | Media: además del QR se revisa la ubicación. Si alguien lo fotografía, se cambia con un botón. |
| **Solo ubicación** | Nada. | Básica: el GPS se puede falsear con apps. |

**Conectar una TV sin escribir enlaces largos:** en la TV se abre `tudominio/marcar` y aparece un código de 6 números. El administrador lo escribe en Asistencia → Configurar → Conectar una pantalla. Solo se hace una vez. `/pantalla` también muestra el QR en una esquina si esa TV está conectada.

- **TV común (sin navegador):** Chromecast, Fire TV Stick o un celular viejo con cable HDMI.
- **Sin ninguna pantalla:** recepción toca "Mostrar el QR en este celular".

**El barbero marca así:** abre la cámara normal del celular, apunta al QR y toca el enlace. Se marca la llegada o la salida y ve si llegó a tiempo. Si no tenía la sesión abierta, entra y vuelve solo a marcar.

**Qué ve el administrador:**
- **Hoy:** quién está en el local, quién llegó tarde, quién faltó y a quién aún no le toca.
- **Reporte del mes:** por persona, días trabajados, horas, tardanzas con minutos, faltas y permisos, con el detalle de cada día. Se descarga para Excel.
- **Correcciones** con motivo obligatorio. Queda quién corrigió y cuándo. El barbero no puede editar sus marcas.
- **Salidas olvidadas:** se cierran solas a la hora de salida de su horario y quedan señaladas.
- **En el panel:** "Equipo hoy" y avisos de tardanzas y faltas.

La puntualidad se compara con el horario de cada uno (Equipo → Horario), con minutos de tolerancia. Los días libres registrados cuentan como permiso, no como falta.

**Pruebas:** `supabase/tests/attendance.test.sql` (12 pruebas). Se corrieron, junto a las 20 de `database.test.sql`, en un Postgres local con todas las migraciones: 32 de 32 OK. Se corrigió además un error de la prueba 9 de comisiones, que usaba la fecha UTC y fallaba cada fin de mes después de las 20:00 de Bolivia.

## Revisión de seguridad en Supabase (30/11/2026, con acceso directo al proyecto)

| Qué se revisó | Resultado |
|---|---|
| Seguridad por fila (RLS) en las 26 tablas | ✅ Activa en todas; un visitante sin cuenta no ve nada privado |
| Archivos (comprobantes, fotos de cortes) | ✅ Privados; solo el equipo los ve. Tamaño y tipo limitados (5 MB, imágenes/PDF) |
| Perfil del empleado | ✅ Nadie puede subirse el rol, el porcentaje o el sueldo |
| Funciones públicas | ✅ Cada una revisa el rol por dentro; las internas no se pueden llamar |
| Dependencias que llegan al navegador | ✅ 0 vulnerabilidades (las 4 "moderadas" son solo de herramientas de compilación) |
| Captcha de Supabase | ⚠️ **No activarlo**: la app no lo tiene integrado y nadie podría entrar |

**Refuerzos agregados** (`20261130000015_refuerzo_seguridad.sql`):
- El visitante sin cuenta ya no tiene permiso de escribir directo en ninguna tabla. Antes lo frenaba solo RLS; ahora hay dos capas.
- Las tablas de secretos quedan cerradas incluso para usuarios con sesión.
- **Clientes:** solo el administrador puede borrarlos.
- **Pagos:** un barbero ya no puede cambiar el monto ni tocar un pago ya revisado. Administración y recepción sí, para corregir.

## Recordatorios (`20261130000016_recordatorios.sql` + función `send-reminders` v2)

Antes de esta revisión ya funcionaba el envío cada 5 minutos (288 ejecuciones en 24 h, todas correctas), pero:
- Había un solo tiempo para cliente y barbero.
- Un celular quedaba ligado a una sola reserva: la anterior perdía su aviso.
- El barbero tenía que buscar la opción en "Más".

Ahora:
- **Tiempos separados:** cliente (por defecto 30 min) y barbero (por defecto 15 min), con atajos en Mi negocio.
- **Varias reservas por celular.** El cliente con cuenta lo activa una vez y le llega para todas sus citas.
- **Al reservar,** si el celular ya dio permiso antes, el recordatorio se activa solo.
- **El barbero ve un aviso** en la app para activarlo y recibe "Nueva reserva" y "Se canceló una reserva".
- **En iPhone,** los avisos llegan si la app está agregada a la pantalla de inicio.

## Otros arreglos de esta revisión

- **Días libres y permisos:** la base los manejaba, pero no había pantalla. Ahora están en Equipo → Días libres (y en Más → Mis días libres para cada barbero). Bloquean reservas, avisan si ya había citas (con WhatsApp) y cuentan como permiso en la asistencia.
- **Horario:** se guarda en una sola operación (`20261130000017_horario_atomico.sql`). Antes, un corte de internet al guardar podía dejar al barbero sin horario. Hay atajos de semana típica.
- **Portada:** el "Hoy" del horario usa la hora de Bolivia.
- **Prueba de comisiones:** usaba la fecha UTC y fallaba cada fin de mes.

**Pruebas:** 40 de base de datos (`database`, `attendance`, `security_push`) en Postgres local con todas las migraciones, 44 de la app y la función de avisos revisada con TypeScript estricto.

## Mejoras del 30/11/2026 (segunda ronda)

| # | Qué | Dónde |
|---|---|---|
| A | **Agendar desde el panel** al cliente que llama o escribe: busca al cliente o lo crea, barbero, servicios, día y hora. Al final, botón para mandarle la confirmación por WhatsApp. | Agenda → «Agendar» |
| B | **Cambiar la hora:** el equipo desde la agenda (recepción también cambia de barbero) y el cliente desde su reserva, hasta el límite de cancelación. El recordatorio se vuelve a programar y el barbero recibe «Cita cambiada». | Agenda → «Cambiar hora» / página de la reserva |
| C | **Reservas hasta los días configurados** (antes se cortaba en 14). | Mi negocio → Reservar hasta |
| D | **Agenda de todo el equipo** en un día, por columnas. | Agenda → «Todo el equipo» (recepción) |
| E | **Vista previa al compartir** (imagen 1200×630, título y descripción), datos del negocio para Google, `robots.txt`, `sitemap.xml` y un título por página. | Se completa con la variable `VITE_SITE_URL` al publicar |
| F | **Recordar por WhatsApp** con el mensaje listo, desde cada cita pendiente. | Agenda |
| G | **Descargar para Excel** todos los clientes y todas las citas del periodo. | Clientes / Ingresos |

Migración nueva: `20261130000018_agendar_y_mover.sql`. Pruebas: `supabase/tests/booking_staff.test.sql` (9). En total: 49 de base de datos y 44 de la app.

## Pasos recomendados (en orden)

0. **Aplicar la migración `20261130000014_control_asistencia.sql`** en el editor SQL de Supabase (sin ella, la asistencia nueva no funciona).
1. **Equipo → tu perfil → Horario**: carga los días y horas de atención. Sin esto no hay reservas.
2. **Negocio**: llena dirección, WhatsApp, Instagram, Maps, el texto "sobre nosotros" y sube el QR de pago.
3. **Galería**: sube 6 a 9 fotos de cortes; aparecen en la portada y al elegir barbero.
4. Publica la web (Vercel o Netlify; `vercel.json` y `public/_headers` ya están listos).
