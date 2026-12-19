// The walk's launcher (scripts/walk/launch.mjs), without a browser: what it reads of the network's endpoints.json, the
// checks between the network, the profile, the package and the user data folder, the host rules and the arguments.
//   honest: the fixture network (two machines, a leaf certificate under the data root) passes; the rules and both
//   argument lists are exact; a file with fields the launcher does not read passes.
//   refused: each field it reads missing or mistyped; a front port 7777, 8789 or 8799; a front naming another host or
//   one host too few; the profile's H, K, port, gate or chunk not the network's; leafSpki not the leaf's key; the certificate or the
//   user data folder outside the data root, as written and through a link; the store package or another profile's;
//   rule strings without the catch-all, mapping a name elsewhere or to a live port, or an EXCLUDE; the blanket
//   certificate flag in the arguments; a test package under any key but the test key. The seeded preferences turn
//   Chromium's DNS probe off and keep the rest.
// Mutations (red): checkRules without the catch-all test; the data-root check on the written path only.
// Run: node test/walk-launch.test.mjs   (offline; needs openssl, prints SKIP without it; one temporary folder, removed)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker } from "./helpers/check.mjs";
import { testCertificate } from "./helpers/extension-chrome.mjs";
import { ROOT, markManifest, parseProfile } from "../scripts/netprofile.mjs";
import { baseArgs, checkArgs, checkRules, checkWalk, defaultHostNames, hostRules, readStack, seedPreferences, spkiOf, withPackage } from "../scripts/walk/launch.mjs";

const work = mkdtempSync(join(tmpdir(), "walk-launch-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
const dataDir = join(work, "data");
mkdirSync(join(dataDir, "tls"), { recursive: true });
const tls = testCertificate(join(dataDir, "tls"), defaultHostNames());
if (!tls) { console.log("SKIP: openssl could not make a test certificate; runs where openssl is installed"); process.exit(0); }
const { check, done } = checker("=== the walk's launcher ===");
const cert = join(dataDir, "tls", "c.pem");
const STACK = {
  dataDir, keyRecordsFrom: 400, pqHeight: 450, gates: 1, chunk: 128, n1Rpc: "http://127.0.0.1:29600", n2Rpc: "http://127.0.0.1:29602", minerKeys: { n1: "x" }, minFee: {},
  machines: {
    primary: { nodes: ["n1", "n1b"], indexer: "http://127.0.0.1:29604", front: { port: 29610, hosts: ["cairn-substrate.com"] } },
    clarvis: { nodes: ["n2", "n2b"], indexer: "http://127.0.0.1:29605", front: { port: 29611, hosts: ["clarvis.cairn-substrate.com", "wallet.cairn-pool.com"] } },
  },
  tls: { leafSpki: spkiOf(readFileSync(cert)), leafCert: cert, caCert: join(dataDir, "tls", "ca.pem") },
};
const FIXTURE = JSON.parse(readFileSync(join(ROOT, "test", "fixtures", "netprofile-fixture.json"), "utf8"));
const PROFILE = parseProfile({ ...FIXTURE, pqHeight: 450, keyRecordsFrom: 400 });
const pkgOf = (name, manifest) => { const d = join(work, name); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "manifest.json"), JSON.stringify(manifest)); return d; };
const pub = { ...JSON.parse(readFileSync(join(ROOT, "public", "manifest.json"), "utf8")), version: "0.4.1" };
const PKG = pkgOf("pkg", markManifest(pub, PROFILE));
const USER = join(dataDir, "chrome", "walk");
const refusal = (f) => { try { f(); return "passed"; } catch (e) { return String(e.message); } };
const walk = (stack = STACK, profile = PROFILE, o = {}) => refusal(() => checkWalk(readStack(structuredClone(stack)), profile, { pkg: PKG, userData: USER, ...o }));
const RULES = "MAP cairn-substrate.com 127.0.0.1:29610, MAP clarvis.cairn-substrate.com 127.0.0.1:29611, MAP wallet.cairn-pool.com 127.0.0.1:29611, MAP 127.0.0.1:29600 127.0.0.1:29600, MAP * ~NOTFOUND";

const stack = readStack(STACK);
check(`honest: the fixture network passes (${walk()}); a file with fields the launcher does not read passes`, walk() === "passed");
check(`honest: the rules are exact: ${hostRules(stack, PROFILE)}`, hostRules(stack, PROFILE) === RULES);
const first = baseArgs(stack, PROFILE);
check(`honest: the first start's arguments (${first.length}): ${first.map((a) => a.split("=")[0]).join(" ")}`, JSON.stringify(first) === JSON.stringify(["--headless=new", "--no-sandbox", "--no-first-run", `--host-resolver-rules=${RULES}`, `--ignore-certificate-errors-spki-list=${STACK.tls.leafSpki}`]));
const second = withPackage(first, PKG);
check("honest: the second start's are the first's plus the two extension flags, nothing else", JSON.stringify(second) === JSON.stringify([...first, `--disable-extensions-except=${PKG}`, `--load-extension=${PKG}`]) && checkArgs(second) === second);

const drop = (path) => { const s = structuredClone(STACK); const keys = path.split("."); let o = s; for (const k of keys.slice(0, -1)) o = o[k]; delete o[keys.at(-1)]; return s; };
const set = (path, v) => { const s = structuredClone(STACK); const keys = path.split("."); let o = s; for (const k of keys.slice(0, -1)) o = o[k]; o[keys.at(-1)] = v; return s; };
for (const [label, s, re] of [
  ["dataDir missing", drop("dataDir"), /dataDir undefined/],
  ["dataDir relative", set("dataDir", "data"), /dataDir "data"/],
  ["n1Rpc remote", set("n1Rpc", "https://cairn-substrate.com/api/rpc"), /n1Rpc/],
  ["pqHeight a string", set("pqHeight", "450"), /pqHeight "450"/],
  ["keyRecordsFrom missing", drop("keyRecordsFrom"), /keyRecordsFrom undefined/],
  ["chunk missing", drop("chunk"), /chunk undefined/],
  ["gates a string", set("gates", "1"), /gates "1"/],
  ["a front without hosts", drop("machines.clarvis.front.hosts"), /machines\.clarvis\.front/],
  ["tls.leafSpki missing", drop("tls.leafSpki"), /tls is not/],
  ["tls.leafCert relative", set("tls.leafCert", "tls/c.pem"), /tls is not/],
]) { const r = walk(s); check(`refused: ${label} (${r.slice(0, 90)})`, re.test(r)); }
for (const port of [7777, 8789, 8799]) { const r = walk(set("machines.primary.front.port", port)); check(`refused: a front on ${port} (${r.slice(0, 90)})`, /front port .* live range/.test(r)); }
const other = walk(set("machines.clarvis.front.hosts", ["clarvis.cairn-substrate.com", "example.org"]));
check(`refused: a front naming another host (${other.slice(0, 110)})`, /the wallet's default hosts are exactly/.test(other));
const fewer = walk(set("machines.clarvis.front.hosts", ["clarvis.cairn-substrate.com"]));
check(`refused: one host too few (${fewer.slice(0, 90)})`, /the wallet's default hosts are exactly/.test(fewer));
for (const [label, p] of [["H", { pqHeight: 451 }], ["K", { keyRecordsFrom: 401 }], ["port", { localPort: 29601 }], ["gate", { gate: 2 }], ["chunk", { page: 16, table: { ...FIXTURE.table, chunk: 256 } }]]) {
  const r = walk(STACK, parseProfile({ ...FIXTURE, pqHeight: 450, keyRecordsFrom: 400, ...p }));
  check(`refused: the profile's ${label} not the network's (${r.slice(16, 120)})`, /are not the network's/.test(r));
}
const otherCert = testCertificate(work, ["cairn-substrate.com"]);
writeFileSync(join(dataDir, "tls", "other.pem"), otherCert.cert);
const wrongKey = walk(set("tls.leafCert", join(dataDir, "tls", "other.pem")));
check(`refused: leafSpki not the leaf's key (${wrongKey.slice(16, 100)})`, /not the SHA-256 of tls\.leafCert/.test(wrongKey));
const outside = walk(set("tls.leafCert", join(work, "c.pem")));
check(`refused: the certificate outside the data root (${outside.slice(16, 80)})`, /tls\.leafCert .* is not under the network's data root/.test(outside));
symlinkSync(work, join(dataDir, "out"), "dir");
writeFileSync(join(work, "c.pem"), tls.cert);
const linked = walk(set("tls.leafCert", join(dataDir, "out", "c.pem")));
check(`refused: the certificate through a link out of the data root (${linked.slice(16, 80)})`, /tls\.leafCert .* is not under the network's data root/.test(linked));
check(`refused: the user data folder outside the data root (${walk(STACK, PROFILE, { userData: join(work, "chrome") }).slice(16, 70)})`, /user data folder .* is not under/.test(walk(STACK, PROFILE, { userData: join(work, "chrome") })));
check("refused: the user data folder through a link out of the data root", /user data folder .* is not under/.test(walk(STACK, PROFILE, { userData: join(dataDir, "out", "chrome") })));
const store = walk(STACK, PROFILE, { pkg: pkgOf("store", pub) });
check(`refused: the store package (${store.slice(16, 90)})`, /is not a test package of the profile fixture/.test(store));
const otherId = walk(STACK, PROFILE, { pkg: pkgOf("other", markManifest(pub, parseProfile({ ...FIXTURE, id: "other", pqHeight: 450, keyRecordsFrom: 400 }))) });
check("refused: another profile's test package", /is not a test package of the profile fixture/.test(otherId));
for (const [label, rules] of [
  ["no catch-all", RULES.replace(", MAP * ~NOTFOUND", "")],
  ["the catch-all not last", `MAP * ~NOTFOUND, ${RULES}`],
  ["a name mapped elsewhere", RULES.replace("MAP cairn-substrate.com 127.0.0.1:29610", "MAP cairn-substrate.com 10.0.0.1:443")],
  ["a name mapped to the live node", RULES.replace("127.0.0.1:29610", "127.0.0.1:8789")],
  ["an EXCLUDE", RULES.replace("MAP 127.0.0.1:29600 127.0.0.1:29600", "EXCLUDE 127.0.0.1")],
]) { const r = refusal(() => checkRules(rules)); check(`refused: rules with ${label} (${r.slice(16, 100)})`, /host rule|do not end in MAP \* ~NOTFOUND/.test(r)); }
const blanket = refusal(() => checkArgs([...first, "--ignore-certificate-errors"]));
check(`refused: the blanket certificate flag (${blanket.slice(16)})`, /blanket --ignore-certificate-errors/.test(blanket));
const fresh = JSON.parse(readFileSync(seedPreferences(join(dataDir, "chrome", "fresh")), "utf8"));
mkdirSync(join(dataDir, "chrome", "used", "Default"), { recursive: true });
writeFileSync(join(dataDir, "chrome", "used", "Default", "Preferences"), JSON.stringify({ extensions: { settings: { x: 1 } }, alternate_error_pages: { enabled: true, backup: false } }));
const used = JSON.parse(readFileSync(seedPreferences(join(dataDir, "chrome", "used")), "utf8"));
check(`the seeded profile has Chromium's DNS probe off (new: ${fresh.alternate_error_pages?.enabled}; a used one: ${used.alternate_error_pages?.enabled}, its other settings kept: ${JSON.stringify(used.extensions)})`,
  fresh.alternate_error_pages?.enabled === false && used.alternate_error_pages?.enabled === false && used.alternate_error_pages.backup === false && used.extensions?.settings?.x === 1);
const storeKeyed = walk(STACK, PROFILE, { pkg: pkgOf("store-key", { ...markManifest(pub, PROFILE), key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAstore" }) });
check(`refused: a test package under another key, the store's for instance (${storeKeyed.slice(16, 90)})`, /is not a test package of the profile fixture/.test(storeKeyed));
done("walk-launch");
