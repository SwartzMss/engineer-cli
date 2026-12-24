import assert from "node:assert/strict";
import test from "node:test";
import { placement } from "../src/placement.ts";

const screens = [
  { scaleFactor: 1, workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } } },
  { scaleFactor: 1.5, workArea: { position: { x: -1920, y: 0 }, size: { width: 1920, height: 1080 } } },
];

test("keep negative coordinates on the left monitor", () => {
  const point = { x: -360, y: 300 };
  assert.deepEqual(placement(point, screens, 108), point);
});

test("exclude taskbar, scale the pet and allow room when expanding", () => {
  assert.deepEqual(placement({ x: 1900, y: 1000 }, screens, 52), { x: 1868, y: 988 });
  assert.deepEqual(placement({ x: -78, y: 1002 }, screens, 108), { x: -162, y: 918 });
});

test("invalid coordinates and disconnected displays require fallback", () => {
  assert.equal(placement({ x: -400, y: 100 }, screens.slice(0, 1), 52), null);
  assert.equal(placement({ x: NaN, y: 10 }, screens, 108), null);
});
