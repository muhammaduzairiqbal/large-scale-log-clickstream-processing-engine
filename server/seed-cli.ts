import { openDb } from "./db.js";import { seedIfEmpty } from "./service.js";
console.log(seedIfEmpty(openDb()));
