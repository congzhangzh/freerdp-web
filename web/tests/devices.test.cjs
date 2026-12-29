// The cameras of a session (web/devices.js): places, what the client is told, what the host keeps.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const D = require("../devices.js");
const O = require("../options.js");
const cam = (deviceId, label) => ({ deviceId, label });
const DESK = cam("a", "Desk Cam"), USB = cam("b", "USB Cam"), ROOM = cam("c", "Room Cam");

test("a host that shares cameras: all that are there at the start, but those it keeps off", () => {
  const t = D.tracker({ on: true, off: ["Room Cam"] });
  assert.equal(t.read([DESK, ROOM], { start: true }), -1);
  assert.deepEqual(t.changes(), [{ place: 0, name: "Desk Cam", on: true }]);
  assert.deepEqual(t.changes(), []);   // told once
  assert.deepEqual(t.list(), [cam("a", "Desk Cam"), cam("c", "Room Cam")]);
});
test("a host that doesn't: none, and nothing to tell", () => {
  const t = D.tracker();
  t.read([DESK, USB], { start: true });
  assert.deepEqual(t.changes(), []);
  assert.deepEqual(t.kept(), { camera: false, off: [] });
});
test("plugged in during the session: offered once, never switched on by itself, not even by a host that shares cameras", () => {
  const t = D.tracker({ on: true });
  t.read([DESK], { start: true }); t.changes();
  assert.equal(t.read([DESK, USB]), 1);
  assert.deepEqual(t.changes(), []);
  assert.equal(t.read([DESK, USB]), -1);
  t.switch(1, true);
  assert.deepEqual(t.changes(), [{ place: 1, name: "USB Cam", on: true }]);
});
test("pulled out: the server is told; back in, in another socket too, it is on again and nobody is asked", () => {
  const t = D.tracker({ on: true });
  t.read([DESK, USB], { start: true }); t.changes();
  assert.equal(t.read([DESK]), -1);
  assert.deepEqual(t.changes(), [{ place: 1, name: "USB Cam", on: false }]);
  assert.equal(t.read([DESK, cam("b2", "USB Cam")]), -1);
  assert.deepEqual(t.changes(), [{ place: 1, name: "USB Cam", on: true }]);
  assert.equal(t.list()[1].deviceId, "b2");
});
test("a camera keeps its place when one before it goes", () => {
  const t = D.tracker({ on: true });
  t.read([DESK, USB], { start: true }); t.changes();
  t.read([USB]);
  assert.deepEqual(t.changes(), [{ place: 0, name: "Desk Cam", on: false }]);
  assert.equal(t.list()[1].deviceId, "b");
});
test("before the permission there is one entry without a name: it becomes the camera the user allowed", () => {
  const t = D.tracker();
  assert.equal(t.read([cam("", "")], { start: true }), -1);
  assert.equal(t.slots.length, 1);
  assert.equal(t.read([DESK, USB], { chosen: "b" }), -1);   // no plugging in: the others are just named now
  assert.deepEqual(t.slots.map((s) => s.name), ["USB Cam", "Desk Cam"]);
  t.switch(0, true);
  assert.deepEqual(t.changes(), [{ place: 0, name: "USB Cam", on: true }]);
  // names hidden again (Firefox, once nothing records) are no camera pulled out
  t.read([cam("", "")]);
  assert.deepEqual(t.changes(), []);
});
test("the first camera of all is plugged in without a permission: offered without a name", () => {
  const t = D.tracker();
  t.read([], { start: true });
  assert.equal(t.read([cam("", "")]), 0);
  assert.equal(t.slots[0].name, "");
});
test("more cameras than the client has places: the rest are left out, a free place is used again", () => {
  const many = Array.from({ length: 10 }, (_, n) => cam("id" + n, "Cam " + n));
  const t = D.tracker();
  t.read(many, { start: true });
  assert.equal(t.slots.length, D.MAX);
  assert.equal(t.read(many.slice(1, 8).concat(USB)), 0);
  assert.equal(t.slots[0].name, "USB Cam");
});
test("ten times off and on: ten of each, in turn", () => {
  const t = D.tracker({ on: true });
  t.read([DESK], { start: true }); t.changes();
  const told = [];
  for (let i = 0; i < 20; i++) { t.switch(0, i % 2 === 1); told.push(...t.changes().map((c) => c.on)); }
  assert.deepEqual(told, Array.from({ length: 20 }, (_, i) => i % 2 === 1));
});
test("what the host keeps: the names of those off, also of one that is not plugged in today; all off is no camera", () => {
  const t = D.tracker({ on: true, off: ["Room Cam"] });
  t.read([DESK, USB], { start: true });
  t.switch(1, false);
  assert.deepEqual(t.kept(), { camera: true, off: ["Room Cam", "USB Cam"] });
  t.switch(0, false);
  assert.deepEqual(t.kept(), { camera: false, off: [] });
});
test("the client's two masks", () => {
  const h = D.heard(0b101, 0b10 | (1 << 9));
  assert.deepEqual(h.live, { sound: true, mic: false, camera: true });
  assert.equal(h.mic, true);
  assert.deepEqual(h.cameras.slice(0, 3), [false, true, false]);
});
test("what a session starts with, from its command line", () => {
  assert.deepEqual(D.started(O.generated({ audio: true, mic: true, camera: true }, {}).map(([, o]) => o)), { sound: true, mic: true, camera: true });
  assert.deepEqual(D.started(O.generated({ audio: false }, {}).map(([, o]) => o)), { sound: false, mic: false, camera: false });
  assert.deepEqual(D.started(["-microphone", "/sound:sys:fake"]), { sound: true, mic: false, camera: false });
});
test("why the browser gave none", () => {
  assert.equal(D.why({ name: "NotAllowedError" }), "refused");
  assert.equal(D.why({ name: "NotFoundError" }), "none");
  assert.equal(D.why({ name: "NotReadableError" }), "busy");
});
test("the host's settings hold the cameras it keeps off, only while it shares any", () => {
  assert.equal(O.normalize({ camera: true, camerasOff: "Room Cam" }).camerasOff, "Room Cam");
  assert.equal(O.normalize({ camera: false, camerasOff: "Room Cam" }).camerasOff, "");
  assert.equal(O.isDefault({}), true);
});
