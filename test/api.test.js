import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import test from 'node:test'
import { createApp } from '../src/app.js'

test('a API fornece status, eventos e envio de texto ao Angular', async () => {
  const events = new EventEmitter()
  let connected = false
  let sentMessage
  let sentAudio
  let sentVisual
  let importedVCard
  const whatsapp = {
    events,
    getStatus: () => ({ status: 'awaiting_qr', qr: 'qr-de-teste' }),
    isConnected: () => connected,
    listConversations: () => [{ id: '5511999999999@s.whatsapp.net', name: 'Ana', phone: '5511999999999', lastMessage: null, updatedAt: null }],
    listMessages: () => [{ id: 'recebida-1', jid: '5511999999999@s.whatsapp.net', fromMe: false, text: 'Oi', kind: 'text', timestamp: '2026-12-23T12:00:00.000Z' }],
    importContactNames: async (file) => {
      importedVCard = file
      return { found: 1, matched: 1, imported: 1 }
    },
    syncContacts: async () => ({ before: 1, after: 3 }),
    sendText: async (to, text) => {
      sentMessage = { to, text }
      return { id: 'mensagem-1', to }
    },
    sendAudio: async (to, audio) => {
      sentAudio = { to, audio }
      return { id: 'audio-1', to, message: { id: 'audio-1', jid: to, kind: 'audio', audioAvailable: true } }
    },
    getAudio: async () => ({ data: Buffer.from('OggS'), mimeType: 'audio/ogg' }),
    getVisual: async (_jid, _id, _fromMe, kind) => ({
      data: Buffer.from(kind === 'sticker' ? 'WEBP' : 'JPEG'),
      mimeType: kind === 'sticker' ? 'image/webp' : 'image/jpeg'
    }),
    sendVisual: async (to, data, kind) => {
      sentVisual = { to, data, kind }
      return { id: `${kind}-1`, to, message: { id: `${kind}-1`, jid: to, kind, visualAvailable: true } }
    },
    listStickers: async () => [{ id: 'a'.repeat(64), timestamp: '2026-12-23T12:00:00.000Z', favorite: true }],
    getStickerSyncStatus: () => ({ observed: 1, saved: 1, lastResult: 'saved', lastAt: '2026-12-23T12:00:00.000Z' }),
    syncStickers: async () => ({ stickers: [{ id: 'a'.repeat(64), favorite: true }], status: { observed: 1, saved: 1, lastResult: 'saved' } }),
    getSticker: async (id) => id === 'a'.repeat(64)
      ? { data: Buffer.from('WEBP'), mimeType: 'image/webp' } : null,
    sendSavedSticker: async (to, id) => id === 'a'.repeat(64)
      ? { id: 'saved-1', to, message: { id: 'saved-1', jid: to, kind: 'sticker', visualAvailable: true } }
      : null
  }

  const server = createApp(whatsapp).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const baseUrl = 'http://127.0.0.1:' + server.address().port
  const controller = new AbortController()

  try {
    const statusResponse = await fetch(baseUrl + '/api/whatsapp/status', {
      headers: { Origin: 'http://localhost:4200' }
    })
    assert.equal(statusResponse.status, 200)
    assert.equal(statusResponse.headers.get('access-control-allow-origin'), 'http://localhost:4200')
    const status = await statusResponse.json()
    assert.equal(status.status, 'awaiting_qr')
    assert.match(status.qrDataUrl, /^data:image\/png;base64,/)

    const preflight = await fetch(baseUrl + '/api/whatsapp/messages', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:4200',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type'
      }
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:4200')

    const invalidResponse = await fetch(baseUrl + '/api/whatsapp/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: 'inválido', text: 'Olá' })
    })
    assert.equal(invalidResponse.status, 400)

    const messageRequest = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '5511999999999', text: '  Olá  ' })
    }
    const disconnectedResponse = await fetch(baseUrl + '/api/whatsapp/messages', messageRequest)
    assert.equal(disconnectedResponse.status, 503)

    connected = true
    const contactsResponse = await fetch(baseUrl + '/api/whatsapp/conversations')
    assert.equal(contactsResponse.status, 200)
    assert.equal((await contactsResponse.json())[0].name, 'Ana')

    const importResponse = await fetch(baseUrl + '/api/whatsapp/contacts/import', {
      method: 'POST', headers: { 'Content-Type': 'text/vcard' },
      body: 'BEGIN:VCARD\nFN:Ana\nTEL:+5511999999999\nEND:VCARD'
    })
    assert.equal(importResponse.status, 200)
    assert.deepEqual(await importResponse.json(), { found: 1, matched: 1, imported: 1 })
    assert.match(importedVCard, /FN:Ana/)

    const syncResponse = await fetch(baseUrl + '/api/whatsapp/contacts/sync', { method: 'POST' })
    assert.equal(syncResponse.status, 200)
    assert.deepEqual(await syncResponse.json(), { before: 1, after: 3 })

    const historyResponse = await fetch(baseUrl + '/api/whatsapp/conversations/5511999999999%40s.whatsapp.net/messages')
    assert.equal(historyResponse.status, 200)
    assert.equal((await historyResponse.json())[0].text, 'Oi')

    const sentResponse = await fetch(baseUrl + '/api/whatsapp/messages', messageRequest)
    assert.equal(sentResponse.status, 201)
    assert.deepEqual(await sentResponse.json(), { id: 'mensagem-1', to: '5511999999999' })
    assert.deepEqual(sentMessage, { to: '5511999999999', text: 'Olá' })

    const jidResponse = await fetch(baseUrl + '/api/whatsapp/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '123456789@lid', text: 'Oi' })
    })
    assert.equal(jidResponse.status, 201)
    assert.equal(sentMessage.to, '123456789@lid')

    const audioResponse = await fetch(baseUrl + '/api/whatsapp/messages/audio?to=123456789%40lid', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm;codecs=opus' },
      body: Buffer.from('audio-gravado')
    })
    assert.equal(audioResponse.status, 201)
    assert.equal((await audioResponse.json()).id, 'audio-1')
    assert.equal(sentAudio.to, '123456789@lid')
    assert.equal(sentAudio.audio.toString(), 'audio-gravado')

    const playback = await fetch(baseUrl + '/api/whatsapp/conversations/123456789%40lid/messages/audio-1/audio?fromMe=0')
    assert.equal(playback.status, 200)
    assert.match(playback.headers.get('content-type'), /audio\/ogg/)
    assert.equal(Buffer.from(await playback.arrayBuffer()).toString(), 'OggS')

    for (const kind of ['image', 'sticker']) {
      const upload = await fetch(`${baseUrl}/api/whatsapp/messages/${kind}?to=123456789%40lid`, {
        method: 'POST', headers: { 'Content-Type': 'image/png' }, body: Buffer.from('PNG')
      })
      assert.equal(upload.status, 201)
      assert.equal((await upload.json()).message.kind, kind)
      assert.deepEqual(sentVisual, { to: '123456789@lid', data: Buffer.from('PNG'), kind })
      const visual = await fetch(`${baseUrl}/api/whatsapp/conversations/123456789%40lid/messages/${kind}-1/visual?fromMe=0&kind=${kind}`)
      assert.equal(visual.status, 200)
      assert.equal(visual.headers.get('content-type'), kind === 'sticker' ? 'image/webp' : 'image/jpeg')
      assert.equal(visual.headers.get('x-content-type-options'), 'nosniff')
    }

    const stickers = await fetch(`${baseUrl}/api/whatsapp/stickers`)
    assert.equal(stickers.status, 200)
    assert.equal((await stickers.json()).length, 1)
    const stickerSync = await fetch(`${baseUrl}/api/whatsapp/stickers/sync-status`)
    assert.equal(stickerSync.status, 200)
    assert.equal((await stickerSync.json()).saved, 1)
    const syncStickers = await fetch(`${baseUrl}/api/whatsapp/stickers/sync`, { method: 'POST' })
    assert.equal(syncStickers.status, 200)
    assert.equal((await syncStickers.json()).stickers[0].favorite, true)
    const stickerImage = await fetch(`${baseUrl}/api/whatsapp/stickers/${'a'.repeat(64)}/image`)
    assert.equal(stickerImage.status, 200)
    assert.equal(stickerImage.headers.get('content-type'), 'image/webp')
    assert.equal(Buffer.from(await stickerImage.arrayBuffer()).toString(), 'WEBP')
    const savedSticker = await fetch(`${baseUrl}/api/whatsapp/stickers/${'a'.repeat(64)}/send?to=123456789%40lid`, { method: 'POST' })
    assert.equal(savedSticker.status, 201)
    assert.equal((await savedSticker.json()).message.kind, 'sticker')
    const missingSticker = await fetch(`${baseUrl}/api/whatsapp/stickers/${'b'.repeat(64)}/send?to=123456789%40lid`, { method: 'POST' })
    assert.equal(missingSticker.status, 404)

    const stream = await fetch(baseUrl + '/api/whatsapp/events', { signal: controller.signal })
    assert.equal(stream.headers.get('content-type'), 'text/event-stream; charset=utf-8')
    const reader = stream.body.getReader()
    const first = new TextDecoder().decode((await reader.read()).value)
    assert.match(first, /event: status/)

    events.emit('message', { from: '5511999999999@s.whatsapp.net', text: 'Oi' })
    const second = new TextDecoder().decode((await reader.read()).value)
    assert.match(second, /event: message/)
    assert.match(second, /"text":"Oi"/)
  } finally {
    controller.abort()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})
