import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { renderPacketPdf } from "@/lib/pdf";
import { SAMPLES } from "@/lib/samples";

/** Writes every sample packet to public/samples so it can be uploaded in the demo. */
async function main() {
  const dir = path.join(process.cwd(), "public", "samples");
  await mkdir(dir, { recursive: true });
  for (const s of SAMPLES) {
    const pdf = await renderPacketPdf(s.form.companyName, s.pages);
    await writeFile(path.join(dir, `${s.slug}.pdf`), pdf);
    console.log(`wrote public/samples/${s.slug}.pdf (${pdf.length} bytes)`);
  }
}
main();
