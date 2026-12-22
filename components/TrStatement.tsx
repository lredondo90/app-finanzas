"use client";

import { useRef, useState, useTransition, type ClipboardEvent, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { addMissingLine, dropExtraMovement, reconcileTrStatement, type ReconcileResult } from "@/app/trStatementActions";

const eur = (v: number) => v.toLocaleString("es-ES", { style: "currency", currency: "EUR" });
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Subir el extracto de Trade Republic y ver qué cuadra */
export default function TrStatement() {
  const [res, setRes] = useState<ReconcileResult | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  const router = useRouter();

  const [file, setFile] = useState<File | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const pasteBox = useRef<HTMLDivElement>(null);

  const upload = (f: File) => start(async () => {
    setDone({});
    setRes(null);
    const form = new FormData();
    form.append("file", f, f.name || "extracto.pdf");
    setRes(await reconcileTrStatement(form));
    router.refresh();
  });
  // Al pegar o elegir el PDF se cuadra directamente, sin pulsar otro botón
  const take = (f: File | null | undefined) => {
    if (pasteBox.current) pasteBox.current.textContent = "";
    if (!f) {
      setHint("Lo que has pegado no es un archivo. En Trade Republic abre el PDF, pulsa Compartir → Copiar y vuelve a pegar aquí.");
      return;
    }
    setHint(null);
    setFile(f);
    upload(f);
  };
  const fileFrom = (list: FileList | null | undefined, items?: DataTransferItemList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length && items) for (const it of Array.from(items)) { const f = it.kind === "file" ? it.getAsFile() : null; if (f) files.push(f); }
    return files.find((f) => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name)) ?? files[0];
  };
  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    take(fileFrom(e.clipboardData?.files, e.clipboardData?.items));
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    take(fileFrom(e.dataTransfer?.files, e.dataTransfer?.items));
  };
  // Botón «Pegar»: lee el portapapeles si el navegador lo permite
  const pasteButton = async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const type = it.types.find((t) => /pdf/i.test(t));
        if (type) return take(new File([await it.getType(type)], "extracto.pdf", { type: "application/pdf" }));
      }
      take(null);
    } catch {
      pasteBox.current?.focus();
      setHint("Mantén pulsado el recuadro y elige «Pegar».");
    }
  };
  const act = (key: string, fn: () => Promise<unknown>, label: string) => start(async () => {
    await fn();
    setDone((d) => ({ ...d, [key]: label }));
    router.refresh();
  });

  const extras = res?.extras ?? [];
  const missing = res?.missing ?? [];
  const pendientes = extras.filter((x) => !done[`x${x.id}`]).length + missing.filter((_, i) => !done[`m${i}`]).length;

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <p className="text-sm text-ink2">
          En la app de Trade Republic: <b>Perfil → Documentos → Extracto de cuenta</b> (o «Estado de cuenta»), elige el mes y abre el PDF. Pulsa <b>Compartir → Copiar</b> y pégalo aquí.
        </p>
        <div
          ref={pasteBox}
          contentEditable
          suppressContentEditableWarning
          inputMode="none"
          onPaste={onPaste}
          onDrop={onDrop}
          onDragOver={(e) => e.preventDefault()}
          onInput={(e) => { e.currentTarget.textContent = ""; }}
          role="textbox"
          aria-label="Pega aquí el PDF del extracto"
          className="paste-box flex min-h-28 cursor-text items-center justify-center rounded-2xl border-2 border-dashed border-line px-4 py-6 text-center text-base text-muted caret-transparent outline-none focus:border-accent focus:text-ink2"
          data-placeholder={file ? `📄 ${file.name || "extracto.pdf"}` : "Mantén pulsado aquí y elige «Pegar»"}
        />
        {hint && <p className="text-xs text-bad">{hint}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn flex-1 sm:flex-none" disabled={busy} onClick={pasteButton}>
            {busy && !res ? "Leyendo el extracto…" : "Pegar"}
          </button>
          <button type="button" className="btn-ghost flex-1 sm:flex-none" disabled={busy} onClick={() => picker.current?.click()}>Elegir archivo</button>
          {file && res && <button type="button" className="btn-ghost flex-1 sm:flex-none" disabled={busy} onClick={() => upload(file)}>Volver a cuadrar</button>}
        </div>
        <input ref={picker} type="file" className="hidden" onChange={(e) => { take(e.target.files?.[0]); e.target.value = ""; }} />
        <p className="text-xs text-muted">El PDF se lee en el servidor y no se guarda. Solo se guarda el nombre y la categoría de cada movimiento.</p>
      </div>

      {res?.error && <p className="card border-bad/40 bg-bad/10 text-sm text-bad">{res.error}</p>}

      {res && !res.error && (
        <>
          <div className={`card text-sm ${pendientes === 0 && res.balanced ? "border-good/40 bg-good/10" : ""}`}>
            <p className="font-semibold">
              {pendientes === 0 && res.balanced ? "✓ Todo cuadra" : `${pendientes} ${pendientes === 1 ? "cosa por revisar" : "cosas por revisar"}`}
              <span className="font-normal text-muted"> · del {res.from ? dm(res.from) : "?"} al {res.to ? dm(res.to) : "?"}</span>
            </p>
            <ul className="mt-2 space-y-0.5 text-ink2">
              <li>{res.matched} de {res.total} movimientos del extracto encontrados en la app</li>
              {(res.named ?? 0) > 0 && <li>{res.named} con su nombre puesto ahora</li>}
              {(res.recategorized?.length ?? 0) > 0 && <li>{res.recategorized!.length} pasados de «Otros» a su categoría</li>}
              {(res.toInvestment?.length ?? 0) > 0 && <li>{res.toInvestment!.length} compras del plan de inversión marcadas como inversión</li>}
            </ul>
            {!res.balanced && <p className="mt-2 text-xs text-bad">Los saldos del PDF no cuadran del todo: {(res.warnings ?? []).join(" ") || "revisa que sea el extracto completo."}</p>}
          </div>

          {extras.length > 0 && (
            <div className="card">
              <h2 className="section-title">En la app pero no en el extracto</h2>
              <p className="mb-2 text-xs text-muted">Cuentan en tus números y Trade Republic no los tiene. Casi siempre es un movimiento repetido.</p>
              <ul className="divide-y divide-line/70 text-sm">
                {extras.map((x) => (
                  <li key={x.id} className="flex items-center gap-2 py-1.5">
                    <span className="tnum w-11 shrink-0 text-xs text-muted">{dm(x.date)}</span>
                    <span className="min-w-0 flex-1 truncate text-ink2">{x.description}{x.category ? ` · ${x.category}` : ""}</span>
                    <span className="tnum shrink-0 font-medium">{eur(x.amount)}</span>
                    {done[`x${x.id}`]
                      ? <span className="shrink-0 text-xs text-good">{done[`x${x.id}`]}</span>
                      : <button className="btn-ghost shrink-0 text-xs" disabled={busy} onClick={() => act(`x${x.id}`, () => dropExtraMovement(x.id), "✓ Ya no cuenta")}>No contar</button>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {missing.length > 0 && (
            <div className="card">
              <h2 className="section-title">En el extracto pero no en la app</h2>
              <p className="mb-2 text-xs text-muted">No llegaron por la conexión del banco. Añádelos para que el mes cuadre.</p>
              <ul className="divide-y divide-line/70 text-sm">
                {missing.map((m, i) => (
                  <li key={i} className="flex items-center gap-2 py-1.5">
                    <span className="tnum w-11 shrink-0 text-xs text-muted">{dm(m.line.date)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ink2">{m.line.description || m.line.type}</span>
                      <span className="block text-xs text-muted">{m.suggestion.label}</span>
                    </span>
                    <span className={`tnum shrink-0 font-medium ${m.line.amount > 0 ? "text-good" : ""}`}>{eur(m.line.amount)}</span>
                    {done[`m${i}`]
                      ? <span className="shrink-0 text-xs text-good">{done[`m${i}`]}</span>
                      : <button className="btn-ghost shrink-0 text-xs" disabled={busy} onClick={() => act(`m${i}`, () => addMissingLine(m), "✓ Añadido")}>Añadir</button>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {((res.recategorized?.length ?? 0) > 0 || (res.toInvestment?.length ?? 0) > 0) && (
            <details className="card text-sm">
              <summary className="cursor-pointer list-none font-medium">Qué he cambiado ›</summary>
              <ul className="mt-2 divide-y divide-line/70">
                {res.toInvestment!.map((x, i) => (
                  <li key={`i${i}`} className="flex gap-2 py-1.5"><span className="tnum w-11 shrink-0 text-xs text-muted">{dm(x.date)}</span><span className="min-w-0 flex-1 truncate text-ink2">{x.description}</span><span className="shrink-0 text-xs">Inversión</span></li>
                ))}
                {res.recategorized!.map((x, i) => (
                  <li key={`c${i}`} className="flex gap-2 py-1.5"><span className="tnum w-11 shrink-0 text-xs text-muted">{dm(x.date)}</span><span className="min-w-0 flex-1 truncate text-ink2">{x.description}</span><span className="shrink-0 text-xs">{x.category}</span></li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">Si algo no está bien, cámbialo desde Movimientos.</p>
            </details>
          )}
        </>
      )}
    </div>
  );
}
