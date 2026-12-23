export class InvalidVCardError extends Error {}

function phoneNumber(value) {
  const trimmed = value.trim().replace(/^tel:/i, '')
  let digits = trimmed.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (/^55\d{10,11}$/.test(digits)) return digits
  if (/^\d{10,11}$/.test(digits) && !trimmed.startsWith('+')) return `55${digits}`
  if (trimmed.startsWith('+') && /^\d{8,15}$/.test(digits)) return digits
  return null
}

function unescapeValue(value, parameters) {
  let decoded = value
  if (/ENCODING=QUOTED-PRINTABLE/i.test(parameters)) {
    const bytes = []
    for (let index = 0; index < value.length; index++) {
      if (value[index] === '=' && /^[0-9a-f]{2}$/i.test(value.slice(index + 1, index + 3))) {
        bytes.push(parseInt(value.slice(index + 1, index + 3), 16))
        index += 2
      } else {
        bytes.push(...Buffer.from(value[index]))
      }
    }
    decoded = Buffer.from(bytes).toString('utf8')
  }
  return decoded.replace(/\\([nN,;\\])/g, (_match, char) => char.toLowerCase() === 'n' ? ' ' : char).trim()
}

export function parseVCardContacts(input) {
  if (typeof input !== 'string' || !input.trim() || Buffer.byteLength(input) > 5 * 1024 * 1024) {
    throw new InvalidVCardError('Arquivo de contatos inválido ou maior que 5 MB.')
  }
  const lines = input.replace(/\r?\n[ \t]/g, '').replace(/=\r?\n/g, '').split(/\r?\n/)
  const contacts = new Map()
  let card = null
  let cards = 0
  for (const line of lines) {
    if (/^BEGIN:VCARD$/i.test(line.trim())) {
      card = { name: '', phones: [] }
      cards++
      if (cards > 20_000) throw new InvalidVCardError('Arquivo de contatos muito grande.')
      continue
    }
    if (/^END:VCARD$/i.test(line.trim())) {
      if (card?.name) {
        for (const phone of card.phones) contacts.set(phone, card.name)
      }
      card = null
      continue
    }
    if (!card) continue
    const separator = line.indexOf(':')
    if (separator < 0) continue
    const property = line.slice(0, separator)
    const key = property.split(';')[0].split('.').at(-1).toUpperCase()
    const value = line.slice(separator + 1)
    if (key === 'FN') {
      card.name = unescapeValue(value, property).slice(0, 150)
    } else if (key === 'N' && !card.name) {
      const [family, given, middle] = value.split(';')
      card.name = [given, middle, family].filter(Boolean)
        .map((part) => unescapeValue(part, property)).join(' ').slice(0, 150)
    } else if (key === 'TEL') {
      const phone = phoneNumber(value)
      if (phone) card.phones.push(phone)
    }
  }
  if (!cards) throw new InvalidVCardError('O arquivo não contém contatos no formato VCF.')
  return [...contacts].map(([phone, name]) => ({ phone, name }))
}
