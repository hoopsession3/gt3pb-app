// DEPLOYS ARE A BUDGET (2026-12-17). The Hobby plan allows 100 deployments a day. On 2026-12-17 a PR published as 65
// one-file commits made 65 preview deployments and used the day's budget, so production couldn't deploy. From here:
// only main deploys on its own; a branch gets previews only when it is named preview/<name> — push there when a
// change needs a look on a real deployment. This test holds that rule so nobody (agent or person) drops it by accident.
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const ok = (n, c) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };

const v = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const d = v.git?.deploymentEnabled;
ok("git.deploymentEnabled is a per-branch map", d && typeof d === "object" && !Array.isArray(d));
ok("every branch is off unless named", d?.["**"] === false);
ok("main deploys (production)", d?.main === true);
ok("preview/** deploys on purpose", d?.["preview/**"] === true);
ok("no other rule turns branches back on", Object.entries(d || {}).every(([k, on]) => !on || k === "main" || k === "preview/**"));
ok("no ignoreCommand that could silently skip production", v.ignoreCommand === undefined);

console.log(`VERCEL CONFIG: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
