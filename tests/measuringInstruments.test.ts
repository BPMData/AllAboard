import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  UNITS_PER_CM,
  UNITS_PER_INCH,
  createInstrument,
  displayAngle,
  convexHull,
  dragArea,
  dragHole,
  edgeBand,
  findSnapEdge,
  instrumentEdges,
  instrumentPivot,
  placeBeside,
  protractorAngleInk,
  protractorArmAngle,
  protractorArmPoint,
  protractorReading,
  protractorTicks,
  rotateAbout,
  rulerTicks,
  setSquareHole,
  setSquareInradius,
  snapPointToEdge,
  snapRotation,
  rulerMargin,
  toLocal,
  toWorld,
  type ArcEdge,
  type Instrument,
  type LineEdge,
  type ProtractorInstrument,
  type RulerInstrument,
  type SetSquareInstrument,
} from '../src/lib/measuringInstruments';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

const ruler = (over: Partial<RulerInstrument> = {}): RulerInstrument => ({
  kind: 'ruler',
  x: 100,
  y: 200,
  rotation: 0,
  length: 10 * UNITS_PER_CM,
  width: 80,
  unit: 'cm',
  ...over,
});

const setSquare = (over: Partial<SetSquareInstrument> = {}): SetSquareInstrument => ({
  kind: 'setSquare',
  x: 0,
  y: 0,
  rotation: 0,
  size: 300,
  variant: '45',
  unit: 'cm',
  ...over,
});

const lines = (inst: Instrument) => instrumentEdges(inst).filter((e): e is LineEdge => e.shape === 'line');
const arcs = (inst: Instrument) => instrumentEdges(inst).filter((e): e is ArcEdge => e.shape === 'arc');
const normalY = (e: ReturnType<typeof findSnapEdge>) => (e && e.shape === 'line' ? e.normal.y : undefined);

/** Point-in-polygon (even-odd), local coordinates. */
const inside = (poly: { x: number; y: number }[], p: { x: number; y: number }) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
};

const protractor = (over: Partial<ProtractorInstrument> = {}): ProtractorInstrument => ({
  kind: 'protractor',
  x: 0,
  y: 0,
  rotation: 0,
  radius: 200,
  full: false,
  armA: 0,
  armB: 60,
  ...over,
});

describe('poses', () => {
  it('maps local to world and back at any rotation', () => {
    const pose = { x: 30, y: -40, rotation: 37 };
    const w = toWorld(pose, { x: 12, y: -5 });
    const back = toLocal(pose, w);
    close(back.x, 12);
    close(back.y, -5);
  });

  it('rotates about a pivot without moving the pivot', () => {
    const r = ruler();
    const pivot = toWorld(r, instrumentPivot(r));
    const turned = rotateAbout(r, pivot, 90);
    const after = toWorld(turned, instrumentPivot(turned));
    close(after.x, pivot.x);
    close(after.y, pivot.y);
    assert.equal(turned.rotation, 90);
  });

  it('snaps rotation to whole degrees and pulls onto multiples of 15°', () => {
    assert.equal(snapRotation(37.4), 37);
    assert.equal(snapRotation(43.6), 45);
    assert.equal(snapRotation(-1.9), 0);
    assert.equal(snapRotation(91.2), 90);
    assert.equal(snapRotation(-89), 270);
  });

  it('reads angles counterclockwise like a maths textbook', () => {
    assert.equal(displayAngle(0), 0);
    assert.equal(displayAngle(-30), 30); // turned up on screen (y is down) = 30° anticlockwise
    assert.equal(displayAngle(90), 270);
  });
});

describe('edges and snapping', () => {
  it('gives a ruler four edges, long sides and short ends, with outward normals', () => {
    const edges = lines(ruler());
    assert.equal(instrumentEdges(ruler()).length, 4);
    close(edges[0].normal.y, -1); // top edge faces up
    close(edges[1].normal.y, 1); // bottom edge faces down
    close(edges[2].normal.x, -1); // left end faces left
    close(edges[3].normal.x, 1); // right end faces right
  });

  it("lets the pen trace a turned ruler's short end", () => {
    const r = ruler({ rotation: 40 });
    const end = toWorld(r, { x: r.length + rulerMargin(r), y: r.width / 2 });
    const edge = findSnapEdge([r], { x: end.x + 4, y: end.y + 2 }, 20);
    assert.ok(edge && edge.shape === 'line');
    const local = toLocal(r, snapPointToEdge(edge, { x: end.x + 4, y: end.y + 2 }, 3));
    close(local.x, r.length + rulerMargin(r) + 3, 0.2);
    assert.ok(local.y >= 0 && local.y <= r.width);
  });

  it('gives each set square three outside edges facing out and three cut-out edges facing into the hole', () => {
    for (const variant of ['45', '30-60'] as const) {
      const sq = setSquare({ rotation: 25, variant });
      const edges = lines(sq);
      assert.equal(edges.length, 6);
      const r = setSquareInradius(sq);
      const centre = toWorld(sq, { x: r, y: -r });
      edges.forEach((e, i) => {
        const mid = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
        const towardCentre = (centre.x - mid.x) * e.normal.x + (centre.y - mid.y) * e.normal.y;
        if (i < 3) assert.ok(towardCentre < 0, 'outside edge faces out');
        else assert.ok(towardCentre > 0, 'cut-out edge faces into the hole');
      });
    }
  });

  it('makes a 30-60-90 set square with a 30° corner', () => {
    const [, hyp] = lines(setSquare({ variant: '30-60' }));
    const angle = (Math.atan2(-(hyp.b.y - hyp.a.y), -(hyp.b.x - hyp.a.x)) * 180) / Math.PI;
    close(angle, 30, 1e-9);
  });

  it('cuts an even-width rim round the set square hole', () => {
    const sq = setSquare({ variant: '30-60' });
    const hole = setSquareHole(sq);
    const outer = lines(sq).slice(0, 3);
    const inner = lines(sq).slice(3);
    // Each cut-out edge runs parallel to its outside edge, the same distance in.
    const gaps = outer.map((o, i) => {
      const n = o.normal;
      return (o.a.x - inner[i].a.x) * n.x + (o.a.y - inner[i].a.y) * n.y;
    });
    for (const g of gaps) close(g, gaps[0], 1e-6);
    close(gaps[0], setSquareInradius(sq) * 0.6, 1e-6);
    assert.equal(hole.length, 3);
  });

  it('snaps a pen inside the set square hole to the cut-out, with the ink in the hole', () => {
    const sq = setSquare();
    const hole = setSquareHole(sq);
    // Just inside the hole, above its bottom edge.
    const p = { x: (hole[0].x + hole[1].x) / 2, y: hole[0].y - 4 };
    const edge = findSnapEdge([sq], p, 10);
    assert.ok(edge && edge.shape === 'line');
    close(edge.normal.y, -1); // points up into the hole
    const ink = snapPointToEdge(edge, p, 3);
    close(ink.y, hole[0].y - 3, 0.11);
    assert.ok(inside(hole, ink));
  });

  it('gives the protractor a curved edge and the half one a straight baseline', () => {
    assert.equal(lines(protractor()).length, 1);
    assert.equal(arcs(protractor()).length, 1);
    assert.equal(lines(protractor({ full: true })).length, 0);
    assert.equal(arcs(protractor({ full: true }))[0].sweep, 360);
  });

  it('traces round the outside of the protractor rim', () => {
    const pr = protractor({ x: 50, y: 60, rotation: 30 });
    const [rim] = arcs(pr);
    // A wobbly path near the rim stays on one circle just outside it.
    const c = toWorld(pr, { x: 0, y: 0 });
    for (const deg of [10, 45, 90, 135, 170]) {
      // Start a little inside or outside the rim; the ink lands on one circle just outside it.
      const target = protractorArmPoint(pr, deg, pr.radius + (deg % 20 ? 7 : -7));
      const edge = findSnapEdge([pr], target, 12);
      assert.ok(edge && edge.shape === 'arc', `rim found at ${deg}°`);
      const ink = snapPointToEdge(edge, target, 4);
      close(Math.hypot(ink.x - c.x, ink.y - c.y), pr.radius + 4, 0.15);
      const along = (Math.atan2(c.y - ink.y, ink.x - c.x) * 180) / Math.PI + pr.rotation;
      close(((along % 360) + 360) % 360, deg, 0.1);
    }
    // Past the ends of a half protractor the pen stops at the end of the rim.
    const below = toWorld(pr, { x: pr.radius + 5, y: 60 });
    const end = snapPointToEdge(rim, below, 0);
    const endLocal = toLocal(pr, end);
    close(endLocal.x, pr.radius, 0.2);
    close(endLocal.y, 0, 0.2);
  });

  it('finds the nearest edge within tolerance on either side', () => {
    const r = ruler();
    assert.equal(normalY(findSnapEdge([r], { x: 150, y: 190 }, 20)), -1); // just above the top edge
    assert.equal(normalY(findSnapEdge([r], { x: 150, y: 212 }, 20)), -1); // just inside it
    assert.equal(normalY(findSnapEdge([r], { x: 150, y: 275 }, 20)), 1); // near the bottom edge
    assert.equal(findSnapEdge([r], { x: 150, y: 240 }, 20), null); // middle of the body
    assert.equal(findSnapEdge([r], { x: 150, y: 150 }, 20), null); // far away
  });

  it('puts the pen tip just outside the edge and keeps it within the edge length', () => {
    const r = ruler({ rotation: 30 });
    const [top] = lines(r);
    const p = snapPointToEdge(top, { x: 250, y: 260 }, 3);
    const local = toLocal(r, p);
    close(local.y, -3, 0.2);
    const far = toLocal(r, snapPointToEdge(top, { x: 99999, y: 0 }, 0));
    assert.ok(far.x <= r.length + r.width * 0.2 + 0.2);
  });

  it('keeps every snapped point of a wobbly stroke on one straight line', () => {
    const r = ruler({ rotation: -20 });
    const [top] = lines(r);
    const pts = [0, 1, 2, 3, 4, 5].map((i) => snapPointToEdge(top, { x: 120 + i * 40, y: 180 + (i % 2) * 9 }, 2));
    const [p0, p1] = [pts[0], pts[pts.length - 1]];
    for (const p of pts) {
      const cross = (p1.x - p0.x) * (p.y - p0.y) - (p1.y - p0.y) * (p.x - p0.x);
      const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      assert.ok(Math.abs(cross / len) < 0.2, 'collinear');
    }
  });

  it('leaves a drag area inside the body that stays clear of the pen bands', () => {
    const r = ruler();
    const band = edgeBand(r, 20, 1);
    const area = dragArea(r, band);
    const ys = area.map((p) => p.y);
    close(Math.min(...ys), band);
    close(Math.max(...ys), r.width - band);
    const xs = area.map((p) => p.x);
    close(Math.min(...xs), -rulerMargin(r) + band);
    close(Math.max(...xs), r.length + rulerMargin(r) - band);

    const sq = setSquare();
    const sqBand = edgeBand(sq, 20, 1);
    assert.equal(dragArea(sq, sqBand).length, 3);
    // The grab ring sits between the outside band and the band round the hole, with plastic left to grab.
    const inr = setSquareInradius(sq);
    const grown = dragHole(sq, sqBand)!;
    const outerGrab = dragArea(sq, sqBand);
    const span = (poly: { x: number; y: number }[]) =>
      Math.max(...poly.map((p) => p.x)) - Math.min(...poly.map((p) => p.x));
    assert.ok(span(grown) < span(outerGrab), 'hole band stays inside the grab area');
    close(span(grown) / span(setSquareHole(sq)), (0.4 * inr + sqBand) / (0.4 * inr), 1e-6);
    assert.ok(0.6 * inr - 2 * sqBand > 0, 'some plastic left to grab');
    assert.equal(dragHole(ruler(), 10), null);

    const pr = protractor();
    const prBand = edgeBand(pr, 20, 1);
    const prArea = dragArea(pr, prBand);
    assert.ok(
      prArea.every((p) => p.y <= -prBand + 1e-6),
      'clear of the baseline'
    );
    assert.ok(
      prArea.every((p) => Math.hypot(p.x, p.y) <= pr.radius - prBand + 1e-6),
      'clear of the rim'
    );
    const full = protractor({ full: true });
    assert.ok(dragArea(full, prBand).every((p) => Math.hypot(p.x, p.y) <= full.radius - prBand + 1e-6));
  });
});

describe('placing the options bar', () => {
  it('keeps the bar beside a turned ruler instead of above its far end', () => {
    const r = ruler({ x: 0, y: 0, rotation: -60, length: 600, width: 70 });
    const outline = [
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 600, y: 70 },
      { x: 0, y: 70 },
    ].map((p) => toWorld(r, p));
    const middle = toWorld(r, instrumentPivot(r));
    const half = { w: 100, h: 18 };
    const at = placeBeside(convexHull(outline), middle, half, 10, [
      { x: 0, y: -1 },
      { x: Math.sin((-60 * Math.PI) / 180), y: -Math.cos((-60 * Math.PI) / 180) },
      { x: -Math.sin((-60 * Math.PI) / 180), y: Math.cos((-60 * Math.PI) / 180) },
    ]);
    const dist = Math.hypot(at.x - middle.x, at.y - middle.y);
    // Straight above would mean clearing the whole 520-unit rise of the ruler; beside it is far shorter.
    assert.ok(dist < 200, `bar is ${dist.toFixed(0)} from the middle`);
    // And it does not overlap the ruler: every corner of the ruler is outside the bar's box.
    for (const p of outline) {
      assert.ok(Math.abs(p.x - at.x) > half.w || Math.abs(p.y - at.y) > half.h);
    }
  });

  it('builds a convex hull', () => {
    const hull = convexHull([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
    ]);
    assert.equal(hull.length, 4);
  });
});

describe('scales', () => {
  it('marks centimetres and millimetres in board units when zoomed in', () => {
    const ticks = rulerTicks(2 * UNITS_PER_CM, 'cm', 1);
    assert.equal(ticks.length, 21); // 0..20 mm
    assert.deepEqual(
      ticks.filter((t) => t.label).map((t) => t.label),
      ['0', '1', '2']
    );
    close(ticks[10].pos, UNITS_PER_CM, 1e-6);
    assert.equal(ticks[5].level, 1); // half centimetre
    assert.equal(ticks[3].level, 2); // millimetre
  });

  it('drops marks that would crowd together when zoomed out', () => {
    const ticks = rulerTicks(30 * UNITS_PER_CM, 'cm', 0.02);
    assert.ok(ticks.every((t) => t.level === 0));
    assert.ok(ticks.length < 31);
  });

  it('marks inches down to sixteenths', () => {
    const ticks = rulerTicks(UNITS_PER_INCH, 'in', 1);
    assert.equal(ticks.length, 17);
    assert.equal(ticks[8].level, 1);
    assert.equal(ticks[1].level, 4);
  });

  it('labels a protractor every 10° when there is room, both ways round', () => {
    const ticks = protractorTicks(250, false, 1);
    assert.equal(ticks.length, 181);
    assert.deepEqual(
      ticks.filter((t) => t.label).map((t) => t.pos),
      [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180]
    );
    assert.equal(protractorTicks(250, true, 1).length, 360);
  });
});

describe('protractor', () => {
  it('reads arm angles in whole degrees counterclockwise from the baseline', () => {
    const pr = protractor({ rotation: 0 });
    const tip = protractorArmPoint(pr, 47, 150);
    assert.equal(protractorArmAngle(pr, tip), 47);
    assert.equal(protractorArmAngle(pr, { x: 100, y: 1 }), 0); // just below the baseline on the 0° side
    assert.equal(protractorArmAngle(pr, { x: -100, y: 5 }), 180);
  });

  it('follows the protractor when it is turned', () => {
    const pr = protractor({ rotation: -90 }); // baseline turned to point up the screen
    const tip = protractorArmPoint(pr, 30, 150);
    assert.equal(protractorArmAngle(pr, tip), 30);
  });

  it('measures the angle between the arms', () => {
    assert.equal(protractorReading(protractor({ armA: 20, armB: 135 })), 115);
    assert.equal(protractorReading(protractor({ armA: 135, armB: 20 })), 115);
    assert.equal(protractorReading(protractor({ full: true, armA: 300, armB: 30 })), 90);
  });

  it('turns the measured angle into ink: two rays and an arc', () => {
    const pr = protractor({ x: 10, y: 20, armA: 0, armB: 90 });
    const { rays, arc } = protractorAngleInk(pr);
    assert.deepEqual(rays[0], [10, 20, 210, 20]);
    assert.deepEqual(rays[1], [10, 20, 10, -180]);
    assert.ok(arc.length >= 6);
    const [x0, y0] = arc;
    close(Math.hypot(x0 - 10, y0 - 20), 36, 0.2);
  });
});

describe('createInstrument', () => {
  it('centres each instrument in view at a whole number of units', () => {
    const view = { x: 0, y: 0, width: 2000, height: 1000 };
    const r = createInstrument('ruler', view, 0.5) as RulerInstrument;
    close((r.length / UNITS_PER_CM) % 1, 0, 1e-9);
    const centre = toWorld(r, instrumentPivot(r));
    close(centre.x, 1000);
    close(centre.y, 500);
    const sq = createInstrument('setSquare', view, 0.5);
    const sqCentre = toWorld(sq, instrumentPivot(sq));
    close(sqCentre.x, 1000);
    close(sqCentre.y, 500);
    const pr = createInstrument('protractor', view, 0.5) as ProtractorInstrument;
    assert.equal(protractorReading(pr), 60);
  });
});
