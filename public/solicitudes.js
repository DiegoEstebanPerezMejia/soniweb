'use strict';

// Define los controles y las peticiones compartidas del panel de solicitudes.
const $ = (id) => document.getElementById(id);
const node = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
async function api(url, options = {}) {
  const r = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const d = await r.json();
  if (r.status === 401) {
    location.assign('/login.html');
    throw Error('Inicia sesión para continuar.');
  }
  if (!r.ok) throw Error(d.error || 'No pudimos completar la operación.');
  return d;
}
function notice(text, error = false) {
  $('status').hidden = false;
  $('status').className = 'notice' + (error ? ' error' : '');
  $('status').textContent = text;
}

// Envía la decisión sobre el permiso y actualiza el panel con la respuesta.
async function decidePermission(provider, decision, actions) {
  actions.querySelectorAll('button').forEach((b) => (b.disabled = true));
  try {
    await api('/api/permisos-productos/' + provider, {
      method: 'POST',
      body: JSON.stringify({ decision })
    });
    notice(
      decision === 'aprobar'
        ? 'Permiso concedido para subir productos.'
        : decision === 'revocar'
          ? 'Permiso de subida retirado.'
          : 'Solicitud de subida negada.'
    );
    await load();
  } catch (e) {
    notice(e.message, true);
    actions.querySelectorAll('button').forEach((b) => (b.disabled = false));
  }
}

// Carga las solicitudes, los permisos y el directorio necesarios para el panel.
async function load() {
  try {
    const [requests, raw, permissions, payments] = await Promise.all([
      api('/api/solicitudes'),
      api('/api/proveedores'),
      api('/api/permisos-productos'),
      api('/api/pagos-pendientes')
    ]);
    const suppliers = [...new Map(raw.map((p) => [String(p.id_proveedor), p])).values()];
    const pendingStores = requests.filter((s) => s.estado === 'pendiente').length;
    $('pending-stores').textContent = pendingStores;
    $('pending-products').textContent = permissions.filter(
      (p) => p.estado_solicitud === 'pendiente'
    ).length;
    $('pending-payments').textContent = payments.filter((p) => p.estado === 'pendiente').length;
    $('count').textContent = `${pendingStores} pendientes`;

    // Muestra las solicitudes de cuenta y permite vincular las aprobadas con un proveedor.
    const requestList = $('requests');
    requestList.replaceChildren();
    if (!requests.length)
      requestList.append(node('p', 'No hay solicitudes de tiendas por revisar.', 'muted'));
    requests.forEach((s) => {
      const card = node('article', undefined, 'request-row'),
        info = node('div'),
        actions = node('div', undefined, 'actions');
      info.append(
        node('span', `${s.rol} · ${s.estado}`, 'badge'),
        node('h3', s.nombre_comercial || s.nombre),
        node('p', `${s.nombre} · ${s.nombre_usuario}`),
        node('p', s.correo, 'muted'),
        node('p', new Date(s.fecha).toLocaleString('es-MX'), 'muted')
      );
      if (s.estado === 'pendiente') {
        const label = node('label', 'Vincular con proveedor', 'muted'),
          select = node('select');
        select.setAttribute('aria-label', 'Vincular tienda con proveedor existente');
        const blank = node('option', 'Crear una tienda nueva');
        blank.value = '';
        select.append(blank);
        suppliers.forEach((p) => {
          const option = node('option', p.nombre);
          option.value = p.id_proveedor;
          select.append(option);
        });
        label.append(select);
        actions.append(label);
        const approve = node('button', 'Aprobar tienda', 'button'),
          reject = node('button', 'Negar solicitud', 'button danger');
        approve.type = reject.type = 'button';
        async function decide(decision) {
          actions.querySelectorAll('button').forEach((b) => (b.disabled = true));
          try {
            await api('/api/solicitudes/' + s.id_solicitud + '/decision', {
              method: 'POST',
              body: JSON.stringify({
                decision,
                ...(select.value ? { id_proveedor: select.value } : {})
              })
            });
            notice(
              decision === 'aprobar'
                ? 'Tienda aprobada. La cuenta ya puede iniciar sesión.'
                : 'Solicitud de tienda negada.'
            );
            await load();
          } catch (e) {
            notice(e.message, true);
            actions.querySelectorAll('button').forEach((b) => (b.disabled = false));
          }
        }
        approve.onclick = () => decide('aprobar');
        reject.onclick = () => decide('rechazar');
        actions.append(approve, reject);
      } else
        info.append(
          node(
            'p',
            s.revisada_en
              ? 'Revisada: ' + new Date(s.revisada_en).toLocaleString('es-MX')
              : 'Solicitud revisada',
            'muted'
          )
        );
      card.append(info, actions);
      requestList.append(card);
    });

    // Muestra los permisos de publicación y las acciones disponibles para cada proveedor.
    const permissionList = $('product-permissions');
    permissionList.replaceChildren();
    if (!permissions.length)
      permissionList.append(node('p', 'No hay tiendas proveedoras activas.', 'muted'));
    permissions.forEach((p) => {
      const row = node('article', undefined, 'permission-row'),
        info = node('div'),
        actions = node('div', undefined, 'permission-actions');
      info.append(
        node('strong', p.nombre),
        node('span', p.responsable + ' · ' + p.correo, 'muted')
      );
      const state =
        p.estado_solicitud === 'pendiente'
          ? 'Permiso solicitado'
          : p.puede_subir
            ? 'Puede subir productos'
            : p.estado_solicitud === 'rechazada'
              ? 'Solicitud negada'
              : 'Sin permiso de subida';
      info.append(
        node('span', state, 'status-chip' + (p.estado_solicitud === 'pendiente' ? ' low' : ''))
      );
      if (p.estado_solicitud === 'pendiente') {
        const allow = node('button', 'Permitir subida', 'button'),
          deny = node('button', 'Negar permiso', 'button danger');
        allow.type = deny.type = 'button';
        allow.onclick = () => decidePermission(p.id_proveedor, 'aprobar', actions);
        deny.onclick = () => decidePermission(p.id_proveedor, 'rechazar', actions);
        actions.append(allow, deny);
      } else if (p.puede_subir) {
        const revoke = node('button', 'Retirar permiso', 'button secondary');
        revoke.type = 'button';
        revoke.onclick = () => decidePermission(p.id_proveedor, 'revocar', actions);
        actions.append(revoke);
      }
      row.append(info, actions);
      permissionList.append(row);
    });
  } catch (e) {
    notice(e.message, true);
  }
}
$('refresh').onclick = load;
$('logout').onclick = async () => {
  try {
    await api('/api/logout', { method: 'POST' });
    location.assign('/login.html');
  } catch (e) {
    notice(e.message, true);
  }
};
load();
