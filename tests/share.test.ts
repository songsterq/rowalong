import { describe, it, expect } from 'vitest';
import {
  SHARE_BASE_URL,
  SHARE_LIMITS,
  ShareLinkError,
  SharedWorkout,
  buildShareUrl,
  decodeWorkout,
  encodeWorkout,
  parseShareHash,
  parseShareUrl,
} from '../src/core/share';
import { generate, SUPPORTED_MINUTES } from '../src/core/generator';
import { PUSH_STYLES } from '../src/core/pushStyles';
import { starterTemplates } from '../src/core/starters';
import { Segment } from '../src/core/types';

const strip = (segs: Segment[]) => segs.map(({ id: _id, ...rest }) => rest);

function b64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const urlFor = (json: unknown) => `${SHARE_BASE_URL}#${b64url(JSON.stringify(json))}`;

function expectRoundTrip(w: SharedWorkout) {
  const url = buildShareUrl(w);
  const r = parseShareUrl(url);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.workout.name).toBe(w.name);
  expect(strip(r.workout.segments)).toEqual(strip(w.segments));
  // decodeWorkout on the bare payload agrees too.
  const d = decodeWorkout(encodeWorkout(w));
  expect(d.ok && strip(d.workout.segments)).toEqual(strip(w.segments));
}

function expectRejected(r: ReturnType<typeof parseShareUrl>, code?: string) {
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.error).toBeInstanceOf(ShareLinkError);
  expect(r.error.message.length).toBeGreaterThan(0);
  if (code) expect(r.error.code).toBe(code);
}

const good = { v: 1, n: 'Test', s: [['easy', 60]] };

describe('share link round-trip', () => {
  for (const min of SUPPORTED_MINUTES) {
    for (const style of PUSH_STYLES) {
      it(`generated ${min} min, ${style}`, () => {
        for (const seed of [1, 7, 42]) {
          expectRoundTrip({ name: `${min} min · random`, segments: generate(min, { pushStyle: style }, seed) });
        }
      });
    }
  }

  it('starter templates', () => {
    for (const t of starterTemplates()) expectRoundTrip({ name: t.name, segments: t.segments });
  });

  it('hand-built workout with labels, unicode name and odd durations', () => {
    expectRoundTrip({
      name: 'Mañana 💪 “sprints”',
      segments: [
        { id: 'a', intensity: 'easy', durationSec: 1 },
        { id: 'b', intensity: 'allout', durationSec: 33, label: 'Sprint #1 / ✓' },
        { id: 'c', intensity: 'hard', durationSec: SHARE_LIMITS.maxSegmentSec },
        { id: 'd', intensity: 'medium', durationSec: 45, label: '' },
      ],
    });
  });

  it('decoding makes fresh, unique ids', () => {
    const segs = generate(20, {}, 3);
    const r = parseShareUrl(buildShareUrl({ name: 'x', segments: segs }));
    if (!r.ok) throw r.error;
    const ids = r.workout.segments.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(segs[0].id);
  });

  it('URL is the base URL plus a base64url fragment with v: 1', () => {
    const url = buildShareUrl({ name: 'A', segments: [{ id: 'z', intensity: 'hard', durationSec: 30 }] });
    expect(url.startsWith(`${SHARE_BASE_URL}#`)).toBe(true);
    const frag = url.split('#')[1];
    expect(frag).toMatch(/^[A-Za-z0-9_-]+$/);
    const json = JSON.parse(atob(frag.replace(/-/g, '+').replace(/_/g, '/')));
    expect(json).toEqual({ v: 1, n: 'A', s: [['hard', 30]] });
  });

  it('accepts surrounding whitespace and the pretty /share path', () => {
    const url = buildShareUrl({ name: 'A', segments: [{ id: 'z', intensity: 'hard', durationSec: 30 }] });
    expect(parseShareUrl(`  ${url}\n`).ok).toBe(true);
    expect(parseShareUrl(url.replace('/share.html', '/share')).ok).toBe(true);
  });

  it('parseShareHash decodes a location hash', () => {
    const url = buildShareUrl({ name: 'A', segments: [{ id: 'z', intensity: 'hard', durationSec: 30 }] });
    const hash = '#' + url.split('#')[1];
    const r = parseShareHash(hash);
    expect(r.ok && r.workout.name).toBe('A');
    expectRejected(parseShareHash(''), 'bad-url');
    expectRejected(parseShareHash('#%%%'), 'bad-encoding');
  });
});

describe('share link rejection', () => {
  const cases: [string, string, string][] = [
    ['not a URL', 'hello', 'bad-url'],
    ['empty string', '', 'bad-url'],
    ['wrong host', urlFor(good).replace('rowalong.endlessrainstudio.com', 'evil.example.com'), 'bad-url'],
    ['wrong path', urlFor(good).replace('/share.html', '/index.html'), 'bad-url'],
    ['http scheme', urlFor(good).replace('https:', 'http:'), 'bad-url'],
    ['no fragment', SHARE_BASE_URL, 'bad-url'],
    ['empty fragment', `${SHARE_BASE_URL}#`, 'bad-url'],
    ['malformed base64', `${SHARE_BASE_URL}#abc$def`, 'bad-encoding'],
    ['impossible base64 length', `${SHARE_BASE_URL}#abcde`, 'bad-encoding'],
    ['invalid UTF-8', `${SHARE_BASE_URL}#${btoa('\xff\xfe').replace(/=+$/, '')}`, 'bad-encoding'],
    ['not JSON', `${SHARE_BASE_URL}#${b64url('{nope')}`, 'bad-json'],
    ['JSON array', urlFor([1, 2]), 'bad-json'],
    ['JSON null', urlFor(null), 'bad-json'],
    ['JSON number', urlFor(5), 'bad-json'],
    ['unknown version', urlFor({ ...good, v: 2 }), 'unknown-version'],
    ['missing version', urlFor({ n: 'x', s: [['easy', 60]] }), 'unknown-version'],
    ['string version', urlFor({ ...good, v: '1' }), 'unknown-version'],
    ['empty name', urlFor({ ...good, n: '' }), 'bad-name'],
    ['blank name', urlFor({ ...good, n: '   ' }), 'bad-name'],
    ['non-string name', urlFor({ ...good, n: 42 }), 'bad-name'],
    ['overlong name', urlFor({ ...good, n: 'x'.repeat(SHARE_LIMITS.maxNameLength + 1) }), 'bad-name'],
    ['no segments', urlFor({ ...good, s: [] }), 'bad-segments'],
    ['segments not array', urlFor({ ...good, s: 'easy' }), 'bad-segments'],
    ['too many segments', urlFor({ ...good, s: Array(SHARE_LIMITS.maxSegments + 1).fill(['easy', 5]) }), 'bad-segments'],
    ['segment not array', urlFor({ ...good, s: [{ intensity: 'easy', durationSec: 60 }] }), 'bad-segments'],
    ['segment too short', urlFor({ ...good, s: [['easy']] }), 'bad-segments'],
    ['segment too long', urlFor({ ...good, s: [['easy', 60, 'a', 'b']] }), 'bad-segments'],
    ['unknown intensity', urlFor({ ...good, s: [['brutal', 60]] }), 'bad-intensity'],
    ['prototype intensity', urlFor({ ...good, s: [['toString', 60]] }), 'bad-intensity'],
    ['zero duration', urlFor({ ...good, s: [['easy', 0]] }), 'bad-duration'],
    ['negative duration', urlFor({ ...good, s: [['easy', -5]] }), 'bad-duration'],
    ['fractional duration', urlFor({ ...good, s: [['easy', 2.5]] }), 'bad-duration'],
    ['string duration', urlFor({ ...good, s: [['easy', '60']] }), 'bad-duration'],
    ['too long duration', urlFor({ ...good, s: [['easy', SHARE_LIMITS.maxSegmentSec + 1]] }), 'bad-duration'],
    ['huge duration', urlFor({ ...good, s: [['easy', 1e308]] }), 'bad-duration'],
    ['non-string label', urlFor({ ...good, s: [['easy', 60, 7]] }), 'bad-label'],
    ['overlong label', urlFor({ ...good, s: [['easy', 60, 'x'.repeat(SHARE_LIMITS.maxLabelLength + 1)]] }), 'bad-label'],
    ['oversized URL', `${SHARE_BASE_URL}#${'A'.repeat(SHARE_LIMITS.maxUrlLength)}`, 'too-long'],
  ];

  for (const [name, url, code] of cases) {
    it(`${name} → ${code}`, () => {
      expect(() => parseShareUrl(url)).not.toThrow();
      expectRejected(parseShareUrl(url), code);
    });
  }

  it('decodeWorkout rejects without throwing', () => {
    for (const p of ['', '!!', 'A'.repeat(SHARE_LIMITS.maxPayloadLength + 1), b64url('{"v":9}')]) {
      expect(() => decodeWorkout(p)).not.toThrow();
      expect(decodeWorkout(p).ok).toBe(false);
    }
  });

  it('non-string input does not crash', () => {
    for (const v of [undefined, null, 5, {}] as unknown as string[]) {
      expect(parseShareUrl(v).ok).toBe(false);
      expect(decodeWorkout(v).ok).toBe(false);
      expect(parseShareHash(v).ok).toBe(false);
    }
  });

  it('encodeWorkout throws ShareLinkError for out-of-range workouts', () => {
    const seg: Segment = { id: 'a', intensity: 'easy', durationSec: 60 };
    const bad: SharedWorkout[] = [
      { name: '', segments: [seg] },
      { name: 'x'.repeat(SHARE_LIMITS.maxNameLength + 1), segments: [seg] },
      { name: 'x', segments: [] },
      { name: 'x', segments: [{ ...seg, durationSec: 0 }] },
      { name: 'x', segments: [{ ...seg, intensity: 'nope' as never }] },
      { name: 'x', segments: Array(SHARE_LIMITS.maxSegments + 1).fill(seg) },
    ];
    for (const w of bad) expect(() => encodeWorkout(w)).toThrow(ShareLinkError);
  });

  it('a max-size workout still fits in a link', () => {
    const segments: Segment[] = Array.from({ length: SHARE_LIMITS.maxSegments }, (_, i) => ({
      id: String(i),
      intensity: 'allout',
      durationSec: SHARE_LIMITS.maxSegmentSec,
    }));
    const url = buildShareUrl({ name: 'x'.repeat(SHARE_LIMITS.maxNameLength), segments });
    expect(url.length).toBeLessThanOrEqual(SHARE_LIMITS.maxUrlLength);
    expect(parseShareUrl(url).ok).toBe(true);
  });
});
