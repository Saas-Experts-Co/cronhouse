import { readFile } from "node:fs/promises";

const text = await readFile(process.argv[2] ?? "stock.csv", "utf8");
const [, ...rows] = text.trim().split(/\r?\n/);
for (const row of rows) {
  const [sku, , onHand, reorder] = row.split(",");
  if (Number(onHand) < Number(reorder)) console.log(sku);
}
