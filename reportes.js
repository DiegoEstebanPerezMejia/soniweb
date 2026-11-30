'use strict';

const {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  AlignmentType,
  HeadingLevel,
  WidthType,
  BorderStyle,
  ShadingType
} = require('docx');

// Define los formatos de fecha y moneda y los bordes de las tablas del informe.
const fail = (message, status = 400) => Object.assign(Error(message), { status });
const money = (value) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0));
const dateLabel = (value) =>
  new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium' }).format(value);
const borders = {
  top: { style: BorderStyle.SINGLE, size: 1, color: 'E5E6DF' },
  bottom: { style: BorderStyle.SINGLE, size: 1, color: 'E5E6DF' },
  left: { style: BorderStyle.SINGLE, size: 1, color: 'E5E6DF' },
  right: { style: BorderStyle.SINGLE, size: 1, color: 'E5E6DF' },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E5E6DF' },
  insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'E5E6DF' }
};

// Construye las celdas, filas y encabezados que se reutilizan en el documento Word.
function cell(value, header = false) {
  return new TableCell({
    width: { size: 100, type: WidthType.AUTO },
    shading: header ? { fill: '48563F', type: ShadingType.CLEAR } : undefined,
    margins: { top: 90, bottom: 90, left: 110, right: 110 },
    borders,
    children: [
      new Paragraph({
        children: [
          new TextRun({
            text: String(value ?? '—'),
            bold: header,
            color: header ? 'FFFFFF' : '30352C',
            size: 18
          })
        ]
      })
    ]
  });
}
function table(headers, rows) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: headers.map(() => Math.floor(9000 / headers.length)),
    borders,
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((value) => cell(value, true)) }),
      ...rows.map((row) => new TableRow({ children: row.map((value) => cell(value)) }))
    ]
  });
}
function heading(text, level = HeadingLevel.HEADING_2) {
  return new Paragraph({
    text,
    heading: level,
    spacing: { before: 260, after: 100 },
    keepNext: true
  });
}

// Calcula el inicio y el final del periodo semanal o mensual.
function periodRange(periodo) {
  const end = new Date(),
    start = new Date(end);
  if (periodo === 'semanal') {
    const day = (start.getDay() + 6) % 7;
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - day);
  } else {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
  }
  return { start, end };
}

// Restringe el informe por rol, consulta los datos del periodo y prepara la descarga Word.
function instalar(app, db, ruta) {
  ruta('get', '/api/reportes/ventas', async (req, res) => {
    const periodo = req.query.periodo;
    if (!['semanal', 'mensual'].includes(periodo))
      throw fail('Elige un periodo semanal o mensual.');
    const { start, end } = periodRange(periodo),
      esProveedor = req.usuario.rol === 'proveedor';
    const supplierId = esProveedor ? req.usuario.id_proveedor : null;
    const args = [start.toISOString(), end.toISOString()];
    const scope = esProveedor
      ? 'AND d.proveedor_atribuido=$3'
      : "AND d.proveedor_atribuido IN (SELECT id_proveedor FROM usuario WHERE rol='proveedor' AND activo=TRUE AND id_proveedor IS NOT NULL)";
    if (esProveedor) args.push(supplierId);
    const ventas = (
      await db.query(
        `
   SELECT v.id_venta,f.folio,v.fecha,
    (s.id_venta IS NOT NULL) AS simulada,
    SUM(d.cantidad)::INTEGER AS unidades,
    (SUM(d.cantidad*d.precio_unitario) - COALESCE(MAX(v.descuento),0) *
      SUM(d.cantidad*d.precio_unitario) / NULLIF((SELECT SUM(all_d.cantidad*all_d.precio_unitario)
        FROM detalle_venta all_d WHERE all_d.id_venta=v.id_venta),0))::NUMERIC(14,2) AS importe,
    COALESCE(pr.nombre,'Sin tienda') AS tienda
   FROM venta v JOIN detalle_venta d USING(id_venta)
   LEFT JOIN factura f USING(id_venta)
   LEFT JOIN venta_simulada s USING(id_venta)
   JOIN proveedor pr ON pr.id_proveedor=d.proveedor_atribuido
   WHERE v.fecha >= $1 AND v.fecha < $2 ${scope}
   GROUP BY v.id_venta,f.folio,v.fecha,s.id_venta,pr.id_proveedor,pr.nombre
   ORDER BY v.fecha DESC`,
        args
      )
    ).rows;
    const productsArgs = [...args];
    const productos = (
      await db.query(
        `
   WITH lineas AS (
    SELECT v.id_venta,v.descuento,p.id_producto,p.nombre AS producto,pr.id_proveedor,pr.nombre AS tienda,
     d.cantidad,d.cantidad*d.precio_unitario AS bruto,
     SUM(d.cantidad*d.precio_unitario) OVER(PARTITION BY v.id_venta) AS subtotal
    FROM venta v JOIN detalle_venta d USING(id_venta)
    JOIN variante_producto vp USING(id_variante) JOIN producto p USING(id_producto)
    JOIN proveedor pr ON pr.id_proveedor=d.proveedor_atribuido
    WHERE v.fecha >= $1 AND v.fecha < $2 ${scope}
   )
   SELECT producto,tienda,SUM(cantidad)::INTEGER AS unidades,
    SUM(bruto-COALESCE(descuento,0)*bruto/NULLIF(subtotal,0))::NUMERIC(14,2) AS importe
   FROM lineas GROUP BY id_producto,producto,id_proveedor,tienda
   ORDER BY importe DESC,unidades DESC LIMIT 12`,
        productsArgs
      )
    ).rows;
    const total = ventas.reduce((sum, row) => sum + Number(row.importe), 0);
    const units = ventas.reduce((sum, row) => sum + Number(row.unidades), 0);
    const simulated = ventas
      .filter((row) => row.simulada)
      .reduce((sum, row) => sum + Number(row.importe), 0);
    const stores = [...new Map(ventas.map((row) => [String(row.tienda), row.tienda])).values()];
    const data = {
      title: esProveedor
        ? 'Reporte de ventas del proveedor'
        : 'Reporte de ventas de tiendas activas',
      owner: esProveedor
        ? (await db.query('SELECT nombre FROM proveedor WHERE id_proveedor=$1', [supplierId]))
            .rows[0]?.nombre || 'Proveedor'
        : 'Administración SoniClothes',
      scope: esProveedor
        ? 'Incluye únicamente las ventas atribuidas a esta tienda.'
        : 'Incluye las ventas atribuidas a tiendas con cuenta de proveedor activa.',
      period: periodo === 'semanal' ? 'Semanal' : 'Mensual',
      start,
      end,
      ventas,
      productos,
      total,
      units,
      simulated,
      transactions: ventas.length,
      stores: stores.length,
      avg: ventas.length ? total / ventas.length : 0
    };
    if (req.query.formato === 'json')
      return res.json({ ...data, start: data.start.toISOString(), end: data.end.toISOString() });
    const rows = [
      ['Ventas brutas', money(total)],
      ['Transacciones', String(data.transactions)],
      ['Prendas vendidas', String(units)],
      ['Tiendas incluidas', esProveedor ? '1' : String(stores.length)],
      ['Ticket promedio', money(data.avg)],
      ['Compras simuladas incluidas', money(simulated)]
    ];
    const children = [
      new Paragraph({ text: 'SoniClothes', heading: HeadingLevel.TITLE, spacing: { after: 80 } }),
      new Paragraph({
        children: [new TextRun({ text: data.title, bold: true, size: 30, color: '48563F' })],
        spacing: { after: 80 }
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: `${data.period} · ${dateLabel(start)} – ${dateLabel(end)}`,
            color: '68745E',
            size: 20
          })
        ],
        spacing: { after: 100 }
      }),
      new Paragraph({
        children: [
          new TextRun({ text: `Preparado para: ${data.owner}`, bold: true }),
          new TextRun({ text: `\n${data.scope}` })
        ],
        spacing: { after: 180 }
      }),
      heading('Resumen del periodo'),
      table(['Indicador', 'Resultado'], rows),
      heading('Ventas por tienda'),
      table(
        ['Tienda', 'Fecha', 'Folio', 'Unidades', 'Importe'],
        ventas
          .slice(0, 18)
          .map((row) => [
            row.tienda,
            dateLabel(new Date(row.fecha)),
            row.folio || `Venta ${row.id_venta}`,
            row.unidades,
            money(row.importe)
          ])
      ),
      heading('Productos con más ventas'),
      table(
        ['Producto', 'Tienda', 'Unidades', 'Importe'],
        productos.map((row) => [row.producto, row.tienda, row.unidades, money(row.importe)])
      ),
      new Paragraph({
        children: [
          new TextRun({
            text: 'Documento generado desde SoniClothes. Las compras simuladas corresponden a pagos de prueba aprobados y no a cobros bancarios reales.',
            italics: true,
            color: '777D72',
            size: 16
          })
        ],
        spacing: { before: 180 }
      })
    ];
    const doc = new Document({
      creator: 'SoniClothes',
      title: `Reporte ${data.period} · ${data.owner}`,
      styles: {
        default: {
          document: { run: { font: 'Aptos', size: 20, color: '30352C' } },
          heading1: {
            run: { font: 'Aptos Display', bold: true, color: '30352C', size: 34 },
            paragraph: { spacing: { before: 260, after: 140 } }
          },
          heading2: {
            run: { font: 'Aptos Display', bold: true, color: '48563F', size: 24 },
            paragraph: { spacing: { before: 220, after: 90 } }
          }
        }
      },
      sections: [
        {
          properties: {
            page: {
              size: { width: 11906, height: 16838 },
              margin: { top: 850, right: 900, bottom: 850, left: 900 }
            }
          },
          children
        }
      ]
    });
    const file = await Packer.toBuffer(doc);
    const periodSlug = periodo === 'semanal' ? 'Semanal' : 'Mensual';
    // HTTP header filenames should remain ASCII across browsers and proxies.
    const ownerSlug = esProveedor
      ? data.owner
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^A-Za-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '') || 'Proveedor'
      : 'Administracion';
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Reporte-${ownerSlug}-${periodSlug}.docx"`
    );
    res.send(file);
  });
}

module.exports = { instalar };
