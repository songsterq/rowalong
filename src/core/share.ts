import { Intensity, INTENSITY_META, Segment, makeId } from './types';

/** Where share links point: the static share page on the rowalong site. */
export const SHARE_BASE_URL = 'https://rowalong.endlessrainstudio.com/share.html';

/** Payload format version written into every link (`v`). */
export const SHARE_VERSION = 1;

/** Explicit limits; anything past them is rejected, never truncated. */
export const SHARE_LIMITS = {
  maxUrlLength: 8000, // whole pasted URL, in characters
  maxPayloadLength: 7000, // the base64url fragment alone
  maxNameLength: 80,
  maxLabelLength: 80,
  maxSegments: 200,
  maxSegmentSec: 3600, // one block may last at most an hour
} as const;

/** A workout as it travels in a link: a name and its blocks. */
export interface SharedWorkout {
  name: string;
  segments: Segment[];
}

export type ShareErrorCode =
  | 'too-long' // URL or payload over the size limit
  | 'bad-url' // not a URL, or wrong host / path, or no fragment
  | 'bad-encoding' // fragment is not valid base64url / UTF-8
  | 'bad-json' // decoded text is not JSON of the expected shape
  | 'unknown-version'
  | 'bad-name'
  | 'bad-segments' // missing, empty or too many segments
  | 'bad-intensity'
  | 'bad-duration'
  | 'bad-label';

/** The only error the share codec produces. `code` is stable for UI copy. */
export class ShareLinkError extends Error {
  readonly code: ShareErrorCode;
  constructor(code: ShareErrorCode, message: string) {
    super(message);
    this.name = 'ShareLinkError';
    this.code = code;
  }
}

export type ShareResult =
  | { ok: true; workout: SharedWorkout }
  | { ok: false; error: ShareLinkError };

// Wire format (compact JSON): {"v":1,"n":"Name","s":[["easy",60],["hard",30,"Label"]]}
type WireSegment = [Intensity, number] | [Intensity, number, string];
interface WireWorkout {
  v: number;
  n: string;
  s: WireSegment[];
}

const INTENSITIES = Object.keys(INTENSITY_META) as Intensity[];

function fail(code: ShareErrorCode, message: string): never {
  throw new ShareLinkError(code, message);
}

function checkName(name: unknown): string {
  if (typeof name !== 'string' || name.trim() === '') fail('bad-name', 'The workout has no name.');
  if (name.length > SHARE_LIMITS.maxNameLength) {
    fail('bad-name', `The workout name is longer than ${SHARE_LIMITS.maxNameLength} characters.`);
  }
  return name;
}

function checkSegmentCount(list: unknown): unknown[] {
  if (!Array.isArray(list) || list.length === 0) fail('bad-segments', 'The workout has no blocks.');
  if (list.length > SHARE_LIMITS.maxSegments) {
    fail('bad-segments', `The workout has more than ${SHARE_LIMITS.maxSegments} blocks.`);
  }
  return list;
}

function checkSegment(intensity: unknown, durationSec: unknown, label: unknown): Omit<Segment, 'id'> {
  if (typeof intensity !== 'string' || !INTENSITIES.includes(intensity as Intensity)) {
    fail('bad-intensity', `Unknown intensity: ${String(intensity).slice(0, 20)}.`);
  }
  if (
    typeof durationSec !== 'number' ||
    !Number.isInteger(durationSec) ||
    durationSec <= 0 ||
    durationSec > SHARE_LIMITS.maxSegmentSec
  ) {
    fail('bad-duration', `Block durations must be whole seconds from 1 to ${SHARE_LIMITS.maxSegmentSec}.`);
  }
  const seg: Omit<Segment, 'id'> = { intensity: intensity as Intensity, durationSec };
  if (label !== undefined) {
    if (typeof label !== 'string' || label.length > SHARE_LIMITS.maxLabelLength) {
      fail('bad-label', `Block labels must be text up to ${SHARE_LIMITS.maxLabelLength} characters.`);
    }
    seg.label = label;
  }
  return seg;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(payload: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(payload) || payload.length % 4 === 1) {
    fail('bad-encoding', 'The link is damaged (not valid base64url).');
  }
  const b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
  let bin: string;
  try {
    bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  } catch {
    fail('bad-encoding', 'The link is damaged (not valid base64url).');
  }
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('bad-encoding', 'The link is damaged (not valid text).');
  }
}

/**
 * Encode a workout into a base64url payload. Throws `ShareLinkError` if the
 * workout itself is out of range (so a link that can't be decoded is never made).
 * Segment ids are dropped; labels are kept.
 */
export function encodeWorkout(workout: SharedWorkout): string {
  const n = checkName(workout.name);
  const s = checkSegmentCount(workout.segments).map((raw): WireSegment => {
    const x = raw as Segment;
    const seg = checkSegment(x.intensity, x.durationSec, x.label);
    return seg.label === undefined ? [seg.intensity, seg.durationSec] : [seg.intensity, seg.durationSec, seg.label];
  });
  const wire: WireWorkout = { v: SHARE_VERSION, n, s };
  const payload = toBase64Url(JSON.stringify(wire));
  if (payload.length > SHARE_LIMITS.maxPayloadLength) fail('too-long', 'The workout is too big to share as a link.');
  return payload;
}

function decodeOrThrow(payload: string): SharedWorkout {
  if (typeof payload !== 'string' || payload === '') fail('bad-url', 'The link has no workout in it.');
  if (payload.length > SHARE_LIMITS.maxPayloadLength) fail('too-long', 'The link is too long.');
  const text = fromBase64Url(payload);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    fail('bad-json', 'The link is damaged (not a workout).');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    fail('bad-json', 'The link is damaged (not a workout).');
  }
  const obj = data as Record<string, unknown>;
  if (obj.v !== SHARE_VERSION) {
    fail('unknown-version', 'This link was made by a different version of Rowalong.');
  }
  const name = checkName(obj.n);
  const segments = checkSegmentCount(obj.s).map((raw): Segment => {
    if (!Array.isArray(raw) || raw.length < 2 || raw.length > 3) {
      fail('bad-segments', 'The link is damaged (a block is malformed).');
    }
    return { id: makeId(), ...checkSegment(raw[0], raw[1], raw[2]) };
  });
  return { name, segments };
}

function wrap(fn: () => SharedWorkout): ShareResult {
  try {
    return { ok: true, workout: fn() };
  } catch (e) {
    if (e instanceof ShareLinkError) return { ok: false, error: e };
    // Belt and braces: never leak a raw error to callers.
    return { ok: false, error: new ShareLinkError('bad-json', 'The link is damaged.') };
  }
}

/** Decode a base64url payload. Never throws; segments get fresh ids. */
export function decodeWorkout(payload: string): ShareResult {
  return wrap(() => decodeOrThrow(payload));
}

/** Decode a location fragment (`#…` or bare). For the share page. Never throws. */
export function parseShareHash(hash: string): ShareResult {
  return wrap(() => decodeOrThrow(String(hash ?? '').replace(/^#/, '')));
}

/** Full share URL for a workout: `SHARE_BASE_URL#<payload>`. Throws `ShareLinkError` if out of range. */
export function buildShareUrl(workout: SharedWorkout): string {
  return `${SHARE_BASE_URL}#${encodeWorkout(workout)}`;
}

const BASE = new URL(SHARE_BASE_URL);
// Cloudflare static assets serve share.html at /share too (pretty URLs), so a
// link copied from the address bar may have either path.
const SHARE_PATHS = [BASE.pathname, BASE.pathname.replace(/\.html$/, '')];

/**
 * Parse a pasted share URL (surrounding whitespace allowed). Checks size, the
 * https scheme, host and path, then decodes the fragment. Never throws.
 */
export function parseShareUrl(url: string): ShareResult {
  return wrap(() => {
    const raw = String(url ?? '').trim();
    if (raw.length > SHARE_LIMITS.maxUrlLength) fail('too-long', 'The link is too long.');
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      fail('bad-url', 'That is not a link.');
    }
    if (u.protocol !== BASE.protocol || u.host !== BASE.host || !SHARE_PATHS.includes(u.pathname)) {
      fail('bad-url', 'That is not a Rowalong share link.');
    }
    return decodeOrThrow(u.hash.replace(/^#/, ''));
  });
}
