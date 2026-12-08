import { LANE_COLORS, type GraphRow, type GraphSegment } from '../../src/shared/types';

export const LANE_WIDTH = 12;
export const ROW_HEIGHT = 24;
export { LANE_COLORS };

const MID = ROW_HEIGHT / 2;
const x = (lane: number) => lane * LANE_WIDTH + LANE_WIDTH / 2;
export const laneColorClass = (color: number) =>
  `lane-color-${((color % LANE_COLORS) + LANE_COLORS) % LANE_COLORS}`;

/** Radius of the corner where a line turns between a lane and a node's row. */
const CORNER = LANE_WIDTH / 2;
const NODE_RADIUS = 4;
/** Radius of a hollow node's ring (uncommitted, checked out, merge); its lines stop there. */
export const HOLLOW_RADIUS = 4;

/**
 * A `top` segment runs (from, 0) → (to, 12); a `bottom` one (from, 12) → (to, 24). One that changes
 * lane is level with the node and has a single rounded corner at the other lane, so a long one
 * crosses the lanes in between at a right angle instead of slanting through them. `gap` is how far
 * from the node's centre its own lines stop (a hollow node shows nothing inside its ring).
 */
function edgePath(s: GraphSegment, gap: number): string {
  const x0 = x(s.from);
  const x1 = x(s.to);
  if (s.half === 'top') {
    if (x0 === x1) return `M${x0} 0 L${x1} ${MID - gap}`;
    const dir = x1 > x0 ? 1 : -1;
    return `M${x0} 0 V${MID - CORNER} A${CORNER} ${CORNER} 0 0 ${dir > 0 ? 0 : 1} ${x0 + dir * CORNER} ${MID} H${x1 - dir * gap}`;
  }
  if (x0 === x1) return `M${x0} ${MID + gap} L${x1} ${ROW_HEIGHT}`;
  const dir = x1 > x0 ? 1 : -1;
  return `M${x0 + dir * gap} ${MID} H${x1 - dir * CORNER} A${CORNER} ${CORNER} 0 0 ${dir > 0 ? 1 : 0} ${x1} ${MID + CORNER} V${ROW_HEIGHT}`;
}

export interface GraphCellProps {
  row: GraphRow;
  /** The column width in lanes, shared by every row. */
  lanes: number;
  /** The uncommitted changes row: a hollow dashed node and a dashed line down. */
  worktree?: boolean;
  /** The row under it: the line coming down this lane from the uncommitted row is dashed. */
  dashedFrom?: number;
  /** The checked-out commit: a hollow ring. */
  head?: boolean;
  /** A merge commit: a ring around a dot (the checked-out ring wins when it is both). */
  merge?: boolean;
}

const isDashed = (p: GraphCellProps, s: GraphSegment) =>
  p.worktree ? s.half === 'bottom' && s.from === p.row.lane : s.half === 'top' && s.from === p.dashedFrom;

/** Whether the segment starts or ends at the row's node (the rest only pass by in their lane). */
const touchesNode = (row: GraphRow, s: GraphSegment) => (s.half === 'top' ? s.to : s.from) === row.lane;

/** One row of the commit graph. */
export function GraphCell(p: GraphCellProps) {
  const { row, lanes } = p;
  const marker = p.worktree ? 'is-worktree' : p.head ? 'is-head' : p.merge ? 'is-merge' : undefined;
  const gap = marker ? HOLLOW_RADIUS : 0;
  const color = laneColorClass(row.color);
  return (
    <svg
      className="graph"
      width={Math.max(lanes, 1) * LANE_WIDTH}
      height={ROW_HEIGHT}
      aria-hidden="true"
      focusable="false"
    >
      {row.segments.map((s, i) => (
        <path
          key={i}
          data-half={s.half}
          className={`graph-edge ${laneColorClass(s.color)}${isDashed(p, s) ? ' is-dashed' : ''}`}
          d={edgePath(s, touchesNode(row, s) ? gap : 0)}
        />
      ))}
      <circle
        className={`graph-node ${color}${marker ? ` ${marker}` : ''}`}
        cx={x(row.lane)}
        cy={MID}
        r={marker ? HOLLOW_RADIUS : NODE_RADIUS}
      />
      {marker === 'is-merge' && (
        <circle className={`graph-node-core ${color}`} cx={x(row.lane)} cy={MID} r={1.5} />
      )}
    </svg>
  );
}

/** Lanes needed to draw every row: the widest lane or segment end, plus one. */
export function laneCount(rows: GraphRow[]): number {
  let max = 0;
  for (const r of rows) {
    max = Math.max(max, r.lane);
    for (const s of r.segments) max = Math.max(max, s.from, s.to);
  }
  return max + 1;
}
