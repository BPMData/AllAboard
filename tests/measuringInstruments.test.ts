import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  UNITS_PER_CM,
  UNITS_PER_INCH,
  createInstrument,
  displayAngle,
  dragArea,
  edgeBand,
  findSnapEdge,
  instrumentEdges,
  instrumentPivot,
  protractorAngleInk,
  protractorArmAngle,
  protractorArmPoint,
  protractorReading,
  protractorTicks,
  rotateAbout,
  rulerTicks,
  snapPointToEdge,
  snapRotation,
  toLocal,
  toWorld,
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
  it('gives a ruler two long edges with outward normals', () => {
    const edges = instrumentEdges(ruler());
    assert.equal(edges.length, 2);
    close(edges[0].normal.y, -1); // top edge faces up
    close(edges[1].normal.y, 1); // bottom edge faces down
  });

  it('gives each set square three edges, all facing out', () => {
    for (const variant of ['45', '30-60'] as const) {
      const sq: SetSquareInstrument = { kind: 'setSquare', x: 0, y: 0, rotation: 25, size: 300, variant, unit: 'cm' };
      const edges = instrumentEdges(sq);
      assert.equal(edges.length, 3);
      const centre = toWorld(sq, instrumentPivot(sq));
      for (const e of edges) {
        const mid = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
        assert.ok((centre.x - mid.x) * e.normal.x + (centre.y - mid.y) * e.normal.y < 0, 'normal points outward');
      }
    }
  });

  it('makes a 30-60-90 set square with a 30° corner', () => {
    const sq: SetSquareInstrument = {
      kind: 'setSquare',
      x: 0,
      y: 0,
      rotation: 0,
      size: 300,
      variant: '30-60',
      unit: 'cm',
    };
    const [, hyp] = instrumentEdges(sq);
    const angle = (Math.atan2(-(hyp.b.y - hyp.a.y), -(hyp.b.x - hyp.a.x)) * 180) / Math.PI;
    close(angle, 30, 1e-9);
  });

  it('only the half protractor has a straight edge', () => {
    assert.equal(instrumentEdges(protractor()).length, 1);
    assert.equal(instrumentEdges(protractor({ full: true })).length, 0);
  });

  it('finds the nearest edge within tolerance on either side', () => {
    const r = ruler();
    assert.equal(findSnapEdge([r], { x: 150, y: 190 }, 20)?.normal.y, -1); // just above the top edge
    assert.equal(findSnapEdge([r], { x: 150, y: 212 }, 20)?.normal.y, -1); // just inside it
    assert.equal(findSnapEdge([r], { x: 150, y: 275 }, 20)?.normal.y, 1); // near the bottom edge
    assert.equal(findSnapEdge([r], { x: 150, y: 240 }, 20), null); // middle of the body
    assert.equal(findSnapEdge([r], { x: 150, y: 150 }, 20), null); // far away
  });

  it('puts the pen tip just outside the edge and keeps it within the edge length', () => {
    const r = ruler({ rotation: 30 });
    const [top] = instrumentEdges(r);
    const p = snapPointToEdge(top, { x: 250, y: 260 }, 3);
    const local = toLocal(r, p);
    close(local.y, -3, 0.2);
    const far = toLocal(r, snapPointToEdge(top, { x: 99999, y: 0 }, 0));
    assert.ok(far.x <= r.length + r.width * 0.2 + 0.2);
  });

  it('keeps every snapped point of a wobbly stroke on one straight line', () => {
    const r = ruler({ rotation: -20 });
    const [top] = instrumentEdges(r);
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
    const sq: SetSquareInstrument = {
      kind: 'setSquare',
      x: 0,
      y: 0,
      rotation: 0,
      size: 300,
      variant: '45',
      unit: 'cm',
    };
    assert.equal(dragArea(sq, edgeBand(sq, 20, 1)).length, 3);
    const pr = protractor();
    const prArea = dragArea(pr, edgeBand(pr, 20, 1));
    assert.ok(prArea.every((p) => p.y <= -edgeBand(pr, 20, 1) + 1e-6));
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
