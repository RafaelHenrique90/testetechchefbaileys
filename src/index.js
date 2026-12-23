import { createApp } from './app.js'
import { WhatsAppService } from './Service/WhatsAppService.js'

const port = Number(process.env.PORT ?? 3000)

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT deve ser um número entre 1 e 65535.')
}

const whatsAppService = new WhatsAppService()
const app = createApp(whatsAppService)

app.listen(port, '127.0.0.1', (error) => {
  if (error) {
    console.error('Não foi possível iniciar a API:', error)
    process.exitCode = 1
    return
  }

  console.log(`API disponível em http://127.0.0.1:${port}`)
  void whatsAppService.start().catch((startError) => {
    console.error('Não foi possível iniciar o WhatsApp:', startError)
  })
})
