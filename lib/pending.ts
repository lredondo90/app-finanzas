import type { getUser } from "@/lib/data";

type Supa = Awaited<ReturnType<typeof getUser>>["supabase"];

/** Claves que ya están guardadas como movimiento (gasto, ingreso, «no contar»…): ya se decidió qué son */
export async function savedKeys(supabase: Supa, keys: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  const unique = [...new Set(keys)];
  for (let i = 0; i < unique.length; i += 200) {
    const { data } = await supabase.from("bank_movements").select("import_key").in("import_key", unique.slice(i, i + 200));
    (data ?? []).forEach((r) => found.add(r.import_key));
  }
  return found;
}

/**
 * Quita de «por revisar» lo que ya revisaste antes (incluido lo descartado, que se guarda como «no contar»),
 * para que no vuelva a salir aunque el banco lo mande otra vez.
 */
export async function dropDecidedPending(supabase: Supa): Promise<void> {
  const { data } = await supabase.from("bank_pending").select("import_key");
  const keys = (data ?? []).map((p) => p.import_key as string);
  if (!keys.length) return;
  const done = [...(await savedKeys(supabase, keys))];
  for (let i = 0; i < done.length; i += 200) await supabase.from("bank_pending").delete().in("import_key", done.slice(i, i + 200));
}
