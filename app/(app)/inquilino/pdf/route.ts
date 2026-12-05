import { NextResponse, type NextRequest } from "next/server";
import { getUser } from "@/lib/data";
import { todayMadrid } from "@/lib/finance";
import { tenantPdf } from "@/lib/tenantPdf";

export const dynamic = "force-dynamic";

/** /inquilino/pdf → recibos pendientes · /inquilino/pdf?s=<id> → una liquidación ya cobrada */
export async function GET(req: NextRequest) {
  const { supabase } = await getUser();
  const sid = req.nextUrl.searchParams.get("s");
  let paidOn: string | null = null;
  let q = supabase.from("tenant_entries").select("date, concept, amount");
  if (sid) {
    const { data: s } = await supabase.from("tenant_settlements").select("paid_on").eq("id", sid).maybeSingle();
    if (!s) return new NextResponse("No existe esa liquidación", { status: 404 });
    paidOn = s.paid_on as string;
    q = q.eq("settlement_id", sid);
  } else q = q.is("settlement_id", null);
  const { data, error } = await q;
  if (error) return new NextResponse(error.message, { status: 500 });

  const t = todayMadrid();
  const generated = `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
  const bytes = await tenantPdf({ rows: (data ?? []).map((r) => ({ date: r.date as string, concept: r.concept as string, amount: Number(r.amount) })), generated, paidOn });
  const name = sid ? `liquidacion-gastos-${paidOn}.pdf` : `gastos-pendientes-${generated}.pdf`;
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
