# SoniClothes · Acceso y registro

Rediseño en HTML, CSS y JavaScript con registro y autenticación conectados a PostgreSQL/PGlite. Solo modo claro. Las texturas usan CSS y la pantalla no necesita imágenes ni tipografías externas.

Copia de `/Users/nicky/Desktop/WEB/pos_ropa_bootstrap`en cuanto a estructuras. Su base de datos se modifico. `datos/` contiene la copia de la base existente. La demostración usa otra base, `.demo-data/`, para separar las pruebas de tus registros.

## Demostración

Con Node.js 18 o superior, abre una terminal en esta carpeta:

```sh
npm install
npm run demo
```

Abre `http://localhost:3000/` para explorar la tienda. El enlace **Iniciar sesión** abre el acceso para clientes, proveedores y administradores.

| Acceso | Usuario | Contraseña de demostración |
|---|---|---|
| Administrador | admin.demo | SoniDemo!2026-Admin |
| Cliente | cliente.demo | SoniDemo!2026-Cliente |
| Proveedor | proveedor.demo | SoniDemo!2026-Proveedor |

Estas cuentas se crean solo con `npm run demo` sobre la base integrada de demostración. No deben utilizarse en un despliegue real. El servidor escucha únicamente en este equipo.

## Registro y acceso

- **Cliente:** solo datos básicos (nombre, correo, usuario y contraseña). Se crea una cuenta y un registro de cliente vinculado. Entra de inmediato a la tienda, sin aprobación ni documentación. Puede explorar el catálogo, elegir talla y color, guardar su carrito y hacer una compra con pago de tarjeta simulado. No hay cobros bancarios reales.
- **Proveedor:** solicita acceso con su nombre comercial. Al aprobarlo, Administración habilita o revisa el permiso para subir productos. El proveedor puede ver su negocio, enviar prendas autorizadas, consultar ventas atribuidas a su tienda y descargar reportes semanales o mensuales.
- **Administrador:** las cuentas administrativas se crean desde la terminal. El panel permite consultar tiendas activas, revisar productos y solicitudes de acceso, conceder o revocar permisos de subida, aprobar o negar pagos simulados y descargar reportes de las tiendas activas.
- **Cliente:** puede obtener cupones disponibles, aplicarlos al carrito y ver el descuento en el resumen. El cupón se redime cuando se aprueba la compra simulada.

Las solicitudes se consultan al abrir la bandeja o al pulsar **Actualizar solicitudes**. No se envían correos, SMS ni avisos externos. Tras aprobar, la persona puede entrar con la contraseña elegida; comunícale tu decisión por el medio habitual.

## Cambios en la base

El arranque local aplica `04_accesos.sql`, `05_solicitudes.sql` y `06_tienda.sql`, que admiten ejecuciones repetidas:

- `usuario.rol`: cliente, proveedor o administrador.
- `usuario.id_cliente` y `usuario.id_proveedor`: enlace con su registro del negocio.
- `usuario.activo`: permite revocar una cuenta; el servidor lo consulta en cada petición.
- `solicitud_acceso`: solicitud, hash de contraseña, estado, fechas y administrador que la revisó.
- `carrito_item`: cantidades por variante y cuenta de cliente.
- `venta_simulada`: marca compras de prueba, con una clave que evita duplicarlas al reintentar.
- `permiso_producto_proveedor`: registra solicitudes y decisiones administrativas para subir productos.
- `cupon`, `cupon_cliente` y `carrito_cupon`: gestionan cupones obtenidos, aplicados y redimidos.
- `solicitud_pago.descuento` y `venta.descuento`: conservan el descuento aplicado al aprobar una compra.

La copia conserva los usuarios previos sin asignarles rol, por lo que no pueden acceder hasta una asignación controlada. El registro público crea un cliente nuevo: no vincula compras antiguas únicamente por coincidencia de correo, para evitar atribuir historial ajeno.

## Despliegue en Netlify

El proyecto usa Express, npm y Node.js 24 en Netlify. No requiere un comando de compilación: Express sirve los archivos de `public/` directamente. El directorio de publicación `netlify/static/` queda vacío para que las páginas privadas sigan pasando por los controles de acceso del servidor.

Netlify Database aplica los archivos de `netlify/database/migrations/` al desplegar y almacena tanto los datos como las sesiones. La base comienza sin cuentas ni inventario; no se importan registros locales ni se ejecuta la carga de demostración.

## PostgreSQL externo

Copia `.env.example` como `.env`, establece `DB_MODE=postgres` y configura las variables PGHOST, PGPORT, PGDATABASE, PGUSER y PGPASSWORD. Mantén `SONICLOTHES_DEMO=0`. Haz una copia de seguridad antes: el arranque aplicará el esquema y las migraciones. La conexión externa no se ha probado porque el proyecto compartido utiliza PGlite y no aporta una configuración externa activa.

## Archivos principales

- `public/login.html`, `public/login.css`, `public/login.js`: acceso y registro.
- `public/cliente.html`, `public/proveedor.html`, `public/portal.css`, `public/portal.js`: portales privados.
- `public/solicitudes.html`, `public/solicitudes.js`: aprobación de cuentas.
- `acceso.js`, `registro.js`, `servidor.js`: autenticación y autorización.
- `netlify/database/migrations/`: esquema, migraciones y permisos de productos.
- `public/app.css` y `public/app-shell.js`: estética y navegación comunes para todos los módulos.
- `permisos.js` y `reportes.js`: permisos para productos y reportes DOCX semanales o mensuales según el rol.
- `public/tienda.html`, `public/carrito.html`, `public/pago.html`, `public/tienda.js` y `public/tienda.css`: compra del cliente.
- `tienda.js`: carrito y pago simulado en el servidor.
- `crear-cuenta.js`: alta local de la primera cuenta administradora.

## Verificación y límites

`npm test` utiliza una base temporal. Comprueba registro inmediato de clientes, aprobación/rechazo, bloqueo de escalada a administrador, aislamiento de datos entre cuentas, sesiones, ventas y reversión de stock. La base original no participa.

Las sesiones se guardan en memoria y se cierran al reiniciar el servidor. La recuperación automática de contraseña no está implementada: la pantalla indica que se contacte con la administración. Las cookies de sesión son HttpOnly y SameSite=Strict. El servidor valida rol, cuenta activa y propiedad de los datos.

Las cuentas nuevas usan **Argon2id** con una sal aleatoria de 16 bytes, 19 MiB de memoria, dos iteraciones y paralelismo de 1. El formato PHC guarda el algoritmo, la versión, los parámetros, la sal y el hash en la misma columna `hash_contrasena`. Las cuentas que aún usan scrypt conservan su contraseña. Al iniciar sesión correctamente con el rol de una cuenta activa, el servidor genera el hash Argon2id y sustituye el anterior si sigue vigente. Si una solicitud de proveedor aprobada conserva una copia del mismo hash, se actualiza en la misma operación. `npm test` comprueba esta migración en una base temporal.

El trabajo se entrega para uso y pruebas locales. Para Internet se necesita alojamiento de Node/PostgreSQL, HTTPS y configuración de origen. APP_ORIGIN fija el origen autorizado. TRUST_PROXY=1 solo se usa detrás de un proxy de confianza.


## Tienda y pago simulado

El catálogo está disponible sin cuenta desde la portada. Los visitantes pueden buscar prendas, elegir talla y color y agregar artículos al carrito. La selección se guarda en el almacenamiento local de ese navegador durante siete días desde la última edición. Al pulsar **Continuar al pago**, se solicita iniciar sesión o crear una cuenta. El servidor valida las existencias y suma la selección al carrito de esa cuenta. Si hay cambios de disponibilidad, el cliente revisa el carrito antes de pagar.

La pantalla de pago muestra una tarjeta ficticia y permite enviar la compra a revisión. Administración decide el resultado en **Solicitudes → Pagos simulados**. **Mis compras** muestra el estado de cada solicitud.

El carrito queda en espera durante la revisión. Al aprobar, el servidor verifica existencias, registra la compra simulada y vacía el carrito en una transacción. Al rechazar, conserva el carrito y el cliente puede ajustarlo. La migración `09_solicitud_pago.sql` guarda las solicitudes y sus decisiones.

La entrega se presenta como recogida en tienda. No se implementan envíos, compras bancarias reales ni facturación fiscal. Las ilustraciones de las prendas son SVG de referencia, no fotografías de productos.

La nueva migración se aplica automáticamente al iniciar. Usa `npm run demo` para probar en la base separada de demostración o `npm start` para utilizar la copia local de tu base. Reinicia el servidor tras actualizar los archivos JavaScript del servidor.

La migración `08_revision.sql` incorpora la revisión de prendas y guarda el proveedor atribuido en cada detalle de compra nueva. Los importes son brutos. Las compras históricas sin proveedor guardado y las prendas con varios proveedores quedan como **Sin atribución**.
