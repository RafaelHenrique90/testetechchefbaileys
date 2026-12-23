import assert from 'node:assert/strict'
import test from 'node:test'
import { InvalidVCardError, parseVCardContacts } from '../src/Service/ContactImportService.js'

test('lê nomes da agenda VCF e normaliza telefones brasileiros', () => {
  const contacts = parseVCardContacts([
    'BEGIN:VCARD', 'VERSION:3.0', 'FN:Ana da ', ' Agenda',
    'TEL;TYPE=CELL:+55 (11) 99999-9999', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:3.0', 'FN:João\\, Chef',
    'TEL;TYPE=CELL:(12) 99724-3089', 'TEL;TYPE=WORK:123', 'END:VCARD'
  ].join('\r\n'))
  assert.deepEqual(contacts, [
    { phone: '5511999999999', name: 'Ana da Agenda' },
    { phone: '5512997243089', name: 'João, Chef' }
  ])
  assert.throws(() => parseVCardContacts('texto qualquer'), InvalidVCardError)
})
