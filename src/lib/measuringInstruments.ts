/**
 * Measuring instruments (ruler, set square, protractor): pure geometry, no React, no Konva.
 *
 * Every instrument has a pose: `x, y` is where its local origin sits on the board (world units) and `rotation`
 * is in degrees, clockwise on screen (the board's y axis points down). Local shapes:
 *
 * - Ruler: origin at the 0 mark on its top edge; the scale runs along +x for `length` (with a little blank body
 *   past each end) and the body runs down (+y) for `width`.
 * - Set square: origin at the right angle; one leg runs along +x for `size`, the other up (-y).
 * - Protractor: origin at the centre of the baseline; the scale bulges up (-y). Arm angles are degrees measured
 *   counterclockwise from the 0° end of the baseline (local +x), like a printed protractor.
 *
 * Tick marks are in board units, so the instruments measure what is on the board. One cm is calibrated to a PDF
 * worksheet loaded at the default import size (a US Letter page comes in 2448 board units wide, 288 per inch).
 * This file is shared by AllAboard and OverBoard; keep it free of app imports.
 */

export type InstrumentKind = 'ruler' | 'setSquare' | 'protractor';
export type RulerUnit = 'cm' | 'in' | 'grid';
export type SetSquareVariant = '45' | '30-60';

export interface Vec {
  x: number;
  y: number;
}

export interface Pose {
  x: number;
  y: number;
  /** Degrees, clockwise on screen. */
  rotation: number;
}

export interface RulerInstrument extends Pose {
  kind: 'ruler';
  length: number;
  width: number;
  unit: RulerUnit;
}

export interface SetSquareInstrument extends Pose {
  kind: 'setSquare';
  /** Length of the leg along local +x. */
  size: number;
  variant: SetSquareVariant;
  unit: RulerUnit;
}

export interface ProtractorInstrument extends Pose {
  kind: 'protractor';
  radius: number;
  /** A full 360° circle instead of a half circle. */
  full: boolean;
  /** Arm angles, whole degrees counterclockwise from the 0° end of the baseline. */
  armA: number;
  armB: number;
}

export type Instrument = RulerInstrument | SetSquareInstrument | ProtractorInstrument;

/** A straight edge a pen can run along, in world units. `normal` points away from the plastic. */
export interface LineEdge {
  shape: 'line';
  kind: InstrumentKind;
  a: Vec;
  b: Vec;
  normal: Vec;
}

/**
 * A curved edge (the protractor's rim), in world units. It runs clockwise on screen from the angle `from` for
 * `sweep` degrees (angles as `atan2` on the board, whose y axis points down). The plastic is inside the circle.
 */
export interface ArcEdge {
  shape: 'arc';
  kind: InstrumentKind;
  center: Vec;
  radius: number;
  from: number;
  sweep: number;
}

export type InstrumentEdge = LineEdge | ArcEdge;

/** Board units per inch at the default worksheet import size, and per board grid square. */
export const UNITS_PER_INCH = 288;
export const UNITS_PER_CM = UNITS_PER_INCH / 2.54;
export const UNITS_PER_GRID = 40;

export const UNIT_LABELS: Record<RulerUnit, string> = { cm: 'cm', in: 'in', grid: 'grid' };
export const NEXT_UNIT: Record<RulerUnit, RulerUnit> = { cm: 'in', in: 'grid', grid: 'cm' };

export function unitSize(unit: RulerUnit): number {
  return unit === 'cm' ? UNITS_PER_CM : unit === 'in' ? UNITS_PER_INCH : UNITS_PER_GRID;
}

/** Tick subdivisions for a unit, coarsest first (cm: cm, half cm, mm; in: down to sixteenths). */
function unitSteps(unit: RulerUnit): number[] {
  if (unit === 'cm') return [1, 0.5, 0.1];
  if (unit === 'in') return [1, 0.5, 0.25, 0.125, 0.0625];
  return [1, 0.5];
}

const RAD = Math.PI / 180;

export function normalizeDeg(deg: number): number {
  const d = deg % 360;
  return d < 0 ? d + 360 : d + 0; // + 0 turns -0 into 0
}

/** Local point to world point. */
export function toWorld(pose: Pose, p: Vec): Vec {
  const c = Math.cos(pose.rotation * RAD);
  const s = Math.sin(pose.rotation * RAD);
  return { x: pose.x + p.x * c - p.y * s, y: pose.y + p.x * s + p.y * c };
}

/** World point to local point. */
export function toLocal(pose: Pose, p: Vec): Vec {
  const c = Math.cos(pose.rotation * RAD);
  const s = Math.sin(pose.rotation * RAD);
  const dx = p.x - pose.x;
  const dy = p.y - pose.y;
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

function rotateVec(v: Vec, deg: number): Vec {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/** Turn a pose to `rotation` about a world pivot, so the pivot stays where it is on the board. */
export function rotateAbout<T extends Pose>(pose: T, pivot: Vec, rotation: number): T {
  const delta = rotation - pose.rotation;
  const off = rotateVec({ x: pose.x - pivot.x, y: pose.y - pivot.y }, delta);
  return { ...pose, x: pivot.x + off.x, y: pivot.y + off.y, rotation: normalizeDeg(rotation) };
}

/**
 * Round a rotation to whole degrees, pulled onto the nearest multiple of 15° (0, 15, 30, 45, 90…) when within
 * `magnet` degrees of it.
 */
export function snapRotation(deg: number, magnet = 2.5, step = 15): number {
  const nearest = Math.round(deg / step) * step;
  if (Math.abs(deg - nearest) <= magnet) return normalizeDeg(nearest);
  return normalizeDeg(Math.round(deg));
}

/** The angle a teacher would read: counterclockwise from the board's horizontal, 0–359. */
export function displayAngle(rotation: number): number {
  return normalizeDeg(Math.round(-rotation));
}

/** Blank space past each end of a ruler's scale, so 0 and the last mark sit on the body. */
export function rulerMargin(inst: RulerInstrument): number {
  return inst.width * 0.2;
}

export function setSquareHeight(inst: SetSquareInstrument): number {
  return inst.variant === '45' ? inst.size : inst.size * Math.tan(30 * RAD);
}

/** How big the set square's cut-out is, as a share of the triangle (scaled about the point inside it). */
export const SET_SQUARE_HOLE = 0.4;

/** Radius of the largest circle inside the set square; its centre is at (r, -r) in local coordinates. */
export function setSquareInradius(inst: SetSquareInstrument): number {
  const h = setSquareHeight(inst);
  return (inst.size * h) / (inst.size + h + Math.hypot(inst.size, h));
}

/** The triangular cut-out in the middle of the set square, local coordinates (same corner order as the outline). */
export function setSquareHole(inst: SetSquareInstrument, grow = 0): Vec[] {
  const r = setSquareInradius(inst);
  const k = Math.max(0, (SET_SQUARE_HOLE * r + grow) / r);
  const c = { x: r, y: -r };
  return instrumentOutline(inst).map((p) => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k }));
}

/** The instrument's outline in local coordinates (convex, protractor arcs as short segments). */
export function instrumentOutline(inst: Instrument): Vec[] {
  if (inst.kind === 'ruler') {
    const m = rulerMargin(inst);
    return [
      { x: -m, y: 0 },
      { x: inst.length + m, y: 0 },
      { x: inst.length + m, y: inst.width },
      { x: -m, y: inst.width },
    ];
  }
  if (inst.kind === 'setSquare') {
    return [
      { x: 0, y: 0 },
      { x: inst.size, y: 0 },
      { x: 0, y: -setSquareHeight(inst) },
    ];
  }
  const pts: Vec[] = [];
  const steps = inst.full ? 96 : 48;
  const sweep = inst.full ? 360 : 180;
  for (let i = 0; i <= steps; i++) {
    if (inst.full && i === steps) break;
    const a = (i / steps) * sweep * RAD;
    pts.push({ x: Math.cos(a) * inst.radius, y: -Math.sin(a) * inst.radius });
  }
  return pts;
}

/** The point the instrument turns about, local coordinates. */
export function instrumentPivot(inst: Instrument): Vec {
  if (inst.kind === 'ruler') return { x: inst.length / 2, y: inst.width / 2 };
  if (inst.kind === 'setSquare') return { x: inst.size / 3, y: -setSquareHeight(inst) / 3 };
  return { x: 0, y: 0 };
}

/** Local straight edges a pen can follow, as [a, b] pairs (ruler: all four sides; protractor: the baseline of a half circle). */
function localEdges(inst: Instrument): Array<[Vec, Vec]> {
  if (inst.kind === 'ruler') {
    const m = rulerMargin(inst);
    return [
      [
        { x: -m, y: 0 },
        { x: inst.length + m, y: 0 },
      ],
      [
        { x: -m, y: inst.width },
        { x: inst.length + m, y: inst.width },
      ],
      // The two short ends.
      [
        { x: -m, y: inst.width },
        { x: -m, y: 0 },
      ],
      [
        { x: inst.length + m, y: 0 },
        { x: inst.length + m, y: inst.width },
      ],
    ];
  }
  if (inst.kind === 'setSquare') {
    const h = setSquareHeight(inst);
    return [
      [
        { x: 0, y: 0 },
        { x: inst.size, y: 0 },
      ],
      [
        { x: inst.size, y: 0 },
        { x: 0, y: -h },
      ],
      [
        { x: 0, y: -h },
        { x: 0, y: 0 },
      ],
    ];
  }
  if (inst.full) return [];
  return [
    [
      { x: -inst.radius, y: 0 },
      { x: inst.radius, y: 0 },
    ],
  ];
}

function centroid(pts: Vec[]): Vec {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p.x;
    y += p.y;
  }
  return { x: x / pts.length, y: y / pts.length };
}

/** Unit normal of a→b pointing away from `inside`. */
function outwardNormal(a: Vec, b: Vec, inside: Vec): Vec {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let n = { x: dy / len, y: -dx / len };
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if ((inside.x - mid.x) * n.x + (inside.y - mid.y) * n.y > 0) n = { x: -n.x, y: -n.y };
  return n;
}

/**
 * The instrument's pen edges in world coordinates: the outside edges, the inside of the set square's cut-out
 * (ink goes into the hole), and the protractor's curved rim.
 */
export function instrumentEdges(inst: Instrument): InstrumentEdge[] {
  const inside = inst.kind === 'protractor' ? { x: 0, y: -inst.radius / 2 } : centroid(instrumentOutline(inst));
  const line = (a: Vec, b: Vec, n: Vec): LineEdge => ({
    shape: 'line',
    kind: inst.kind,
    a: toWorld(inst, a),
    b: toWorld(inst, b),
    normal: rotateVec(n, inst.rotation),
  });
  const edges: InstrumentEdge[] = localEdges(inst).map(([a, b]) => line(a, b, outwardNormal(a, b, inside)));
  if (inst.kind === 'setSquare') {
    const hole = setSquareHole(inst);
    const r = setSquareInradius(inst);
    for (let i = 0; i < hole.length; i++) {
      const a = hole[i];
      const b = hole[(i + 1) % hole.length];
      const n = outwardNormal(a, b, { x: r, y: -r });
      edges.push(line(a, b, { x: -n.x, y: -n.y }));
    }
  }
  if (inst.kind === 'protractor') {
    edges.push({
      shape: 'arc',
      kind: 'protractor',
      center: toWorld(inst, { x: 0, y: 0 }),
      radius: inst.radius,
      from: inst.full ? inst.rotation : inst.rotation - 180,
      sweep: inst.full ? 360 : 180,
    });
  }
  return edges;
}

/** Where along an arc edge (degrees from its start, 0..sweep) the point nearest `p` is. */
function arcAngle(edge: ArcEdge, p: Vec): number {
  const deg = (Math.atan2(p.y - edge.center.y, p.x - edge.center.x) * 180) / Math.PI;
  const along = normalizeDeg(deg - edge.from);
  if (edge.sweep >= 360 || along <= edge.sweep) return along;
  // Past the end: go to whichever end is closer round the circle.
  return along - edge.sweep < 360 - along ? edge.sweep : 0;
}

function arcPoint(edge: ArcEdge, along: number, radius: number): Vec {
  const a = ((edge.from + along) * Math.PI) / 180;
  return { x: edge.center.x + Math.cos(a) * radius, y: edge.center.y + Math.sin(a) * radius };
}

/** Distance from `p` to the edge, and where along it (0..1) the nearest point is. */
export function edgeDistance(edge: InstrumentEdge, p: Vec): { distance: number; t: number } {
  if (edge.shape === 'arc') {
    const along = arcAngle(edge, p);
    const q = arcPoint(edge, along, edge.radius);
    return { distance: Math.hypot(p.x - q.x, p.y - q.y), t: along / edge.sweep };
  }
  const dx = edge.b.x - edge.a.x;
  const dy = edge.b.y - edge.a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - edge.a.x) * dx + (p.y - edge.a.y) * dy) / len2));
  const qx = edge.a.x + t * dx;
  const qy = edge.a.y + t * dy;
  return { distance: Math.hypot(p.x - qx, p.y - qy), t };
}

/** The nearest pen edge within `tolerance` world units of `p`, on either side of it. */
export function findSnapEdge(instruments: Instrument[], p: Vec, tolerance: number): InstrumentEdge | null {
  let best: InstrumentEdge | null = null;
  let bestDist = tolerance;
  for (const inst of instruments) {
    for (const edge of instrumentEdges(inst)) {
      const { distance } = edgeDistance(edge, p);
      if (distance <= bestDist) {
        best = edge;
        bestDist = distance;
      }
    }
  }
  return best;
}

/**
 * Where the pen tip goes when it runs along `edge`: the point on the edge nearest `p` (kept within the edge's
 * length), pushed `offset` world units outside it so the ink sits beside the instrument, like a real pen.
 */
export function snapPointToEdge(edge: InstrumentEdge, p: Vec, offset: number): Vec {
  if (edge.shape === 'arc') {
    const q = arcPoint(edge, arcAngle(edge, p), edge.radius + offset);
    return { x: Number(q.x.toFixed(1)), y: Number(q.y.toFixed(1)) };
  }
  const { t } = edgeDistance(edge, p);
  return {
    x: Number((edge.a.x + t * (edge.b.x - edge.a.x) + edge.normal.x * offset).toFixed(1)),
    y: Number((edge.a.y + t * (edge.b.y - edge.a.y) + edge.normal.y * offset).toFixed(1)),
  };
}

/** How wide the "draw along this edge" band is inside the body, so a drag in the middle still moves it. */
export function edgeBand(inst: Instrument, screenBand: number, stageScale: number): number {
  const band = screenBand / Math.max(stageScale, 0.0001);
  if (inst.kind === 'ruler') return Math.min(band, inst.width * 0.3);
  if (inst.kind === 'setSquare') {
    // The rim between the outside and the cut-out needs a band on both sides and some plastic to grab between.
    const rim = (1 - SET_SQUARE_HOLE) * setSquareInradius(inst);
    return Math.min(band, rim * 0.3);
  }
  return Math.min(band, inst.radius * 0.18);
}

function lineIntersect(p1: Vec, d1: Vec, p2: Vec, d2: Vec): Vec | null {
  const cross = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(cross) < 1e-9) return null;
  const t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / cross;
  return { x: p1.x + d1.x * t, y: p1.y + d1.y * t };
}

/**
 * The part of the body that drags the instrument, local coordinates: the outline pulled in by `band` along each
 * pen edge (other sides stay put). Touches in the band fall through to the board, so the pen draws along the edge.
 */
export function dragArea(inst: Instrument, band: number): Vec[] {
  const outline = instrumentOutline(inst);
  if (band <= 0) return outline;
  const pen = localEdges(inst);
  const inside = inst.kind === 'protractor' ? { x: 0, y: -inst.radius / 2 } : centroid(outline);
  const isPenEdge = (a: Vec, b: Vec) =>
    pen.some(
      ([pa, pb]) =>
        Math.abs(pa.x - a.x) + Math.abs(pa.y - a.y) < 1e-6 && Math.abs(pb.x - b.x) + Math.abs(pb.y - b.y) < 1e-6
    );
  // The protractor: pull the rim in by the band (a pen traces round it) and lift the baseline by it.
  if (inst.kind === 'protractor') {
    const r = Math.max(inst.radius - band, inst.radius * 0.5);
    const steps = inst.full ? 96 : 48;
    if (inst.full) {
      return Array.from({ length: steps }, (_, i) => {
        const a = (i / steps) * 2 * Math.PI;
        return { x: Math.cos(a) * r, y: -Math.sin(a) * r };
      });
    }
    const lift = Math.min(band, r * 0.5);
    const a0 = Math.asin(lift / r);
    return Array.from({ length: steps + 1 }, (_, i) => {
      const a = a0 + (i / steps) * (Math.PI - 2 * a0);
      return { x: Math.cos(a) * r, y: -Math.sin(a) * r };
    });
  }
  const n = outline.length;
  const lines = outline.map((a, i) => {
    const b = outline[(i + 1) % n];
    const shift = isPenEdge(a, b) || isPenEdge(b, a) ? band : 0;
    const out = outwardNormal(a, b, inside);
    return { p: { x: a.x - out.x * shift, y: a.y - out.y * shift }, d: { x: b.x - a.x, y: b.y - a.y } };
  });
  const result: Vec[] = [];
  for (let i = 0; i < n; i++) {
    const prev = lines[(i - 1 + n) % n];
    const cur = lines[i];
    result.push(lineIntersect(prev.p, prev.d, cur.p, cur.d) || outline[i]);
  }
  return result;
}

/**
 * The see-through part of the set square's cut-out, grown by `band` so touches beside its edges reach the
 * board and a pen there runs along the inside. Null for other instruments.
 */
export function dragHole(inst: Instrument, band: number): Vec[] | null {
  return inst.kind === 'setSquare' ? setSquareHole(inst, band) : null;
}

export interface Tick {
  /** World units from the 0 mark. */
  pos: number;
  /** 0 = whole unit, higher = finer. */
  level: number;
  label?: string;
}

function formatUnits(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

/**
 * Ruler ticks along `length` world units. Finer subdivisions appear only when they are at least `minGap` screen
 * pixels apart, and labels only when they have room, so the scale stays readable at any zoom.
 */
export function rulerTicks(length: number, unit: RulerUnit, stageScale: number, minGap = 5): Tick[] {
  const size = unitSize(unit);
  const steps = unitSteps(unit).filter((step, i) => i === 0 || step * size * stageScale >= minGap);
  const labelEvery = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((n) => n * size * stageScale >= 22) ?? 1000;
  // A whole unit can still be under minGap when zoomed far out: thin the whole-unit ticks instead.
  const majorEvery = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((n) => n * size * stageScale >= minGap) ?? 1000;
  const finest = steps.length > 1 ? steps[steps.length - 1] : majorEvery;
  const count = Math.floor(length / (finest * size) + 1e-6);
  const ticks: Tick[] = [];
  for (let k = 0; k <= count; k++) {
    const value = Math.round(k * finest * 1e6) / 1e6;
    let level = steps.findIndex((step) => Math.abs(value / step - Math.round(value / step)) < 1e-6);
    if (level < 0) level = steps.length - 1;
    if (level === 0 && Math.abs(value / majorEvery - Math.round(value / majorEvery)) > 1e-6) continue;
    const isLabel = level === 0 && Math.abs(value / labelEvery - Math.round(value / labelEvery)) < 1e-6;
    ticks.push({ pos: value * size, level, ...(isLabel ? { label: formatUnits(value) } : {}) });
  }
  return ticks;
}

/** Protractor degree ticks (every 1°, 5° and 10° as they fit), with labels every 10° (or 30°) as they fit. */
export function protractorTicks(radius: number, full: boolean, stageScale: number, minGap = 4): Tick[] {
  const arcPerDeg = radius * RAD * stageScale;
  const levels = [10, 5, 1].filter((step, i) => i === 0 || step * arcPerDeg >= minGap);
  const labelEvery = 10 * arcPerDeg >= 20 ? 10 : 30 * arcPerDeg >= 20 ? 30 : 90;
  const finest = levels[levels.length - 1];
  const max = full ? 359 : 180;
  const ticks: Tick[] = [];
  for (let d = 0; d <= max; d += finest) {
    const level = levels.findIndex((step) => d % step === 0);
    ticks.push({ pos: d, level, ...(d % labelEvery === 0 ? { label: String(d) } : {}) });
  }
  return ticks;
}

/** Turn a world point into a protractor arm angle: whole degrees, kept on the scale. */
export function protractorArmAngle(inst: ProtractorInstrument, p: Vec): number {
  const local = toLocal(inst, p);
  const deg = Math.atan2(-local.y, local.x) / RAD;
  if (inst.full) return Math.round(normalizeDeg(deg)) % 360;
  if (deg >= 0) return Math.round(deg);
  // Below the baseline: hold the arm on whichever end of the scale is closer.
  return deg > -90 ? 0 : 180;
}

/** The angle between the arms, as the readout shows it. */
export function protractorReading(inst: ProtractorInstrument): number {
  if (inst.full) return normalizeDeg(inst.armB - inst.armA);
  return Math.abs(inst.armB - inst.armA);
}

/** World point on an arm at `distance` from the centre. */
export function protractorArmPoint(inst: ProtractorInstrument, angle: number, distance: number): Vec {
  return toWorld(inst, { x: Math.cos(angle * RAD) * distance, y: -Math.sin(angle * RAD) * distance });
}

/**
 * Ink for the measured angle: the two rays from the centre to the scale, and a small arc between them, all in
 * world coordinates. Rays are `[x1, y1, x2, y2]`; the arc is a flat point list for a freehand stroke.
 */
export function protractorAngleInk(inst: ProtractorInstrument): { rays: number[][]; arc: number[] } {
  const c = { x: inst.x, y: inst.y };
  const round = (v: number) => Number(v.toFixed(1));
  const rays = [inst.armA, inst.armB].map((angle) => {
    const tip = protractorArmPoint(inst, angle, inst.radius);
    return [round(c.x), round(c.y), round(tip.x), round(tip.y)];
  });
  const sweep = protractorReading(inst);
  const start = inst.full ? inst.armA : Math.min(inst.armA, inst.armB);
  const arcRadius = Math.max(inst.radius * 0.18, 12);
  const steps = Math.max(2, Math.ceil(sweep / 4));
  const arc: number[] = [];
  if (sweep > 0) {
    for (let i = 0; i <= steps; i++) {
      const p = protractorArmPoint(inst, start + (sweep * i) / steps, arcRadius);
      arc.push(round(p.x), round(p.y));
    }
  }
  return { rays, arc };
}

/**
 * A fresh instrument in the middle of the view, sized to the screen (`view` is the visible board rectangle in
 * world units). Sizes are rounded to whole units so the ends of the scale land on marks.
 */
export function createInstrument(
  kind: InstrumentKind,
  view: { x: number; y: number; width: number; height: number },
  stageScale: number
): Instrument {
  const cx = view.x + view.width / 2;
  const cy = view.y + view.height / 2;
  const fit = Math.min(view.width, view.height);
  if (kind === 'ruler') {
    const unit: RulerUnit = 'cm';
    const length = Math.max(unitSize(unit), Math.round((view.width * 0.6) / unitSize(unit)) * unitSize(unit));
    const width = 72 / Math.max(stageScale, 0.0001);
    return { kind, unit, length, width, x: cx - length / 2, y: cy - width / 2, rotation: 0 };
  }
  if (kind === 'setSquare') {
    const unit: RulerUnit = 'cm';
    const size = Math.max(unitSize(unit), Math.round((fit * 0.45) / unitSize(unit)) * unitSize(unit));
    const inst: SetSquareInstrument = { kind, unit, variant: '45', size, x: 0, y: 0, rotation: 0 };
    const pivot = instrumentPivot(inst);
    return { ...inst, x: cx - pivot.x, y: cy - pivot.y };
  }
  const radius = Math.max(40, fit * 0.32);
  return { kind, radius, full: false, armA: 0, armB: 60, x: cx, y: cy + radius / 2, rotation: 0 };
}

/** Convex hull of a point set (counterclockwise in y-down screen terms), for placing things beside a shape. */
export function convexHull(points: Vec[]): Vec[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o: Vec, a: Vec, b: Vec) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Vec[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * Where to centre a box of half-size `half` so it sits just clear of the convex shape `hull`, as close to
 * `from` (a point inside the shape) as it can. Tries sliding out along each of `directions` (unit vectors) and
 * keeps the shortest slide; `prefer` adds a cost per direction (e.g. to favour going up). All in one coordinate
 * space, normally screen pixels.
 */
export function placeBeside(
  hull: Vec[],
  from: Vec,
  half: { w: number; h: number },
  gap: number,
  directions: Vec[],
  prefer: (d: Vec) => number = () => 0
): Vec {
  const axes: Vec[] = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
  ];
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > 1e-9) axes.push({ x: (b.y - a.y) / len, y: -(b.x - a.x) / len });
  }
  const spans = axes.map((ax) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of hull) {
      const v = p.x * ax.x + p.y * ax.y;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    return { ax, lo, hi, e: half.w * Math.abs(ax.x) + half.h * Math.abs(ax.y) };
  });
  let best = from;
  let bestScore = Infinity;
  for (const d of directions) {
    // The box clears the shape once it is apart along any one axis; take the first axis that parts.
    let t = Infinity;
    for (const { ax, lo, hi, e } of spans) {
      const c = from.x * ax.x + from.y * ax.y;
      const v = d.x * ax.x + d.y * ax.y;
      if (c - e >= hi + gap || c + e <= lo - gap) {
        t = 0;
        break;
      }
      if (v > 1e-9) t = Math.min(t, (hi + gap + e - c) / v);
      else if (v < -1e-9) t = Math.min(t, (lo - gap - e - c) / v);
    }
    if (!Number.isFinite(t)) continue;
    const score = t + prefer(d);
    if (score < bestScore) {
      bestScore = score;
      best = { x: from.x + d.x * t, y: from.y + d.y * t };
    }
  }
  return best;
}
