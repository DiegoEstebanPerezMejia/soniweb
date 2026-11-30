'use strict';

// Selecciona la vista de administración y prepara los controles compartidos.
const panel = document.body.dataset.panel,
  content = document.getElementById('panel-content'),
  status = document.getElementById('panel-status');
const money = (value) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0));
const element = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
async function api(route, body) {
  const response = await fetch(
    '/api/' + route,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }
  );
  if (response.status === 401) {
    location.assign('/login.html');
    throw Error('Inicia sesión para continuar.');
  }
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'No se pudo completar la operación.');
  return data;
}

// Construye tablas, tarjetas de métricas y paneles para las tres vistas administrativas.
function table(headers, rows) {
  const wrap = element('div', undefined, 'scroll'),
    table = element('table'),
    thead = table.createTHead(),
    tr = thead.insertRow(),
    tbody = table.createTBody();
  headers.forEach((label) => {
    const th = element('th', label);
    th.scope = 'col';
    tr.append(th);
  });
  rows.forEach((values) => {
    const row = tbody.insertRow();
    values.forEach((value) => {
      const cell = row.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value ?? '—';
    });
  });
  wrap.append(table);
  return wrap;
}
function stats(entries) {
  const grid = element('div', undefined, 'stats admin-stats');
  for (const [label, value] of entries) {
    const card = element('article', undefined, 'card');
    card.append(element('span', label), element('b', value));
    grid.append(card);
  }
  return grid;
}
function panelCard(title, copy) {
  const card = element('section', undefined, 'panel');
  const heading = element('div', undefined, 'section-heading');
  heading.append(element('div', undefined, ''));
  const titleWrap = heading.firstChild;
  titleWrap.append(element('h2', title));
  if (copy) titleWrap.append(element('p', copy));
  card.append(heading);
  return card;
}
function currentMonth(rows) {
  const from = new Date();
  from.setDate(1);
  from.setHours(0, 0, 0, 0);
  return rows.filter((row) => new Date(row.fecha) >= from);
}

// Muestra los perfiles de clientes y proveedores junto con su actividad.
function renderDirectory(data, activity) {
  const providers = data.proveedores || [],
    metrics = data.stats || {};
  content.replaceChildren(
    stats([
      ['Tiendas activas', String(metrics.tiendas || 0)],
      ['Ventas brutas de la red', money(metrics.ventas_brutas)],
      ['Prendas publicadas', String(metrics.prendas_publicadas || 0)]
    ])
  );
  const layout = element('div', undefined, 'admin-directory-grid'),
    directory = panelCard(
      'Directorio de tiendas',
      'Proveedores activos y resultados de su catálogo.'
    ),
    aside = element('div', undefined, 'admin-activity-column');
  const toolbar = element('div', undefined, 'toolbar admin-directory-toolbar'),
    search = element('input');
  search.type = 'search';
  search.placeholder = 'Buscar tienda o correo';
  search.setAttribute('aria-label', 'Buscar tienda o correo');
  toolbar.append(search);
  directory.append(toolbar);
  const tableSlot = element('div');
  directory.append(tableSlot);
  const renderRows = () => {
    const query = search.value.trim().toLocaleLowerCase('es-MX'),
      filtered = providers.filter((p) =>
        `${p.nombre} ${p.correo || ''}`.toLocaleLowerCase('es-MX').includes(query)
      );
    tableSlot.replaceChildren(
      filtered.length
        ? table(
            ['Tienda', 'Correo', 'Prendas', 'Ventas registradas'],
            filtered.map((p) => [
              element('strong', p.nombre),
              p.correo || '—',
              String(p.productos || 0),
              money(p.ventas)
            ])
          )
        : element('p', 'No hay tiendas que coincidan.', 'muted')
    );
  };
  search.addEventListener('input', renderRows);
  renderRows();
  const network = panelCard('Actividad de la red', 'Solicitudes actuales de proveedores.');
  network.append(
    table(
      ['Pendiente', 'Cantidad'],
      [
        ['Accesos a tiendas', String(activity.requests || 0)],
        ['Prendas por revisar', String(activity.products || 0)]
      ]
    )
  );
  const link = element('a', 'Abrir accesos y permisos →', 'button secondary');
  link.href = '/solicitudes.html';
  network.append(link);
  aside.append(network);
  const newStores = panelCard(
    'Tiendas recientes',
    'Las altas aparecen después de que administración aprueba su acceso.'
  );
  newStores.append(
    providers.length
      ? element(
          'p',
          providers
            .slice(0, 4)
            .map((p) => p.nombre)
            .join(' · '),
          'muted'
        )
      : element('p', 'Aún no hay tiendas activas.', 'muted')
  );
  aside.append(newStores);
  layout.append(directory, aside);
  content.append(layout);
}

// Dibuja la cola de prendas y las acciones para revisar una propuesta.
function renderReview(rows) {
  const pending = rows.filter((item) => item.estado === 'pendiente'),
    published = rows.filter(
      (item) => item.estado === 'aprobada' || item.estado === 'publicada'
    ).length;
  content.replaceChildren(
    stats([
      ['Pendientes de revisión', String(pending.length).padStart(2, '0')],
      ['Publicadas', String(published).padStart(2, '0')],
      ['Propuestas recibidas', String(rows.length).padStart(2, '0')]
    ])
  );
  const layout = element('div', undefined, 'review-layout'),
    queue = panelCard(
      'Cola de revisión',
      'Abre una propuesta para revisar los datos antes de publicarla.'
    ),
    detail = panelCard('Detalle de propuesta', 'Selecciona una prenda de la cola.');
  const queueItems = element('div', undefined, 'review-queue'),
    detailBody = element('div', undefined, 'review-detail');
  detail.append(detailBody);
  if (!pending.length) {
    queueItems.append(element('p', 'No hay prendas pendientes de revisión.', 'empty'));
    detailBody.append(element('p', 'La cola está al día.', 'muted'));
  } else {
    function select(item, button) {
      queueItems
        .querySelectorAll('button')
        .forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      detailBody.replaceChildren();
      const photo = element('div', undefined, 'review-photo');
      if (item.foto) {
        const img = element('img');
        img.src = item.foto;
        img.alt = 'Foto de ' + item.nombre;
        photo.append(img);
      } else photo.append(element('span', '♧', 'placeholder-garment'));
      detailBody.append(photo);
      detailBody.append(
        element('h3', item.nombre),
        element('p', `${item.proveedor} · ${item.categoria}`, 'muted'),
        element('p', item.descripcion || 'Sin descripción.'),
        element('p', money(item.precio_venta) + ' · ' + (item.variantes || 'Sin variantes'))
      );
      const actions = element('div', undefined, 'revision-actions'),
        approve = element('button', 'Aprobar y publicar', 'button'),
        deny = element('button', 'Negar propuesta', 'button danger');
      approve.type = deny.type = 'button';
      const decide = async (state) => {
        approve.disabled = deny.disabled = true;
        try {
          await api('revision/' + item.id_producto, { estado: state });
          await load();
        } catch (error) {
          status.textContent = error.message;
          status.hidden = false;
          status.className = 'notice error';
          approve.disabled = deny.disabled = false;
        }
      };
      approve.onclick = () => decide('aprobada');
      deny.onclick = () => decide('rechazada');
      actions.append(approve, deny);
      detailBody.append(actions);
    }
    pending.forEach((item, index) => {
      const row = element('article', undefined, 'review-item'),
        info = element('div'),
        button = element('button', 'Revisar detalle', 'button secondary');
      info.append(
        element('strong', item.nombre),
        element('span', `${item.proveedor} · ${item.categoria}`, 'muted'),
        element('span', 'Pendiente', 'status-chip low')
      );
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      button.onclick = () => select(item, button);
      row.append(info, button);
      queueItems.append(row);
      if (index === 0) select(item, button);
    });
  }
  queue.append(queueItems);
  layout.append(queue, detail);
  content.append(layout);
}

// Separa los ingresos operativos de las ventas originadas en pagos simulados.
function renderIncome(allRows) {
  const rows = currentMonth(allRows),
    registered = rows.filter((row) => !row.simulada),
    simulated = rows.filter((row) => row.simulada),
    sum = (list) => list.reduce((total, row) => total + Number(row.importe), 0),
    stores = [...new Set(rows.map((row) => row.proveedor))];
  content.replaceChildren(
    stats([
      ['Venta bruta registrada', money(sum(registered))],
      ['Compras simuladas', money(sum(simulated))],
      ['Tiendas con ventas', String(stores.length)]
    ])
  );
  const layout = element('div', undefined, 'income-layout'),
    trend = panelCard(
      'Tendencia de ventas',
      'Importes registrados por día durante la semana actual.'
    ),
    side = panelCard(
      'Alcance del reporte',
      'Tiendas proveedoras activas. Compras simuladas separadas del total registrado.'
    );
  const now = new Date(),
    monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(d.getDate() + i);
    return d;
  });
  const daily = days.map((day) =>
    rows
      .filter((row) => {
        const date = new Date(row.fecha);
        return date.toDateString() === day.toDateString();
      })
      .reduce((total, row) => total + Number(row.importe), 0)
  );
  const max = Math.max(...daily, 1),
    chart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  chart.setAttribute('viewBox', '0 0 700 230');
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', 'Tendencia de ventas de los últimos siete días');
  chart.classList.add('income-chart');
  [35, 90, 145, 200].forEach((y) => {
    const line = document.createElementNS(chart.namespaceURI, 'line');
    line.setAttribute('x1', '18');
    line.setAttribute('x2', '682');
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute('stroke', '#E8E9E1');
    line.setAttribute('stroke-width', '1');
    chart.append(line);
  });
  const points = daily
      .map((value, index) => `${35 + index * 105},${190 - (value / max) * 145}`)
      .join(' '),
    poly = document.createElementNS(chart.namespaceURI, 'polyline');
  poly.setAttribute('points', points);
  poly.setAttribute('fill', 'none');
  poly.setAttribute('stroke', '#758363');
  poly.setAttribute('stroke-width', '3');
  poly.setAttribute('stroke-linecap', 'round');
  poly.setAttribute('stroke-linejoin', 'round');
  chart.append(poly);
  days.forEach((day, index) => {
    const circle = document.createElementNS(chart.namespaceURI, 'circle');
    circle.setAttribute('cx', String(35 + index * 105));
    circle.setAttribute('cy', String(190 - (daily[index] / max) * 145));
    circle.setAttribute('r', '5');
    circle.setAttribute('fill', '#48563F');
    chart.append(circle);
    const label = document.createElementNS(chart.namespaceURI, 'text');
    label.setAttribute('x', String(35 + index * 105));
    label.setAttribute('y', '220');
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('font-size', '10');
    label.setAttribute('fill', '#777D72');
    label.textContent = new Intl.DateTimeFormat('es-MX', { weekday: 'short' }).format(day);
    chart.append(label);
  });
  trend.append(chart);
  side.append(
    element('p', 'Ventas registradas', 'muted'),
    element('strong', money(sum(registered))),
    element('p', 'Pagos simulados aprobados', 'muted'),
    element('strong', money(sum(simulated)))
  );
  const storeMap = new Map();
  rows.forEach((row) => {
    const value = storeMap.get(row.proveedor) || { registered: 0, simulated: 0, count: 0 };
    value[row.simulada ? 'simulated' : 'registered'] += Number(row.importe);
    value.count++;
    storeMap.set(row.proveedor, value);
  });
  const byStore = panelCard(
    'Ingresos por tienda',
    'Importe bruto registrado y simulaciones aprobadas del mes actual.'
  );
  byStore.append(
    table(
      ['Tienda', 'Compras', 'Registrado', 'Simulado', 'Total'],
      [...storeMap.entries()]
        .sort((a, b) => b[1].registered + b[1].simulated - (a[1].registered + a[1].simulated))
        .map(([name, value]) => [
          name,
          String(value.count),
          money(value.registered),
          money(value.simulated),
          money(value.registered + value.simulated)
        ])
    )
  );
  layout.append(trend, side);
  content.append(layout, byStore);
}

// Carga los datos según el panel indicado en el HTML.
async function load() {
  try {
    status.hidden = false;
    status.className = 'notice';
    status.textContent = 'Cargando información…';
    if (panel === 'directorio') {
      const [data, requests, products] = await Promise.all([
        api('directorio'),
        api('solicitudes'),
        api('revision')
      ]);
      renderDirectory(data, {
        requests: requests.filter((item) => item.estado === 'pendiente').length,
        products: products.filter((item) => item.estado === 'pendiente').length
      });
    } else if (panel === 'revision') renderReview(await api('revision'));
    else renderIncome(await api('ingresos'));
    status.hidden = true;
  } catch (error) {
    status.textContent = error.message;
    status.hidden = false;
    status.className = 'notice error';
  }
}
load();