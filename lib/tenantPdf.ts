import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { fmt } from "@/lib/finance";

export interface TenantRow { date: string; concept: string; amount: number }

const es = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
// Las fuentes estándar del PDF solo saben escribir Latin-1 (+ €, comillas, rayas…)
const safe = (s: string) => s.replace(/[  ]/g, " ").replace(/[^\x20-\x7E\xA0-\xFF€‘’“”–—•…]/g, "");
const money = (v: number) => safe(fmt(v));

const NAVY = rgb(7 / 255, 33 / 255, 70 / 255);
const BLUE = rgb(0, 68 / 255, 129 / 255);
const SKY = rgb(0.36, 0.62, 0.93);
const INK = rgb(0.11, 0.13, 0.17);
const MUTED = rgb(0.42, 0.46, 0.53);
const LINE = rgb(0.87, 0.89, 0.92);
const ZEBRA = rgb(0.965, 0.973, 0.985);
const GOOD = rgb(0.05, 0.55, 0.35);
const WHITE = rgb(1, 1, 1);

/**
 * PDF con la lista de recibos del inquilino.
 * `paidOn` = si es una liquidación ya cobrada, la fecha del pago.
 */
export async function tenantPdf({ rows, generated, paidOn }: { rows: TenantRow[]; generated: string; paidOn?: string | null }) {
  const doc = await PDFDocument.create();
  doc.setTitle(paidOn ? "Gastos de la vivienda · liquidación" : "Gastos de la vivienda pendientes");
  doc.setCreator("App finanzas");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const W = 595.28, H = 841.89, M = 48;
  const asc = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const gastos = asc.filter((r) => r.amount > 0);
  const pagos = asc.filter((r) => r.amount < 0);
  const sumGastos = gastos.reduce((a, r) => a + r.amount, 0);
  const sumPagos = -pagos.reduce((a, r) => a + r.amount, 0);
  const total = sumGastos - sumPagos;
  const range = gastos.length ? [gastos[0].date, gastos[gastos.length - 1].date] : asc.length ? [asc[0].date, asc[asc.length - 1].date] : null;

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const text = (p: PDFPage, s: string, x: number, yy: number, size: number, f: PDFFont = font, color = INK) =>
    p.drawText(safe(s), { x, y: yy, size, font: f, color });
  const right = (p: PDFPage, s: string, xr: number, yy: number, size: number, f: PDFFont = font, color = INK) =>
    text(p, s, xr - f.widthOfTextAtSize(safe(s), size), yy, size, f, color);
  const fit = (s: string, f: PDFFont, size: number, max: number) => {
    let t = safe(s);
    if (f.widthOfTextAtSize(t, size) <= max) return t;
    while (t.length > 1 && f.widthOfTextAtSize(t + "…", size) > max) t = t.slice(0, -1);
    return t + "…";
  };

  // Columnas de la tabla
  const cDate = M + 14, cConcept = M + 100, cAmount = W - M - 14;
  const tableHead = () => {
    page.drawRectangle({ x: M, y: y - 8, width: W - 2 * M, height: 26, color: NAVY });
    text(page, "FECHA", cDate, y, 8.5, bold, WHITE);
    text(page, "CONCEPTO", cConcept, y, 8.5, bold, WHITE);
    right(page, "IMPORTE", cAmount, y, 8.5, bold, WHITE);
    y -= 26;
  };
  const newPage = (first: boolean) => {
    page = doc.addPage([W, H]);
    pages.push(page);
    if (first) {
      // Cabecera con banda de color
      page.drawRectangle({ x: 0, y: H - 150, width: W, height: 150, color: NAVY });
      page.drawRectangle({ x: 0, y: H - 150, width: W, height: 4, color: SKY });
      page.drawCircle({ x: W - 40, y: H - 10, size: 110, color: BLUE, opacity: 0.55 });
      text(page, paidOn ? "LIQUIDACIÓN DE GASTOS" : "GASTOS PENDIENTES DE PAGO", M, H - 54, 9, bold, rgb(0.7, 0.8, 0.95));
      text(page, "Gastos de la vivienda", M, H - 84, 24, bold, WHITE);
      const sub = range ? (range[0] === range[1] ? `Recibo del ${es(range[0])}` : `Recibos del ${es(range[0])} al ${es(range[1])}`) : "Sin recibos";
      text(page, sub, M, H - 108, 12, font, WHITE);
      text(page, `Generado el ${es(generated)}${paidOn ? ` · Pagado el ${es(paidOn)}` : ""}`, M, H - 126, 9.5, font, rgb(0.75, 0.82, 0.92));
      y = H - 150;
    } else {
      page.drawRectangle({ x: 0, y: H - 6, width: W, height: 6, color: NAVY });
      y = H - 40;
    }
  };

  newPage(true);

  // Resumen: tres cajas
  y -= 28;
  const boxes: [string, string, boolean][] = [
    [paidOn ? "Total pagado" : "Total a pagar", money(paidOn ? sumGastos : total), true],
    ["Recibos", String(gastos.length), false],
    ["Importe de los recibos", money(sumGastos), false],
  ];
  const bw = (W - 2 * M - 2 * 12) / 3, bh = 62;
  boxes.forEach(([label, value, main], i) => {
    const x = M + i * (bw + 12);
    page.drawRectangle({ x, y: y - bh, width: bw, height: bh, color: main ? rgb(0.92, 0.95, 1) : ZEBRA, borderColor: main ? SKY : LINE, borderWidth: 1 });
    text(page, label.toUpperCase(), x + 12, y - 20, 7.5, bold, MUTED);
    text(page, value, x + 12, y - 46, main ? 20 : 17, bold, main ? BLUE : INK);
  });
  y -= bh + 34;

  const section = (title: string, list: TenantRow[], sign: 1 | -1, subtotalLabel: string, subtotal: number) => {
    if (y < 140) newPage(false);
    text(page, title, M, y, 12, bold, NAVY);
    y -= 22;
    tableHead();
    list.forEach((r, i) => {
      if (y < 80) { newPage(false); tableHead(); }
      if (i % 2 === 1) page.drawRectangle({ x: M, y: y - 8, width: W - 2 * M, height: 24, color: ZEBRA });
      text(page, es(r.date), cDate, y, 10, font, MUTED);
      text(page, fit(r.concept, font, 10, cAmount - cConcept - 90), cConcept, y, 10);
      right(page, money(sign * r.amount), cAmount, y, 10, font, sign < 0 ? GOOD : INK);
      y -= 24;
    });
    page.drawLine({ start: { x: M, y: y + 14 }, end: { x: W - M, y: y + 14 }, thickness: 1, color: LINE });
    y -= 6;
    text(page, subtotalLabel, cConcept, y, 10.5, bold);
    right(page, money(subtotal), cAmount, y, 10.5, bold, sign < 0 ? GOOD : INK);
    y -= 34;
  };

  if (gastos.length) section("Recibos", gastos, 1, "Total de recibos", sumGastos);
  if (pagos.length) section("Pagos ya recibidos", pagos, -1, "Total pagado", sumPagos);

  // Total final destacado
  if (pagos.length && !paidOn) {
    if (y < 100) newPage(false);
    page.drawRectangle({ x: M, y: y - 18, width: W - 2 * M, height: 40, color: NAVY });
    text(page, paidOn ? "Saldo tras el pago" : "Total pendiente", M + 14, y - 3, 12, bold, WHITE);
    right(page, money(total), W - M - 14, y - 3, 14, bold, WHITE);
    y -= 50;
  }

  // Pie con número de página
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 44 }, end: { x: W - M, y: 44 }, thickness: 0.6, color: LINE });
    text(p, `Generado el ${es(generated)}`, M, 30, 8, font, MUTED);
    right(p, `Página ${i + 1} de ${pages.length}`, W - M, 30, 8, font, MUTED);
  });

  return doc.save();
}
