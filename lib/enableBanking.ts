// Cliente mínimo de la API de Enable Banking (PSD2). Solo se usa en el servidor.
import { createSign } from "crypto";
import type { Movement } from "./movement";
import { mccLabel } from "./mcc";
import { parseBbvaPurchase, purchaseDetail } from "./bbvaText";
import { norm } from "./bankSuggest";

const API = "https://api.enablebanking.com";

/** El banco solo deja consultar unas 4 veces al día sin ti delante (norma PSD2) */
export const RATE_LIMIT = "Límite diario del banco alcanzado: se volverá a sincronizar mañana.";

export function enableBankingConfigured() {
  return !!process.env.ENABLE_BANKING_APP_ID && !!process.env.ENABLE_BANKING_PRIVATE_KEY;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** JWT RS256 firmado con la clave privada de la aplicación (kid = id de la aplicación) */
function token() {
  const appId = process.env.ENABLE_BANKING_APP_ID!;
  // La clave se puede pegar en Vercel con saltos de línea reales o como \n
  const key = process.env.ENABLE_BANKING_PRIVATE_KEY!.replace(/\\n/g, "\n");
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid: appId }));
  const payload = b64url(JSON.stringify({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat: now, exp: now + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${b64url(signer.sign(key))}`;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try {
      const j = JSON.parse(text);
      msg = j.message ?? j.detail ?? j.error ?? text;
    } catch {}
    if (res.status === 429) throw new Error(RATE_LIMIT);
    throw new Error(`Enable Banking ${res.status}: ${String(msg).slice(0, 300)}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export interface Aspsp { name: string; country: string; logo?: string; psu_types?: string[] }

export async function listAspsps(country = "ES") {
  const r = await call<{ aspsps: Aspsp[] }>("GET", `/aspsps?country=${country}&psu_type=personal`);
  return r.aspsps ?? [];
}

/** Paso 1 del permiso: devuelve la URL del banco a la que hay que ir */
export async function startAuth(aspsp: { name: string; country: string }, redirectUrl: string, state: string) {
  const ask = (seconds: number) => call<{ url: string; authorization_id: string }>("POST", "/auth", {
    access: { valid_until: new Date(Date.now() + seconds * 1000).toISOString() },
    aspsp,
    state,
    redirect_url: redirectUrl,
    psu_type: "personal",
  });
  try {
    return await ask(180 * 86400); // se pide el máximo habitual (180 días)
  } catch (e) {
    // Algunos bancos (p. ej. Trade Republic) solo aceptan menos: el error dice el máximo en segundos
    const max = /consent validity more than (\d+) seconds/i.exec(e instanceof Error ? e.message : "");
    if (!max) throw e;
    return ask(Number(max[1]) - 3600);
  }
}

export interface EbAccount {
  uid: string;
  account_id?: { iban?: string };
  name?: string;
  details?: string;
  product?: string;
  currency?: string;
}

/** Cuenta guardada en bank_connections.accounts. sync sin definir = aún no elegida */
export interface StoredAccount {
  uid: string;
  iban: string | null;
  name: string | null;
  product?: string | null;
  currency: string | null;
  sync?: boolean;
  label?: string | null;
  synced?: boolean; // ya se descargó su histórico inicial
  kind?: AccountKind; // sin definir = gastos
  /** Cuenta conjunta: concepto fijo de tu presupuesto en el que cuentan tus transferencias a ella (p. ej. CASA N) */
  contribution_line_id?: string | null;
  /** Cuenta conjunta: presupuesto mensual de gastos de casa (p. ej. 600 € en Revolut entre los dos) */
  house_budget?: number | null;
  balance?: number | null; // último saldo conocido
  balance_at?: string | null; // cuándo se consultó
  /** Cuenta de recibos: concepto fijo al que van todas sus salidas (p. ej. HIPOTECA TC) */
  bill_line_id?: string | null;
}

/**
 * Para qué usas la cuenta: de gastos (se revisa todo), de ahorro o de gastos anuales (no se cuentan como gasto del mes)
 * o conjunta (de casa, con tu mujer: sus movimientos van a la pantalla Casa y nunca a tus gastos)
 */
export type AccountKind = "gastos" | "directa" | "recibos" | "ahorro" | "anuales" | "conjunta";
export const ACCOUNT_KINDS: { value: AccountKind; label: string }[] = [
  { value: "gastos", label: "Gastos del día a día" },
  { value: "directa", label: "Gastos sin revisar (todo a Otros)" },
  { value: "recibos", label: "Recibos de un concepto fijo" },
  { value: "ahorro", label: "Ahorro" },
  { value: "anuales", label: "Gastos anuales" },
  { value: "conjunta", label: "Conjunta (casa)" },
];
export const isAccountKind = (v: string): v is AccountKind => ACCOUNT_KINDS.some((k) => k.value === v);

/** Saldo actual de una cuenta (para reconocerla al elegir cuáles sincronizar) */
export async function fetchBalance(accountUid: string): Promise<number | null> {
  try {
    const r = await call<{ balances?: { balance_amount: { amount: string | number }; balance_type?: string }[] }>("GET", `/accounts/${accountUid}/balances`);
    const bs = r.balances ?? [];
    const b = bs.find((x) => /CLBD|ITBD|ITAV|CLAV|XPCD/.test(x.balance_type ?? "")) ?? bs[0];
    return b ? Number(b.balance_amount.amount) : null;
  } catch {
    return null;
  }
}

/** Paso 2: con el código de vuelta se crea la sesión con las cuentas autorizadas */
export async function createSession(code: string) {
  return call<{ session_id: string; accounts: EbAccount[]; access?: { valid_until?: string }; aspsp?: { name: string; country: string } }>(
    "POST", "/sessions", { code },
  );
}

export async function deleteSession(sessionId: string) {
  try { await call("DELETE", `/sessions/${sessionId}`); } catch { /* ya caducada */ }
}

interface EbTransaction {
  entry_reference?: string | null;
  transaction_id?: string | null;
  transaction_amount: { amount: string | number; currency: string };
  credit_debit_indicator?: "CRDT" | "DBIT";
  status?: string;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  creditor?: { name?: string | null } | null;
  debtor?: { name?: string | null } | null;
  remittance_information?: string[] | null;
  bank_transaction_code?: { description?: string | null; code?: string | null; sub_code?: string | null } | null;
  note?: string | null;
  merchant_category_code?: string | null;
  reference_number?: string | null;
  creditor_account?: { iban?: string | null; other?: { identification?: string | null } | null } | null;
  debtor_account?: { iban?: string | null; other?: { identification?: string | null } | null } | null;
  creditor_agent?: { name?: string | null } | null;
  debtor_agent?: { name?: string | null } | null;
}

const iban4 = (a?: { iban?: string | null; other?: { identification?: string | null } | null } | null) => {
  const id = a?.iban ?? a?.other?.identification;
  return id ? `cuenta ···${id.replace(/\s/g, "").slice(-4)}` : null;
};

/** Movimientos de una cuenta desde una fecha (sigue la paginación) */
export async function fetchTransactions(accountUid: string, dateFrom: string, bank: string, account: string | null = null, includePending = false): Promise<(Movement & { externalId: string | null; pending?: boolean })[]> {
  const out: (Movement & { externalId: string | null; pending?: boolean })[] = [];
  let key: string | null = null;
  const seen = new Set<string>();
  for (let page = 0; page < 50; page++) {
    const qs = new URLSearchParams({ date_from: dateFrom });
    if (key) qs.set("continuation_key", key);
    const r: { transactions?: EbTransaction[]; continuation_key?: string | null } = await call("GET", `/accounts/${accountUid}/transactions?${qs}`);
    for (const t of r.transactions ?? []) {
      // Solo movimientos contabilizados (en las cuentas «sin revisar», también los pendientes, para verlos ya)
      const pending = !!t.status && t.status !== "BOOK";
      if (pending && !(includePending && t.status === "PDNG")) continue;
      const date = (t.booking_date ?? t.value_date ?? t.transaction_date ?? "").slice(0, 10);
      const raw = Math.abs(Number(t.transaction_amount?.amount ?? 0));
      if (!date || !raw) continue;
      const amount = t.credit_debit_indicator === "CRDT" ? raw : -raw;
      const counterpart = (amount < 0 ? t.creditor?.name : t.debtor?.name)?.trim();
      const remit = (t.remittance_information ?? []).map((x) => x.trim()).filter(Boolean).join(" · ");
      const note = t.note?.trim() || null;
      const otherAcc = iban4(amount < 0 ? t.creditor_account : t.debtor_account);
      const agent = (amount < 0 ? t.creditor_agent?.name : t.debtor_agent?.name)?.trim() || null;
      const code = t.bank_transaction_code;
      const codeText = code?.description || [code?.code, code?.sub_code].filter(Boolean).join(" ") || null;
      const mcc = t.merchant_category_code?.trim() || null;
      // Lo más descriptivo como texto principal; el resto, como detalle
      const candidates = [counterpart, remit, note, otherAcc && agent ? `${agent} (${otherAcc})` : otherAcc, codeText, mccLabel(mcc)].filter(Boolean) as string[];
      let description = candidates[0] ?? (amount < 0 ? "Pago sin descripción" : "Ingreso sin descripción");
      let detail = [...new Set(candidates.slice(1))].filter((x) => x !== codeText).join(" · ") || null;
      let type = codeText;
      // Compras con tarjeta / Bizum de BBVA: el comercio como nombre y «tipo · ciudad» debajo
      const purchaseText = [remit, note].find((x) => parseBbvaPurchase(x));
      const purchase = parseBbvaPurchase(purchaseText);
      if (purchase) {
        description = purchase.merchant;
        const rest = candidates.filter((x) => x !== purchaseText && x !== codeText && !/^\*+$/.test(x) && norm(x) !== norm(purchase.merchant));
        detail = [...new Set([purchaseDetail(purchase), ...rest].filter(Boolean))].join(" · ") || null;
        type = codeText ?? purchase.type;
      }
      const counter = amount < 0 ? t.creditor_account : t.debtor_account;
      out.push({
        bank,
        account,
        accountUid,
        counterIban: (counter?.iban ?? counter?.other?.identification ?? null)?.replace(/\s/g, "").toUpperCase() || null,
        date,
        description,
        detail,
        type,
        mcc,
        amount: Math.round(amount * 100) / 100,
        externalId: pending ? null : t.entry_reference || t.transaction_id || null,
        ...(pending ? { pending: true } : {}),
        
        raw: t,
      });
    }
    key = r.continuation_key ?? null;
    if (!key || seen.has(key)) break;
    seen.add(key);
  }
  return out;
}

