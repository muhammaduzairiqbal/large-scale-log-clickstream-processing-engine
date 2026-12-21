import { openDb } from "./db.js";import { createApp } from "./app.js";import { seedIfEmpty } from "./service.js";
const db=openDb();const seeded=seedIfEmpty(db);
const port=Number(process.env.PORT)||4000;
createApp(db).listen(port,()=>console.log(`StreamLens API on http://localhost:${port} (${seeded.events} events)`));
