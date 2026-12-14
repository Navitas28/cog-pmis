/** Writes schedule-document.schema.json from the zod schema; a unit test fails while the two differ. */
import { writeFileSync } from "node:fs";
import { scheduleDocumentJsonSchema } from "../src/schedule-document.js";

const file = new URL("../schedule-document.schema.json", import.meta.url);
writeFileSync(file, `${JSON.stringify(scheduleDocumentJsonSchema(), null, 2)}\n`);
console.log(`Wrote ${file.pathname}`);
