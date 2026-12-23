import express, { Router } from 'express'
import { parseSendTextRequest, toStatusDto } from '../Dto/WhatsAppDto.js'
import { InvalidAudioError } from '../Service/AudioService.js'
import { InvalidVCardError } from '../Service/ContactImportService.js'
import { InvalidImageError } from '../Service/ImageService.js'
import { normalizeContactJid } from '../Service/WhatsAppStore.js'

export function createWhatsAppController(whatsAppService) {
  const router = Router()

  router.get('/status', async (_request, response) => {
    response.set('Cache-Control', 'no-store')
    response.json(await toStatusDto(whatsAppService.getStatus()))
  })

  router.get('/conversations', (_request, response) => {
    response.set('Cache-Control', 'no-store')
    response.json(whatsAppService.isConnected() ? whatsAppService.listConversations() : [])
  })

  router.post('/contacts/sync', async (_request, response) => {
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp não está conectado.' })
      return
    }
    try {
      response.json(await whatsAppService.syncContacts())
    } catch (error) {
      console.error('Falha ao sincronizar contatos:', error)
      response.status(502).json({ error: 'Não foi possível sincronizar os contatos pelo WhatsApp.' })
    }
  })

  router.post('/contacts/import', express.text({ type: 'text/vcard', limit: '5mb' }), async (request, response) => {
    if (typeof request.body !== 'string' || !request.body.trim()) {
      response.status(400).json({ error: 'Selecione um arquivo de contatos .vcf.' })
      return
    }
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp não está conectado.' })
      return
    }
    try {
      response.json(await whatsAppService.importContactNames(request.body))
    } catch (error) {
      if (error instanceof InvalidVCardError) {
        response.status(422).json({ error: error.message })
        return
      }
      console.error('Falha ao importar contatos:', error)
      response.status(500).json({ error: 'Não foi possível importar os contatos.' })
    }
  })

  router.get('/conversations/:jid/messages', (request, response) => {
    if (!normalizeContactJid(request.params.jid)) {
      response.status(400).json({ error: 'Contato inválido.' })
      return
    }
    response.set('Cache-Control', 'no-store')
    response.json(whatsAppService.isConnected() ? whatsAppService.listMessages(request.params.jid) : [])
  })

  router.get('/conversations/:jid/messages/:id/audio', async (request, response) => {
    if (!normalizeContactJid(request.params.jid) || !['0', '1'].includes(request.query.fromMe)) {
      response.status(400).json({ error: 'Mensagem de áudio inválida.' })
      return
    }
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp não está conectado.' })
      return
    }
    try {
      const audio = await whatsAppService.getAudio(
        request.params.jid, request.params.id, request.query.fromMe === '1')
      if (!audio) {
        response.status(404).json({ error: 'Áudio não disponível.' })
        return
      }
      response.set('Cache-Control', 'private, no-store')
      response.set('Content-Type', audio.mimeType)
      response.send(audio.data)
    } catch (error) {
      console.error('Falha ao abrir áudio:', error)
      response.status(500).json({ error: 'Não foi possível abrir o áudio.' })
    }
  })

  router.get('/conversations/:jid/messages/:id/visual', async (request, response) => {
    const { jid, id } = request.params
    const { fromMe, kind } = request.query
    if (!normalizeContactJid(jid) || !['0', '1'].includes(fromMe) ||
      !['image', 'sticker'].includes(kind)) {
      response.status(400).json({ error: 'Imagem inválida.' })
      return
    }
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp não está conectado.' })
      return
    }
    try {
      const visual = await whatsAppService.getVisual(jid, id, fromMe === '1', kind)
      if (!visual) {
        response.status(404).json({ error: 'Imagem não disponível.' })
        return
      }
      response.set('Cache-Control', 'private, no-store')
      response.set('X-Content-Type-Options', 'nosniff')
      response.set('Content-Type', visual.mimeType)
      response.send(visual.data)
    } catch (error) {
      console.error('Falha ao abrir imagem:', error)
      response.status(500).json({ error: 'Não foi possível abrir a imagem.' })
    }
  })

  router.get('/stickers', async (_request, response) => {
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp desconectado.' })
      return
    }
    try {
      response.set('Cache-Control', 'private, no-store')
      response.json(await whatsAppService.listStickers())
    } catch (error) {
      console.error('Falha ao listar figurinhas:', error)
      response.status(500).json({ error: 'Não foi possível listar as figurinhas.' })
    }
  })

  router.get('/stickers/sync-status', (_request, response) => {
    response.set('Cache-Control', 'no-store')
    response.json(whatsAppService.getStickerSyncStatus())
  })

  router.post('/stickers/sync', async (_request, response) => {
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp desconectado.' })
      return
    }
    try {
      response.set('Cache-Control', 'no-store')
      response.json(await whatsAppService.syncStickers())
    } catch (error) {
      console.error('Falha ao sincronizar favoritas:', error)
      response.status(502).json({ error: 'Não foi possível sincronizar as favoritas.' })
    }
  })

  router.get('/stickers/:id/image', async (request, response) => {
    if (!/^[0-9a-f]{64}$/.test(request.params.id)) {
      response.status(400).json({ error: 'Figurinha inválida.' })
      return
    }
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp desconectado.' })
      return
    }
    try {
      const sticker = await whatsAppService.getSticker(request.params.id)
      if (!sticker) {
        response.status(404).json({ error: 'Figurinha indisponível.' })
        return
      }
      response.set('Cache-Control', 'private, no-store')
      response.set('X-Content-Type-Options', 'nosniff')
      response.type('image/webp').send(sticker.data)
    } catch (error) {
      console.error('Falha ao abrir figurinha:', error)
      response.status(500).json({ error: 'Não foi possível abrir a figurinha.' })
    }
  })

  router.post('/stickers/:id/send', async (request, response) => {
    const to = normalizeContactJid(request.query.to)
    if (!to || !/^[0-9a-f]{64}$/.test(request.params.id)) {
      response.status(400).json({ error: 'Contato ou figurinha inválida.' })
      return
    }
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp desconectado.' })
      return
    }
    try {
      const sent = await whatsAppService.sendSavedSticker(to, request.params.id)
      if (!sent) {
        response.status(404).json({ error: 'Figurinha indisponível.' })
        return
      }
      response.status(201).json(sent)
    } catch (error) {
      console.error('Falha ao enviar figurinha:', error)
      response.status(502).json({ error: 'Não foi possível enviar a figurinha.' })
    }
  })

  router.post(['/messages/image', '/messages/sticker'], express.raw({ type: 'image/*', limit: '10mb' }), async (request, response) => {
    const kind = request.path.endsWith('/sticker') ? 'sticker' : 'image'
    const to = normalizeContactJid(request.query.to)
    if (!to || !Buffer.isBuffer(request.body) || !request.body.length) {
      response.status(400).json({ error: 'Selecione um contato e uma imagem válida.' })
      return
    }
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp não está conectado.' })
      return
    }
    try {
      const sent = await whatsAppService.sendVisual(to, request.body, kind)
      response.status(201).json(sent)
    } catch (error) {
      if (error instanceof InvalidImageError) {
        response.status(422).json({ error: error.message })
        return
      }
      console.error('Falha ao enviar imagem:', error)
      response.status(502).json({ error: 'Não foi possível enviar a imagem.' })
    }
  })

  router.post('/messages/audio', express.raw({ type: 'audio/*', limit: '10mb' }), async (request, response) => {
    const to = normalizeContactJid(request.query.to)
    if (!to || !Buffer.isBuffer(request.body) || !request.body.length) {
      response.status(400).json({ error: 'Selecione um contato e grave um áudio válido.' })
      return
    }
    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp não está conectado.' })
      return
    }
    try {
      const sent = await whatsAppService.sendAudio(to, request.body)
      response.status(201).json(sent)
    } catch (error) {
      if (error instanceof InvalidAudioError) {
        response.status(422).json({ error: 'O áudio gravado não pôde ser convertido.' })
        return
      }
      console.error('Falha ao enviar áudio:', error)
      response.status(502).json({ error: 'Não foi possível enviar o áudio.' })
    }
  })

  router.post('/messages', async (request, response) => {
    const sendRequest = parseSendTextRequest(request.body)

    if (!sendRequest) {
      response.status(400).json({ error: 'Informe o contato selecionado e uma mensagem de 1 a 4096 caracteres.' })
      return
    }

    if (!whatsAppService.isConnected()) {
      response.status(503).json({ error: 'WhatsApp não está conectado.' })
      return
    }

    try {
      const sent = await whatsAppService.sendText(sendRequest.to, sendRequest.text)
      response.status(201).json(sent)
    } catch (error) {
      console.error('Falha ao enviar mensagem:', error)
      response.status(502).json({ error: 'Não foi possível enviar a mensagem.' })
    }
  })

  return router
}
