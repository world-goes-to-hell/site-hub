import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'

type Der = Buffer

function tlv(tag: number, ...parts: readonly Der[]): Der {
  const body = Buffer.concat(parts)
  const size = body.length.toString(16)
  const bytes = Buffer.from(size.padStart(size.length + (size.length % 2), '0'), 'hex')
  const length = body.length < 0x80 ? bytes : Buffer.from([0x80 | bytes.length, ...bytes])
  return Buffer.concat([Buffer.from([tag]), length, body])
}

const sequence = (...parts: readonly Der[]): Der => tlv(0x30, ...parts)
const integer = (value: Der): Der => tlv(0x02, value)
const time = (offsetDays: number): Der => {
  const at = new Date(Date.now() + offsetDays * 86_400_000).toISOString()
  return tlv(0x17, Buffer.from(`${at.slice(2, 19).replace(/[-:T]/g, '')}Z`))
}
const COMMON_NAME = Buffer.from('0603550403', 'hex')
const ECDSA_SHA256 = sequence(Buffer.from('06082a8648ce3d040302', 'hex'))

/** 시험할 때마다 새로 만드는 자체 서명 인증서. 개인 키를 저장소에 두지 않는다. */
export function selfSigned(name: string): { readonly key: string; readonly cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const subject = sequence(tlv(0x31, sequence(COMMON_NAME, tlv(0x0c, Buffer.from(name)))))
  const body = sequence(
    tlv(0xa0, integer(Buffer.from([2]))),
    integer(Buffer.from([1, ...randomBytes(8)])),
    ECDSA_SHA256,
    subject,
    sequence(time(-1), time(30)),
    subject,
    publicKey.export({ type: 'spki', format: 'der' })
  )
  const signature = tlv(0x03, Buffer.from([0]), sign('sha256', body, privateKey))
  const der = sequence(body, ECDSA_SHA256, signature)
  const lines = der.toString('base64').match(/.{1,64}/g) ?? []
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    cert: ['-----BEGIN CERTIFICATE-----', ...lines, '-----END CERTIFICATE-----', ''].join('\n')
  }
}
