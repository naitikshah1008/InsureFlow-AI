import { getQuoteFile } from "@/server/queries";

export async function GET(_req: Request, ctx: RouteContext<"/api/quotes/[id]">) {
  const { id } = await ctx.params;
  const quote = await getQuoteFile(id).catch(() => null);
  if (!quote) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(quote.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${quote.quoteNumber}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
