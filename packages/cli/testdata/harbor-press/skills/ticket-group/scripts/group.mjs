import { readFile } from "node:fs/promises";

const tickets = JSON.parse(await readFile(process.argv[2] ?? "tickets.json", "utf8"));
const groups = new Map();
for (const ticket of tickets) {
  const list = groups.get(ticket.queue) ?? [];
  list.push(ticket.id);
  groups.set(ticket.queue, list);
}
for (const [queue, ids] of groups) console.log(`${queue}: ${ids.join(", ")}`);
