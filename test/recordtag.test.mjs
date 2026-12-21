// The marker in the fee of the wallet's own key records (src/core/recordtag.ts) against the values of a second program
// (test/fixtures/record_tag.py, the standard library only, written before this code): the marker and the fee
// of each address under each phrase. A value here can never change: records with it are on the chain for good.
// Run: npx tsx test/recordtag.test.mjs   (offline)
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { checker } from "./helpers/check.mjs";
import { TAG_STEP, carriesTag, tagKeyOf, tagOf, taggedFee } from "../src/core/recordtag.ts";
import { seedOf } from "../src/core/account.ts";

const { check, done } = checker("the marker in a key record's fee:");
const at = (f) => new URL(`./fixtures/${f}`, import.meta.url), text = readFileSync(at("record-tag.json"), "utf8"), { rows } = JSON.parse(text);
const wrong = rows.filter((r) => { const key = tagKeyOf(seedOf(r.words)), tag = tagOf(key, r.address); return tag !== r.tag || tagOf(key, r.address.toUpperCase().replace("0X", "0x")) !== tag || r.fees.some(([asked, fee]) => taggedFee(asked, tag) !== fee || !carriesTag(fee, tag)); });
check(`every marker and fee is the second program's (${rows.length} rows, ${wrong.length} differ)`, rows.length === 12 && wrong.length === 0);
const bad = []; for (let tag = 0; tag < TAG_STEP; tag += 7) for (const asked of [0, 1, 4095, 4096, 100_000, 104_095, 733_520]) { const f = taggedFee(asked, tag); if (f < asked || f - asked >= TAG_STEP || f % TAG_STEP !== tag) bad.push([asked, tag, f]); }
check(`the fee is the least one at or above what is asked (${bad.length} are not)`, bad.length === 0);
const py = spawnSync("python3", ["-I", at("record_tag.py").pathname], { encoding: "utf8" });
if (py.error) console.log("  (python3 not here: the stored values were used, not made again)");
else check("the second program still gives the stored values", py.status === 0 && py.stdout === text);
done("recordtag");
