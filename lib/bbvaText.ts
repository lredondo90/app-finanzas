// BBVA (vía Enable Banking) manda las compras con tarjeta y las compras con Bizum en un solo texto:
//   «PAGO CON TARJETA EN SUPERMERCADOS // PAGO CON TARJETA // EL CORTE INGLES CASTELLONCASTELLON DE ES»
//   «BIZUM // OTROS // COMPRA: ORIGINAL PAELLA          BURJASSOT    ES»
// El último trozo va en columnas fijas: comercio (25) + ciudad (13) + país (2).
// Aquí se separa en comercio (texto principal) y tipo de comercio · ciudad (detalle).

const SMALL = new Set(["de", "del", "la", "las", "los", "el", "y", "e", "en", "a"]);

/** «EL CORTE INGLES» → «El Corte Ingles» (palabras cortas como «de» en minúscula) */
export function titleCase(s: string) {
  return s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/^\p{L}/u, (c) => c.toUpperCase())))
    .join(" ");
}

function splitFixed(tail: string) {
  const t = tail.replace(/\s+$/, "");
  if (t.length <= 27) return { merchant: t.trim(), city: null as string | null };
  // La ciudad va cortada a 13 letras («CASTELLON DE »): quita la palabra suelta del final
  const city = t.slice(25, 38).trim().replace(/(\s+(de|del|la|las|los|el|[a-z]))+$/i, "");
  return { merchant: t.slice(0, 25).trim(), city: city || null };
}

export interface BbvaPurchase {
  merchant: string; // «El Corte Ingles Castellon»
  kind: string | null; // «Supermercados» / «Bizum»
  city: string | null; // «Castellon»
  type: string; // «PAGO CON TARJETA» / «BIZUM» (para saber el medio de pago)
}

/** Si el texto es una compra con tarjeta o con Bizum de BBVA, sus partes; si no, null */
export function parseBbvaPurchase(text: string | null | undefined): BbvaPurchase | null {
  if (!text) return null;
  const parts = text.split(" // ");
  if (parts.length < 3) return null;
  const [head, op] = parts;
  const tail = parts.slice(2).join(" // ");

  const card = /^PAGO CON TARJETA(?: EN (.+))?$/i.exec(head.trim());
  if (card && /TARJETA/i.test(op)) {
    const { merchant, city } = splitFixed(tail);
    if (!merchant) return null;
    const kind = card[1]?.trim();
    return { merchant: titleCase(merchant), kind: kind ? cap(kind) : null, city: city ? titleCase(city) : null, type: "PAGO CON TARJETA" };
  }

  const bizum = /^COMPRA:\s?(.*)$/i.exec(tail);
  if (/^BIZUM$/i.test(head.trim()) && bizum) {
    const { merchant, city } = splitFixed(bizum[1]);
    if (!merchant) return null;
    return { merchant: titleCase(merchant), kind: "Bizum", city: city ? titleCase(city) : null, type: "BIZUM" };
  }
  return null;
}

const cap = (s: string) => {
  const l = s.toLowerCase().replace(/\s+/g, " ");
  return l.charAt(0).toUpperCase() + l.slice(1);
};

/** Detalle que se enseña debajo del comercio: «Supermercados · Castellon» */
export const purchaseDetail = (p: BbvaPurchase) => [p.kind, p.city].filter(Boolean).join(" · ") || null;
