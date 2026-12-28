import { readFile } from "node:fs/promises";

const events = JSON.parse(await readFile(process.argv[2] ?? "events.json", "utf8"));
for (const event of events) {
  if (!event.registrationUrl) console.log(event.id);
}
