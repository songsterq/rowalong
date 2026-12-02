import { parseShareHash, SHARE_BASE_URL, ShareResult } from '../core/share';
import { INTENSITY_META, Segment } from '../core/types';
import { formatClock, timelineGradient } from '../ui/format';

/** What the Copy link button writes to. Defaults to `navigator.clipboard`. */
export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

export interface SharePageOptions {
  clipboard?: ClipboardLike;
}

const ROOT_SELECTOR = '[data-share-root]';

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function blockRow(doc: Document, seg: Segment): HTMLLIElement {
  const meta = INTENSITY_META[seg.intensity];
  const li = el(doc, 'li', 'share-block');
  li.style.setProperty('--c', meta.color);
  li.append(
    el(doc, 'span', 'share-swatch'),
    el(doc, 'span', 'share-block-name', seg.label ?? meta.label),
    el(doc, 'span', 'share-block-spm', seg.label ? `${meta.label} · ${meta.spmLabel} spm` : `${meta.spmLabel} spm`),
    el(doc, 'span', 'share-block-dur', formatClock(seg.durationSec)),
  );
  return li;
}

/** Last-resort copy for browsers without the async clipboard (e.g. plain http). */
function legacyCopy(doc: Document, text: string): Promise<void> {
  const ta = el(doc, 'textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  doc.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = doc.execCommand?.('copy') ?? false;
  } catch {
    ok = false;
  }
  ta.remove();
  return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
}

function copyButton(doc: Document, url: string, clipboard: ClipboardLike | undefined): HTMLButtonElement {
  const btn = el(doc, 'button', 'share-copy', 'Copy link');
  btn.type = 'button';
  let reset: ReturnType<typeof setTimeout> | undefined;
  btn.addEventListener('click', () => {
    const write = clipboard ? clipboard.writeText(url) : legacyCopy(doc, url);
    Promise.resolve(write)
      .then(
        () => (btn.textContent = 'Copied'),
        () => (btn.textContent = 'Copy failed'),
      )
      .then(() => {
        clearTimeout(reset);
        reset = setTimeout(() => (btn.textContent = 'Copy link'), 2000);
      });
  });
  return btn;
}

function renderWorkout(
  doc: Document,
  root: HTMLElement,
  name: string,
  segments: Segment[],
  url: string,
  opts: SharePageOptions,
): void {
  const total = segments.reduce((sum, s) => sum + s.durationSec, 0);
  const card = el(doc, 'section', 'share-card');

  const stats = el(doc, 'p', 'share-stats');
  stats.append(
    el(doc, 'span', 'share-total', formatClock(total)),
    el(doc, 'span', 'share-stats-sep', ' total · '),
    el(doc, 'span', 'share-count', `${segments.length} ${segments.length === 1 ? 'block' : 'blocks'}`),
  );

  const timeline = el(doc, 'div', 'share-timeline');
  timeline.setAttribute('role', 'img');
  timeline.setAttribute(
    'aria-label',
    `Timeline: ${segments.map((s) => `${INTENSITY_META[s.intensity].label} ${formatClock(s.durationSec)}`).join(', ')}`,
  );
  timeline.style.backgroundImage = timelineGradient(segments);

  const list = el(doc, 'ol', 'share-blocks');
  list.append(...segments.map((s) => blockRow(doc, s)));

  const actions = el(doc, 'div', 'share-actions');
  const clipboard = opts.clipboard ?? doc.defaultView?.navigator?.clipboard;
  actions.append(copyButton(doc, url, clipboard));

  const hint = el(
    doc,
    'p',
    'share-hint',
    'To row it: open RowAlong, paste this link into Import from link, and press Start.',
  );

  card.append(el(doc, 'p', 'eyebrow', 'Shared workout'), el(doc, 'h1', 'share-name', name), stats, timeline, list, actions, hint);
  root.append(card);
  doc.title = `${name} · RowAlong`;
}

function renderError(doc: Document, root: HTMLElement, message: string): void {
  const card = el(doc, 'section', 'share-card share-error');
  card.setAttribute('role', 'alert');
  card.append(
    el(doc, 'p', 'eyebrow', 'Shared workout'),
    el(doc, 'h1', 'share-error-title', 'This link doesn’t open a workout'),
    el(doc, 'p', 'share-error-msg', message),
    el(
      doc,
      'p',
      'share-hint',
      'Ask whoever sent it to copy the share link again from RowAlong, and make sure the whole link was pasted.',
    ),
  );
  root.append(card);
  doc.title = 'Shared workout · RowAlong';
}

/**
 * Render the share page for a location fragment (`#…` or bare) into the
 * document's `[data-share-root]` element (created in `<body>` if missing).
 * Shows the workout, or a friendly error for a missing, broken or
 * wrong-version fragment. Never throws; returns the decode result.
 */
export function renderSharePage(doc: Document, hash: string, opts: SharePageOptions = {}): ShareResult {
  const result = parseShareHash(hash);
  let root = doc.querySelector<HTMLElement>(ROOT_SELECTOR);
  if (!root) {
    root = el(doc, 'div');
    root.setAttribute('data-share-root', '');
    doc.body.append(root);
  }
  root.replaceChildren();
  if (result.ok) {
    const payload = String(hash).replace(/^#/, '');
    renderWorkout(doc, root, result.workout.name, result.workout.segments, `${SHARE_BASE_URL}#${payload}`, opts);
  } else {
    renderError(doc, root, result.error.message);
  }
  return result;
}
