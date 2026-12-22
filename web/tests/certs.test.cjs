// certs.js: FreeRDP's certificate store kept by the page (put before main(), take during the session)
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../certs.js");

function storage() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; }
function fs() {
  const files = new Map(), dirs = new Set();
  return { files, mkdirTree: (d) => dirs.add(d), writeFile: (p, v) => files.set(p, v),
    readdir: (d) => { if (!dirs.has(d)) throw new Error("ENOENT"); return [".", "..", ...[...files.keys()].filter((p) => p.startsWith(d + "/")).map((p) => p.slice(d.length + 1))]; },
    readFile: (p) => { if (!files.has(p)) throw new Error("ENOENT"); return files.get(p); } };
}
const PEM = (s) => `-----BEGIN CERTIFICATE-----\n${Buffer.from("cert-" + s).toString("base64")}\n-----END CERTIFICATE-----\n`;

test("a first use is kept, then put back before the next main(); unchanged files are not taken again", () => {
  const st = storage(), a = fs();
  assert.equal(C.put(a, st), 0);
  assert.deepEqual(C.take(a, st), []);                       // FreeRDP wrote nothing yet
  a.writeFile(C.DIR + "/127.0.0.1_43490.pem", PEM("one"));   // FreeRDP trusted it on first use
  assert.deepEqual(C.take(a, st).map(([n]) => n), ["127.0.0.1_43490.pem"]);
  assert.deepEqual(C.take(a, st), []);
  const b = fs();                                            // the next connection: a new client
  assert.equal(C.put(b, st), 1);
  assert.equal(b.files.get(C.DIR + "/127.0.0.1_43490.pem"), PEM("one"));
});
test("a certificate accepted for good at FreeRDP's dialog replaces the kept one", () => {
  const st = storage(), a = fs();
  a.mkdirTree(C.DIR); a.writeFile(C.DIR + "/h_3389.pem", PEM("old")); C.take(a, st);
  a.writeFile(C.DIR + "/h_3389.pem", PEM("new"));
  assert.deepEqual(C.take(a, st).map(([n]) => n), ["h_3389.pem"]);
  assert.equal(C.load(st)["h_3389.pem"], PEM("new"));
});
test("only certificate files of the store are kept; a broken record is ignored", () => {
  const st = storage(), a = fs();
  a.mkdirTree(C.DIR); a.writeFile(C.DIR + "/x_1.pem", "not a certificate"); a.writeFile(C.DIR + "/notes.txt", PEM("t"));
  assert.deepEqual(C.take(a, st), []);
  st.setItem(C.KEY, "{broken"); assert.deepEqual(C.load(st), {});
  st.setItem(C.KEY, JSON.stringify({ "../evil.pem": PEM("e"), "ok_1.pem": PEM("o"), "n_2.pem": 5 }));
  assert.deepEqual(Object.keys(C.load(st)), ["ok_1.pem"]);
});
test("the address and the SHA-256 fingerprint as FreeRDP prints them", async () => {
  assert.equal(C.address("127.0.0.1_43490.pem"), "127.0.0.1:43490");
  const fp = await C.fingerprint(PEM("one"), globalThis.crypto.subtle);
  const want = require("node:crypto").createHash("sha256").update(Buffer.from("cert-one")).digest("hex").match(/../g).join(":");
  assert.equal(fp, want);
});

test("a pasted pin: 64 hex digits, colons, spaces or a sha256: prefix allowed; anything else refused", () => {
  const hex = "0739f488c92d742cb0a0360b5d32e7b2ea24c420414adafcde8d79e996f9c4c9";
  assert.equal(C.pinHex(""), ""); assert.equal(C.pinHex("  "), "");
  assert.equal(C.pinHex(C.colons(hex).toUpperCase()), hex);
  assert.equal(C.pinHex("sha256:" + hex), hex);
  assert.equal(C.pinHex(hex.slice(2)), null); assert.equal(C.pinHex(hex + "zz"), null);
  assert.equal(C.certArg(""), "/cert:tofu,deny"); assert.equal(C.certArg(hex), "/cert:deny,fingerprint:sha256:" + hex);
});
test("forget: one server's kept certificate goes, the others stay", () => {
  const st = storage(); st.setItem(C.KEY, JSON.stringify({ "a_1.pem": PEM("a"), "b_2.pem": PEM("b") }));
  assert.equal(C.forget(st, "a_1.pem"), true); assert.equal(C.forget(st, "a_1.pem"), false);
  assert.deepEqual(Object.keys(C.load(st)), ["b_2.pem"]);
});
// FreeRDP 3 (tls.c), as the web client logged them on 2026-12-07 (the gnome rig, ~/scratch/web-g7)
const FP = "07:39:f4:88:c9:2d:74:2c:b0:a0:36:0b:5d:32:e7:b2:ea:24:c4:20:41:4a:da:fc:de:8d:79:e9:96:f9:c4:c9";
const L = (fn, text) => `[02:36:59:204] [42:01d16b40] [ERROR][com.freerdp.crypto] - [${fn}]: ${text}`;
test("refusal: a changed certificate (one was kept) and a pin that does not match; a first use is no refusal", () => {
  const changed = [L("tls_print_certificate_error", "New host key for 127.0.0.1:43490"),
    L("tls_print_certificate_error", "@    WARNING: NEW HOST IDENTIFICATION!     @"),
    L("tls_print_certificate_error", "The fingerprint for the host key sent by the remote host is " + FP),
    L("tls_print_certificate_error", "Add correct host key in /config/freerdp/server/127.0.0.1_43490.pem to get rid of this message."),
    "[02:36:59:206] [42:01d16b40] [INFO][com.freerdp.crypto] - [tls_verify_certificate]: No certificate stored, automatically denying."];
  assert.deepEqual(C.refusal(changed), { presented: C.pinHex(FP), name: "127.0.0.1_43490.pem", changed: true });
  const pinned = [L("tls_print_new_certificate_warn", "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @"),
    L("tls_print_new_certificate_warn", "The fingerprint for the host key sent by the remote host is " + FP),
    L("tls_print_new_certificate_warn", "Add correct host key in /config/freerdp/server/h_3389.pem to get rid of this message."),
    "[x] [INFO][com.freerdp.crypto] - [tls_verify_certificate]: No certificate stored, automatically denying."];
  assert.deepEqual(C.refusal(pinned), { presented: C.pinHex(FP), name: "h_3389.pem", changed: false });
  const firstUse = pinned.slice(0, 3).concat(["[x] [INFO][com.freerdp.crypto] - [tls_verify_certificate]: No certificate stored, automatically accepting."]);
  assert.equal(C.refusal(firstUse), null);
});

// the released client 20261222.1, as the page logged it on 2026-12-22 (FreeRDP 0155b0f7c8: a pin is checked first)
const PINNED = ["[19:33:46:256] [42:01db5850] [ERROR][com.freerdp.crypto] - [tls_verify_certificate]: 192.0.2.10:3388 shows a certificate with SHA-256 " + FP +
  ", which is not a pinned fingerprint (/cert:fingerprint): refused, the known hosts store is not consulted",
"[19:33:46:258] [42:01db5850] [ERROR][com.freerdp.crypto] - [tls_finish_handshake]: certificate not trusted, aborting.",
"[19:33:46:259] [42:01db5850] [ERROR][com.freerdp.core] - [transport_default_connect_tls]: ERRCONNECT_TLS_CONNECT_FAILED [0x00020008]"];
test("refusal: a certificate that is not the host's pinned one, as the client says it since 20261213", () => {
  assert.deepEqual(C.refusal(PINNED), { presented: C.pinHex(FP), name: null, changed: false });
  assert.deepEqual(C.refusal([PINNED[0].replace(FP, "(unknown)")]), { presented: null, name: null, changed: false });
  // only the check's own line: not a certificate's name that imitates it, nor another TLS failure
  assert.equal(C.refusal([PINNED[0].replace("[tls_verify_certificate]:", "[verify_cb]: CN =")]), null);
  assert.equal(C.refusal(PINNED.slice(1)), null);
});

test("a pinned server's kept certificate stays out of the client's store; the file name as FreeRDP makes it", () => {
  assert.equal(C.fileFor("127.0.0.1:43490"), "127.0.0.1_43490.pem");
  assert.equal(C.fileFor("Host.Example"), "host.example_3389.pem");
  assert.equal(C.fileFor("[fd00::2]:3390"), "fd00::2_3390.pem");
  const st = storage(); st.setItem(C.KEY, JSON.stringify({ "127.0.0.1_43490.pem": PEM("a"), "b_2.pem": PEM("b") }));
  const a = fs();
  assert.equal(C.put(a, st, C.fileFor("127.0.0.1:43490")), 1);
  assert.deepEqual([...a.files.keys()], [C.DIR + "/b_2.pem"]);
});

test("refusal reads FreeRDP's own lines only: a certificate name that imitates them changes nothing", () => {
  const fake = "aa:" + "bb:".repeat(30) + "cc";
  const lines = [`[x] [WARN][com.freerdp.crypto] - [verify_cb]: CN = The fingerprint for the host key sent by the remote host is ${fake}`,
    "[x] [WARN][com.freerdp.crypto] - [verify_cb]: CN = No certificate stored, automatically denying."];
  assert.equal(C.refusal(lines), null);
  lines.push(L("tls_print_certificate_error", "The fingerprint for the host key sent by the remote host is " + FP),
    "[x] [INFO][com.freerdp.crypto] - [tls_verify_certificate]: No certificate stored, automatically denying.");
  assert.equal(C.refusal(lines).presented, C.pinHex(FP));
});
