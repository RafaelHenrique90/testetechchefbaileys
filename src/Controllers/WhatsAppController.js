import { Router } from 'express'
import { parseSendTextRequest, toStatusDto } from '../Dto/WhatsAppDto.js'

export function createWhatsAppController(whatsAppService) {
  const router = Router()

  router.get('/status', async (_request, response) => {
    response.set('Cache-Control', 'no-store')
    response.json(await toStatusDto(whatsAppService.getStatus()))
  })

  router.post('/messages', async (request, response) => {
    const sendRequest = parseSendTextRequest(request.body)

    if (!sendRequest) {
      response.status(400).json({ error: 'Informe to (número com código do país) e text (1 a 4096 caracteres).' })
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
