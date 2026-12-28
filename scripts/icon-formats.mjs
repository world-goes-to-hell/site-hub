// make-icon.mjs가 쓰는 PNG와 ICO 쓰기.
import { crc32, deflateSync } from 'node:zlib'

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** rgba는 위에서 아래로 놓인 8비트 RGBA다. */
export function encodePng(rgba, width, height) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8)
  // 줄마다 앞에 필터 종류(0) 한 바이트가 붙는다.
  const lines = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    rgba.copy(lines, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunks = [chunk('IHDR', header), chunk('IDAT', deflateSync(lines)), chunk('IEND', Buffer.alloc(0))]
  return Buffer.concat([signature, ...chunks])
}

/** ICO 안의 BMP: 아래 줄부터 BGRA, 그 뒤에 1비트 투명 마스크. 높이는 두 배로 적는다. */
function encodeDib(rgba, size) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  const pixels = Buffer.alloc(size * size * 4)
  const maskStride = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskStride * size)
  for (let y = 0; y < size; y += 1) {
    const row = size - 1 - y
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = rgba.subarray((y * size + x) * 4)
      pixels.set([b, g, r, a], (row * size + x) * 4)
      if (a === 0) mask[row * maskStride + (x >> 3)] |= 0x80 >> (x % 8)
    }
  }
  return Buffer.concat([header, pixels, mask])
}

/** images는 { size, rgba } 목록. 256은 PNG로, 나머지는 BMP로 넣는다. */
export function encodeIco(images) {
  const bodies = images.map(({ size, rgba }) =>
    size >= 256 ? encodePng(rgba, size, size) : encodeDib(rgba, size)
  )
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size }, index) => {
    const at = 6 + index * 16
    header.set([size % 256, size % 256, 0, 0], at)
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(bodies[index].length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += bodies[index].length
  })
  return Buffer.concat([header, ...bodies])
}
