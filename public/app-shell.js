'use strict';

// Construye la navegación compartida y publica el perfil para los módulos de cada página.
window.soniReady = (async () => {
  const shell = document.getElementById('app-shell'),
    page = document.body.dataset.shop,
    isShop = ['tienda', 'carrito', 'pago', 'cupones'].includes(page);
  const safe = (value) =>
    String(value || '').replace(
      /[&<>"']/g,
      (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
    );
  const initials = (name) =>
    name
      .split(' ')
      .filter(Boolean)
      .map((word) => word[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();

  // Abre el formulario en un diálogo y recibe el resultado del acceso desde el iframe.
  function setupLogin() {
    window.openSoniLogin = () => {
      const dialog = document.getElementById('login-dialog'),
        frame = document.getElementById('login-frame');
      if (!frame.src) frame.src = '/login.html?modal=1';
      dialog.showModal();
    };
    const dialog = document.getElementById('login-dialog');
    if (!dialog) return;
    document.getElementById('close-login').onclick = () => dialog.close();
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    window.addEventListener('message', (event) => {
      if (event.origin !== location.origin || event.data?.type !== 'soni-auth') return;
      dialog.close();
      if (event.data.destino === '/tienda.html') location.reload();
      else location.assign(event.data.destino);
    });
  }
  function logoutButton() {
    return '<button class="shell-logout" type="button" data-logout aria-label="Cerrar sesión" title="Cerrar sesión"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v16h5m6-12 4 4-4 4M8 12h11"/></svg><span>Cerrar sesión</span></button>';
  }

  // Distingue la navegación pública de la sesión activa.
  const response = await fetch('/api/sesion');
  if (!response.ok) {
    if (isShop) {
      shell.innerHTML =
        '<header class="site-nav shop-nav"><a class="app-brand" href="/tienda.html">Soni<span>Clothes</span><i></i></a><nav aria-label="Navegación de tienda"><a href="/tienda.html#collection">Colección</a><a href="/cupones.html">Cupones</a><a href="/carrito.html">Mi carrito <span class="nav-count" data-cart-count>0</span></a><a href="/cliente.html">Mi cuenta</a></nav><button type="button" class="button" data-open-login>Iniciar sesión</button></header>';
      setupLogin();
      shell.querySelector('[data-open-login]').addEventListener('click', window.openSoniLogin);
      return { rol: 'visitante', destino: '/login.html' };
    }
    location.assign('/login.html');
    return;
  }
  const me = await response.json(),
    name = safe(me.nombre),
    avatar = safe(initials(me.nombre));
  if (isShop && me.rol === 'cliente') {
    shell.innerHTML = `<header class="site-nav shop-nav"><a class="app-brand" href="/tienda.html">Soni<span>Clothes</span><i></i></a><nav aria-label="Navegación de tienda"><a href="/tienda.html#collection">Colección</a><a href="/cupones.html" ${location.pathname.endsWith('/cupones.html') ? 'aria-current="page"' : ''}>Cupones</a><a href="/carrito.html">Mi carrito <span class="nav-count" data-cart-count>0</span></a><a href="/cliente.html">Mi perfil</a></nav><div class="shop-account-area"><div class="shell-account"><span class="account-avatar">${avatar}</span><span>${name.split(' ')[0]}</span></div>${logoutButton()}</div></header>`;
    bindLogout();
    updateCartCount();
    return me;
  }

  // Reúne los enlaces de cada rol y marca la página activa.
  const config = {
    administrador: {
      kind: 'admin-nav',
      label: 'Administración',
      items: [
        ['ventas.html', 'Punto de venta', 'home'],
        ['revision.html', 'Revisar prendas', 'hanger'],
        ['ingresos.html', 'Ingresos', 'chart'],
        ['solicitudes.html', 'Accesos y permisos', 'shield']
      ]
    },
    proveedor: {
      kind: 'work-nav',
      label: 'Espacio proveedor',
      items: [
        ['proveedor.html', 'Mi negocio', 'home'],
        ['proveedores.html', 'Agregar prendas', 'hanger']
      ]
    },
    cliente: {
      kind: 'work-nav',
      label: 'Mi espacio',
      items: [
        ['tienda.html', 'Explorar prendas', 'hanger'],
        ['carrito.html', 'Mi carrito', 'bag'],
        ['cupones.html', 'Cupones', 'receipt'],
        ['cliente.html', 'Mis compras', 'receipt']
      ]
    }
  }[me.rol];
  if (!config) {
    location.assign(me.destino || '/login.html');
    return;
  }
  const current = location.pathname.split('/').pop(),
    active =
      config.items.find((item) => item[0] === current) ||
      (current === 'pago.html' ? config.items.find((item) => item[0] === 'carrito.html') : null);
  const paths = {
    home: 'M3 10.5 12 3l9 7.5M5 9v11h14V9M9 20v-6h6v6',
    hanger: 'M3 18a3 3 0 0 0 6 0c0-1.7-1.3-3-3-3V8a3 3 0 0 1 6 0v2h3a3 3 0 1 1-3 3',
    chart: 'M4 19V5m0 14h17M7 15l4-4 3 2 6-7',
    shield: 'M12 3 20 6v6c0 4.5-4 7.5-8 9-4-1.5-8-4.5-8-9V6l8-3Zm-4 9 3 3 5-6',
    bag: 'M5 8h14l1 13H4L5 8Zm4 0V6a3 3 0 0 1 6 0v2',
    receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6m-6 4h4'
  };
  const icon = (key) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  const nav = config.items
    .map(
      ([url, label, key]) =>
        `<a href="/${url}" ${active?.[0] === url ? 'aria-current="page"' : ''}>${icon(key)}<span>${label}</span>${key === 'bag' ? '<span class="nav-count" data-cart-count>0</span>' : ''}</a>`
    )
    .join('');

  // Agrega el selector de periodo y la descarga de reportes para administración y proveedores.
  const report =
    me.rol === 'administrador' || me.rol === 'proveedor'
      ? '<div class="report-control"><label class="visually-hidden" for="report-period">Periodo del reporte</label><select id="report-period" aria-label="Periodo del reporte"><option value="semanal">Semanal</option><option value="mensual">Mensual</option></select><button type="button" class="button report-button" id="generate-report"><span aria-hidden="true">▤</span> Generar reporte</button><span id="report-status" class="report-status" role="status" aria-live="polite"></span></div>'
      : '';
  if (shell) {
    shell.innerHTML = `<header class="site-nav app-main-nav"><a class="app-brand" href="/${config.items[0][0]}">Soni<span>Clothes</span><i></i></a><nav class="app-nav" aria-label="Navegación principal">${nav}</nav>${report}<div class="shell-user-area"><div class="shell-account"><span class="account-avatar">${avatar}</span><span class="account-name">${name}<small>${config.label}</small></span></div>${logoutButton()}</div></header>`;
    bindLogout();
    bindReport();
  }
  if (me.rol === 'cliente') updateCartCount();
  return me;

  function bindLogout() {
    document.querySelectorAll('[data-logout]').forEach(
      (button) =>
        (button.onclick = async () => {
          button.disabled = true;
          try {
            const result = await fetch('/api/logout', { method: 'POST' });
            if (!result.ok) throw Error();
            location.assign('/login.html');
          } catch {
            button.disabled = false;
            alert('No se pudo cerrar sesión. Intenta de nuevo.');
          }
        })
    );
  }
  async function updateCartCount() {
    try {
      const r = await fetch('/api/portal/cliente/carrito');
      if (r.ok) {
        const c = await r.json();
        document.querySelectorAll('[data-cart-count]').forEach((e) => (e.textContent = c.unidades));
      }
    } catch {}
  }
  function bindReport() {
    const button = document.getElementById('generate-report');
    if (!button) return;
    button.onclick = async () => {
      const select = document.getElementById('report-period'),
        status = document.getElementById('report-status');
      button.disabled = true;
      button.dataset.label = button.innerHTML;
      button.innerHTML = 'Preparando…';
      status.textContent = '';
      try {
        const response = await fetch(
          '/api/reportes/ventas?periodo=' + encodeURIComponent(select.value)
        );
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw Error(data.error || 'No se pudo generar el reporte.');
        }
        const blob = await response.blob(),
          disposition = response.headers.get('Content-Disposition') || '',
          match = disposition.match(/filename="?([^";]+)"?/i),
          filename = match?.[1] || `Reporte-ventas-${select.value}.docx`,
          url = URL.createObjectURL(blob),
          link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        status.textContent = 'Reporte descargado.';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = false;
        button.innerHTML = button.dataset.label;
        delete button.dataset.label;
      }
    };
  }
})();
