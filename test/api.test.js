import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import test from 'node:test'
import { createApp } from '../src/app.js'

test('a API fornece status, eventos e envio de texto ao Angular', async () => {
  const events = new EventEmitter()
  let connected = false
  let sentMessage
  const whatsapp = {
    events,
    getStatus: () => ({ status: 'awaiting_qr', qr: 'qr-de-teste' }),
    isConnected: () => connected,
    sendText: async (to, text) => {
      sentMessage = { to, text }
      return { id: 'mensagem-1', to }
    }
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
    const sentResponse = await fetch(baseUrl + '/api/whatsapp/messages', messageRequest)
    assert.equal(sentResponse.status, 201)
    assert.deepEqual(await sentResponse.json(), { id: 'mensagem-1', to: '5511999999999' })
    assert.deepEqual(sentMessage, { to: '5511999999999', text: 'Olá' })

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
