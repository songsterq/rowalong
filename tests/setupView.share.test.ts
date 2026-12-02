import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountSetup } from '../src/ui/setupView';
import { Storage, type KeyValueStore } from '../src/core/storage';
import { SHARE_BASE_URL, parseShareUrl } from '../src/core/share';

class Mem implements KeyValueStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

const toB64Url = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

let container: HTMLElement;
let storage: Storage;
let clipboardText: string | null;
let writeText: ReturnType<typeof vi.fn>;

const q = <T extends Element = HTMLElement>(sel: string) => container.querySelector(sel) as unknown as T;
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Blocks in the editor as [intensity, durationSec] pairs (ids differ by design). */
const editorBlocks = () =>
  Array.from(container.querySelectorAll('.seg-row')).map((row) => [
    (row.querySelector('.seg-intensity') as HTMLSelectElement | null)?.value,
    (row.querySelector('.seg-dur') as HTMLInputElement).value,
  ]);

function generate20() {
  q<HTMLSelectElement>('.setup-minutes').value = '20';
  q<HTMLButtonElement>('.setup-generate').click();
}

async function copyLink(): Promise<string> {
  q<HTMLButtonElement>('.setup-share-copy').click();
  await flush();
  expect(writeText).toHaveBeenCalled();
  return writeText.mock.calls[writeText.mock.calls.length - 1][0] as string;
}

function importLink(url: string) {
  q<HTMLInputElement>('.setup-share-input').value = url;
  q<HTMLButtonElement>('.setup-share-import').click();
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  container = document.getElementById('app')!;
  storage = new Storage(new Mem());
  clipboardText = null;
  writeText = vi.fn(async (t: string) => {
    clipboardText = t;
  });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

afterEach(() => {
  delete window.electronAPI;
});

describe('setup view: share links', () => {
  it('copies a share URL for a generated 20-min workout that imports back to the same blocks and name', async () => {
    const onStart = vi.fn();
    mountSetup(container, { storage, onStart });
    generate20();
    q<HTMLButtonElement>('.setup-start').click();
    const [origSegments, origName] = onStart.mock.calls[0];
    const before = editorBlocks();

    const url = await copyLink();
    expect(clipboardText).toBe(url);
    expect(url.startsWith(`${SHARE_BASE_URL}#`)).toBe(true);
    expect(q('.setup-share-status').textContent).toMatch(/copied/i);

    // Wipe the editor with a different workout, then import the link.
    q<HTMLButtonElement>('.setup-minutes-group button[data-min="10"]').click();
    expect(editorBlocks()).not.toEqual(before);
    const templatesBefore = storage.listTemplates();

    importLink(url);
    expect(editorBlocks()).toEqual(before);
    expect(q<HTMLInputElement>('.setup-name').value).toBe(origName);
    expect(storage.listTemplates()).toEqual(templatesBefore);
    expect(storage.listTemplates()).toHaveLength(0);
    expect(q('.setup-share-status').dataset.state).toBe('ok');

    // Starting the imported workout hands over the same blocks and name.
    q<HTMLButtonElement>('.setup-start').click();
    const [segs, name] = onStart.mock.calls[1];
    const strip = (s: typeof origSegments) =>
      s.map(({ intensity, durationSec, label }: any) => ({ intensity, durationSec, label }));
    expect(strip(segs)).toEqual(strip(origSegments));
    expect(name).toBe(origName);
  });

  it('uses the typed name over the generated one', async () => {
    mountSetup(container, { storage, onStart: () => {} });
    q<HTMLInputElement>('.setup-name').value = '  Tuesday ladder ';
    const url = await copyLink();
    const r = parseShareUrl(url);
    expect(r.ok && r.workout.name).toBe('Tuesday ladder');
  });

  it('prefers the Electron copyText bridge when present', async () => {
    const copyText = vi.fn(async () => {});
    window.electronAPI = { copyText } as any;
    mountSetup(container, { storage, onStart: () => {} });
    q<HTMLButtonElement>('.setup-share-copy').click();
    await flush();
    expect(copyText).toHaveBeenCalledOnce();
    expect(String((copyText.mock.calls[0] as unknown[])[0])).toContain(SHARE_BASE_URL);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('shows failure feedback when the clipboard write is refused', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    mountSetup(container, { storage, onStart: () => {} });
    q<HTMLButtonElement>('.setup-share-copy').click();
    await flush();
    expect(q('.setup-share-status').dataset.state).toBe('error');
    expect(q('.setup-share-status').textContent).toMatch(/couldn't copy/i);
  });

  it('shows an error and copies nothing when the editor is empty', async () => {
    mountSetup(container, { storage, onStart: () => {} });
    container.querySelectorAll<HTMLButtonElement>('.seg-del').forEach((b) => b.click());
    expect(container.querySelectorAll('.seg-row')).toHaveLength(0);
    q<HTMLButtonElement>('.setup-share-copy').click();
    await flush();
    expect(writeText).not.toHaveBeenCalled();
    expect(q('.setup-share-status').dataset.state).toBe('error');
    expect(q('.setup-share-status').textContent).toMatch(/no blocks/i);
  });

  const badLinks: [string, string][] = [
    ['not a URL', 'hello there'],
    ['another site', 'https://example.com/share.html#abc'],
    ['broken fragment', `${SHARE_BASE_URL}#!!!not-base64!!!`],
    ['not JSON', `${SHARE_BASE_URL}#${toB64Url('{oops')}`],
    ['wrong version', `${SHARE_BASE_URL}#${toB64Url(JSON.stringify({ v: 2, n: 'X', s: [['easy', 60]] }))}`],
    ['unknown intensity', `${SHARE_BASE_URL}#${toB64Url(JSON.stringify({ v: 1, n: 'X', s: [['zen', 60]] }))}`],
    ['empty', '   '],
  ];
  for (const [what, link] of badLinks) {
    it(`rejects a bad link (${what}) with an inline error and changes nothing`, () => {
      storage.saveTemplate({ id: 't1', name: 'Mine', segments: [{ id: 's', intensity: 'easy', durationSec: 60 }] });
      mountSetup(container, { storage, onStart: () => {} });
      generate20();
      q<HTMLInputElement>('.setup-name').value = 'draft';
      const before = editorBlocks();
      const templatesBefore = storage.listTemplates();

      importLink(link);

      const status = q('.setup-share-status');
      expect(status.dataset.state).toBe('error');
      expect(status.textContent!.length).toBeGreaterThan(0);
      expect(editorBlocks()).toEqual(before);
      expect(q<HTMLInputElement>('.setup-name').value).toBe('draft');
      expect(storage.listTemplates()).toEqual(templatesBefore);
    });
  }

  it('names the version problem for a wrong-version link', () => {
    mountSetup(container, { storage, onStart: () => {} });
    importLink(`${SHARE_BASE_URL}#${toB64Url(JSON.stringify({ v: 9, n: 'X', s: [['easy', 60]] }))}`);
    expect(q('.setup-share-status').textContent).toMatch(/version/i);
  });
});
