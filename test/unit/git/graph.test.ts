import { describe, expect, it } from 'vitest';
import { computeGraph, computeTimeline } from '../../../src/git/graph';
import { LANE_COLORS } from '../../../src/shared/types';

const c = (hash: string, ...parents: string[]) => ({ hash, parents });
const seg = (r: { segments: { from: number; to: number; half: string }[] }, half: string) =>
  r.segments
    .filter((s) => s.half === half)
    .map((s) => `${s.from}>${s.to}`)
    .sort();
const MERGE = [c('M', 'A', 'B'), c('A', 'C'), c('B', 'C'), c('C')];

describe('computeGraph', () => {
  it('keeps linear history on lane 0', () => {
    const { rows } = computeGraph([c('a', 'b'), c('b', 'c'), c('c')]);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(seg(rows[0]!, 'top')).toEqual([]);
    expect(seg(rows[1]!, 'top')).toEqual(['0>0']);
  });

  it('draws branch and merge', () => {
    const { rows } = computeGraph(MERGE);
    expect(rows[0]!.lane).toBe(0);
    expect(seg(rows[0]!, 'bottom')).toEqual(['0>0', '0>1']);
    expect(rows[2]!.lane).toBe(1);
    expect(seg(rows[2]!, 'top')).toContain('1>1');
    expect(seg(rows[3]!, 'top')).toEqual(['0>0', '1>0']);
  });

  it('opens three lanes for an octopus merge', () => {
    const { rows, carry } = computeGraph([c('O', 'a', 'b', 'c')]);
    expect(seg(rows[0]!, 'bottom')).toEqual(['0>0', '0>1', '0>2']);
    expect(carry.lanes).toEqual(['a', 'b', 'c']);
  });

  it('pages seamlessly through carry', () => {
    const whole = computeGraph(MERGE);
    const p1 = computeGraph(MERGE.slice(0, 2));
    const p2 = computeGraph(MERGE.slice(2), p1.carry);
    expect([...p1.rows, ...p2.rows]).toEqual(whole.rows);
    expect(p2.carry).toEqual(whole.carry);
  });

  it('keeps colour stable down a line and new colour for new lanes', () => {
    const { rows } = computeGraph([c('a', 'b'), c('b', 'c'), c('c')]);
    expect(new Set(rows.map((r) => r.color)).size).toBe(1);
    const m = computeGraph(MERGE).rows;
    expect(m[0]!.color).not.toBe(m[2]!.color);
  });

  describe('lane colours', () => {
    /** `n` branch tips, each waiting for its own parent: lanes 0..n-1, opened in order. */
    const tips = (n: number) => Array.from({ length: n }, (_, i) => c(`t${i}`, `p${i}`));
    const hue = (color: number) => color % LANE_COLORS;

    it('gives a new lane a colour no live lane is using while one is free', () => {
      // Six live lanes use all six colours; the root p1 then ends lane 1 and frees its colour.
      const { rows } = computeGraph([...tips(LANE_COLORS), c('p1'), c('new', 'x')]);
      const live = [0, 2, 3, 4, 5].map((i) => hue(rows[i]!.color));
      expect(new Set(live).size).toBe(5);
      expect(live).not.toContain(hue(rows.at(-1)!.color));
    });

    it('avoids the colours of the lanes next to it when every colour is live', () => {
      // Eight lanes: every colour is live, twice over for two of them. p1 frees lane 1 only.
      const { rows } = computeGraph([...tips(LANE_COLORS + 2), c('p1'), c('new', 'x')]);
      const added = rows.at(-1)!;
      expect(added.lane).toBe(1);
      expect([hue(rows[0]!.color), hue(rows[2]!.color)]).not.toContain(hue(added.color));
    });

    it('looks past empty lanes for the lines next to it', () => {
      // Nine lanes; p1 and p2 free lanes 1 and 2, so lane 1's neighbours are lanes 0 and 3.
      const { rows } = computeGraph([...tips(LANE_COLORS + 3), c('p1'), c('p2'), c('new', 'x')]);
      const added = rows.at(-1)!;
      expect(added.lane).toBe(1);
      expect([hue(rows[0]!.color), hue(rows[3]!.color)]).not.toContain(hue(added.color));
    });

    it('does not open a lane in the colour of a line that ends on the same row', () => {
      // t0 and t1 both end at M; five one-commit roots in between move the palette on by five.
      const roots = Array.from({ length: 5 }, (_, i) => c(`r${i}`));
      const { rows } = computeGraph([c('t0', 'M'), c('t1', 'M'), ...roots, c('M', 'P', 'Q')]);
      const m = rows.at(-1)!;
      const opened = m.segments.find((s) => s.half === 'bottom' && s.from !== s.to)!;
      expect(opened.to).toBe(1);
      expect([hue(rows[0]!.color), hue(rows[1]!.color)]).not.toContain(hue(opened.color));
    });
  });
});

describe('computeTimeline (filtered lists: file, line, search, author)', () => {
  // Filtered lists report real parents that are mostly not in the list; a lane graph would open a
  // new lane per row that never closes. A timeline is one lane with a dot per row.
  const ROWS = [c('C', 'x'), c('B', 'y'), c('A', 'z')];

  it('puts every commit on lane 0 joined by one line, with open ends only where the list goes on', () => {
    const { rows } = computeTimeline(ROWS, undefined, false);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(rows.map((r) => [seg(r, 'top'), seg(r, 'bottom')])).toEqual([
      [[], ['0>0']],
      [['0>0'], ['0>0']],
      [['0>0'], []],
    ]);
  });

  it('continues seamlessly across pages', () => {
    const p1 = computeTimeline(ROWS.slice(0, 2), undefined, true);
    expect(seg(p1.rows[1]!, 'bottom')).toEqual(['0>0']);
    const p2 = computeTimeline(ROWS.slice(2), p1.carry, false);
    expect(seg(p2.rows[0]!, 'top')).toEqual(['0>0']);
    expect(seg(p2.rows[0]!, 'bottom')).toEqual([]);
  });

  it('draws a lone dot for a single commit', () => {
    expect(computeTimeline([c('A', 'z')], undefined, false).rows[0]!.segments).toEqual([]);
  });
});
