/**
 * Ruler, set square and protractor: vector instruments that sit over the board.
 *
 * They belong to the person using them (nothing is sent to the room); only the ink drawn along them is shared,
 * like any other stroke. Geometry lives in `src/lib/measuringInstruments.ts`; this file is the React layer:
 * `useMeasuringInstruments` (state), `MeasuringInstrumentsOverlay` (drawing and dragging) and
 * `InstrumentsMenu` (the toolbar button). The pen snapping itself happens in `useCanvasPointerTools`.
 *
 * Touch model: the middle of an instrument's body drags it (two fingers on it turn it too); a band along each
 * pen edge (the straight sides, the inside of the set square's cut-out, the protractor's rim) lets touches fall
 * through to the board, so a pen started there runs along the edge.
 */
import { Check, DraftingCompass, PenLine, Ruler, TriangleRight, X } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  NEXT_UNIT,
  UNIT_LABELS,
  convexHull,
  createInstrument,
  displayAngle,
  dragArea,
  dragHole,
  edgeBand,
  findSnapEdge,
  instrumentOutline,
  instrumentPivot,
  normalizeDeg,
  placeBeside,
  protractorArmAngle,
  protractorArmPoint,
  protractorReading,
  protractorTicks,
  rotateAbout,
  rulerMargin,
  rulerTicks,
  setSquareHeight,
  setSquareHole,
  snapRotation,
  toLocal,
  toWorld,
  unitSize,
  type Instrument,
  type InstrumentEdge,
  type InstrumentKind,
  type ProtractorInstrument,
  type RulerInstrument,
  type SetSquareInstrument,
  type Vec,
} from '../../lib/measuringInstruments';
import { cn } from '../../lib/utils';

/** Screen pixels either side of a straight edge where a pen stroke snaps to it. */
export const INSTRUMENT_SNAP_PX = 22;

/** Tools whose strokes run along an instrument's edge. */
export const INSTRUMENT_SNAP_TOOLS = new Set(['solid', 'hollow', 'spray', 'highlighter', 'line']);

export interface InstrumentMap {
  ruler?: RulerInstrument;
  setSquare?: SetSquareInstrument;
  protractor?: ProtractorInstrument;
}

const KIND_ORDER: InstrumentKind[] = ['ruler', 'setSquare', 'protractor'];

export const INSTRUMENT_NAMES: Record<InstrumentKind, string> = {
  ruler: 'Ruler',
  setSquare: 'Set square',
  protractor: 'Protractor',
};

interface ViewportBits {
  stageScale: number;
  stagePos: { x: number; y: number };
  dimensions: { width: number; height: number };
}

export function useMeasuringInstruments({ stageScale, stagePos, dimensions }: ViewportBits) {
  const [instruments, setInstruments] = useState<InstrumentMap>({});
  const instrumentsRef = useRef(instruments);
  instrumentsRef.current = instruments;

  const viewRef = useRef({ stageScale, stagePos, dimensions });
  viewRef.current = { stageScale, stagePos, dimensions };

  /** Open an instrument in the middle of the view, or put it away if it is out. */
  const toggle = useCallback((kind: InstrumentKind) => {
    setInstruments((prev) => {
      if (prev[kind]) {
        const next = { ...prev };
        delete next[kind];
        return next;
      }
      const { stageScale: s, stagePos: p, dimensions: d } = viewRef.current;
      const view = { x: -p.x / s, y: -p.y / s, width: d.width / s, height: d.height / s };
      return { ...prev, [kind]: createInstrument(kind, view, s) };
    });
  }, []);

  const close = useCallback((kind: InstrumentKind) => {
    setInstruments((prev) => {
      if (!prev[kind]) return prev;
      const next = { ...prev };
      delete next[kind];
      return next;
    });
  }, []);

  /** Replace an instrument that is out (a gesture that ends after it was put away changes nothing). */
  const update = useCallback((kind: InstrumentKind, next: Instrument) => {
    setInstruments((prev) => (prev[kind] && next.kind === kind ? { ...prev, [kind]: next } : prev));
  }, []);

  /** The straight edge a stroke starting at `p` should follow, if any (`tolerance` in world units). */
  const findEdge = useCallback((p: Vec, tolerance: number): InstrumentEdge | null => {
    const list = Object.values(instrumentsRef.current).filter(Boolean) as Instrument[];
    return list.length ? findSnapEdge(list, p, tolerance) : null;
  }, []);

  return { instruments, instrumentsRef, toggle, close, update, findEdge };
}

export type MeasuringInstruments = ReturnType<typeof useMeasuringInstruments>;

const ringPath = (pts: Vec[]) => `M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')} Z`;

/** SVG path for a pen edge (board units), to light it up. */
function edgePath(edge: InstrumentEdge): string {
  if (edge.shape === 'line') return `M ${edge.a.x} ${edge.a.y} L ${edge.b.x} ${edge.b.y}`;
  const at = (deg: number) => ({
    x: edge.center.x + Math.cos((deg * Math.PI) / 180) * edge.radius,
    y: edge.center.y + Math.sin((deg * Math.PI) / 180) * edge.radius,
  });
  const r = edge.radius;
  if (edge.sweep >= 360) {
    const a = at(edge.from);
    const b = at(edge.from + 180);
    return `M ${a.x} ${a.y} A ${r} ${r} 0 1 1 ${b.x} ${b.y} A ${r} ${r} 0 1 1 ${a.x} ${a.y}`;
  }
  const a = at(edge.from);
  const b = at(edge.from + edge.sweep);
  return `M ${a.x} ${a.y} A ${r} ${r} 0 ${edge.sweep > 180 ? 1 : 0} 1 ${b.x} ${b.y}`;
}

const BODY_FILL = 'rgba(186, 230, 253, 0.42)';
const BODY_STROKE = '#0369a1';
const TICK = '#0f172a';
const ARM_A = '#0284c7';
const ARM_B = '#ea580c';

type Mode = 'move' | 'rotate' | 'length' | 'size' | 'radius' | 'armA' | 'armB';

interface HandleGesture {
  kind: InstrumentKind;
  mode: Exclude<Mode, 'move'>;
  start: Instrument;
  startWorld: Vec;
}

interface MoveBase {
  inst: Instrument;
  ids: number[];
  starts: Vec[];
}

interface OverlayProps {
  instruments: MeasuringInstruments;
  viewport: ViewportBits & {
    getLocalPosFromEvent: (clientX: number, clientY: number) => { x: number; y: number };
  };
  /** Where the pointer is on the board and which tool is in hand, to light up the edge a stroke would follow. */
  pointer: { worldPos: Vec; effectiveTool: string; pointerOverCanvas: boolean; canDraw: boolean };
  /** Draw the protractor's measured angle as ink. Absent when the person can't draw. */
  onDrawAngle?: (inst: ProtractorInstrument) => void;
}

export function MeasuringInstrumentsOverlay({ instruments, viewport, pointer, onDrawAngle }: OverlayProps) {
  const { instruments: map, instrumentsRef, update, close } = instruments;
  const { stageScale, stagePos, dimensions, getLocalPosFromEvent } = viewport;
  const [rotating, setRotating] = useState<InstrumentKind | null>(null);

  const handleGestures = useRef(new Map<number, HandleGesture>());
  const movePointers = useRef(new Map<number, { kind: InstrumentKind; world: Vec }>());
  const moveBases = useRef<Partial<Record<InstrumentKind, MoveBase>>>({});

  const toBoard = useCallback(
    (clientX: number, clientY: number): Vec => {
      const local = getLocalPosFromEvent(clientX, clientY);
      return { x: (local.x - stagePos.x) / stageScale, y: (local.y - stagePos.y) / stageScale };
    },
    [getLocalPosFromEvent, stagePos.x, stagePos.y, stageScale]
  );

  const setAny = update;

  /** Restart a body drag from where things are now (a finger was added or lifted). */
  const rebase = useCallback(
    (kind: InstrumentKind) => {
      const ids = [...movePointers.current.entries()]
        .filter(([, v]) => v.kind === kind)
        .map(([id]) => id)
        .slice(0, 2);
      const inst = instrumentsRef.current[kind];
      if (!ids.length || !inst) {
        delete moveBases.current[kind];
        return;
      }
      moveBases.current[kind] = {
        inst,
        ids,
        starts: ids.map((id) => movePointers.current.get(id)!.world),
      };
    },
    [instrumentsRef]
  );

  const capture = (e: React.PointerEvent<Element>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* The pointer may already be gone. */
    }
  };

  const startMove = (kind: InstrumentKind) => (e: React.PointerEvent<SVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    capture(e);
    movePointers.current.set(e.pointerId, { kind, world: toBoard(e.clientX, e.clientY) });
    rebase(kind);
  };

  const startHandle = (kind: InstrumentKind, mode: HandleGesture['mode']) => (e: React.PointerEvent<SVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const inst = instrumentsRef.current[kind];
    if (!inst) return;
    e.preventDefault();
    e.stopPropagation();
    capture(e);
    handleGestures.current.set(e.pointerId, { kind, mode, start: inst, startWorld: toBoard(e.clientX, e.clientY) });
    if (mode === 'rotate') setRotating(kind);
  };

  const onPointerMove = (e: React.PointerEvent<SVGElement>) => {
    const world = toBoard(e.clientX, e.clientY);
    const g = handleGestures.current.get(e.pointerId);
    if (g) {
      const s = g.start;
      if (g.mode === 'rotate') {
        const pivot = toWorld(s, instrumentPivot(s));
        const a0 = Math.atan2(g.startWorld.y - pivot.y, g.startWorld.x - pivot.x);
        const a1 = Math.atan2(world.y - pivot.y, world.x - pivot.x);
        const target = snapRotation(s.rotation + ((a1 - a0) * 180) / Math.PI);
        setAny(g.kind, rotateAbout(s, pivot, target));
      } else if (g.mode === 'length' && s.kind === 'ruler') {
        const size = unitSize(s.unit);
        const lx = toLocal(s, world).x - rulerMargin(s) / 2;
        setAny(g.kind, { ...s, length: Math.max(size, Math.round(lx / size) * size) });
      } else if (g.mode === 'size' && s.kind === 'setSquare') {
        const size = unitSize(s.unit);
        const lx = toLocal(s, world).x;
        setAny(g.kind, { ...s, size: Math.max(2 * size, Math.round(lx / size) * size) });
      } else if (g.mode === 'radius' && s.kind === 'protractor') {
        // Grow or shrink about the centre, in proportion to how far the handle is pulled from it.
        const c = toWorld(s, { x: 0, y: 0 });
        const d0 = Math.hypot(g.startWorld.x - c.x, g.startWorld.y - c.y) || 1;
        const d1 = Math.hypot(world.x - c.x, world.y - c.y);
        const current = instrumentsRef.current.protractor;
        const minR = 48 / stageScale;
        if (current) setAny('protractor', { ...current, radius: Math.max(minR, Math.round(s.radius * (d1 / d0))) });
      } else if ((g.mode === 'armA' || g.mode === 'armB') && s.kind === 'protractor') {
        const current = instrumentsRef.current.protractor;
        if (current) setAny('protractor', { ...current, [g.mode]: protractorArmAngle(current, world) });
      }
      return;
    }
    const mp = movePointers.current.get(e.pointerId);
    if (!mp) return;
    mp.world = world;
    const base = moveBases.current[mp.kind];
    if (!base) return;
    const now = base.ids.map((id) => movePointers.current.get(id)?.world).filter(Boolean) as Vec[];
    if (now.length !== base.ids.length) return;
    if (now.length === 1) {
      setAny(mp.kind, {
        ...base.inst,
        x: base.inst.x + now[0].x - base.starts[0].x,
        y: base.inst.y + now[0].y - base.starts[0].y,
      });
      return;
    }
    // Two fingers: turn with them about where they started, then follow their midpoint.
    const [s0, s1] = base.starts;
    const [n0, n1] = now;
    const mid0 = { x: (s0.x + s1.x) / 2, y: (s0.y + s1.y) / 2 };
    const mid1 = { x: (n0.x + n1.x) / 2, y: (n0.y + n1.y) / 2 };
    const turn = ((Math.atan2(n1.y - n0.y, n1.x - n0.x) - Math.atan2(s1.y - s0.y, s1.x - s0.x)) * 180) / Math.PI;
    const turned = rotateAbout(base.inst, mid0, snapRotation(base.inst.rotation + turn));
    setAny(mp.kind, { ...turned, x: turned.x + mid1.x - mid0.x, y: turned.y + mid1.y - mid0.y });
  };

  const onPointerEnd = (e: React.PointerEvent<SVGElement>) => {
    if (handleGestures.current.has(e.pointerId)) {
      const g = handleGestures.current.get(e.pointerId)!;
      handleGestures.current.delete(e.pointerId);
      if (g.mode === 'rotate') setRotating(null);
      return;
    }
    const mp = movePointers.current.get(e.pointerId);
    if (mp) {
      movePointers.current.delete(e.pointerId);
      rebase(mp.kind);
    }
  };

  /** Keyboard: arrows move (Shift: further), [ and ] turn (Shift: 15°), + and − resize, Delete puts it away. */
  const onInstrumentKey = (kind: InstrumentKind) => (e: React.KeyboardEvent<SVGGElement>) => {
    const inst = instrumentsRef.current[kind];
    if (!inst || e.target !== e.currentTarget) return;
    const stepPx = (e.shiftKey ? 20 : 2) / stageScale;
    const turnBy = e.shiftKey ? 15 : 1;
    let next: Instrument | null = null;
    if (e.key === 'ArrowLeft') next = { ...inst, x: inst.x - stepPx };
    else if (e.key === 'ArrowRight') next = { ...inst, x: inst.x + stepPx };
    else if (e.key === 'ArrowUp') next = { ...inst, y: inst.y - stepPx };
    else if (e.key === 'ArrowDown') next = { ...inst, y: inst.y + stepPx };
    else if (e.key === '[' || e.key === '{' || e.key === ']' || e.key === '}') {
      const dir = e.key === '[' || e.key === '{' ? -1 : 1; // [ turns anticlockwise on screen
      const pivot = toWorld(inst, instrumentPivot(inst));
      next = rotateAbout(inst, pivot, Math.round(inst.rotation) + dir * turnBy);
    } else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
      const f = e.key === '+' || e.key === '=' ? 1.1 : 1 / 1.1;
      const pivot = toWorld(inst, instrumentPivot(inst));
      const grown: Instrument =
        inst.kind === 'ruler'
          ? { ...inst, width: inst.width * f }
          : inst.kind === 'setSquare'
            ? {
                ...inst,
                size: Math.max(
                  2 * unitSize(inst.unit),
                  Math.round((inst.size * f) / unitSize(inst.unit)) * unitSize(inst.unit)
                ),
              }
            : { ...inst, radius: Math.max(40, inst.radius * f) };
      const moved = toWorld(grown, instrumentPivot(grown));
      next = { ...grown, x: grown.x + pivot.x - moved.x, y: grown.y + pivot.y - moved.y };
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      close(kind);
      return;
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setAny(kind, next);
  };

  const onArmKey = (arm: 'armA' | 'armB') => (e: React.KeyboardEvent<SVGElement>) => {
    const inst = instrumentsRef.current.protractor;
    if (!inst) return;
    const by =
      (e.shiftKey ? 5 : 1) *
      (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? -1 : 0);
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    const raw = inst[arm] + by;
    const value = inst.full ? normalizeDeg(raw) : Math.max(0, Math.min(180, raw));
    setAny('protractor', { ...inst, [arm]: value });
  };

  // Drop gestures for instruments that were put away mid-drag.
  useEffect(() => {
    for (const [id, g] of handleGestures.current) if (!map[g.kind]) handleGestures.current.delete(id);
    for (const [id, mp] of movePointers.current) if (!map[mp.kind]) movePointers.current.delete(id);
    if (rotating && !map[rotating]) setRotating(null);
  }, [map, rotating]);

  const list = KIND_ORDER.map((k) => map[k]).filter(Boolean) as Instrument[];

  if (!list.length) return null;

  // Light up the edge a stroke started here would follow.
  const hotEdge =
    pointer.canDraw && pointer.pointerOverCanvas && INSTRUMENT_SNAP_TOOLS.has(pointer.effectiveTool)
      ? findSnapEdge(list, pointer.worldPos, INSTRUMENT_SNAP_PX / stageScale)
      : null;

  const px = (n: number) => n / stageScale;
  const shared = {
    stageScale,
    px,
    onPointerMove,
    onPointerEnd,
    startMove,
    startHandle,
    onInstrumentKey,
  };

  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden" data-testid="measuring-instruments">
      <svg
        className="absolute inset-0"
        width={dimensions.width}
        height={dimensions.height}
        style={{ fontFamily: 'Plus Jakarta Sans, system-ui, sans-serif' }}
      >
        <g transform={`translate(${stagePos.x} ${stagePos.y}) scale(${stageScale})`}>
          {list.map((inst) =>
            inst.kind === 'ruler' ? (
              <RulerView key="ruler" inst={inst} {...shared} />
            ) : inst.kind === 'setSquare' ? (
              <SetSquareView key="setSquare" inst={inst} {...shared} />
            ) : (
              <ProtractorView key="protractor" inst={inst} {...shared} onArmKey={onArmKey} />
            )
          )}
          {hotEdge && (
            <path
              d={edgePath(hotEdge)}
              fill="none"
              stroke="#f59e0b"
              strokeWidth={3}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          )}
        </g>
      </svg>
      {list.map((inst) => (
        <InstrumentChip
          key={inst.kind}
          inst={inst}
          viewport={viewport}
          rotating={rotating === inst.kind}
          onClose={() => close(inst.kind)}
          onChange={(next) => setAny(inst.kind, next)}
          onDrawAngle={inst.kind === 'protractor' ? onDrawAngle : undefined}
        />
      ))}
    </div>
  );
}

interface ViewProps {
  stageScale: number;
  px: (n: number) => number;
  onPointerMove: (e: React.PointerEvent<SVGElement>) => void;
  onPointerEnd: (e: React.PointerEvent<SVGElement>) => void;
  startMove: (kind: InstrumentKind) => (e: React.PointerEvent<SVGElement>) => void;
  startHandle: (kind: InstrumentKind, mode: HandleGesture['mode']) => (e: React.PointerEvent<SVGElement>) => void;
  onInstrumentKey: (kind: InstrumentKind) => (e: React.KeyboardEvent<SVGGElement>) => void;
}

/** The see-through body plus the part of it that drags (edge bands excluded). */
function Body({ inst, px, stageScale, onPointerMove, onPointerEnd, startMove }: ViewProps & { inst: Instrument }) {
  const outline = instrumentOutline(inst);
  const band = edgeBand(inst, INSTRUMENT_SNAP_PX, stageScale);
  const area = dragArea(inst, band);
  // The set square's cut-out is a real hole: the board shows through and a pen can run round its inside.
  const hole = inst.kind === 'setSquare' ? setSquareHole(inst) : null;
  const holeArea = dragHole(inst, band);
  return (
    <>
      <path
        d={ringPath(outline) + (hole ? ' ' + ringPath(hole) : '')}
        fillRule="evenodd"
        fill={BODY_FILL}
        stroke={BODY_STROKE}
        strokeWidth={1.25}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        pointerEvents="none"
        style={{ filter: `drop-shadow(0 ${px(2)}px ${px(4)}px rgba(15,23,42,0.18))` }}
      />
      <path
        data-hud="true"
        d={ringPath(area) + (holeArea ? ' ' + ringPath(holeArea) : '')}
        fillRule="evenodd"
        fill="transparent"
        pointerEvents="all"
        style={{ cursor: 'grab', touchAction: 'none' }}
        onPointerDown={startMove(inst.kind)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      />
    </>
  );
}

/** A round grab handle, `r` in screen pixels. */
function Knob({
  at,
  r,
  px,
  fill,
  label,
  cursor,
  onPointerDown,
  onPointerMove,
  onPointerEnd,
  children,
  ...rest
}: {
  at: Vec;
  r: number;
  px: (n: number) => number;
  fill: string;
  label: string;
  cursor: string;
  onPointerDown: (e: React.PointerEvent<SVGElement>) => void;
  onPointerMove: (e: React.PointerEvent<SVGElement>) => void;
  onPointerEnd: (e: React.PointerEvent<SVGElement>) => void;
  children?: React.ReactNode;
} & React.SVGProps<SVGGElement>) {
  return (
    <g
      data-hud="true"
      aria-label={label}
      transform={`translate(${at.x} ${at.y})`}
      style={{ cursor, touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      {...rest}
    >
      {/* A larger invisible target for fingers. */}
      <circle r={px(r + 10)} fill="transparent" pointerEvents="all" />
      <circle r={px(r)} fill={fill} stroke="#ffffff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      {children}
    </g>
  );
}

/**
 * Where an instrument's handles sit, in its local coordinates (`px` turns screen pixels into board units).
 * The views draw them here and the options bar keeps clear of them.
 */
function handleSpots(inst: Instrument, px: (n: number) => number): { rotate: Vec; resize?: Vec } {
  if (inst.kind === 'ruler') return { rotate: { x: inst.length + rulerMargin(inst) + px(22), y: inst.width / 2 } };
  if (inst.kind === 'setSquare') {
    return { rotate: { x: 0, y: -setSquareHeight(inst) - px(30) }, resize: { x: inst.size + px(28), y: 0 } };
  }
  const r = inst.radius;
  return inst.full
    ? { rotate: { x: 0, y: r * 0.45 }, resize: { x: 0, y: -r * 0.45 } }
    : { rotate: { x: r * 0.72, y: px(40) }, resize: { x: -r * 0.72, y: px(40) } };
}

/** Two arrows pointing apart, drawn inside a resize knob. */
function ResizeGlyph({ px, angle = 0 }: { px: (n: number) => number; angle?: number }) {
  const r = px(5.5);
  const h = px(2.5);
  return (
    <g
      pointerEvents="none"
      stroke="#ffffff"
      strokeWidth={1.75}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      transform={`rotate(${angle})`}
    >
      <path d={`M ${-r} 0 L ${r} 0`} vectorEffect="non-scaling-stroke" />
      <path d={`M ${-r + h} ${-h} L ${-r} 0 L ${-r + h} ${h}`} vectorEffect="non-scaling-stroke" />
      <path d={`M ${r - h} ${-h} L ${r} 0 L ${r - h} ${h}`} vectorEffect="non-scaling-stroke" />
    </g>
  );
}

/** A curved arrow drawn inside a rotate knob. */
function RotateGlyph({ px }: { px: (n: number) => number }) {
  const r = px(5.5);
  return (
    <g pointerEvents="none" stroke="#ffffff" strokeWidth={1.75} fill="none" strokeLinecap="round">
      <path d={`M ${r} 0 A ${r} ${r} 0 1 1 0 ${-r}`} vectorEffect="non-scaling-stroke" />
      <path
        d={`M ${-px(1)} ${-r - px(2.5)} L ${px(1.5)} ${-r} L ${-px(1)} ${-r + px(2.5)}`}
        vectorEffect="non-scaling-stroke"
      />
    </g>
  );
}

function instrumentLabel(inst: Instrument): string {
  if (inst.kind === 'protractor') {
    return `Protractor, measuring ${protractorReading(inst)} degrees. Arrow keys move it, [ and ] turn it, Delete puts it away.`;
  }
  return `${INSTRUMENT_NAMES[inst.kind]} at ${displayAngle(inst.rotation)} degrees. Arrow keys move it, [ and ] turn it, plus and minus resize it, Delete puts it away.`;
}

function InstrumentGroup({
  inst,
  onInstrumentKey,
  children,
}: {
  inst: Instrument;
  onInstrumentKey: ViewProps['onInstrumentKey'];
  children: React.ReactNode;
}) {
  return (
    <g
      data-instrument={inst.kind}
      data-hud="true"
      role="group"
      tabIndex={0}
      aria-label={instrumentLabel(inst)}
      className="outline-none focus-visible:[&>path:first-child]:stroke-amber-500"
      transform={`translate(${inst.x} ${inst.y}) rotate(${inst.rotation})`}
      onKeyDown={onInstrumentKey(inst.kind)}
      style={{ pointerEvents: 'none' }}
    >
      {children}
    </g>
  );
}

const TICK_LENGTHS = [0.32, 0.22, 0.15, 0.11, 0.08];

function RulerView(props: ViewProps & { inst: RulerInstrument }) {
  const { inst, px, stageScale, startHandle, onPointerMove, onPointerEnd, onInstrumentKey } = props;
  const ticks = rulerTicks(inst.length, inst.unit, stageScale);
  const w = inst.width;
  const m = rulerMargin(inst);
  const font = px(11);
  return (
    <InstrumentGroup inst={inst} onInstrumentKey={onInstrumentKey}>
      <Body {...props} inst={inst} />
      <g pointerEvents="none" stroke={TICK} vectorEffect="non-scaling-stroke">
        {ticks.map((t) => (
          <React.Fragment key={t.pos}>
            <line
              x1={t.pos}
              y1={0}
              x2={t.pos}
              y2={w * TICK_LENGTHS[t.level]}
              strokeWidth={t.level === 0 ? 1.2 : 0.9}
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={t.pos}
              y1={w}
              x2={t.pos}
              y2={w - w * TICK_LENGTHS[t.level] * 0.6}
              strokeWidth={0.8}
              vectorEffect="non-scaling-stroke"
            />
          </React.Fragment>
        ))}
      </g>
      <g pointerEvents="none" fill={TICK} fontSize={font} textAnchor="middle" fontWeight={600}>
        {ticks
          .filter((t) => t.label)
          .map((t) => (
            <text key={t.pos} x={t.pos} y={w * TICK_LENGTHS[0] + font * 1.05}>
              {t.label}
            </text>
          ))}
        <text x={inst.length + m * 0.5} y={w * 0.72} fontSize={px(10)} fill="#0369a1" textAnchor="middle">
          {UNIT_LABELS[inst.unit]}
        </text>
      </g>
      {/* Stretch grip at the right end, then the rotate knob past it. */}
      <g
        data-hud="true"
        aria-label="Stretch ruler"
        style={{ cursor: 'ew-resize', touchAction: 'none' }}
        onPointerDown={startHandle('ruler', 'length')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <rect
          x={inst.length + m * 0.15}
          y={w * 0.3}
          width={m * 0.7}
          height={w * 0.4}
          fill="transparent"
          pointerEvents="all"
        />
        <rect
          x={inst.length + m * 0.5 - px(2.5)}
          y={w * 0.36}
          width={px(5)}
          height={w * 0.16}
          rx={px(2.5)}
          fill="#0369a1"
          opacity={0.7}
          pointerEvents="none"
        />
      </g>
      <Knob
        at={handleSpots(inst, px).rotate}
        r={13}
        px={px}
        fill="#2563eb"
        label="Turn ruler"
        cursor="grab"
        onPointerDown={startHandle('ruler', 'rotate')}
        onPointerMove={onPointerMove}
        onPointerEnd={onPointerEnd}
      >
        <RotateGlyph px={px} />
      </Knob>
    </InstrumentGroup>
  );
}

function SetSquareView(props: ViewProps & { inst: SetSquareInstrument }) {
  const { inst, px, stageScale, startHandle, onPointerMove, onPointerEnd, onInstrumentKey } = props;
  const h = setSquareHeight(inst);
  const along = rulerTicks(inst.size * 0.92, inst.unit, stageScale);
  const up = rulerTicks(h * 0.92, inst.unit, stageScale);
  const len = (level: number) => Math.min(inst.size * 0.06, px(16)) * (TICK_LENGTHS[level] / TICK_LENGTHS[0]);
  const font = px(10.5);
  // The units label sits on the rim, halfway between the long edge and the cut-out.
  const holeTop = setSquareHole(inst)[2];
  const hyp = Math.hypot(inst.size, h);
  const unitAt = {
    x: (inst.size / 2 + holeTop.x + (inst.size - holeTop.x) * 0.5) / 2,
    y: (-h / 2 + holeTop.y + (0 - holeTop.y) * 0.5) / 2,
  };
  const unitAngle = (-Math.atan2(h, inst.size) * 180) / Math.PI;
  const corner = Math.min(px(14), inst.size * 0.06);
  const [far, top] = inst.variant === '45' ? ['45°', '45°'] : ['30°', '60°'];
  return (
    <InstrumentGroup inst={inst} onInstrumentKey={onInstrumentKey}>
      <Body {...props} inst={inst} />
      <g pointerEvents="none" stroke={TICK}>
        {along.map((t) => (
          <line
            key={`a${t.pos}`}
            x1={t.pos}
            y1={0}
            x2={t.pos}
            y2={-len(t.level)}
            strokeWidth={t.level === 0 ? 1.2 : 0.9}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {up.map((t) => (
          <line
            key={`u${t.pos}`}
            x1={0}
            y1={-t.pos}
            x2={len(t.level)}
            y2={-t.pos}
            strokeWidth={t.level === 0 ? 1.2 : 0.9}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <polyline
          points={`${corner},0 ${corner},${-corner} 0,${-corner}`}
          fill="none"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      </g>
      <g pointerEvents="none" fill={TICK} fontSize={font} fontWeight={600}>
        {along
          .filter((t) => t.label && t.pos > 0)
          .map((t) => (
            <text key={`al${t.pos}`} x={t.pos} y={-len(0) - font * 0.35} textAnchor="middle">
              {t.label}
            </text>
          ))}
        {up
          .filter((t) => t.label && t.pos > 0)
          .map((t) => (
            <text key={`ul${t.pos}`} x={len(0) + font * 0.3} y={-t.pos + font * 0.35}>
              {t.label}
            </text>
          ))}
        <text x={inst.size * 0.78} y={-h * 0.06} fill="#0369a1" fontSize={px(10)}>
          {far}
        </text>
        <text x={inst.size * 0.035} y={-h * 0.8} fill="#0369a1" fontSize={px(10)}>
          {top}
        </text>
        {hyp * stageScale > 160 && (
          <text
            x={unitAt.x}
            y={unitAt.y}
            transform={`rotate(${unitAngle} ${unitAt.x} ${unitAt.y})`}
            dominantBaseline="middle"
            fill="#0369a1"
            fontSize={px(10)}
            textAnchor="middle"
          >
            {UNIT_LABELS[inst.unit]}
          </text>
        )}
      </g>
      <Knob
        at={handleSpots(inst, px).resize!}
        r={11}
        px={px}
        fill="#0f766e"
        label="Resize set square"
        cursor="ew-resize"
        onPointerDown={startHandle('setSquare', 'size')}
        onPointerMove={onPointerMove}
        onPointerEnd={onPointerEnd}
      >
        <ResizeGlyph px={px} />
      </Knob>
      <Knob
        at={handleSpots(inst, px).rotate}
        r={13}
        px={px}
        fill="#2563eb"
        label="Turn set square"
        cursor="grab"
        onPointerDown={startHandle('setSquare', 'rotate')}
        onPointerMove={onPointerMove}
        onPointerEnd={onPointerEnd}
      >
        <RotateGlyph px={px} />
      </Knob>
    </InstrumentGroup>
  );
}

function ProtractorView(
  props: ViewProps & {
    inst: ProtractorInstrument;
    onArmKey: (arm: 'armA' | 'armB') => (e: React.KeyboardEvent<SVGElement>) => void;
  }
) {
  const { inst, px, stageScale, startHandle, startMove, onPointerMove, onPointerEnd, onInstrumentKey, onArmKey } =
    props;
  const r = inst.radius;
  const ticks = protractorTicks(r, inst.full, stageScale);
  const lens = [0.11, 0.075, 0.045];
  const font = px(10);
  const roomForInner = !inst.full && r * stageScale >= 130;
  const polar = (deg: number, dist: number) => ({
    x: Math.cos((deg * Math.PI) / 180) * dist,
    y: -Math.sin((deg * Math.PI) / 180) * dist,
  });
  const reading = protractorReading(inst);
  const start = inst.full ? inst.armA : Math.min(inst.armA, inst.armB);
  const sectorR = r * 0.24;
  const s0 = polar(start, sectorR);
  const s1 = polar(start + reading, sectorR);
  const sector =
    reading > 0 && reading < 360
      ? `M 0 0 L ${s0.x} ${s0.y} A ${sectorR} ${sectorR} 0 ${reading > 180 ? 1 : 0} 0 ${s1.x} ${s1.y} Z`
      : '';
  const labelAt = polar(start + reading / 2, r * 0.33);
  const knobDist = r + px(18);
  const arm = (key: 'armA' | 'armB', color: string) => {
    const angle = inst[key];
    const tip = polar(angle, knobDist);
    return (
      <React.Fragment key={key}>
        <line
          x1={0}
          y1={0}
          x2={tip.x}
          y2={tip.y}
          stroke={color}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        <Knob
          at={tip}
          r={11}
          px={px}
          fill={color}
          label={key === 'armA' ? 'First arm' : 'Second arm'}
          cursor="grab"
          role="slider"
          tabIndex={0}
          aria-valuemin={0}
          aria-valuemax={inst.full ? 359 : 180}
          aria-valuenow={angle}
          aria-valuetext={`${angle} degrees`}
          onKeyDown={onArmKey(key)}
          onPointerDown={startHandle('protractor', key)}
          onPointerMove={onPointerMove}
          onPointerEnd={onPointerEnd}
        />
      </React.Fragment>
    );
  };
  return (
    <InstrumentGroup inst={inst} onInstrumentKey={onInstrumentKey}>
      <Body {...props} inst={inst} />
      <g pointerEvents="none" stroke={TICK} fill="none">
        {ticks.map((t) => {
          const a = polar(t.pos, r);
          const b = polar(t.pos, r * (1 - lens[t.level]));
          return (
            <line
              key={t.pos}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              strokeWidth={t.level === 0 ? 1.1 : 0.8}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        {inst.full ? (
          <circle r={r * 0.62} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
        ) : (
          <path
            d={`M ${r * 0.62} 0 A ${r * 0.62} ${r * 0.62} 0 0 0 ${-r * 0.62} 0`}
            strokeWidth={0.8}
            vectorEffect="non-scaling-stroke"
          />
        )}
        <line x1={-r} y1={0} x2={r} y2={0} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
      </g>
      <g pointerEvents="none" fill={TICK} fontSize={font} textAnchor="middle" fontWeight={600}>
        {ticks
          .filter((t) => t.label)
          .map((t) => {
            const p = polar(t.pos, r * (1 - lens[0]) - font * 0.95);
            return (
              <text key={`o${t.pos}`} x={p.x} y={p.y + font * 0.35}>
                {t.label}
              </text>
            );
          })}
        {roomForInner &&
          ticks
            .filter((t) => t.label)
            .map((t) => {
              const p = polar(t.pos, r * 0.62 + font * 0.9);
              return (
                <text
                  key={`i${t.pos}`}
                  x={p.x}
                  y={p.y + font * 0.35}
                  fill="#64748b"
                  fontWeight={500}
                  fontSize={px(8.5)}
                >
                  {180 - t.pos}
                </text>
              );
            })}
      </g>
      {sector && (
        <path
          d={sector}
          fill="rgba(234,88,12,0.18)"
          stroke={ARM_B}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      )}
      {reading > 0 && (
        <text
          x={labelAt.x}
          y={labelAt.y + px(5)}
          fontSize={px(14)}
          fontWeight={700}
          fill="#9a3412"
          textAnchor="middle"
          pointerEvents="none"
        >
          {reading}°
        </text>
      )}
      {arm('armA', ARM_A)}
      {arm('armB', ARM_B)}
      {/* Centre point: line it up on the vertex. Dragging it moves the protractor. */}
      <g
        data-hud="true"
        aria-label="Move protractor by its centre"
        style={{ cursor: 'move', touchAction: 'none' }}
        onPointerDown={startMove('protractor')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <circle r={px(14)} fill="transparent" pointerEvents="all" />
        <circle r={px(3)} fill="#0f172a" pointerEvents="none" />
        <line
          x1={-px(9)}
          y1={0}
          x2={px(9)}
          y2={0}
          stroke="#0f172a"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        <line
          x1={0}
          y1={-px(9)}
          x2={0}
          y2={px(9)}
          stroke="#0f172a"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      </g>
      <Knob
        at={handleSpots(inst, px).resize!}
        r={11}
        px={px}
        fill="#0f766e"
        label="Resize protractor"
        cursor="nwse-resize"
        onPointerDown={startHandle('protractor', 'radius')}
        onPointerMove={onPointerMove}
        onPointerEnd={onPointerEnd}
      >
        <ResizeGlyph px={px} angle={inst.full ? 90 : 45} />
      </Knob>
      <Knob
        at={handleSpots(inst, px).rotate}
        r={13}
        px={px}
        fill="#2563eb"
        label="Turn protractor"
        cursor="grab"
        onPointerDown={startHandle('protractor', 'rotate')}
        onPointerMove={onPointerMove}
        onPointerEnd={onPointerEnd}
      >
        <RotateGlyph px={px} />
      </Knob>
    </InstrumentGroup>
  );
}

const CHIP_BUTTON =
  'h-7 min-w-7 px-2 rounded-[3px] border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 active:bg-slate-200 flex items-center justify-center gap-1 cursor-pointer';

/** The small floating bar above an instrument: readout, its options, and a close button. */
function InstrumentChip({
  inst,
  viewport,
  rotating,
  onClose,
  onChange,
  onDrawAngle,
}: {
  inst: Instrument;
  viewport: OverlayProps['viewport'];
  rotating: boolean;
  onClose: () => void;
  onChange: (next: Instrument) => void;
  onDrawAngle?: (inst: ProtractorInstrument) => void;
}) {
  const { stageScale, stagePos, dimensions } = viewport;
  // The bar's real size (it changes with its buttons), so it can sit clear of the instrument.
  const [size, setSize] = useState({ w: inst.kind === 'protractor' ? 260 : 200, h: 38 });
  const observerRef = useRef<ResizeObserver | null>(null);
  const barRef = useCallback((el: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!el) return;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w && h) setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      observerRef.current = new ResizeObserver(measure);
      observerRef.current.observe(el);
    }
  }, []);
  const toScreen = (p: Vec) => {
    const w = toWorld(inst, p);
    return { x: w.x * stageScale + stagePos.x, y: w.y * stageScale + stagePos.y };
  };
  const outline = instrumentOutline(inst).map(toScreen);
  const minX = Math.min(...outline.map((p) => p.x));
  const maxX = Math.max(...outline.map((p) => p.x));
  const minY = Math.min(...outline.map((p) => p.y));
  const maxY = Math.max(...outline.map((p) => p.y));
  // Off screen entirely: no bar (bring it back from the Measure menu).
  if (maxX < 0 || minX > dimensions.width || maxY < 0 || minY > dimensions.height) return null;

  // Sit the bar right beside the instrument, clear of its body and handles, however it is turned.
  const px = (n: number) => n / stageScale;
  const spots = handleSpots(inst, px);
  const knobPad = 24;
  const shape: Vec[] = [...outline];
  for (const spot of [spots.rotate, spots.resize]) {
    if (!spot) continue;
    const c = toScreen(spot);
    shape.push(
      { x: c.x - knobPad, y: c.y - knobPad },
      { x: c.x + knobPad, y: c.y - knobPad },
      { x: c.x + knobPad, y: c.y + knobPad },
      { x: c.x - knobPad, y: c.y + knobPad }
    );
  }
  if (inst.kind === 'protractor') {
    // The arm knobs ride just outside the rim, wherever the arms point.
    const ring = (inst.radius + px(32)) / inst.radius;
    for (const p of instrumentOutline(inst)) shape.push(toScreen({ x: p.x * ring, y: p.y * ring }));
  }
  const middle =
    inst.kind === 'protractor'
      ? toScreen(inst.full ? { x: 0, y: 0 } : { x: 0, y: -inst.radius / 2 })
      : toScreen(instrumentPivot(inst));
  const turn = (inst.rotation * Math.PI) / 180;
  const directions: Vec[] = [
    ...Array.from({ length: 16 }, (_, i) => ({
      x: Math.cos((i * Math.PI) / 8),
      y: Math.sin((i * Math.PI) / 8),
    })),
    // Straight off the instrument's sides.
    { x: Math.sin(turn), y: -Math.cos(turn) },
    { x: -Math.sin(turn), y: Math.cos(turn) },
  ];
  const centre = placeBeside(
    convexHull(shape),
    middle,
    { w: size.w / 2, h: size.h / 2 },
    10,
    directions,
    (d) => (d.y > 0.3 ? 24 : 0) // a little nudge toward above, all else equal
  );
  const left = Math.max(8, Math.min(dimensions.width - size.w - 8, centre.x - size.w / 2));
  const top = Math.max(8, Math.min(dimensions.height - size.h - 8, centre.y - size.h / 2));
  const name = INSTRUMENT_NAMES[inst.kind];
  return (
    <div
      ref={barRef}
      data-hud="true"
      role="toolbar"
      aria-label={`${name} options`}
      className="absolute pointer-events-auto flex items-center gap-1 rounded-[4px] border border-slate-300 bg-white/95 px-1.5 py-1 shadow-md"
      style={{ left, top }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {inst.kind === 'protractor' ? (
        <>
          <span className="px-1.5 text-sm font-bold text-orange-700 tabular-nums" aria-live="polite">
            ∠ {protractorReading(inst)}°
          </span>
          <button
            type="button"
            className={CHIP_BUTTON}
            title="Switch between a half (180°) and a full (360°) protractor"
            onClick={() => {
              const full = !inst.full;
              const clamp = (a: number) => (full ? a : Math.max(0, Math.min(180, a > 270 ? 0 : a)));
              onChange({ ...inst, full, armA: clamp(inst.armA), armB: clamp(inst.armB) });
            }}
          >
            {inst.full ? '360°' : '180°'}
          </button>
          {onDrawAngle && (
            <button
              type="button"
              className={CHIP_BUTTON}
              title="Draw this angle on the board: both arms and the arc between them, in your pen colour"
              onClick={() => onDrawAngle(inst)}
            >
              <PenLine size={14} /> Draw angle
            </button>
          )}
        </>
      ) : (
        <>
          <span
            className={cn('px-1.5 text-sm font-bold tabular-nums', rotating ? 'text-blue-700' : 'text-slate-700')}
            title="Angle from the horizontal, counterclockwise"
          >
            {displayAngle(inst.rotation)}°
          </span>
          {inst.kind === 'setSquare' && (
            <button
              type="button"
              className={CHIP_BUTTON}
              title="Switch between a 45° and a 30°/60° set square"
              onClick={() => onChange({ ...inst, variant: inst.variant === '45' ? '30-60' : '45' })}
            >
              {inst.variant === '45' ? '45°' : '30°/60°'}
            </button>
          )}
          <button
            type="button"
            className={CHIP_BUTTON}
            title="Change units: centimetres, inches (both match a worksheet loaded at the normal size), or board grid squares"
            onClick={() => {
              const unit = NEXT_UNIT[inst.unit];
              if (inst.kind === 'ruler') {
                const size = unitSize(unit);
                const pivot = toWorld(inst, instrumentPivot(inst));
                const resized = { ...inst, unit, length: Math.max(size, Math.round(inst.length / size) * size) };
                const moved = toWorld(resized, instrumentPivot(resized));
                onChange({ ...resized, x: resized.x + pivot.x - moved.x, y: resized.y + pivot.y - moved.y });
              } else {
                onChange({ ...inst, unit });
              }
            }}
          >
            {UNIT_LABELS[inst.unit]}
          </button>
        </>
      )}
      <button
        type="button"
        className={CHIP_BUTTON}
        aria-label={`Put away ${name.toLowerCase()}`}
        title={`Put away ${name.toLowerCase()}`}
        onClick={onClose}
      >
        <X size={14} />
      </button>
    </div>
  );
}

const MENU_ITEMS: Array<{ kind: InstrumentKind; icon: React.ReactNode; hint: string }> = [
  { kind: 'ruler', icon: <Ruler size={16} />, hint: 'Draw straight lines and measure in cm, inches or grid squares' },
  {
    kind: 'setSquare',
    icon: <TriangleRight size={16} />,
    hint: '45° or 30°/60° triangle for right angles and parallel lines',
  },
  { kind: 'protractor', icon: <DraftingCompass size={16} />, hint: 'Measure and draw angles with two movable arms' },
];

/** Toolbar button that opens the instruments menu. Ticked items are out on the board; picking one again puts it away. */
export function InstrumentsMenu({
  instruments,
}: {
  instruments: Pick<MeasuringInstruments, 'instruments' | 'toggle'>;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const anyOut = KIND_ORDER.some((k) => instruments.instruments[k]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Measuring tools"
        title="Ruler, set square and protractor"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'p-1.5 rounded-[2px] border transition-colors cursor-pointer',
          anyOut || open
            ? 'oh-btn-active text-brand-700'
            : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-white/70'
        )}
      >
        <Ruler size={17} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Measuring tools"
          className="absolute left-0 top-full mt-1.5 z-50 w-64 p-1.5 rounded-[3px] bg-slate-900 text-white border-2 border-[#243044] shadow-lg"
        >
          {MENU_ITEMS.map(({ kind, icon, hint }) => {
            const out = Boolean(instruments.instruments[kind]);
            return (
              <button
                key={kind}
                type="button"
                role="menuitemcheckbox"
                aria-checked={out}
                onClick={() => {
                  instruments.toggle(kind);
                  setOpen(false);
                }}
                className="w-full flex items-start gap-2 rounded-[2px] px-2 py-1.5 text-left hover:bg-slate-800 focus-visible:bg-slate-800 outline-none cursor-pointer"
              >
                <span className="mt-0.5 text-slate-200">{icon}</span>
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-white">{INSTRUMENT_NAMES[kind]}</span>
                  <span className="block text-[11px] leading-snug text-slate-400">{hint}</span>
                </span>
                {out && <Check size={15} className="mt-0.5 text-amber-400" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
