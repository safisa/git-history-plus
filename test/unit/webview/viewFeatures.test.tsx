import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Push, ViewLayout } from '../../../src/shared/protocol';
import {
  WORKTREE,
  type Commit,
  type Containing,
  type FileChange,
  type GraphCarry,
  type LogQuery,
} from '../../../src/shared/types';
import { createStore, type RequestBody } from '../../../webview/store';
import { fileEntries, type FileEntry } from '../../../webview/fileTree';
import {
  button,
  click,
  flush,
  hashOf,
  key,
  linearRow,
  makeCommit,
  mountApp,
  SETTINGS,
  wait,
} from './helpers';

const CARRY: GraphCarry = { lanes: [], colors: [], nextColor: 0 };
const q: LogQuery = { branch: { kind: 'current' }, skip: 0, pageSize: 2 };

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

const saved = (sent: { type: string }[]) =>
  sent.filter((r) => r.type === 'saveLayout').map((r) => (r as unknown as { layout: ViewLayout }).layout);
const resizer = (root: Element, name: string) =>
  root.querySelector(`[aria-label="Resize ${name} column"]`) as HTMLElement;

describe('resizable columns', () => {
  it('Author, Date and Hash have resize handles; the keyboard resizes and the width is saved', async () => {
    const h = await mountApp({ width: 900 });
    cleanup = h.cleanup;
    const author = resizer(h.container, 'Author');
    expect(resizer(h.container, 'Date')).not.toBeNull();
    expect(resizer(h.container, 'Hash')).not.toBeNull();
    expect(author.getAttribute('aria-valuenow')).toBe('120');
    key(author, 'ArrowLeft'); // dragging or arrowing left widens the column
    expect(author.getAttribute('aria-valuenow')).toBe('128');
    expect(h.grid().style.getPropertyValue('--col-author')).toBe('128px');
    key(author, 'Home');
    expect(author.getAttribute('aria-valuenow')).toBe('40');
    await wait(450);
    expect(saved(h.sent)).toEqual([{ columns: { author: 40 } }]);
  });

  it('starts from the remembered widths', async () => {
    const h = await mountApp({ width: 900, layout: { columns: { date: 200, hash: 90 } } });
    cleanup = h.cleanup;
    expect(resizer(h.container, 'Date').getAttribute('aria-valuenow')).toBe('200');
    expect(h.grid().style.getPropertyValue('--col-hash')).toBe('90px');
    expect(h.grid().style.getPropertyValue('--col-author')).toBe('120px');
  });

  it('a drag is saved as soon as it ends, clamped to 40–400 px', async () => {
    const h = await mountApp({ width: 900 });
    cleanup = h.cleanup;
    const hash = resizer(h.container, 'Hash');
    const pointer = (type: string, clientX: number) =>
      hash.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, button: 0 }));
    act(() => {
      pointer('pointerdown', 800);
      pointer('pointermove', 100);
    });
    act(() => pointer('pointerup', 100));
    await flush();
    expect(hash.getAttribute('aria-valuenow')).toBe('400');
    expect(saved(h.sent)).toEqual([{ columns: { hash: 400 } }]);
  });

  it('the narrow layout keeps only the Graph handle', async () => {
    const h = await mountApp({ width: 500 });
    cleanup = h.cleanup;
    const handles = [...h.container.querySelectorAll('.column-resizer')];
    expect(handles.map((r) => r.getAttribute('aria-label'))).toEqual(['Resize Graph column']);
  });

  describe('the Graph column', () => {
    const graphMax = (h: { grid(): HTMLElement }) => h.grid().style.getPropertyValue('--graph-max');

    it('is as wide as its graph (up to the stylesheet limit) until its edge is moved', async () => {
      const h = await mountApp({ width: 900 });
      cleanup = h.cleanup;
      expect(resizer(h.container, 'Graph')).not.toBeNull();
      expect(graphMax(h)).toBe('');
    });

    it('arrowing right raises the limit on its width, which is saved', async () => {
      const h = await mountApp({ width: 900 });
      cleanup = h.cleanup;
      const graph = resizer(h.container, 'Graph');
      key(graph, 'ArrowRight'); // from the 44 px a one-lane graph takes
      expect(graph.getAttribute('aria-valuenow')).toBe('52');
      expect(graphMax(h)).toMatch(/^min\(52px, /);
      key(graph, 'ArrowLeft');
      key(graph, 'ArrowLeft');
      expect(graph.getAttribute('aria-valuenow')).toBe('44'); // never narrower than one lane and its room
      await wait(450);
      expect(saved(h.sent)).toEqual([{ graphWidth: 44 }]);
    });

    it('dragging its edge to the right widens it; the drag is saved as soon as it ends', async () => {
      const h = await mountApp({ width: 900 });
      cleanup = h.cleanup;
      const graph = resizer(h.container, 'Graph');
      const pointer = (type: string, clientX: number) =>
        graph.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, button: 0 }));
      act(() => {
        pointer('pointerdown', 44);
        pointer('pointermove', 300);
      });
      act(() => pointer('pointerup', 300));
      await flush();
      expect(graphMax(h)).toMatch(/^min\(300px, /);
      expect(saved(h.sent)).toEqual([{ graphWidth: 300 }]);
    });

    it('starts from the remembered limit and always leaves the message its room', async () => {
      const h = await mountApp({ width: 900, layout: { graphWidth: 500 } });
      cleanup = h.cleanup;
      // 120 px for the message beside the Author (120), Date (120) and Hash (64) columns.
      expect(graphMax(h)).toBe('min(500px, 100% - 424px)');
      expect(resizer(h.container, 'Graph').getAttribute('aria-valuenow')).toBe('500');
    });
  });
});

describe('changed files as a tree', () => {
  const file = (path: string): FileChange => ({ status: 'M', path });
  const label = (e: FileEntry) =>
    `${'  '.repeat(e.depth)}${e.kind === 'dir' ? `${e.name}/${e.open ? '' : ' (closed)'}` : e.file.path}`;

  it('nests files under folders, merges single-child folders and lists folders first', () => {
    const files = ['src/git/a.ts', 'src/git/b.ts', 'src/z.ts', 'README.md', 'docs/x/y/guide.md'].map(file);
    expect(fileEntries(files, true, new Set()).map(label)).toEqual([
      'docs/x/y/',
      '  docs/x/y/guide.md',
      'src/',
      '  git/',
      '    src/git/a.ts',
      '    src/git/b.ts',
      '  src/z.ts',
      'README.md',
    ]);
    expect(fileEntries(files, true, new Set(['src'])).map(label)).toEqual([
      'docs/x/y/',
      '  docs/x/y/guide.md',
      'src/ (closed)',
      'README.md',
    ]);
    expect(fileEntries(files, false, new Set()).map(label)).toEqual(files.map((f) => f.path));
  });

  it('the toggle switches the details files to a tree, is remembered, and folders fold', async () => {
    const files = [file('src/git/a.ts'), file('README.md')];
    const h = await mountApp({ width: 900, files: () => files });
    cleanup = h.cleanup;
    click(h.row(0));
    await flush();
    const toggle = button(h.container, 'View as tree')!;
    expect(toggle.querySelector('.codicon')!.classList.contains('codicon-list-tree')).toBe(true);
    click(toggle);
    await flush();
    // Now it offers the way back: the list icon, named for what it does.
    expect(toggle.getAttribute('aria-label')).toBe('View as list');
    expect(toggle.querySelector('.codicon')!.classList.contains('codicon-list-flat')).toBe(true);
    expect(saved(h.sent)).toEqual([{ fileTree: true }]);
    const rows = () => [...h.container.querySelectorAll('.details-side .file-row')].map((r) => r.textContent);
    expect(rows()).toEqual(['Folder: src/git', 'MModified: a.ts', 'MModified: README.md']);
    const folder = h.container.querySelector('.details-side .dir-row .file-open') as HTMLButtonElement;
    expect(folder.getAttribute('aria-expanded')).toBe('true');
    folder.focus();
    key(folder, 'ArrowLeft');
    expect(rows()).toEqual(['Folder: src/git', 'MModified: README.md']);
    key(folder, 'ArrowRight');
    expect(rows()).toHaveLength(3);
    click(folder);
    expect(rows()).toHaveLength(2);
  });

  it('starts as a tree when that was remembered', async () => {
    const h = await mountApp({ width: 900, layout: { fileTree: true }, files: () => [file('a/b.ts')] });
    cleanup = h.cleanup;
    click(h.row(0));
    await flush();
    expect(button(h.container, 'View as list')).toBeDefined();
    expect(h.container.querySelector('.details-side .dir-row')).not.toBeNull();
  });
});

describe('branches containing a commit', () => {
  const containing = (): Containing => ({
    branches: ['dev', 'main'],
    remotes: ['origin/a', 'origin/b', 'origin/c', 'origin/d', 'origin/e', 'origin/f', 'origin/g'],
    tags: ['v1.0'],
    branchCount: 2,
    remoteCount: 60, // more than the extension lists
    tagCount: 1,
  });

  const side = (h: { container: Element }) => h.container.querySelector('.details-side') as HTMLElement;
  /** Each group as "Title count: name, name…". */
  const groups = (h: { container: Element }) =>
    [...side(h).querySelectorAll('.containing-group')].map(
      (g) =>
        `${g.querySelector('.containing-group-title')!.textContent}: ${[
          ...g.querySelectorAll('.containing-name'),
        ]
          .map((n) => n.textContent)
          .join(', ')}`,
    );
  const show = (h: { container: Element }) => button(side(h), 'Show branches and tags');
  const toggle = (h: { container: Element }) =>
    side(h).querySelector('.containing-toggle') as HTMLButtonElement;

  it('looks them up only when asked, then lists them by group, a long group folded', async () => {
    const h = await mountApp({ width: 900, containing });
    cleanup = h.cleanup;
    click(h.row(1));
    await flush();
    await wait(350);
    expect(h.sent.some((r) => r.type === 'containing')).toBe(false); // selecting alone looks nothing up
    expect(groups(h)).toEqual([]);
    click(show(h));
    await flush();
    expect(h.sent.filter((r) => r.type === 'containing')).toEqual([
      { type: 'containing', hash: h.commits[1]!.hash },
    ]);
    expect(toggle(h).textContent).toBe('2 local · 60 remote · 1 tag');
    expect(toggle(h).getAttribute('aria-expanded')).toBe('true');
    expect(groups(h)).toEqual([
      'Local2: dev, main',
      'Remote60: origin/a, origin/b, origin/c, origin/d, origin/e',
      'Tags1: v1.0',
    ]);
    click(button(side(h), 'Show all 60'));
    expect(groups(h)[1]).toBe(
      'Remote60: origin/a, origin/b, origin/c, origin/d, origin/e, origin/f, origin/g',
    );
    expect(side(h).textContent).toContain('and 53 more not listed');
  });

  it('the summary folds and unfolds the list, and stays folded for the next commit', async () => {
    const h = await mountApp({ width: 900, containing });
    cleanup = h.cleanup;
    click(h.row(1));
    await flush();
    click(show(h));
    await flush();
    click(toggle(h));
    expect(toggle(h).getAttribute('aria-expanded')).toBe('false');
    expect(groups(h)).toEqual([]);
    expect(toggle(h).textContent).toBe('2 local · 60 remote · 1 tag'); // the counts stay in sight
    click(h.row(2));
    await flush();
    expect(show(h)).toBeDefined(); // a commit not looked up yet still waits to be asked
    click(h.row(1));
    await flush();
    expect(groups(h)).toEqual([]); // still folded
    click(toggle(h));
    expect(groups(h)).toHaveLength(3);
    expect(h.sent.filter((r) => r.type === 'containing')).toHaveLength(1); // the answer was kept
  });

  it('says so when no branch or tag includes the commit', async () => {
    const none = (): Containing => ({
      branches: [],
      remotes: [],
      tags: [],
      branchCount: 0,
      remoteCount: 0,
      tagCount: 0,
    });
    const h = await mountApp({ width: 900, containing: none });
    cleanup = h.cleanup;
    click(h.row(1));
    await flush();
    click(show(h));
    await flush();
    expect(side(h).querySelector('.details-containing')!.textContent).toBe(
      'RefsNo branch or tag includes this commit',
    );
  });

  it('a failed lookup says so instead of loading forever', async () => {
    const h = await mountApp({
      width: 900,
      containing: () => {
        throw new Error('git failed');
      },
    });
    cleanup = h.cleanup;
    click(h.row(1));
    await flush();
    click(show(h));
    await flush();
    expect(side(h).querySelector('.details-containing')!.textContent).toBe('RefsCould not list the branches');
  });

  it('resting the pointer on a row shows no card and looks nothing up', async () => {
    const h = await mountApp({ width: 900, containing });
    cleanup = h.cleanup;
    act(() => {
      h.row(2).dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 50, clientY: 50 }));
    });
    await wait(750);
    expect(document.querySelector('.hover-card')).toBeNull();
    expect(h.sent.some((r) => r.type === 'containing')).toBe(false);
  });
});

describe('the uncommitted changes row', () => {
  const worktree = (): Commit => ({
    ...makeCommit(0),
    hash: WORKTREE,
    parents: [hashOf(1)],
    author: { name: '', email: '' },
    committer: { name: '', email: '' },
    subject: 'Uncommitted changes (2 files)',
  });
  const commits = () => [worktree(), makeCommit(1), makeCommit(2)];

  it('sits on top with a dashed hollow node and no author, date or hash', async () => {
    const h = await mountApp({ width: 900, commits: commits() });
    cleanup = h.cleanup;
    const row = h.row(0);
    expect(row.classList.contains('is-worktree')).toBe(true);
    expect(row.querySelector('.graph-node')!.classList.contains('is-worktree')).toBe(true);
    expect(row.querySelector('.cell-hash')!.textContent).toBe('');
    expect(row.querySelector('.cell-date')!.textContent).toBe('');
    expect(row.textContent).toContain('Uncommitted changes (2 files)');
  });

  it('its details show the files only; a file opens its working-tree diff; no commit actions', async () => {
    const files = (hash: string): FileChange[] =>
      hash === WORKTREE ? [{ status: 'M', path: 'a.txt' }] : [{ status: 'A', path: 'z.txt' }];
    const h = await mountApp({ width: 900, commits: commits(), files });
    cleanup = h.cleanup;
    click(h.row(0));
    await flush();
    const side = h.container.querySelector('.details-side')!;
    expect(side.textContent).toContain('Staged, unstaged and untracked changes, compared with HEAD.');
    expect(side.querySelector('[aria-label="Actions"]')).toBeNull();
    expect(button(side, 'More actions')).toBeUndefined();
    expect(h.sent.some((r) => r.type === 'containing')).toBe(false);
    click(side.querySelector('.file-open'));
    await flush();
    expect(h.sent.at(-1)).toEqual({ type: 'openDiff', hash: WORKTREE, file: { status: 'M', path: 'a.txt' } });
  });

  it('has no row menu and no copy', async () => {
    const h = await mountApp({ width: 900, commits: commits() });
    cleanup = h.cleanup;
    act(() => {
      h.row(0).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    h.grid().focus();
    key(h.grid(), 'Home');
    key(h.grid(), 'c');
    await flush();
    expect(h.sent.some((r) => r.type === 'copy')).toBe(false);
  });

  it('the next page skips only real commits', async () => {
    const sent: RequestBody[] = [];
    let push: ((p: Push) => void) | undefined;
    const store = createStore({
      request: async <T,>(req: RequestBody): Promise<T> => {
        sent.push(req);
        const list = req.type === 'log' && req.query.skip === 0 ? commits() : [makeCommit(3)];
        return { commits: list, graph: list.map(linearRow), carry: CARRY, hasMore: true } as T;
      },
      onPush: (l) => {
        push = l;
        return () => undefined;
      },
    });
    push!({ type: 'init', mode: 'repo', query: q, settings: SETTINGS, repoName: 'r' });
    await flush();
    await store.actions.loadMore();
    expect(sent.filter((r) => r.type === 'log').map((r) => (r as { query: LogQuery }).query.skip)).toEqual([
      0, 2,
    ]);
  });
});

describe('review fixes', () => {
  it('the column handles are one Tab stop; Up and Down move between them', async () => {
    const h = await mountApp({ width: 900 });
    cleanup = h.cleanup;
    const handles = [...h.container.querySelectorAll<HTMLElement>('.column-resizer')];
    expect(handles.map((r) => r.getAttribute('aria-label')?.split(' ')[1])).toEqual([
      'Graph',
      'Author',
      'Date',
      'Hash',
    ]);
    expect(handles.map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1]);
    handles[1]!.focus();
    key(handles[1]!, 'ArrowDown');
    expect(document.activeElement).toBe(handles[2]);
    expect(handles.map((r) => r.tabIndex)).toEqual([-1, -1, 0, -1]);
    key(handles[2]!, 'ArrowUp');
    key(handles[1]!, 'ArrowUp');
    expect(document.activeElement).toBe(handles[0]);
    expect(handles.map((r) => r.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it('the uncommitted details are asked for afresh when selected again or the view regains focus', async () => {
    const worktree = {
      ...makeCommit(0),
      hash: WORKTREE,
      parents: [hashOf(1)],
      subject: 'Uncommitted changes',
    };
    const h = await mountApp({
      width: 900,
      commits: [worktree, makeCommit(1)],
      path: 'docs',
      mode: 'folder',
    });
    cleanup = h.cleanup;
    const asked = () => h.sent.filter((r) => r.type === 'details' && r.hash === WORKTREE);
    click(h.row(0));
    await flush();
    expect(asked()).toEqual([{ type: 'details', hash: WORKTREE, path: 'docs' }]);
    click(h.row(1));
    await flush();
    click(h.row(0));
    await flush();
    expect(asked()).toHaveLength(2);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush();
    expect(asked()).toHaveLength(3);
  });
});
