import QRCode from 'qrcode'

export function parseSendTextRequest(body) {
  const { to, text } = body ?? {}

  if (typeof to !== 'string' || !(/^(\d{8,15}|\d+@(s\.whatsapp\.net|lid))$/.test(to)) ||
      typeof text !== 'string' || !text.trim() || text.length > 4096) {
    return null
  }

  return { to, text: text.trim() }
}

export async function toStatusDto({ status, qr }) {
  return { status, qrDataUrl: qr ? await QRCode.toDataURL(qr) : null }
}
