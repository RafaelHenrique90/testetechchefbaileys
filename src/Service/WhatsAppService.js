import { EventEmitter } from 'node:events'
import makeWASocket, {
  DisconnectReason,
  normalizeMessageContent,
  useMultiFileAuthState
} from '@whiskeysockets/baileys'
import qrcode from 'qrcode-terminal'

export class WhatsAppService {
  #socket
  #connectionStatus = 'starting'
  #currentQr = null

  events = new EventEmitter()

  #updateStatus(status, qr = null) {
    this.#connectionStatus = status
    this.#currentQr = qr
    this.events.emit('status', { status })
  }

  getStatus() {
    return { status: this.#connectionStatus, qr: this.#currentQr }
  }

  isConnected() {
    return this.#connectionStatus === 'connected' && this.#socket?.status === 'open'
  }

  async sendText(to, text) {
    if (!this.isConnected()) {
      throw new Error('WhatsApp não está conectado.')
    }

    const message = await this.#socket.sendMessage(`${to}@s.whatsapp.net`, { text })
    return { id: message?.key?.id ?? null, to }
  }

  async start() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys')
    const socket = makeWASocket({ auth: state, autoConnect: false })
    this.#socket = socket

    socket.ev.on('creds.update', saveCreds)

    socket.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        this.#updateStatus('awaiting_qr', qr)
        console.log('Escaneie o QR Code em WhatsApp > Dispositivos conectados > Conectar dispositivo:')
        qrcode.generate(qr, { small: true })
      }

      if (connection === 'connecting' && !qr) {
        this.#updateStatus('connecting')
      } else if (connection === 'open') {
        this.#updateStatus('connected')
        console.log('WhatsApp conectado.')
      } else if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode
        const loggedOut = statusCode === DisconnectReason.loggedOut
        this.#updateStatus(loggedOut ? 'logged_out' : 'disconnected')
        console.log(loggedOut
          ? 'Sessão encerrada. Remova auth_info_baileys e conecte novamente.'
          : 'Conexão encerrada; aguardando reconexão do Baileys.')
      }
    })

    socket.ev.on('messages.upsert', ({ type, messages }) => {
      if (type !== 'notify') return

      for (const message of messages) {
        if (message.key.fromMe || !message.key.remoteJid) continue

        const content = normalizeMessageContent(message.message)
        this.events.emit('message', {
          id: message.key.id ?? null,
          from: message.key.remoteJid,
          text: content?.conversation ?? content?.extendedTextMessage?.text ?? '',
          receivedAt: new Date().toISOString()
        })
      }
    })

    this.#updateStatus('connecting')
    void socket.connect().catch((error) => {
      if (this.#connectionStatus !== 'logged_out') {
        this.#updateStatus('disconnected')
        console.error('Falha na conexão com o WhatsApp:', error)
      }
    })
  }
}
