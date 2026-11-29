import { isIP } from 'node:net'

// Which IP addresses a link fetch may connect to. The server runs on a public host and fetches whatever a chat member posts, so
// everything that is not an ordinary public internet address is refused: loopback, private and link-local ranges (including the
// 169.254.169.254 cloud metadata address), carrier-grade NAT, multicast, broadcast and reserved space, and their IPv6 equivalents.

type Range4 = [string, number]
const blocked4: Range4[] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4], // 240/4 also holds the broadcast address 255.255.255.255
]

function v4Number(parts: number[]): number {
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
}

const blockedNumbers = blocked4.map(([base, bits]) => {
  const start = v4Number(base.split('.').map(Number))
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return { start: (start & mask) >>> 0, mask }
})

function publicV4(parts: number[]): boolean {
  const value = v4Number(parts)
  return !blockedNumbers.some(range => ((value & range.mask) >>> 0) === range.start)
}

// The 16 bytes of an IPv6 address, or null when the text is not one. Zone IDs (`fe80::1%eth0`) are not accepted.
export function ipv6Bytes(text: string): Uint8Array | null {
  if (isIP(text) !== 6) return null
  let [head, tail] = text.split('::') as [string, string | undefined]
  const hasGap = text.includes('::')
  const groups = (part: string | undefined) => (part ? part.split(':') : [])
  let left = groups(head)
  let right = groups(tail)
  // A dotted IPv4 tail (`::ffff:1.2.3.4`) is two groups.
  const expand = (list: string[]) => list.flatMap(group => {
    if (!group.includes('.')) return [group]
    const octets = group.split('.').map(Number)
    return [((octets[0] << 8) | octets[1]).toString(16), ((octets[2] << 8) | octets[3]).toString(16)]
  })
  left = expand(left)
  right = expand(right)
  const missing = 8 - left.length - right.length
  if (hasGap ? missing < 1 : missing !== 0) return null
  const all = [...left, ...Array<string>(hasGap ? missing : 0).fill('0'), ...right]
  const bytes = new Uint8Array(16)
  all.forEach((group, index) => {
    const value = parseInt(group, 16)
    bytes[index * 2] = value >> 8
    bytes[index * 2 + 1] = value & 0xff
  })
  return bytes
}

const startsWith = (bytes: Uint8Array, prefix: number[]) => prefix.every((value, index) => bytes[index] === value)

function publicV6(bytes: Uint8Array): boolean {
  const embedded = (offset: number) => publicV4([bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]])
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) addresses are judged by the IPv4 address inside.
  if (startsWith(bytes, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff])) return embedded(12)
  // NAT64 (64:ff9b::/96) carries an IPv4 address too; the local-use NAT64 prefix 64:ff9b:1::/48 is refused outright.
  if (startsWith(bytes, [0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0])) return embedded(12)
  // Only global unicast space (2000::/3) can be a public host: this refuses ::, ::1, fc00::/7, fe80::/10, fec0::/10, ff00::/8 and the rest.
  if ((bytes[0] & 0xe0) !== 0x20) return false
  // Special-purpose blocks inside 2000::/3: protocol assignments and Teredo (2001::/23), documentation (2001:db8::/32 and 3fff::/20),
  // ORCHIDv2 and benchmarking are inside 2001::/23 or 2001:db8, and 6to4 (2002::/16) is judged by the IPv4 address it wraps.
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] < 0x02) return false
  if (startsWith(bytes, [0x20, 0x01, 0x0d, 0xb8])) return false
  if (bytes[0] === 0x3f && bytes[1] === 0xff && (bytes[2] & 0xf0) === 0) return false
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return embedded(2)
  return true
}

/** True only for an IPv4 or IPv6 address on the public internet. Anything that is not an IP address at all is false. */
export function isPublicAddress(address: string): boolean {
  const text = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address
  const family = isIP(text)
  if (family === 4) return publicV4(text.split('.').map(Number))
  if (family === 6) {
    const bytes = ipv6Bytes(text)
    return bytes !== null && publicV6(bytes)
  }
  return false
}
