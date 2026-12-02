import fs from "node:fs/promises";
import path from "node:path";

const codes = [
  "DgYsSHIiTrA",
  "DgYsN6CiQRl",
  "DgYsJcHiQWB",
  "DgYrlmXiSvd",
  "DgYrRQkifpv",
  "DgYrLVZiaad",
  "DgK4a-yRNq6",
  "DgK4Mm5vfK-",
  "DgK4HXDOhum",
  "DgIi6dwCV51",
  "DgIi2aUibpL",
  "DgIihpypkkL",
];

const outDir = path.resolve("client/public/products");
await fs.mkdir(outDir, { recursive: true });

const ua =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

for (const code of codes) {
  const target = path.join(outDir, `${code}.jpg`);
  try {
    const res = await fetch(`https://www.instagram.com/p/${code}/media/?size=l`, {
      headers: { "User-Agent": ua },
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    const buf = Buffer.from(await res.arrayBuffer());
    if (!type.startsWith("image/") || buf.length < 10_000) {
      throw new Error(`conteudo inesperado (${type}, ${buf.length} bytes)`);
    }
    await fs.writeFile(target, buf);
    console.log(`${code}: ${(buf.length / 1024).toFixed(0)} KB`);
  } catch (err) {
    console.error(`${code}: FALHOU - ${err.message}`);
  }
}
