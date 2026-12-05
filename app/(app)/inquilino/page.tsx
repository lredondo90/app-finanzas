import Hero from "@/components/Hero";
import ShareList from "@/components/ShareList";
import { deleteTenantEntry, importTenantList, saveTenantEntry, settleTenantList, undoTenantSettlement } from "@/app/actions";
import { fmt, todayMadrid } from "@/lib/finance";
import { getUser } from "@/lib/data";

export const dynamic = "force-dynamic";

const es = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

export default async function InquilinoPage() {
  const { supabase } = await getUser();
  const [{ data, error }, { data: settlements }] = await Promise.all([
    supabase.from("tenant_entries").select("id, date, concept, amount, movement_id, settlement_id").order("date", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("tenant_settlements").select("id, paid_on, amount, from_date, to_date").order("paid_on", { ascending: false }).order("created_at", { ascending: false }),
  ]);
  const all = (data ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
  // Pendiente = lo que aún no está en ninguna liquidación
  const rows = all.filter((r) => !r.settlement_id);
  const settled = (settlements ?? []).map((s) => ({ ...s, amount: Number(s.amount), rows: all.filter((r) => r.settlement_id === s.id) }));
  const total = rows.reduce((a, r) => a + r.amount, 0);
  const gastos = rows.filter((r) => r.amount > 0);
  const pagos = rows.filter((r) => r.amount < 0);
  const sumGastos = gastos.reduce((a, r) => a + r.amount, 0);
  const sumPagos = -pagos.reduce((a, r) => a + r.amount, 0);
  const t = todayMadrid();
  const today = `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;

  // Texto para enviar: gastos por fecha, pagos y lo que queda
  const asc = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const text = [
    "Gastos pendientes:",
    ...asc.filter((r) => r.amount > 0).map((r) => `${es(r.date)} · ${r.concept} · ${fmt(r.amount)}`),
    ...(pagos.length ? ["", "Pagos recibidos:", ...asc.filter((r) => r.amount < 0).map((r) => `${es(r.date)} · ${r.concept} · ${fmt(-r.amount)}`)] : []),
    "",
    `Total pendiente: ${fmt(total)}`,
  ].join("\n");

  return (
    <div className="space-y-4">
      <Hero kicker="Tu inquilino te debe" value={fmt(Math.max(0, total))}
        sub={total < -0.005 ? `Te ha pagado ${fmt(-total)} de más` : `${fmt(sumGastos)} de gastos · ${fmt(sumPagos)} pagado`} />

      {error && <p className="card bg-bad/10 text-sm text-bad">No se ha podido leer la lista: {error.message}</p>}

      {rows.length > 0 && (
        <div className="card space-y-3">
          <a href="/inquilino/pdf" download className="btn flex min-h-[2.75rem] w-full items-center justify-center gap-2">Descargar PDF</a>
          <ShareList text={text} title="Gastos pendientes" />
        </div>
      )}

      <section className="card">
        <h2 className="section-title mb-1">Gastos y pagos</h2>
        {rows.length === 0 && settled.length > 0 && <p className="py-6 text-center text-sm text-muted">Está todo cobrado. Los recibos nuevos irán apareciendo aquí.</p>}
        {rows.length === 0 && settled.length === 0 && <p className="py-6 text-center text-sm text-muted">Aún no hay nada apuntado. Marca un gasto como «Del inquilino» en Movimientos o añádelo aquí abajo.</p>}
        <ul className="divide-y divide-line/70">
          {rows.map((r) => (
            <li key={r.id} className="flex min-h-[3.25rem] items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{r.concept}</div>
                <div className="truncate text-xs text-muted">{es(r.date)} · {r.amount < 0 ? "Pago recibido" : "Te lo debe"}{r.movement_id ? " · del banco" : ""}</div>
              </div>
              <div className={`tnum shrink-0 font-semibold ${r.amount < 0 ? "text-good" : ""}`}>{r.amount < 0 ? `−${fmt(-r.amount)}` : fmt(r.amount)}</div>
              <form action={deleteTenantEntry}>
                <input type="hidden" name="id" value={r.id} />
                <button className="flex h-11 w-9 items-center justify-center text-muted hover:text-bad" aria-label={`Quitar ${r.concept}`}>×</button>
              </form>
            </li>
          ))}
        </ul>
        {rows.length > 0 && (
          <div className="mt-2 flex justify-between border-t border-line pt-3 font-semibold"><span>Te debe</span><span className="tnum">{fmt(total)}</span></div>
        )}
      </section>

      {rows.length > 0 && (
        <details className="card">
          <summary className="cursor-pointer list-none font-semibold">Me ha pagado esta lista</summary>
          <form action={settleTenantList} className="mt-3 space-y-2">
            <p className="text-sm text-muted">
              Los {rows.length} apuntes de arriba ({fmt(total)}) se guardan como pagados en «Listas ya cobradas» y la cuenta vuelve a 0.
              Si te equivocas, puedes deshacerlo.
            </p>
            <label className="block text-sm">
              <span className="text-muted">Fecha en que te pagó</span>
              <input className="input mt-1" type="date" name="paid_on" required defaultValue={today} />
            </label>
            <button className="btn w-full">Marcar como cobrada y empezar de 0</button>
          </form>
        </details>
      )}

      <section className="card">
        <h2 className="section-title mb-2">Añadir a mano</h2>
        <form action={saveTenantEntry} className="grid grid-cols-2 gap-2">
          <select className="input col-span-2" name="kind" aria-label="Tipo" defaultValue="gasto">
            <option value="gasto">Gasto que me debe</option>
            <option value="pago">Pago que me ha hecho</option>
          </select>
          <input className="input" type="date" name="date" required defaultValue={today} aria-label="Fecha" />
          <input className="input tnum" name="amount" inputMode="decimal" placeholder="Importe €" required aria-label="Importe" />
          <input className="input col-span-2" name="concept" placeholder="Concepto (luz, comunidad, alquiler…)" aria-label="Concepto" />
          <button className="btn col-span-2">Añadir</button>
        </form>
      </section>

      <details className="card">
        <summary className="cursor-pointer list-none font-semibold">Pegar un listado</summary>
        <form action={importTenantList} className="mt-3 space-y-2">
          <p className="text-xs text-muted">Una línea por gasto: fecha; concepto; importe. Por ejemplo: 05/10/2026; Luz; 61,47</p>
          <textarea className="input h-36" name="list" aria-label="Listado" placeholder={"05/10/2026; Luz; 61,47\n02/11/2026; Comunidad; 118,40"} />
          <button className="btn">Cargar listado</button>
        </form>
      </details>

      {settled.length > 0 && (
        <section className="card">
          <h2 className="section-title mb-1">Listas ya cobradas</h2>
          <ul className="divide-y divide-line/70">
            {settled.map((s) => (
              <li key={s.id}>
                <details className="py-2">
                  <summary className="flex min-h-[3.25rem] cursor-pointer list-none items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">Cobrada el {es(s.paid_on)}</div>
                      <div className="truncate text-xs text-muted">
                        {s.from_date && s.to_date ? `Recibos del ${es(s.from_date)} al ${es(s.to_date)}` : "Sin recibos"} · {s.rows.filter((r) => r.amount > 0).length} recibos
                      </div>
                    </div>
                    <div className="tnum shrink-0 font-semibold text-good">{fmt(s.amount)}</div>
                  </summary>
                  <ul className="mt-1 space-y-1 border-l-2 border-line pl-3 text-sm">
                    {[...s.rows].sort((a, b) => a.date.localeCompare(b.date)).map((r) => (
                      <li key={r.id} className="flex justify-between gap-3">
                        <span className="min-w-0 truncate"><span className="text-muted">{es(r.date)}</span> · {r.concept}</span>
                        <span className={`tnum shrink-0 ${r.amount < 0 ? "text-good" : ""}`}>{r.amount < 0 ? `−${fmt(-r.amount)}` : fmt(r.amount)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <a href={`/inquilino/pdf?s=${s.id}`} download className="btn-ghost min-h-[2.75rem]">Descargar PDF</a>
                    <form action={undoTenantSettlement}>
                      <input type="hidden" name="id" value={s.id} />
                      <button className="btn-ghost min-h-[2.75rem] text-bad">Deshacer (volver a pendientes)</button>
                    </form>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
