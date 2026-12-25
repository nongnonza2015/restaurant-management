// A small stand-in for Supabase on this computer, so the app can be opened with sample data (npm run preview).
//
// It answers the parts of the Supabase interface this app uses, on an in-memory Postgres (PGlite) that runs the
// project's real migrations with row level security on: sign-in (also in two steps with a TOTP code), reading and
// changing rows, calling functions, and the live-update socket (subscriptions are accepted, but no changes are
// sent). Error codes and limits follow Supabase, so a page behaves the same. Anything it does not know is refused
// with an error, never ignored.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

/** Supabase sends at most this many rows per request, also when the page asks for more. */
const MAX_ROWS = 1000;
const HOUR = 3600;

class ApiError extends Error {
  constructor(status, code, message, { details = null, hint = null } = {}) {
    super(message);
    Object.assign(this, { status, code, details, hint });
  }
}
const unsupported = (what) => new ApiError(501, "PREVIEW", `The preview server does not support ${what}`);

// ---------------------------------------------------------------- sign-in

const secret = randomUUID();
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const sign = (text) => createHmac("sha256", secret).update(text).digest("base64url");
const createToken = (claims) => {
  const text = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
  return `${text}.${sign(text)}`;
};
function readToken(header) {
  const [head, body, signature] = (header ?? "").replace(/^Bearer /i, "").split(".");
  if (!signature) return null;
  const expected = Buffer.from(sign(`${head}.${body}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const claims = JSON.parse(Buffer.from(body, "base64url").toString());
  return claims.exp > Date.now() / 1000 ? claims : null;
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const toBase32 = (bytes) => [...bytes].map((byte) => byte.toString(2).padStart(8, "0")).join("").match(/.{1,5}/g)
  .map((bits) => BASE32[parseInt(bits.padEnd(5, "0"), 2)]).join("");
const fromBase32 = (text) => Buffer.from([...text].map((char) => BASE32.indexOf(char).toString(2).padStart(5, "0")).join("")
  .match(/.{8}/g).map((bits) => parseInt(bits, 2)));

/** RFC 6238: SHA-1, 6 digits, 30 seconds. One step earlier or later is accepted, for a clock that is a little off. */
function isTotpCode(key, code) {
  const step = Math.floor(Date.now() / 30_000);
  return [-1, 0, 1].some((drift) => {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step + drift));
    const hash = createHmac("sha1", fromBase32(key)).update(counter).digest();
    return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0") === code;
  });
}

// Not a real QR code. No "#" or "%" in it: the library puts the text into a data: address as it is.
const SAMPLE_QR = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">`
  + `<rect width="200" height="200" fill="white" stroke="black" stroke-width="4"/>`
  + `<g fill="black" font-family="sans-serif" font-size="14" text-anchor="middle"><text x="100" y="90">Sample, not a QR code</text>`
  + `<text x="100" y="115">Type the key by hand</text></g></svg>`;

function createAuth(db, users) {
  const sessions = new Map(); // session_id -> { id, user, aal, amr, factorId, refreshToken }
  const challenges = new Map(); // challenge id -> { factorId, expiresAt }
  const seconds = () => Math.floor(Date.now() / 1000);
  const factorsOf = async (user) => (await db.query(
    "SELECT id, friendly_name, factor_type, status, secret, created_at, updated_at FROM auth.mfa_factors WHERE user_id = $1 ORDER BY created_at, id", [user.id])).rows;
  const profile = async (user) => {
    const factors = (await factorsOf(user)).map((factor) => ({ ...factor, secret: undefined })); // JSON leaves it out
    return {
      id: user.id, aud: "authenticated", role: "authenticated", email: user.email,
      email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {}, identities: [], created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      ...(factors.length && { factors }),
    };
  };
  /** New tokens for a session. Its refresh token still works until the next ones are issued. */
  const issue = async (session) => {
    const now = seconds(), { id, user, aal, amr } = session;
    session.lastRefreshToken = session.refreshToken;
    session.refreshToken = randomUUID();
    sessions.set(id, session);
    return {
      access_token: createToken({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + HOUR, session_id: id, aal, amr }),
      token_type: "bearer", expires_in: HOUR, expires_at: now + HOUR, refresh_token: session.refreshToken, user: await profile(user),
    };
  };
  const endSessions = (user, ends) => {
    for (const session of sessions.values()) if (session.user === user && ends(session)) sessions.delete(session.id);
  };
  const refuse = (status, error_code, msg) => ({ status, body: { code: status, error_code, msg } });

  /** /factors: enroll, challenge, verify and unenroll. */
  async function handleFactors({ method, path, body }, session) {
    const { user } = session;
    const factors = await factorsOf(user);
    const verified = factors.some((factor) => factor.status === "verified");
    if (method === "POST" && path === "factors") {
      const name = body?.friendly_name ?? "";
      if (body?.factor_type !== "totp") return refuse(422, "validation_failed", "factor_type needs to be totp");
      if (verified && session.aal !== "aal2") return refuse(403, "insufficient_aal", "AAL2 required to enroll a new factor");
      if (name && factors.some((factor) => factor.friendly_name === name)) return refuse(422, "mfa_factor_name_conflict", `A factor with the friendly name "${name}" for this user already exists`);
      if (factors.length >= 10) return refuse(422, "too_many_enrolled_mfa_factors", "Maximum number of enrolled factors reached, unenroll to continue");
      const key = toBase32(randomBytes(20)), issuer = encodeURIComponent(body.issuer || "Preview");
      const { id } = (await db.query("INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status, secret) VALUES ($1, $2, 'totp', 'unverified', $3) RETURNING id", [user.id, name, key])).rows[0];
      const uri = `otpauth://totp/${issuer}:${encodeURIComponent(user.email)}?secret=${key}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
      return { status: 200, body: { id, type: "totp", friendly_name: name, totp: { qr_code: SAMPLE_QR, secret: key, uri } } };
    }

    const [, factorId, action] = /^factors\/([^/]+)(?:\/(challenge|verify))?$/.exec(path) ?? [];
    if (!factorId || method !== (action ? "POST" : "DELETE")) return refuse(404, "not_found", `The preview server has no ${method} /auth/v1/${path}`);
    const factor = factors.find((item) => item.id === factorId);
    if (!factor) return refuse(404, "mfa_factor_not_found", "Factor not found");

    if (action === "challenge") {
      const id = randomUUID(), expiresAt = seconds() + 300;
      challenges.set(id, { factorId, expiresAt });
      return { status: 200, body: { id, type: "totp", expires_at: expiresAt } };
    }
    if (action === "verify") {
      const challenge = challenges.get(body?.challenge_id);
      if (challenge?.factorId !== factorId || challenge.expiresAt < seconds()) return refuse(422, "mfa_challenge_expired", "MFA challenge has expired, verify against another challenge or create a new challenge.");
      if (!isTotpCode(factor.secret, body.code)) return refuse(422, "mfa_verification_failed", "Invalid TOTP code entered");
      challenges.delete(body.challenge_id);
      await db.query("UPDATE auth.mfa_factors SET status = 'verified', updated_at = now() WHERE id = $1", [factorId]);
      await db.query("DELETE FROM auth.mfa_factors WHERE user_id = $1 AND status = 'unverified'", [user.id]);
      endSessions(user, (other) => other !== session && other.aal === "aal1");
      Object.assign(session, { aal: "aal2", factorId });
      session.amr = [{ method: "totp", timestamp: seconds() }, ...session.amr.filter((entry) => entry.method !== "totp")];
      return { status: 200, body: await issue(session) };
    }

    if (factor.status === "verified" && session.aal !== "aal2") return refuse(403, "insufficient_aal", "AAL2 required to unenroll verified factor");
    await db.query("DELETE FROM auth.mfa_factors WHERE id = $1", [factorId]);
    // Sessions confirmed with this app count as one step again, also when another app is left. The token says so after
    // the next refresh.
    for (const other of sessions.values()) {
      if (other.factorId === factorId) Object.assign(other, { aal: "aal1", factorId: undefined, amr: other.amr.filter((entry) => entry.method !== "totp") });
    }
    return { status: 200, body: { id: factorId } };
  }

  async function handle(request) {
    const { method, path, query, body, claims } = request;
    if (method === "POST" && path === "token" && query.get("grant_type") === "password") {
      const found = users.find((item) => item.email === String(body?.email).toLowerCase() && item.password === body?.password);
      if (!found) return refuse(400, "invalid_credentials", "Invalid login credentials");
      return { status: 200, body: await issue({ id: randomUUID(), user: found, aal: "aal1", amr: [{ method: "password", timestamp: seconds() }] }) };
    }
    if (method === "POST" && path === "token" && query.get("grant_type") === "refresh_token") {
      // The one before the current token is accepted too: the answer with the current one may never have arrived.
      const found = [...sessions.values()].find((item) => [item.refreshToken, item.lastRefreshToken].includes(body?.refresh_token ?? ""));
      return found ? { status: 200, body: await issue(found) } : refuse(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
    }
    if (method === "GET" && path === "settings") return { status: 200, body: { external: { email: true }, disable_signup: true, mailer_autoconfirm: false } };
    if (method === "POST" && path === "recover") return { status: 200, body: {} }; // no mail is sent
    if (method === "POST" && path === "signup") return refuse(422, "signup_disabled", "Signups not allowed for this instance");
    if (!claims) return refuse(401, "no_authorization", "This endpoint requires a valid Bearer token");
    const session = sessions.get(claims.session_id);
    if (!session) return refuse(403, "session_not_found", "Session from session_id claim in JWT does not exist");
    const { user } = session;
    if (path === "factors" || path.startsWith("factors/")) return handleFactors(request, session);
    if (method === "GET" && path === "user") return { status: 200, body: await profile(user) };
    if (method === "PUT" && path === "user") {
      if (body?.password) {
        if (session.aal !== "aal2" && (await factorsOf(user)).some((factor) => factor.status === "verified")) {
          return refuse(401, "insufficient_aal", "AAL2 session is required to update email or password when MFA is enabled.");
        }
        user.password = body.password;
        endSessions(user, (other) => other !== session); // every other device has to sign in again
      }
      return { status: 200, body: await profile(user) };
    }
    if (method === "POST" && path === "logout") {
      const scope = query.get("scope") ?? "global";
      const ends = { global: () => true, local: (other) => other === session, others: (other) => other !== session }[scope];
      if (!ends) return refuse(400, "validation_failed", `Unsupported logout scope "${scope}"`);
      endSessions(user, ends);
      return { status: 204 };
    }
    return refuse(404, "not_found", `The preview server has no ${method} /auth/v1/${path}`);
  }

  // One request at a time, so two at once cannot both use one refresh token, challenge or factor name.
  let last = Promise.resolve();
  return (request) => {
    const reply = last.then(() => handle(request));
    last = reply.catch(() => {});
    return reply;
  };
}

// ---------------------------------------------------------------- tables and functions

const ident = (name) => `"${name.replaceAll('"', '""')}"`;
const OPERATORS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };

/** "a, b(c, d), e" -> ["a", "b(c, d)", "e"], commas inside brackets or quotes stay. */
function splitList(text) {
  const parts = [];
  let depth = 0, quoted = false, current = "";
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (!quoted && char === "(") depth++;
    if (!quoted && char === ")") depth--;
    if (char === "," && !quoted && depth === 0) { parts.push(current); current = ""; } else current += char;
  }
  return [...parts, current].map((part) => part.trim()).filter(Boolean);
}

async function readCatalog(db) {
  const tables = {};
  for (const row of (await db.query(`
    SELECT c.oid::int AS oid, c.relname AS name, a.attname AS column, a.attnum::int AS num, format_type(a.atttypid, a.atttypmod) AS type
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p') AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum`)).rows) {
    tables[row.name] ??= { oid: row.oid, columns: {}, numbers: {} };
    tables[row.name].columns[row.column] = row.type;
    tables[row.name].numbers[row.num] = row.column;
  }
  const byOid = Object.fromEntries(Object.entries(tables).map(([name, table]) => [table.oid, name]));
  const links = (await db.query(`
    SELECT conname AS name, conrelid::int AS "from", confrelid::int AS "to", conkey::int[] AS "fromKeys", confkey::int[] AS "toKeys"
    FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`)).rows
    .filter((link) => byOid[link.from] && byOid[link.to])
    .map((link) => {
      const from = byOid[link.from], to = byOid[link.to];
      return { name: link.name, from, to, on: link.fromKeys.map((key, i) => [tables[from].numbers[key], tables[to].numbers[link.toKeys[i]]]) };
    });
  const functions = (await db.query(`
    SELECT p.proname AS name, p.proretset AS "isSet", p.prorettype::regtype::text AS returns, t.typtype AS kind,
      p.pronargdefaults::int AS defaults, coalesce(p.proargnames, '{}') AS names,
      ARRAY(SELECT format_type(type, NULL) FROM unnest(p.proargtypes) WITH ORDINALITY AS x(type, position) ORDER BY position) AS types
    FROM pg_proc p JOIN pg_type t ON t.oid = p.prorettype
    WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'`)).rows
    .map((fn) => ({ ...fn, names: fn.names.slice(0, fn.types.length) }));
  return { tables, links, functions };
}

/** SQL for ?select=, ?order=, filters and paging of one request. `values` collects the query parameters. */
function buildQuery(catalog, tableName, query, values) {
  const table = catalog.tables[tableName];
  const bind = (value) => `$${values.push(value)}`;
  const typed = (value, type) => `(${bind(value)}::text)::${type}`;
  const column = (name) => {
    if (table && !table.columns[name]) throw new ApiError(400, "42703", `column ${tableName}.${name} does not exist`);
    return `t.${ident(name)}`;
  };

  const joined = new Map(); // tables embedded with !inner: rows without a match are left out
  const select = splitList(query.get("select") ?? "*").map((part) => {
    if (part === "*") return "t.*";
    const [, alias, name, hint, inner] = /^(?:([\w]+):)?([\w]+)(?:!([\w]+))?(?:\((.*)\))?$/s.exec(part) ?? [];
    if (!name) throw unsupported(`select=${part}`);
    if (inner === undefined) return `${column(name)}${alias ? ` AS ${ident(alias)}` : ""}`;
    const isInner = hint === "inner";
    const links = catalog.links.filter((link) => link.from === tableName && link.to === name && (!hint || isInner || link.name === hint));
    if (links.length > 1) throw new ApiError(300, "PGRST201", `Could not embed because more than one relationship was found for '${tableName}' and '${name}'`);
    if (!links.length) throw new ApiError(400, "PGRST200", `Could not find a relationship between '${tableName}' and '${name}' in the schema cache`);
    const columns = splitList(inner).map((item) => {
      if (!catalog.tables[name].columns[item]) throw item.includes("(") || item === "*" ? unsupported(`select=${part}`) : new ApiError(400, "42703", `column ${name}.${item} does not exist`);
      return `e.${ident(item)}`;
    });
    const on = links[0].on.map(([from, to]) => `e.${ident(to)} = t.${ident(from)}`).join(" AND ");
    if (isInner) joined.set(alias ?? name, { name, on });
    return `(SELECT row_to_json(x) FROM (SELECT ${columns.join(", ")} FROM public.${ident(name)} e WHERE ${on}) x) AS ${ident(alias ?? name)}`;
  }).join(", ");

  const filters = [];
  const joinFilters = new Map([...joined.keys()].map((key) => [key, []]));
  for (const [path, text] of query) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(path)) continue;
    const [name, embedded] = path.split(".").reverse();
    const join = embedded === undefined ? null : joined.get(embedded);
    if (join === undefined) throw unsupported(`the filter ${path}=${text.slice(0, 60)}`);
    if (join && !catalog.tables[join.name].columns[name]) throw new ApiError(400, "42703", `column ${join.name}.${name} does not exist`);
    const [, not, operator, value] = /^(not\.)?([a-z]+)\.(.*)$/s.exec(text) ?? [];
    const target = join ? `e.${ident(name)}` : column(name);
    const type = (join ? catalog.tables[join.name] : table).columns[name];
    let sql;
    if (OPERATORS[operator]) sql = `${target} ${OPERATORS[operator]} ${typed(value, type)}`;
    else if (operator === "is" && ["null", "true", "false"].includes(value)) sql = `${target} IS ${value.toUpperCase()}`;
    else if (operator === "in" && /^\(.*\)$/s.test(value)) {
      const list = splitList(value.slice(1, -1)).map((item) => item.replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1"));
      sql = list.length ? `${target} IN (${list.map((item) => typed(item, type)).join(", ")})` : "false";
    } else throw unsupported(`the filter ${name}=${text.slice(0, 60)}`);
    (join ? joinFilters.get(embedded) : filters).push(not ? `NOT (${sql})` : sql);
  }
  for (const [key, { name, on }] of joined) {
    filters.push(`EXISTS (SELECT 1 FROM public.${ident(name)} e WHERE ${[on, ...joinFilters.get(key)].join(" AND ")})`);
  }

  const order = splitList(query.get("order") ?? "").map((part) => {
    const [name, ...options] = part.split(".");
    const known = { asc: "ASC", desc: "DESC", nullsfirst: "NULLS FIRST", nullslast: "NULLS LAST" };
    return [column(name), ...options.map((option) => known[option] ?? (() => { throw unsupported(`order=${part}`); })())].join(" ");
  });

  const offset = Number(query.get("offset") ?? 0);
  const limit = Math.min(Number(query.get("limit") ?? MAX_ROWS), MAX_ROWS);
  return {
    select, offset,
    where: filters.length ? ` WHERE ${filters.join(" AND ")}` : "",
    order: order.length ? ` ORDER BY ${order.join(", ")}` : "",
    page: ` LIMIT ${bind(limit)} OFFSET ${bind(offset)}`,
  };
}

async function readRows(tx, { sql, values, countSql, countValues, offset }) {
  const { body, n } = (await tx.query(`SELECT coalesce(json_agg(row_to_json(r)), '[]')::text AS body, count(*)::int AS n FROM (${sql}) r`, values)).rows[0];
  const total = countSql ? (await tx.query(countSql, countValues)).rows[0].n : null;
  if (total !== null && offset > total) throw new ApiError(416, "PGRST103", "Requested range not satisfiable", { details: `An offset of ${offset} was requested, but there are only ${total} rows.` });
  return { body, n, range: `${n ? `${offset}-${offset + n - 1}` : "*"}/${total ?? "*"}`, status: total !== null && n < total ? 206 : 200 };
}

function columnsOf(catalog, name, rows) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const unknown = columns.find((column) => !catalog.tables[name].columns[column]);
  if (unknown) throw new ApiError(400, "PGRST204", `Could not find the '${unknown}' column of '${name}' in the schema cache`);
  return columns;
}

/** One request on a table: GET/HEAD read, POST insert or upsert, PATCH update, DELETE. */
async function handleTable(tx, catalog, name, { method, query, body, prefer }) {
  if (!catalog.tables[name]) throw new ApiError(404, "PGRST205", `Could not find the table 'public.${name}' in the schema cache`);
  const target = `public.${ident(name)}`;
  const counting = prefer.includes("count=exact");
  if (method === "GET" || method === "HEAD") {
    const values = [];
    const part = buildQuery(catalog, name, query, values);
    const countValues = [];
    const counted = counting && buildQuery(catalog, name, query, countValues);
    return readRows(tx, {
      sql: `SELECT ${part.select} FROM ${target} t${part.where}${part.order}${part.page}`, values, offset: part.offset,
      countSql: counted && `SELECT count(*)::int AS n FROM ${target} t${counted.where}`, countValues: countValues.slice(0, -2),
    });
  }

  const values = [];
  let change;
  const part = buildQuery(catalog, name, query, values);
  values.length -= 2; // no paging when rows are changed
  if (method === "POST") {
    const rows = Array.isArray(body) ? body : [body];
    const columns = columnsOf(catalog, name, rows);
    const list = columns.map(ident).join(", ");
    values.length = 0;
    change = columns.length
      ? `INSERT INTO ${target} AS t (${list}) SELECT ${list} FROM json_populate_recordset(NULL::${target}, $${values.push(JSON.stringify(rows))}::json)`
      : `INSERT INTO ${target} AS t DEFAULT VALUES`;
    const resolution = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1];
    if (resolution) {
      const keys = splitList(query.get("on_conflict") ?? "").map(ident);
      const updates = columns.filter((column) => !keys.includes(ident(column))).map((column) => `${ident(column)} = EXCLUDED.${ident(column)}`);
      if (!keys.length) throw unsupported("an upsert without onConflict");
      change += ` ON CONFLICT (${keys.join(", ")}) DO ${resolution === "merge" && updates.length ? `UPDATE SET ${updates.join(", ")}` : "NOTHING"}`;
    }
  } else if (method === "PATCH") {
    const columns = columnsOf(catalog, name, [body]);
    const source = `json_populate_record(NULL::${target}, $${values.push(JSON.stringify(body))}::json)`;
    change = `UPDATE ${target} AS t SET ${columns.map((column) => `${ident(column)} = (SELECT ${ident(column)} FROM ${source})`).join(", ")}${part.where}`;
  } else change = `DELETE FROM ${target} AS t${part.where}`;

  if (!prefer.includes("return=representation")) {
    await tx.query(change, values);
    return { status: method === "POST" ? 201 : 204, body: "", n: 0 };
  }
  const { rows } = await tx.query(`WITH t AS (${change} RETURNING t.*)
    SELECT coalesce(json_agg(row_to_json(r)), '[]')::text AS body, count(*)::int AS n FROM (SELECT ${part.select} FROM t) r`, values);
  return { ...rows[0], status: method === "POST" ? 201 : 200 };
}

/** One call of a function, matched by its argument names like Supabase does. */
async function handleFunction(tx, catalog, name, { query, body, prefer }) {
  const given = Object.keys(body ?? {});
  const fn = catalog.functions.find((item) => item.name === name
    && given.every((arg) => item.names.includes(arg)) && item.names.slice(0, item.types.length - item.defaults).every((arg) => given.includes(arg)));
  if (!fn) throw new ApiError(404, "PGRST202", `Could not find the function public.${name}(${given.join(", ")}) in the schema cache`);
  const values = given.length ? [JSON.stringify(body)] : [];
  const source = given.length ? `json_to_record($1::json) AS a(${given.map((arg) => `${ident(arg)} ${fn.types[fn.names.indexOf(arg)]}`).join(", ")}), ` : "";
  const call = `public.${ident(name)}(${given.map((arg) => `${ident(arg)} => a.${ident(arg)}`).join(", ")})`;
  if (!fn.isSet && fn.kind !== "c") {
    const { rows } = await tx.query(source ? `SELECT to_json(x.r)::text AS body FROM ${source}LATERAL (SELECT ${call} AS r) x` : `SELECT to_json(${call})::text AS body`, values);
    return fn.returns === "void" ? { status: 204, body: "", n: 1 } : { status: 200, body: rows[0].body ?? "null", n: 1, scalar: true };
  }
  const rowSet = `${source}LATERAL ${call} AS t`;
  const part = buildQuery({ tables: {}, links: [] }, name, query, values);
  return readRows(tx, {
    sql: `SELECT ${part.select} FROM ${rowSet}${part.where}${part.order}${part.page}`, values, offset: part.offset,
    countSql: prefer.includes("count=exact") && `SELECT count(*)::int AS n FROM ${rowSet}`, countValues: values.slice(0, given.length ? 1 : 0),
  });
}

/** HTTP status of a Postgres error, as in PostgREST. */
function statusOf(code, signedIn) {
  if (code === "42501") return signedIn ? 403 : 401;
  if (code === "23503" || code === "23505") return 409;
  if (code === "42883" || code === "42P01") return 404;
  if (code === "25006") return 405;
  if (/^PT[45]\d\d$/.test(code)) return Number(code.slice(2)); // chosen by the function that raised it
  return /^(08|09|2D|38|39|3B|40|53|54|55|57|58|F0|HV|XX)/.test(code) ? 500 : 400;
}

// ---------------------------------------------------------------- live updates: accept the subscription, send nothing

function acceptSocket(request, socket) {
  const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const send = (opcode, payload) => {
    const head = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length]) : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 255]);
    socket.write(Buffer.concat([head, payload]));
  };
  let buffer = Buffer.alloc(0);
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 6) {
      const opcode = buffer[0] & 15;
      let length = buffer[1] & 127, start = 2;
      if (length === 126) { length = buffer.readUInt16BE(2); start = 4; } else if (length === 127) return socket.destroy();
      if (buffer.length < start + 4 + length) return;
      const mask = buffer.subarray(start, start + 4);
      const payload = Buffer.from(buffer.subarray(start + 4, start + 4 + length).map((byte, i) => byte ^ mask[i % 4]));
      buffer = buffer.subarray(start + 4 + length);
      if (opcode === 8) { send(8, payload); return socket.end(); }
      if (opcode === 9) send(10, payload);
      if (opcode !== 1) continue;
      const [joinRef, ref, topic] = JSON.parse(payload.toString());
      send(1, Buffer.from(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }])));
    }
  });
}

// ---------------------------------------------------------------- the server

/**
 * `users`: [{ id, email, password }], the accounts that can sign in. `log`: called with one line for every request.
 * Returns a Node HTTP server; call listen(port, "127.0.0.1") on it, so only this computer can reach it.
 */
export async function createApi(db, users, log = () => {}) {
  const auth = createAuth(db, users);
  const catalog = await readCatalog(db);

  async function answer(request, url, body) {
    const claims = readToken(request.headers.authorization);
    const [, area, path] = /^\/(auth|rest)\/v1\/(.+)$/.exec(url.pathname) ?? [];
    const method = request.method;
    if (area === "auth") {
      const reply = await auth({ method, path, query: url.searchParams, body, claims });
      return { status: reply.status, body: reply.body === undefined ? "" : JSON.stringify(reply.body) };
    }
    if (area !== "rest") throw new ApiError(404, "PREVIEW", `The preview server has no ${url.pathname}`);
    const detail = { method, query: url.searchParams, body, prefer: request.headers.prefer ?? "" };
    const reply = await db.transaction(async (tx) => {
      await tx.query("SELECT set_config('app.uid', $1, true), set_config('request.jwt.claims', $2, true), set_config('timezone', 'UTC', true)",
        [claims?.sub ?? "", claims ? JSON.stringify(claims) : ""]);
      await tx.exec(`SET LOCAL ROLE ${claims ? "authenticated" : "anon"}`);
      const fn = /^rpc\/(\w+)$/.exec(path)?.[1];
      const result = fn ? await handleFunction(tx, catalog, fn, detail) : await handleTable(tx, catalog, path, detail);
      if (!(request.headers.accept ?? "").includes("vnd.pgrst.object") || result.scalar || !result.body) return result;
      // .single(): anything but one row is an error, and what was changed is rolled back
      if (result.n !== 1) throw new ApiError(406, "PGRST116", "Cannot coerce the result to a single JSON object", { details: `The result contains ${result.n} rows` });
      return { ...result, body: result.body.slice(1, -1) };
    }).catch((error) => {
      if (error instanceof ApiError || !error.code) throw error;
      throw new ApiError(statusOf(error.code, !!claims), error.code, error.message, { details: error.detail ?? null, hint: error.hint ?? null });
    });
    return reply;
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const origin = request.headers.origin;
    if (origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE");
      response.setHeader("Access-Control-Allow-Headers", request.headers["access-control-request-headers"] ?? "*");
      response.setHeader("Access-Control-Expose-Headers", "Content-Range");
      response.setHeader("Access-Control-Max-Age", "600");
    }
    if (request.method === "OPTIONS") return response.writeHead(204).end();
    const started = performance.now();
    let reply;
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      reply = await answer(request, url, text ? JSON.parse(text) : undefined);
    } catch (error) {
      const known = error instanceof ApiError;
      if (!known) console.error(error);
      reply = {
        status: known ? error.status : 500,
        body: JSON.stringify({ code: error.code ?? "PREVIEW", details: error.details ?? null, hint: error.hint ?? null, message: error.message }),
      };
    }
    if (reply.range) response.setHeader("Content-Range", reply.range);
    if (reply.body) response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.writeHead(reply.status).end(request.method === "HEAD" ? undefined : reply.body);
    log(`${request.method} ${url.pathname}${reply.status >= 400 ? decodeURIComponent(url.search) : ""} ${reply.status} ${Math.round(performance.now() - started)}ms${reply.status >= 400 ? ` ${reply.body.slice(0, 300)}` : ""}`);
  });
  server.on("upgrade", acceptSocket);
  return server;
}
