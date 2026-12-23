import express from 'express'
import cors from 'cors'
import { createWhatsAppController } from './Controllers/WhatsAppController.js'
import { createWhatsAppEventsHub } from './Hubs/WhatsAppEventsHub.js'

const allowedOrigins = ['http://localhost:4200', 'http://127.0.0.1:4200']

export function createApp(whatsAppService) {
  const app = express()

  app.disable('x-powered-by')
  app.use(cors({ origin: allowedOrigins }))
  app.use(express.json({ limit: '10kb' }))

  app.use('/api/whatsapp', createWhatsAppController(whatsAppService))
  app.get('/api/whatsapp/events', createWhatsAppEventsHub(whatsAppService))

  return app
}
