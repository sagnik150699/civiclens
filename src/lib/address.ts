/**
 * The part of a network address that one subscriber controls.
 *
 * An IPv4 address stands for one connection. An IPv6 subscriber is handed a
 * whole /64 (often more) and can send from any address inside it, so limits
 * meant "per visitor" are counted against the first 64 bits, never against
 * the single address a request happens to come from.
 */
export function addressScope(address: string): string {
  const text = address.trim().toLowerCase();
  if (!text.includes(':')) return text;

  const groups = expandIpv6(text);
  if (!groups) return text;

  // ::ffff:a.b.c.d is an IPv4 connection written as IPv6.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::`;
}

function parseGroups(part: string): number[] | null {
  if (part === '') return [];
  const groups = part.split(':');
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => parseInt(group, 16));
}

/** The eight 16-bit groups of an IPv6 address, or null if the text is not one. */
function expandIpv6(text: string): number[] | null {
  let source = text.split('%')[0];
  const tail: number[] = [];

  // A dotted IPv4 ending (as in ::ffff:192.0.2.1) fills the last two groups.
  const lastColon = source.lastIndexOf(':');
  const lastPart = source.slice(lastColon + 1);
  if (lastPart.includes('.')) {
    const octets = lastPart.split('.');
    if (octets.length !== 4 || !octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)) {
      return null;
    }
    const [a, b, c, d] = octets.map(Number);
    tail.push(a * 256 + b, c * 256 + d);
    source = source.slice(0, lastColon + 1);
    if (!source.endsWith('::')) source = source.slice(0, -1);
  }

  const halves = source.split('::');
  if (halves.length > 2) return null;
  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!left || !right) return null;
  right.push(...tail);

  const given = left.length + right.length;
  if (halves.length === 1) return given === 8 ? [...left, ...right] : null;
  if (given > 7) return null;
  return [...left, ...new Array<number>(8 - given).fill(0), ...right];
}
