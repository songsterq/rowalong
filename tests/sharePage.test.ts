import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderSharePage } from '../src/site/sharePage';
import { buildShareUrl, encodeWorkout, SHARE_BASE_URL } from '../src/core/share';
import { generate } from '../src/core/generator';
import { Segment } from '../src/core/types';

const SEGMENTS: Segment[] = [
  { id: 'a', intensity: 'easy', durationSec: 120 },
  { id: 'b', intensity: 'hard', durationSec: 45, label: 'Sprint' },
  { id: 'c', intensity: 'allout', durationSec: 15 },
  { id: 'd', intensity: 'easy', durationSec: 60 },
];

function hashFor(name: string, segments: Segment[]): string {
  return '#' + encodeWorkout({ name, segments });
}

function b64url(text: string): string {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const root = () => document.querySelector('[data-share-root]') as HTMLElement;

beforeEach(() => {
  document.title = 'RowAlong';
  document.body.innerHTML = '<main><div data-share-root></div></main>';
});

describe('renderSharePage: valid link', () => {
  it('shows the name, one row per block and the total time', () => {
    const res = renderSharePage(document, hashFor('Tuesday pyramid', SEGMENTS));
    expect(res.ok).toBe(true);
    expect(root().querySelector('.share-name')!.textContent).toBe('Tuesday pyramid');
    expect(root().querySelectorAll('.share-block')).toHaveLength(4);
    expect(root().querySelector('.share-total')!.textContent).toBe('4:00');
    expect(root().querySelector('.share-count')!.textContent).toBe('4 blocks');
    expect(document.title).toBe('Tuesday pyramid · RowAlong');
  });

  it('lists each block with its intensity, label, stroke rate and duration', () => {
    renderSharePage(document, hashFor('W', SEGMENTS));
    const rows = [...root().querySelectorAll('.share-block')];
    expect(rows[0].textContent).toContain('Easy');
    expect(rows[0].textContent).toContain('24 spm');
    expect(rows[0].textContent).toContain('2:00');
    expect(rows[1].textContent).toContain('Sprint');
    expect(rows[1].textContent).toContain('0:45');
    expect(rows[2].textContent).toContain('30–32 spm');
    expect((rows[2] as HTMLElement).style.getPropertyValue('--c')).toBe('#ff4d4f');
  });

  it('paints the timeline bar with the intensity gradient', () => {
    renderSharePage(document, hashFor('W', SEGMENTS));
    const bar = root().querySelector('.share-timeline') as HTMLElement;
    expect(bar.style.backgroundImage).toContain('linear-gradient');
  });

  it('renders a generated 20-min workout from a full app link', () => {
    const segments = generate(20, undefined, 7);
    const url = buildShareUrl({ name: '20 min · random', segments });
    renderSharePage(document, new URL(url).hash);
    expect(root().querySelectorAll('.share-block')).toHaveLength(segments.length);
    expect(root().querySelector('.share-total')!.textContent).toBe('20:00');
  });

  it('accepts a bare fragment without the leading #', () => {
    const res = renderSharePage(document, encodeWorkout({ name: 'Bare', segments: SEGMENTS }));
    expect(res.ok).toBe(true);
  });

  it('treats the name as text, not HTML', () => {
    renderSharePage(document, hashFor('<img src=x onerror=alert(1)>', SEGMENTS));
    expect(root().querySelector('img')).toBeNull();
    expect(root().querySelector('.share-name')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('re-rendering replaces the previous content', () => {
    renderSharePage(document, hashFor('One', SEGMENTS));
    renderSharePage(document, hashFor('Two', SEGMENTS.slice(0, 2)));
    expect(root().querySelectorAll('.share-name')).toHaveLength(1);
    expect(root().querySelectorAll('.share-block')).toHaveLength(2);
  });
});

describe('renderSharePage: Copy link', () => {
  it('copies the canonical share URL and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const hash = hashFor('W', SEGMENTS);
    renderSharePage(document, hash, { clipboard: { writeText } });
    const btn = root().querySelector('.share-copy') as HTMLButtonElement;
    btn.click();
    await vi.waitFor(() => expect(btn.textContent).toBe('Copied'));
    expect(writeText).toHaveBeenCalledWith(SHARE_BASE_URL + hash);
  });

  it('shows a failure message when the clipboard refuses', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    renderSharePage(document, hashFor('W', SEGMENTS), { clipboard: { writeText } });
    const btn = root().querySelector('.share-copy') as HTMLButtonElement;
    btn.click();
    await vi.waitFor(() => expect(btn.textContent).toBe('Copy failed'));
  });
});

describe('renderSharePage: broken link', () => {
  const cases: [string, string][] = [
    ['missing fragment', ''],
    ['just a #', '#'],
    ['not base64url', '#!!!not-a-workout'],
    ['not JSON', '#' + b64url('hello there')],
    ['wrong version', '#' + b64url(JSON.stringify({ v: 2, n: 'W', s: [['easy', 60]] }))],
    ['out of range', '#' + b64url(JSON.stringify({ v: 1, n: 'W', s: [['easy', 99999]] }))],
  ];

  for (const [what, hash] of cases) {
    it(`${what}: shows a friendly error and does not throw`, () => {
      let res: ReturnType<typeof renderSharePage> | undefined;
      expect(() => (res = renderSharePage(document, hash))).not.toThrow();
      expect(res!.ok).toBe(false);
      const err = root().querySelector('.share-error') as HTMLElement;
      expect(err).not.toBeNull();
      expect(err.textContent).toMatch(/link/i);
      expect(root().querySelector('.share-block')).toBeNull();
      expect(root().querySelector('.share-copy')).toBeNull();
    });
  }

  it('says which problem it was (wrong version)', () => {
    renderSharePage(document, cases[4][1]);
    expect(root().querySelector('.share-error')!.textContent).toContain('different version');
  });

  it('a missing fragment gets its own explanation', () => {
    renderSharePage(document, '');
    expect(root().querySelector('.share-error')!.textContent).toContain('no workout');
  });

  it('does not throw if the page has no root element', () => {
    document.body.innerHTML = '';
    expect(() => renderSharePage(document, hashFor('W', SEGMENTS))).not.toThrow();
  });
});

describe('site/share.html', () => {
  const html = readFileSync('site/share.html', 'utf8');
  const index = readFileSync('site/index.html', 'utf8');
  const DMG = /<!-- DOWNLOAD-URL -->\s*<a[^>]*href="([^"]+\.dmg)"/g;

  it('loads the shared stylesheet and the bundled script', () => {
    expect(html).toContain('href="styles.css"');
    expect(html).toMatch(/<script[^>]*src="share\.js"/);
    expect(html).toContain('data-share-root');
  });

  it('marks its download button with DOWNLOAD-URL, pointing at the same DMG as the landing page', () => {
    const shareHrefs = [...html.matchAll(DMG)].map((m) => m[1]);
    const indexHrefs = [...index.matchAll(DMG)].map((m) => m[1]);
    expect(shareHrefs.length).toBeGreaterThan(0);
    expect(indexHrefs.length).toBeGreaterThan(0);
    expect(new Set([...shareHrefs, ...indexHrefs]).size).toBe(1);
  });

  it('has a committed share.js bundle', () => {
    expect(readFileSync('site/share.js', 'utf8')).toContain('data-share-root');
  });
});

describe('site/share.js is up to date', () => {
  it('matches a fresh `npm run build:site` (rebuild and commit it if this fails)', async () => {
    const { build } = await import('vite');
    const out = await build({
      configFile: 'vite.site.config.ts',
      configLoader: 'runner',
      logLevel: 'silent',
      build: { write: false },
    });
    const outputs = (Array.isArray(out) ? out : [out]) as { output: { fileName: string; code?: string }[] }[];
    const chunk = outputs.flatMap((o) => o.output).find((f) => f.fileName === 'share.js');
    expect(chunk?.code).toBe(readFileSync('site/share.js', 'utf8'));
  }, 20000);
});
