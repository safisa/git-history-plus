import { afterEach, describe, expect, it } from 'vitest';
import { computeGraph } from '../../../src/git/graph';
import type { GraphRow } from '../../../src/shared/types';
import {
  GraphCell,
  HOLLOW_RADIUS,
  LANE_COLORS,
  LANE_WIDTH,
  type GraphCellProps,
} from '../../../webview/components/GraphCell';
import { render } from './helpers';

const c = (hash: string, ...parents: string[]) => ({ hash, parents });
// Same fixture as test/unit/git/graph.test.ts: M merges A and B, both from C.
const MERGE = [c('M', 'A', 'B'), c('A', 'C'), c('B', 'C'), c('C')];

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

function draw(row: GraphRow, lanes = 3, over: Partial<GraphCellProps> = {}) {
  const r = render(<GraphCell row={row} lanes={lanes} {...over} />);
  cleanup = r.unmount;
  return r.container.querySelector('svg')!;
}

describe('GraphCell', () => {
  it('draws the merge row with two bottom paths and no top paths', () => {
    const svg = draw(computeGraph(MERGE).rows[0]!);
    expect(svg.querySelectorAll('path[data-half="bottom"]')).toHaveLength(2);
    expect(svg.querySelectorAll('path[data-half="top"]')).toHaveLength(0);
  });

  it('is 24 px high, 12 px per lane, with the node at lane*12+6, 12', () => {
    const svg = draw({ lane: 1, color: 0, segments: [] }, 3);
    expect(LANE_WIDTH).toBe(12);
    expect(svg.getAttribute('height')).toBe('24');
    expect(svg.getAttribute('width')).toBe('36');
    const node = svg.querySelector('circle')!;
    expect([node.getAttribute('cx'), node.getAttribute('cy')]).toEqual(['18', '12']);
  });

  describe('a line that changes lane: level at the node, one rounded corner at the other lane', () => {
    const path = (segment: GraphRow['segments'][number], lane: number) =>
      draw({ lane, color: 0, segments: [segment] }, 4)
        .querySelector('path')!
        .getAttribute('d');

    it('leaves the node sideways and turns down into a lane on its right', () => {
      expect(path({ from: 0, to: 3, half: 'bottom', color: 1 }, 0)).toBe('M6 12 H36 A6 6 0 0 1 42 18 V24');
    });

    it('leaves the node sideways and turns down into a lane on its left', () => {
      expect(path({ from: 3, to: 0, half: 'bottom', color: 1 }, 3)).toBe('M42 12 H12 A6 6 0 0 0 6 18 V24');
    });

    it('comes down a lane on the right and turns into the node', () => {
      expect(path({ from: 3, to: 0, half: 'top', color: 1 }, 0)).toBe('M42 0 V6 A6 6 0 0 1 36 12 H6');
    });

    it('comes down a lane on the left and turns into the node', () => {
      expect(path({ from: 0, to: 3, half: 'top', color: 1 }, 3)).toBe('M6 0 V6 A6 6 0 0 0 12 12 H42');
    });

    it('keeps a line that stays in its lane straight', () => {
      expect(path({ from: 1, to: 1, half: 'top', color: 1 }, 0)).toBe('M18 0 L18 12');
      expect(path({ from: 1, to: 1, half: 'bottom', color: 1 }, 0)).toBe('M18 12 L18 24');
    });
  });

  describe('node markers', () => {
    const LINE: GraphRow = {
      lane: 1,
      color: 0,
      segments: [
        { from: 1, to: 1, half: 'top', color: 0 },
        { from: 1, to: 1, half: 'bottom', color: 0 },
        { from: 3, to: 1, half: 'top', color: 1 },
        { from: 1, to: 0, half: 'bottom', color: 2 },
        { from: 2, to: 2, half: 'top', color: 3 },
      ],
    };
    const classes = (svg: Element) => [...svg.querySelectorAll('circle')].map((n) => n.getAttribute('class'));
    const paths = (svg: Element) => [...svg.querySelectorAll('path')].map((n) => n.getAttribute('d'));

    it('draws an ordinary commit as one solid dot', () => {
      expect(classes(draw(LINE, 4))).toEqual(['graph-node lane-color-0']);
    });

    it('draws the checked-out commit as a hollow ring', () => {
      expect(classes(draw(LINE, 4, { head: true }))).toEqual(['graph-node lane-color-0 is-head']);
    });

    it('draws a merge commit as a ring around a dot', () => {
      expect(classes(draw(LINE, 4, { merge: true }))).toEqual([
        'graph-node lane-color-0 is-merge',
        'graph-node-core lane-color-0',
      ]);
    });

    it('draws a checked-out merge commit as the checked-out ring', () => {
      expect(classes(draw(LINE, 4, { head: true, merge: true }))).toEqual([
        'graph-node lane-color-0 is-head',
      ]);
    });

    it('stops every line of a hollow node at its rim, and leaves passing lanes whole', () => {
      const r = HOLLOW_RADIUS;
      const hollow = [
        `M18 0 L18 ${12 - r}`,
        `M18 ${12 + r} L18 24`,
        `M42 0 V6 A6 6 0 0 1 36 12 H${18 + r}`,
        `M${18 - r} 12 H12 A6 6 0 0 0 6 18 V24`,
        'M30 0 L30 12',
      ];
      expect(paths(draw(LINE, 4, { head: true }))).toEqual(hollow);
      expect(paths(draw(LINE, 4, { merge: true }))).toEqual(hollow);
    });

    it('runs the lines of a solid dot to its centre', () => {
      expect(paths(draw(LINE, 4))).toEqual([
        'M18 0 L18 12',
        'M18 12 L18 24',
        'M42 0 V6 A6 6 0 0 1 36 12 H18',
        'M18 12 H12 A6 6 0 0 0 6 18 V24',
        'M30 0 L30 12',
      ]);
    });
  });

  it('picks colours by color % palette length, using classes rather than inline colours', () => {
    const svg = draw({
      lane: 0,
      color: LANE_COLORS + 2,
      segments: [{ from: 0, to: 0, half: 'bottom', color: 1 }],
    });
    expect(svg.querySelector('circle')!.getAttribute('class')).toContain('lane-color-2');
    expect(svg.querySelector('path')!.getAttribute('class')).toContain('lane-color-1');
    expect(svg.outerHTML).not.toMatch(/style=|fill="#|stroke="#/);
  });
});
