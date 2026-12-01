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

## Pasos recomendados (en orden)

1. **Equipo → tu perfil → Horario**: carga los días y horas de atención. Sin esto no hay reservas.
2. **Negocio**: llena dirección, WhatsApp, Instagram, Maps, el texto "sobre nosotros" y sube el QR de pago.
3. **Galería**: sube 6 a 9 fotos de cortes; aparecen en la portada y al elegir barbero.
4. Publica la web (Vercel o Netlify; `vercel.json` y `public/_headers` ya están listos).
