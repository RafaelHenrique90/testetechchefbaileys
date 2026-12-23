import { EventEmitter } from 'node:events'
import makeWASocket, {
  DisconnectReason,
  jidNormalizedUser,
  normalizeMessageContent,
  useMultiFileAuthState
} from '@whiskeysockets/baileys'
import qrcode from 'qrcode-terminal'
import { convertToVoiceNote } from './AudioService.js'
import { parseVCardContacts } from './ContactImportService.js'
import { prepareImage } from './ImageService.js'
import { normalizeContactJid, WhatsAppStore } from './WhatsAppStore.js'

export class WhatsAppService {
  #socket
  #connectionStatus = 'starting'
  #currentQr = null
  #store = new WhatsAppStore()
  #pendingMedia = new Set()
  #historyMediaQueue = Promise.resolve()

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

  listConversations() {
    return this.#store.listConversations()
  }

  listMessages(jid) {
    return this.#store.listMessages(jid)
  }

  async importContactNames(file) {
    const contacts = parseVCardContacts(file)
    const { matched, imported } = await this.#store.importContactNames(contacts)
    if (imported) this.events.emit('sync', {})
    return { found: contacts.length, matched, imported }
  }

  async getAudio(jid, id, fromMe) {
    return this.#store.readAudio(jid, id, fromMe)
  }

  async getVisual(jid, id, fromMe, kind) {
    return this.#store.readVisual(jid, id, fromMe, kind)
  }

  async sendText(to, text) {
    if (!this.isConnected()) {
      throw new Error('WhatsApp não está conectado.')
    }

    const jid = /^\d{8,15}$/.test(to) ? `${to}@s.whatsapp.net` : normalizeContactJid(to)
    if (!jid) throw new Error('Contato inválido.')
    const message = await this.#socket.sendMessage(jid, { text })
    const [saved] = this.#store.upsertMessages(message ? [message] : [])
    if (saved) {
      this.events.emit('message', saved)
      this.events.emit('sync', {})
    }
    return { id: message?.key?.id ?? null, to: jid, message: saved ?? null }
  }

  async sendAudio(to, input) {
    if (!this.isConnected()) throw new Error('WhatsApp não está conectado.')
    const jid = normalizeContactJid(to)
    if (!jid) throw new Error('Contato inválido.')
    const audio = await convertToVoiceNote(input)
    const message = await this.#socket.sendMessage(jid, {
      audio,
      mimetype: 'audio/ogg; codecs=opus',
      ptt: true
    })
    const [saved] = this.#store.upsertMessages(message ? [message] : [])
    const ready = saved
      ? await this.#store.saveAudio(saved.jid, saved.id, saved.fromMe, audio, 'audio/ogg')
      : null
    if (ready) {
      this.events.emit('message', ready)
      this.events.emit('sync', {})
    }
    return { id: message?.key?.id ?? null, to: jid, message: ready }
  }

  async sendVisual(to, input, kind) {
    if (!this.isConnected()) throw new Error('WhatsApp não está conectado.')
    const jid = normalizeContactJid(to)
    if (!jid) throw new Error('Contato inválido.')
    const visual = await prepareImage(input, kind)
    const message = await this.#socket.sendMessage(jid, { [kind]: visual.data })
    const [added] = this.#store.upsertMessages(message ? [message] : [])
    const saved = added ?? this.#store.listMessages(jid)?.find((item) =>
      item.id === message?.key?.id && item.fromMe === Boolean(message?.key?.fromMe))
    const ready = saved
      ? await this.#store.saveVisual(saved.jid, saved.id, saved.fromMe, kind, visual.data, visual.mimeType)
      : null
    if (ready) {
      this.events.emit('message', ready)
      this.events.emit('sync', {})
    }
    return { id: message?.key?.id ?? null, to: jid, message: ready }
  }

  async #cacheAudio(message) {
    const audioMessage = normalizeMessageContent(message.message)?.audioMessage
    const jid = normalizeContactJid(message.key?.remoteJid)
    const id = message.key?.id
    if (!audioMessage || !jid || !id || Number(audioMessage.fileLength) > 20 * 1024 * 1024) return
    const fromMe = Boolean(message.key.fromMe)
    const key = `${jid}:${id}:${fromMe}`
    if (this.#pendingMedia.has(key) || this.#store.hasAudio(jid, id, fromMe)) return
    this.#pendingMedia.add(key)
    try {
      const audio = await this.#socket.downloadMediaMessage(message, 'buffer', {})
      if (audio.length > 20 * 1024 * 1024) throw new Error('Áudio recebido maior que 20 MB.')
      const saved = await this.#store.saveAudio(jid, id, fromMe, audio,
        audioMessage.mimetype || 'audio/ogg')
      if (saved) {
        this.events.emit('message', saved)
        this.events.emit('sync', {})
      }
    } catch (error) {
      console.error('Não foi possível baixar um áudio do WhatsApp:', error)
    } finally {
      this.#pendingMedia.delete(key)
    }
  }

  async #cacheVisual(message) {
    const content = normalizeMessageContent(message.message)
    const kind = content?.imageMessage ? 'image' : content?.stickerMessage ? 'sticker' : null
    const media = kind === 'image' ? content.imageMessage : content?.stickerMessage
    const jid = normalizeContactJid(message.key?.remoteJid)
    const id = message.key?.id
    if (!kind || !jid || !id || Number(media.fileLength) > 10 * 1024 * 1024) return
    const mimeType = kind === 'sticker' ? 'image/webp' : (media.mimetype || 'image/jpeg')
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) return
    const fromMe = Boolean(message.key.fromMe)
    const key = `${jid}:${id}:${fromMe}:${kind}`
    if (this.#pendingMedia.has(key) || this.#store.hasVisual(jid, id, fromMe, kind)) return
    this.#pendingMedia.add(key)
    try {
      const data = await this.#socket.downloadMediaMessage(message, 'buffer', {})
      if (data.length > 10 * 1024 * 1024) throw new Error('Imagem recebida maior que 10 MB.')
      const saved = await this.#store.saveVisual(jid, id, fromMe, kind, data, mimeType)
      if (saved) {
        this.events.emit('message', saved)
        this.events.emit('sync', {})
      }
    } catch (error) {
      console.error('Não foi possível baixar uma imagem do WhatsApp:', error)
    } finally {
      this.#pendingMedia.delete(key)
    }
  }

  async start() {
    await this.#store.load()
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys')
    if (state.creds.me?.id) await this.#store.setAccount(state.creds.me.id)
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
        void this.#store.setAccount(jidNormalizedUser(socket.user?.id)).then(() => {
          this.events.emit('sync', {})
        })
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

    socket.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings }) => {
      for (const { lid, pn } of lidPnMappings ?? []) this.#store.linkLid(lid, pn)
      this.#store.upsertContacts(contacts)
      this.#store.upsertChats(chats)
      this.#store.upsertMessages(messages)
      for (const message of messages) {
        const content = normalizeMessageContent(message.message)
        if (!content?.audioMessage && !content?.imageMessage && !content?.stickerMessage) continue
        this.#historyMediaQueue = this.#historyMediaQueue.then(() =>
          content.audioMessage ? this.#cacheAudio(message) : this.#cacheVisual(message))
      }
      this.events.emit('sync', {})
    })

    socket.ev.on('contacts.upsert', (contacts) => {
      if (this.#store.upsertContacts(contacts)) this.events.emit('sync', {})
    })
    socket.ev.on('contacts.update', (contacts) => {
      if (this.#store.upsertContacts(contacts)) this.events.emit('sync', {})
    })
    socket.ev.on('lid-mapping.update', ({ lid, pn }) => {
      this.#store.linkLid(lid, pn)
      this.events.emit('sync', {})
    })
    socket.ev.on('chats.upsert', (chats) => {
      if (this.#store.upsertChats(chats)) this.events.emit('sync', {})
    })
    socket.ev.on('chats.update', (chats) => {
      if (this.#store.upsertChats(chats)) this.events.emit('sync', {})
    })

    socket.ev.on('messages.upsert', ({ type, messages }) => {
      const added = this.#store.upsertMessages(messages)
      for (const message of messages) {
        const content = normalizeMessageContent(message.message)
        if (content?.audioMessage) void this.#cacheAudio(message)
        else if (content?.imageMessage || content?.stickerMessage) void this.#cacheVisual(message)
      }
      if (!added.length) return
      if (type === 'notify') {
        for (const message of added) this.events.emit('message', message)
      }
      this.events.emit('sync', {})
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
