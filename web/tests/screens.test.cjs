const {test} = require("node:test");
const assert = require("node:assert/strict");
const S = require("../screens.js");
test("a layout by hand: W x H + left + top per screen, anything else is none", () => {
  assert.deepEqual(S.parse("1920x1080+0+0,1280x1024+1920-56"), [
    {width: 1920, height: 1080, left: 0, top: 0, label: "Screen 1"},
    {width: 1280, height: 1024, left: 1920, top: -56, label: "Screen 2"}]);
  assert.deepEqual(S.parse("640x480 0 0,640x480 640 0"), S.parse("640x480+0+0,640x480+640+0"));   // from a URL's query
  for (const bad of ["", null, "1920x1080", "0x1080+0+0", "1920x1080+0+0,junk"]) assert.equal(S.parse(bad), null);
});
test("the desktop is the bounding box; the canvas starts left of and above this window's screen", () => {
  const [a, b] = S.parse("1920x1080+0+0,1280x1024-1280+200");
  const box = S.box([a, b]);
  assert.deepEqual(box, {left: -1280, top: 0, width: 3200, height: 1224});
  assert.deepEqual(S.place(a, box), {left: -1280, top: 0, width: 3200, height: 1224});
  assert.deepEqual(S.place(b, box), {left: 0, top: -200, width: 3200, height: 1224});
});
test("each screen gets its part of the canvas, in canvas pixels (a scale of 2 here)", () => {
  const [a, b] = S.parse("1920x1080+0+0,1280x1024+1920+0"), box = S.box([a, b]);
  assert.deepEqual(S.slice(a, box, 6400, 2160), {sx: 0, sy: 0, sw: 3840, sh: 2160});
  assert.deepEqual(S.slice(b, box, 6400, 2160), {sx: 3840, sy: 0, sw: 2560, sh: 2048});
  // a canvas a pixel short (sizes are rounded to even numbers): the part stays inside it
  const c = S.slice(b, box, 6398, 2160);
  assert.ok(c.sx + c.sw <= 6398);
});
test("a point in a screen's window lands on the same point of the canvas", () => {
  const [a, b] = S.parse("1920x1080+0+0,1280x1024+1920+0"), box = S.box([a, b]);
  const area = S.fit(1280, 1024, 1280, 1024);
  const rect = {left: 0, top: 0, width: 3200, height: 1080};   // this window's canvas, CSS pixels
  assert.deepEqual(S.toCanvas(S.fraction(640, 512, area), b, box, rect), {x: 2560, y: 512});
  assert.deepEqual(S.toCanvas(S.fraction(0, 0, area), b, box, rect), {x: 1920, y: 0});
  // not full screen yet: bars left and right; a point on a bar is the nearest edge
  const small = S.fit(1280, 1024, 1000, 600);
  assert.ok(Math.abs(small.w / small.h - 1.25) < 1e-9 && small.y === 0 && small.x > 0);
  assert.equal(S.toCanvas(S.fraction(0, 300, small), b, box, rect).x, 1920);
  assert.ok(S.toCanvas(S.fraction(999, 300, small), b, box, rect).x < 3200);
});

// W4: a window per server screen (the bed's shadow, 20261203.2: two RandR monitors side by side)
test("serverLayout: the shared screens, in the server's pixels", () => {
  const A = require("../abilities.js");
  const list = A.parseScreens("1: 1280x800 at 0,0 (primary, shared); 2: 1024x768 at 1280,0 (shared); 3: 2304x800 at 0,0");
  const l = S.serverLayout(list);
  assert.deepStrictEqual(l.map((s) => [s.number, s.left, s.top, s.width, s.height, s.label]),
    [[1, 0, 0, 1280, 800, "1: 1280 × 800"], [2, 1280, 0, 1024, 768, "2: 1024 × 768"]]);
  // the picture is their bounding box; each window's part of a canvas spanning it
  const b = S.box(l);
  assert.deepStrictEqual(b, { left: 0, top: 0, width: 2304, height: 800 });
  assert.deepStrictEqual(S.slice(l[1], b, 2304, 800), { sx: 1280, sy: 0, sw: 1024, sh: 768 });
  assert.deepStrictEqual(S.slice(l[0], b, 1152, 400), { sx: 0, sy: 0, sw: 640, sh: 400 });
});

test("placeIn: the first server screen fills this window, the rest beyond its edges", () => {
  const l = [{ left: 0, top: 0, width: 1280, height: 800 }, { left: 1280, top: 0, width: 1024, height: 768 }];
  const b = S.box(l);
  // a window of 1280 x 900: screen 1 at full width, centred in height; the canvas spans 2304 x 800
  assert.deepStrictEqual(S.placeIn(l[0], b, 1280, 900), { left: 0, top: 50, width: 2304, height: 800 });
  // half the size: the scale follows
  assert.deepStrictEqual(S.placeIn(l[0], b, 640, 400), { left: 0, top: 0, width: 1152, height: 400 });
  // the page on the second screen: the canvas starts left of the window
  assert.deepStrictEqual(S.placeIn(l[1], b, 1024, 768), { left: -1280, top: 0, width: 2304, height: 800 });
});

test("windowFor: another of this computer's screens, else a window of its shape on this one", () => {
  const here = { left: 0, top: 0, availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1040 };
  const right = { left: 1920, top: 0, availLeft: 1920, availTop: 0, availWidth: 1280, availHeight: 1024 };
  const left = { left: -1280, top: 0, availLeft: -1280, availTop: 0, availWidth: 1280, availHeight: 1000 };
  const s2 = { width: 1024, height: 768 }, s3 = { width: 800, height: 600 };
  assert.deepStrictEqual(S.windowFor(1, s2, [here, right, left], here), [-1280, 0, 1280, 1000], "left to right");
  assert.deepStrictEqual(S.windowFor(2, s3, [here, right, left], here), [1920, 0, 1280, 1024]);
  // one screen: 80 % of it at most, the server screen's shape, centred
  const [x, y, w, h] = S.windowFor(1, s2, [here], here);
  assert.deepStrictEqual([w, h], [1109, 832]);
  assert.ok(Math.abs(w / h - 1024 / 768) < 0.01 && x === Math.round((1920 - w) / 2) && y === Math.round((1040 - h) / 2));
  // a second one, a step down and right
  const [x3, y3] = S.windowFor(2, s3, [here], here);
  assert.ok(x3 > 0 && y3 > 0 && S.windowFor(2, s3, [here], here)[2] / S.windowFor(2, s3, [here], here)[3] - 800 / 600 < 0.01);
});
