// Opens the whole app with sample data on this computer. The shop's real database is never touched, and nothing is
// kept: the data is in memory, so every start begins again from the same sample shop.
//
//   npm run preview                       then open http://localhost:3100 and sign in (accounts are printed)
//   npm run preview -- --api-only         only the stand-in for Supabase, to use with a server you start yourself
//   npm run preview -- --empty            a shop on its first day: accounts and a warehouse, nothing else
//   npm run preview -- --until=202612190004   as if the migrations after this one had not been run yet
//
// The options --port= (app) and --api-port= (database) change the ports. `npm run dev` of the same folder has to be
// stopped first: Next.js runs only one development server per folder.
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApi } from "./preview/api.mjs";
import { createSampleShop, USERS } from "./preview/sample-data.mjs";

const option = (name, fallback) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const appPort = Number(option("port", 3100)), apiPort = Number(option("api-port", 54321));
const apiUrl = `http://127.0.0.1:${apiPort}`;

console.log("Preparing the sample shop ...");
const db = new PGlite({ extensions: { btree_gist } });
await createSampleShop(db, { until: option("until"), empty: process.argv.includes("--empty") });
const api = await createApi(db, USERS, process.argv.includes("--quiet") ? undefined : (line) => console.log(line));
await new Promise((done, failed) => api.once("error", failed).listen(apiPort, "127.0.0.1", done));
console.log(`Sample database: ${apiUrl}`);
console.log(`Accounts (password "${USERS[0].password}"): ${USERS.map((user) => user.email).join(", ")}`);

if (!process.argv.includes("--api-only")) {
  // Set here, so they win over .env.local: this app must not be able to reach the real shop or LINE.
  const env = {
    ...process.env, NEXT_PUBLIC_SUPABASE_URL: apiUrl, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "preview",
    LINE_CHANNEL_SECRET: "", LINE_CHANNEL_ACCESS_TOKEN: "",
  };
  const next = resolve(dirname(fileURLToPath(import.meta.url)), "../node_modules/next/dist/bin/next");
  const app = spawn(process.execPath, [next, "dev", "--hostname", "localhost", "--port", String(appPort)], { stdio: "inherit", env });
  app.on("exit", (code) => process.exit(code ?? 0));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill(signal));
}
