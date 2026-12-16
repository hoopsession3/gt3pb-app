// THE BUSINESS BOUNDARY, AS A GATE (2026-12-16, the tenant-boundary assessment; 0480).
//
//   node scripts/tenant.boundary.audit.mjs              # replay every migration (PGlite) and judge what they make
//   node scripts/tenant.boundary.audit.mjs --snapshot   # judge production's measured tables (supabase/schema.security.json)
//   node scripts/tenant.boundary.audit.mjs --json       # the findings as JSON (for a test or a report)
//
// is_admin(), is_owner() and is_staff() say what a person is in SOME business. A door they open is safe only when the
// row behind it is also bounded to the caller's business. 0134/0283 put that boundary on tables that carried tenant_id
// and checked only those (v_tenant_isolation_gaps) — so a table without tenant_id, a SECURITY DEFINER function, a
// definer view or a storage bucket was never asked. Twenty-five tables, 48 functions and seven buckets were found open
// across businesses that way. This asks every one of them, every run:
//
//   1. every table the API roles (anon, authenticated) can reach — a privilege AND (RLS off, or a permissive policy that
//      applies to them) — carries a RESTRICTIVE policy for every command whose USING and WITH CHECK name the caller's
//      business (effective_tenant() / current_tenant() / in_founding_business());
//   2. every view they may read runs as its invoker over tables that pass (1), or is declared;
//   3. every SECURITY DEFINER function they may execute visibly bounds itself — a guard helper deciding a refusal, or the
//      business as a predicate (not under an OR) on every statement that reads or writes a table (definerBounded, below)
//      — or is declared. THIS PART IS A PATTERN-MATCHER, NOT A PROOF: comments and string literals are stripped first, but
//      it cannot follow joins, views, called functions or dynamic SQL's text, so it does not prove what a function reads;
//      a pass means "no statement it can read lacks the business", and every declaration is a human review;
//   4. storage.objects carries a restrictive boundary, and every bucket that boundary lets through unconditionally is
//      declared;
//   5. no relation lets anon, authenticated or PUBLIC TRUNCATE (which skips row-level security altogether), TRIGGER or
//      REFERENCES it — no declaration can excuse these.
// Anything else FAILS unless supabase/tenant-boundary.shared.json declares it, with its class and a reason. A
// declaration that no longer matches anything (the resource is gone, or now bounded) also fails, so the list cannot rot.
//
// WHY REPLAY, NOT THE SNAPSHOT: the snapshot is production at its ledger (0477 today); 0480 is held (supabase/held.json)
// until the owner approves it, so the snapshot fails rule 1 on 31 tables until 0480 is applied and the snapshot is
// re-pulled. The replay applies every migration in the directory — held ones included — so it judges the boundary the
// repo has decided on. --snapshot reports production's own state (and is expected to fail until then); the snapshot has
// no function bodies, so it judges tables and storage only.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ALLOW_FILE = join(ROOT, "supabase", "tenant-boundary.shared.json");
const CLASSES = new Set(["own-rows", "delegated", "reviewed", "shared-by-design", "platform", "link-capability", "residual"]);
const BOUNDARY = /effective_tenant\(\)|current_tenant\(\)|in_founding_business\(\)/;
const GUARD_HELPER = /\b(?:in_founding_business\(\)|is_platform_(?:admin|owner)\(\)|business_(?:row|member|code)_ok\()/;

/** A function body with its comments and string literals taken out ('' kept as an empty literal), so a word inside a
 * message or a comment — raise notice 'in_founding_business()' — is never read as code. */
export const stripCode = (src) => src.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/'(?:[^']|'')*'/g, "''");
/** Statements of a stripped body: split on ';', whitespace made one space. */
const statements = (text) => text.split(";").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Is the match at [i, j) joined to its neighbours by OR at its own level (inside its parentheses, or within its
 * WHERE clause at the top)? A business predicate under an OR (id = p_id OR tenant_id = tid) bounds nothing. */
function underOr(x, i, j) {
  let d = 0, start = 0, end = x.length;
  for (let k = i - 1; k >= 0; k--) { if (x[k] === ")") d++; else if (x[k] === "(") { if (d === 0) { start = k + 1; break; } d--; } }
  d = 0;
  for (let k = j; k < x.length; k++) { if (x[k] === "(") d++; else if (x[k] === ")") { if (d === 0) { end = k; break; } d--; } }
  let g = x.slice(start, i) + " TP " + x.slice(j, end);
  if (start === 0) {   // top level: just this clause, from its WHERE / IF / WHEN to the next keyword that ends it
    const w = Math.max(g.search(/\b(?:where|if|when|on)\b(?![\s\S]*\b(?:where|if|when|on)\b[\s\S]* TP )/i), 0);
    g = g.slice(w);
    const e = g.slice(g.indexOf(" TP ")).search(/\b(?:order|group|limit|returning|for\s+update|then|loop|union)\b/i);
    if (e > 0) g = g.slice(0, g.indexOf(" TP ") + e);
  }
  let prev; do { prev = g; g = g.replace(/\([^()]*\)/g, " "); } while (g !== prev);   // nested groups are their own level
  return /\bor\b/i.test(g);
}

/**
 * A PATTERN-MATCHER, NOT A PROOF. Does a SECURITY DEFINER function's own text visibly bound what it touches to the caller's
 * business? Comments and string literals are taken out first. It passes when:
 *   · a guard helper (business_row_ok / business_member_ok / business_code_ok / in_founding_business /
 *     is_platform_admin|owner — the 0480 wrappers) decides an IF … THEN RAISE, or
 *   · the function refuses another business's row outright (… tenant_id is distinct from effective_tenant() … then raise), or
 *   · the business appears as a PREDICATE that is not under an OR (tenant_id = effective_tenant() / current_tenant() / a
 *     variable assigned from them), and every statement that reads a table, writes one (UPDATE, DELETE) or runs dynamic
 *     SQL either carries that predicate itself, keys off a row variable fetched under it (… into o … tenant_id = tid …;
 *     … where id = o.id), keys off a parameter a predicated statement already matched, or keys off the caller
 *     (auth.uid()).
 * It cannot follow joins, views, called functions or what a dynamic statement's text says, so a pass means "visibly
 * bounded on every statement it can read", not "proven"; a function that fails is fixed or declared after a human review.
 */
export function definerBounded(src) {
  const text = stripCode(src);
  const st = statements(text);
  const helper = new RegExp(GUARD_HELPER.source, "i");
  if (st.some((x) => /\bif\b/i.test(x) && helper.test(x) && /\bthen\s+raise\b/i.test(x))) return { ok: true, how: "guard helper decides a refusal" };
  const vars = [...text.matchAll(/\b(\w+)\s+(?:uuid\s*)?:=\s*(?:\(\s*select\s+)?(?:public\.)?(?:effective_tenant|current_tenant)\(\)/gi)].map((m) => m[1]);
  const T = `(?:\\(\\s*select\\s+)?(?:public\\.)?(?:effective_tenant|current_tenant)\\(\\)\\s*\\)?${vars.length ? `|\\b(?:${vars.map(esc).join("|")})\\b` : ""}`;
  const TPg = new RegExp(`(?:\\w+\\.)?tenant_id\\s*(?:=|is not distinct from)\\s*(?:${T})|(?:${T})\\s*(?:=|is not distinct from)\\s*(?:\\w+\\.)?tenant_id`, "gi");
  const REFUSE = new RegExp(`tenant_id\\s+is distinct from\\s+(?:${T})\\s*\\)?\\s*then\\s+raise`, "i");
  if (st.some((x) => REFUSE.test(x) && /\bif\b/i.test(x))) return { ok: true, how: "refuses another business's row" };
  const hasTP = (x) => [...x.matchAll(TPg)].some((m) => !underOr(x, m.index, m.index + m[0].length));
  const pred = st.filter(hasTP);
  if (!pred.length) return { ok: false, why: "never names the caller's business in a predicate (outside an OR)" };
  // what a predicated statement proves: the variables it fetched into (o, or v_paid, v_owner …) and the identifiers it
  // matched (id = p_order, c.id = v_company)
  const rowVars = new Set(pred.flatMap((x) => [...x.matchAll(/\binto\s+(\w+(?:\s*,\s*\w+)*)/gi).flatMap((m) => m[1].split(/\s*,\s*/)),
    ...[...x.matchAll(/\bfor\s+(\w+)\s+in\s+select/gi)].map((m) => m[1])].map((v) => v.toLowerCase())));
  const params = new Set(pred.flatMap((x) => [...x.matchAll(/=\s*(?:any\s*\(\s*)?([a-z_]\w*)\b(?!\s*[(.])/gi)].map((m) => m[1].toLowerCase()))
    .filter((v) => !/^(?:true|false|null|and|or|not)$/.test(v)));
  const NOT_TABLE = /^(?:unnest|generate_series|generate_subscripts|jsonb?_\w+|regexp_\w+|string_to_array|lateral|only)$/i;
  // FROM that is not a table: IS [NOT] DISTINCT FROM, extract(… from …), substring(… from …), trim(… from …)
  const noFalseFrom = (x) => x.replace(/\bdistinct\s+from\b/gi, " ").replace(/\b(?:extract|substring|trim|overlay|position)\s*\([^()]*\)/gi, " ");
  const touches = (x) => /\b(?:update\s+(?:public\.)?\w+\s+set|delete\s+from|execute)\b/i.test(x)
    || [...noFalseFrom(x).matchAll(/\b(?:from|join)\s+(?:public\.)?(\w+)\b(\s*\()?/gi)].some((m) => !m[2] && !NOT_TABLE.test(m[1]));
  const loose = st.filter(touches).filter((x) => {
    if (hasTP(x)) return false;
    const w = x.search(/\bwhere\b/i) >= 0 ? x.slice(x.search(/\bwhere\b/i)) : x.search(/\busing\b/i) >= 0 ? x.slice(x.search(/\busing\b/i)) : "";
    if (!w) return true;
    if ([...w.matchAll(/\b(\w+)\b/g)].some((m) => rowVars.has(m[1].toLowerCase()) || params.has(m[1].toLowerCase()))) return false;
    if (/auth\.uid\(\)/i.test(w)) return false;
    return true;
  });
  if (loose.length) return { ok: false, why: `touches a table without the business: ${loose[0].slice(0, 90)}…` };
  return { ok: true, how: "predicate on every statement it can read" };
}
const API = new Set(["public", "anon", "authenticated"]);

/** The allow-list, checked for shape: every entry a class from CLASSES and a reason of some length. */
export function loadAllow(path = ALLOW_FILE) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const out = { relations: {}, functions: {}, buckets: {} }, bad = [];
  for (const k of Object.keys(out)) {
    for (const [name, e] of Object.entries(raw[k] ?? {})) {
      if (!e || !CLASSES.has(e.class) || typeof e.reason !== "string" || e.reason.trim().length < 20) bad.push(`${k}.${name}: needs a class (${[...CLASSES].join(", ")}) and a reason`);
      out[k][name] = e;
    }
  }
  return { allow: out, bad };
}

const rolesApply = (r) => r === "public" || r.split(",").some((x) => API.has(x.trim()));
/** A restrictive policy set bounds every command when one restrictive '*' policy (or one per command) names the business in USING and CHECK. */
function bounded(restrictive) {
  const ok = (p, cmd) => (p.c === "*" || p.c === cmd) && rolesApply(p.r)
    && (cmd === "a" ? true : BOUNDARY.test(p.q ?? "")) && (cmd === "r" || cmd === "d" ? true : BOUNDARY.test(p.w ?? p.q ?? ""));
  return ["r", "a", "w", "d"].every((cmd) => restrictive.some((p) => ok(p, cmd)));
}

/** Judge one inventory: { rels: [{n,k,rls,invoker,anon,auth,deps}], pols: [{t,n,c,perm,r,q,w}], fns?: [{sig,src}], buckets, storage }. */
export function judge(inv, allow) {
  const findings = [], used = { relations: new Set(), functions: new Set(), buckets: new Set() };
  const pols = new Map();
  for (const p of inv.pols) { if (!pols.has(p.t)) pols.set(p.t, []); pols.get(p.t).push(p); }
  const status = new Map();   // relation → "bounded" | "closed" | "open"
  const tableStatus = (r) => {
    const ps = pols.get(r.n) ?? [];
    const priv = (r.anon + r.auth).length > 0;
    if (!priv) return "closed";
    if (!r.rls) return "open";
    const permissive = ps.filter((p) => p.perm && rolesApply(p.r));
    if (!permissive.length) return "closed";
    return bounded(ps.filter((p) => !p.perm)) ? "bounded" : "open";
  };
  for (const r of inv.rels.filter((x) => x.k === "r" || x.k === "p")) status.set(r.n, tableStatus(r));
  for (const r of inv.rels) {
    const declared = allow.relations[r.n];
    let verdict;
    if (r.k === "r" || r.k === "p") verdict = status.get(r.n);
    else {
      if (!(r.anon + r.auth).length) verdict = "closed";
      else if (!r.invoker) verdict = "open";   // a definer view reads past every policy
      else {
        const bad = (r.deps ?? []).filter((d) => status.get(d) === "open" && !allow.relations[d]);
        verdict = bad.length ? "open" : "bounded";
        if (bad.length) r.why = `runs as its invoker over ${bad.join(", ")}`;
      }
    }
    if (verdict === "open") {
      if (declared) used.relations.add(r.n);
      else findings.push({ kind: r.k === "v" || r.k === "m" ? "view" : "table", name: r.n,
        why: r.why ?? (r.k === "v" || r.k === "m" ? "a definer view the API roles may read" : (!r.rls ? "row-level security is off and the API roles hold privileges" : "reachable by the API roles with no restrictive business boundary on every command")) });
    } else if (declared && verdict === "bounded") findings.push({ kind: "stale", name: `relations.${r.n}`, why: "declared shared, but it is bounded now — take the declaration out" });
    else if (declared && verdict === "closed") findings.push({ kind: "stale", name: `relations.${r.n}`, why: "declared shared, but the API roles cannot reach it — take the declaration out" });
  }
  for (const k of Object.keys(allow.relations)) if (!inv.rels.some((r) => r.n === k)) findings.push({ kind: "stale", name: `relations.${k}`, why: "declared, but there is no such relation" });

  if (inv.fns) {
    for (const f of inv.fns) {
      const src = (f.src ?? "").replace(/--[^\n]*/g, "");
      const b = definerBounded(src);
      if (b.ok) { if (allow.functions[f.sig]) findings.push({ kind: "stale", name: `functions.${f.sig}`, why: `declared, but it bounds itself now (${b.how})` }); continue; }
      if (allow.functions[f.sig]) { used.functions.add(f.sig); continue; }
      findings.push({ kind: "function", name: f.sig, why: `SECURITY DEFINER, callable by the API roles: ${b.why}` });
    }
    for (const k of Object.keys(allow.functions)) if (!inv.fns.some((f) => f.sig === k)) findings.push({ kind: "stale", name: `functions.${k}`, why: "declared, but no such API-callable definer exists" });
  }

  for (const r of inv.rels) if (r.extra) findings.push({ kind: "privilege", name: r.n, why: `the API roles hold ${r.extra} — TRUNCATE skips row-level security; revoke it` });

  const sp = inv.storage ?? [];
  const restrictive = sp.filter((p) => !p.perm);
  if (!bounded(restrictive.map((p) => ({ ...p, r: p.r ?? "public" })))) findings.push({ kind: "storage", name: "storage.objects", why: "no restrictive business boundary on every command" });
  const text = restrictive.map((p) => `${p.q ?? ""} ${p.w ?? ""}`).join(" ");
  for (const b of inv.buckets) {
    const through = new RegExp(`WHEN '${b.replace(/[-.]/g, "\\$&")}'::text THEN true`, "i").test(text);
    if (through && !allow.buckets[b]) findings.push({ kind: "bucket", name: b, why: "the storage boundary lets this bucket through unconditionally — declare why" });
    if (!through && allow.buckets[b]) findings.push({ kind: "stale", name: `buckets.${b}`, why: "declared, but the storage boundary checks it now" });
  }
  for (const k of Object.keys(allow.buckets)) if (!inv.buckets.includes(k)) findings.push({ kind: "stale", name: `buckets.${k}`, why: "declared, but there is no such bucket" });
  return findings;
}

/** The inventory, from a PGlite the migrations were replayed into. */
export async function inventoryOf(db) {
  const q = async (s) => (await db.query(s)).rows;
  const priv = (r) => `concat(case when has_table_privilege('${r}',c.oid,'select') then 'r' end, case when has_table_privilege('${r}',c.oid,'insert') then 'i' end,
    case when has_table_privilege('${r}',c.oid,'update') then 'u' end, case when has_table_privilege('${r}',c.oid,'delete') then 'd' end)`;
  const rels = await q(`select c.relname n, c.relkind k, c.relrowsecurity rls, ${priv("anon")} anon, ${priv("authenticated")} auth,
      nullif(concat_ws(',', ${["anon", "authenticated"].map((r) => `case when has_table_privilege('${r}',c.oid,'truncate') then '${r} TRUNCATE' end, case when has_table_privilege('${r}',c.oid,'trigger') then '${r} TRIGGER' end, case when has_table_privilege('${r}',c.oid,'references') then '${r} REFERENCES' end`).join(", ")}), '') extra,
      coalesce((select bool_or(o like 'security_invoker=%' and split_part(o, '=', 2) in ('true','on','1')) from unnest(c.reloptions) o), false) invoker,
      (select array_agg(distinct d.relname) from pg_rewrite rw join pg_depend dp on dp.objid = rw.oid and dp.classid = 'pg_rewrite'::regclass
         join pg_class d on d.oid = dp.refobjid where rw.ev_class = c.oid and d.oid <> c.oid and d.relnamespace = 'public'::regnamespace) deps
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m') order by 1`);
  const polQ = (where) => `select c.relname t, p.polname n, p.polcmd c, p.polpermissive perm,
      case when p.polroles = '{0}' then 'public' else (select string_agg(rolname, ',' order by rolname) from pg_roles where oid = any(p.polroles)) end r,
      pg_get_expr(p.polqual, p.polrelid) q, pg_get_expr(p.polwithcheck, p.polrelid) w
    from pg_policy p join pg_class c on c.oid = p.polrelid where ${where} order by 1, 2`;
  const pols = await q(polQ(`c.relnamespace = 'public'::regnamespace`));
  const storage = await q(polQ(`p.polrelid = 'storage.objects'::regclass`));
  const fns = await q(`select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' sig, p.prosrc src
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) order by 1`);
  const buckets = (await q(`select id from storage.buckets order by 1`)).map((r) => r.id);
  return { rels: rels.map((r) => ({ ...r, deps: r.deps ?? [] })), pols, storage, fns, buckets };
}

/** The inventory, from production's measured snapshot (tables, views, storage; no function bodies). */
export function inventoryOfSnapshot(path = join(ROOT, "supabase", "schema.security.json")) {
  const s = JSON.parse(readFileSync(path, "utf8"));
  const pol = (t, p) => ({ t, n: p[0], c: p[1], perm: p[2], r: p[3], q: p[4] == null ? null : s.x[p[4]], w: p[5] == null ? null : s.x[p[5]] });
  const rels = Object.entries(s.t).map(([n, v]) => ({ n, k: v[0], rls: v[1], anon: v[3] ?? "", auth: v[4] ?? "", invoker: !!v[6], deps: null }));
  const pols = Object.entries(s.t).flatMap(([n, v]) => (v[7] ?? []).map((p) => pol(n, p)));
  const so = s.p?.["storage.objects"];
  const storage = so ? so[5].map((p) => pol("objects", p)) : [];
  // The snapshot has no view dependencies: an invoker view is judged by its tables, which are judged themselves.
  for (const r of rels) if ((r.k === "v" || r.k === "m") && r.invoker) r.deps = [];
  return { ledger: s.ledger, rels, pols, storage, fns: null, buckets: (s.b ?? []).map((b) => b[0]) };
}

async function main() {
  const json = process.argv.includes("--json"), snap = process.argv.includes("--snapshot");
  const { allow, bad } = loadAllow();
  let inv, source;
  if (snap) { inv = inventoryOfSnapshot(); source = `production's snapshot at ledger ${inv.ledger?.max_seq}`; }
  else {
    const { fullSchema } = await import("./fixtures/schema.full.mjs");
    const db = await fullSchema();
    try { inv = await inventoryOf(db); } finally { await db.close(); }
    source = "every migration in supabase/migrations, replayed (held ones included)";
  }
  const findings = [...bad.map((b) => ({ kind: "allow-list", name: b, why: "malformed declaration" })), ...judge(inv, allow)];
  if (json) { console.log(JSON.stringify({ source, findings }, null, 1)); process.exit(findings.length ? 1 : 0); }
  const reach = inv.rels.length, fnN = inv.fns?.length ?? 0;
  console.log(`TENANT BOUNDARY AUDIT — ${source}`);
  console.log(`  relations judged: ${reach} · API-callable definer functions judged: ${snap ? "n/a (snapshot has no bodies)" : fnN} · buckets: ${inv.buckets.length}`);
  console.log(`  declared shared/own-rows/platform/link/residual: ${Object.keys(allow.relations).length} relations, ${Object.keys(allow.functions).length} functions, ${Object.keys(allow.buckets).length} buckets (supabase/tenant-boundary.shared.json)`);
  if (!findings.length) { console.log("  ✓ every door the API roles can open is bounded to the caller's business, or declared with a reason."); return; }
  for (const f of findings) console.log(`  ✗ ${f.kind} ${f.name} — ${f.why}`);
  console.log(`\n${findings.length} finding(s). Bound it (a restrictive policy naming effective_tenant() / in_founding_business(); a definer that checks the business first), or declare it in supabase/tenant-boundary.shared.json with its class and why.`);
  if (snap) console.log("(--snapshot: production's state. 0480 is held — supabase/held.json — so the tables it bounds are expected here until it is applied and the snapshot re-pulled.)");
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
