import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import makeWASocket, {
  DEFAULT_CONNECTION_CONFIG,
  DisconnectReason,
  downloadContentFromMessage,
  extractSyncdPatches,
  jidNormalizedUser,
  newLTHashState,
  normalizeMessageContent,
  S_WHATSAPP_NET,
  useMultiFileAuthState
} from '@whiskeysockets/baileys'
import { applyAppStatePage } from '@whiskeysockets/baileys/lib/Utils/app-state.js'
import qrcode from 'qrcode-terminal'
import { convertToVoiceNote } from './AudioService.js'
import { parseVCardContacts } from './ContactImportService.js'
import { prepareImage } from './ImageService.js'
import { watchStickerActions } from './StickerSyncLogger.js'
import { normalizeContactJid, WhatsAppStore } from './WhatsAppStore.js'

export class WhatsAppService {
  #socket
  #authKeys
  #connectionStatus = 'starting'
  #currentQr = null
  #store = new WhatsAppStore()
  #pendingMedia = new Set()
  #historyMediaQueue = Promise.resolve()
  #favoriteQueue = Promise.resolve()
  #favoriteSync = { observed: 0, saved: 0, lastResult: 'waiting', lastAt: null }
  #contactsSync = null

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

  async syncContacts() {
    if (!this.isConnected()) throw new Error('WhatsApp não está conectado.')
    if (this.#contactsSync) return this.#contactsSync
    this.#contactsSync = (async () => {
      const before = this.#store.listConversations().length
      await this.#socket.resyncAppState(['critical_unblock_low'], true)
      await this.#store.flush()
      const after = this.#store.listConversations().length
      if (after !== before) this.events.emit('sync', {})
      return { before, after }
    })()
    try {
      return await this.#contactsSync
    } finally {
      this.#contactsSync = null
    }
  }

  async getAudio(jid, id, fromMe) {
    return this.#store.readAudio(jid, id, fromMe)
  }

  async getVisual(jid, id, fromMe, kind) {
    return this.#store.readVisual(jid, id, fromMe, kind)
  }

  async listStickers() {
    return this.#store.listStickers()
  }

  async getSticker(id) {
    return this.#store.readSticker(id)
  }

  getStickerSyncStatus() {
    return { ...this.#favoriteSync }
  }

  async syncStickers() {
    if (!this.isConnected()) throw new Error('WhatsApp desconectado.')
    await this.#socket.resyncAppState(['regular_low'], false)
    await this.#syncFavoriteSnapshot()
    await this.#favoriteQueue
    return { stickers: await this.#store.listStickers(), status: this.getStickerSyncStatus() }
  }

  async #syncFavoriteSnapshot() {
    let state = newLTHashState()
    let found = 0
    for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
      const reply = await this.#socket.query({
        tag: 'iq',
        attrs: { to: S_WHATSAPP_NET, xmlns: 'w:sync:app:state', type: 'set' },
        content: [{ tag: 'sync', attrs: {}, content: [{
          tag: 'collection',
          attrs: { name: 'regular_low', version: String(state.version), return_snapshot: String(pageNumber === 0) }
        }] }]
      })
      const page = (await extractSyncdPatches(reply, {}, undefined)).regular_low
      if (!page) throw new Error('Snapshot de favoritas indisponível.')
      const next = await applyAppStatePage('regular_low', page, state,
        ids => this.#authKeys.get('app-state-sync-key', ids), {}, undefined,
        { snapshot: false, patch: false }, -1)
      state = next.state
      for (const mutation of Object.values(next.mutations)) {
        const action = mutation.syncAction?.value?.stickerAction
        if (action?.isFavorite && ++found <= 100) this.#onStickerAction(action)
      }
      if (!page.hasMorePatches) return
    }
    throw new Error('Snapshot de favoritas incompleto.')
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
    return this.#sendPreparedVisual(jid, visual, kind)
  }

  async sendSavedSticker(to, id) {
    if (!this.isConnected()) throw new Error('WhatsApp desconectado.')
    const jid = normalizeContactJid(to)
    if (!jid) throw new Error('Contato inválido.')
    const sticker = await this.#store.readSticker(id)
    if (!sticker) return null
    return this.#sendPreparedVisual(jid, sticker, 'sticker')
  }

  async #sendPreparedVisual(jid, visual, kind) {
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

  #onStickerAction(action) {
    this.#favoriteSync.observed++
    this.#favoriteSync.lastAt = new Date().toISOString()
    this.#favoriteQueue = this.#favoriteQueue.then(() => this.#cacheFavoriteSticker(action))
      .catch((error) => {
        this.#favoriteSync.lastResult = 'download_failed'
        console.error('Não foi possível sincronizar uma figurinha favorita:', error)
      })
  }

  async #cacheFavoriteSticker(action) {
    const identity = action.imageHash ||
      (action.fileEncSha256?.length ? Buffer.from(action.fileEncSha256).toString('hex') : '') ||
      action.directPath || action.url
    if (!identity || typeof action.isFavorite !== 'boolean') {
      this.#favoriteSync.lastResult = 'metadata_missing'
      return
    }
    const key = createHash('sha256').update(identity).digest('hex')
    if (!action.isFavorite) {
      if (await this.#store.removeFavoriteSticker(key)) this.events.emit('sync', {})
      this.#favoriteSync.lastResult = 'removed'
      return
    }
    if (this.#store.hasFavoriteSticker(key)) return
    if (action.isLottie || (action.mimetype && action.mimetype !== 'image/webp') ||
      Number(action.fileLength) > 10 * 1024 * 1024 ||
      !action.mediaKey?.length || !(action.directPath || action.url)) {
      this.#favoriteSync.lastResult = 'unsupported_media'
      return
    }
    const stream = await downloadContentFromMessage(action, 'sticker')
    const chunks = []
    let size = 0
    for await (const chunk of stream) {
      size += chunk.length
      if (size > 10 * 1024 * 1024) {
        stream.destroy()
        throw new Error('Figurinha favorita maior que 10 MB.')
      }
      chunks.push(chunk)
    }
    const data = Buffer.concat(chunks)
    if (data.length < 12 || data.toString('ascii', 0, 4) !== 'RIFF' ||
      data.toString('ascii', 8, 12) !== 'WEBP') {
      this.#favoriteSync.lastResult = 'invalid_webp'
      return
    }
    await this.#store.saveFavoriteSticker(key, data)
    this.#favoriteSync.saved++
    this.#favoriteSync.lastResult = 'saved'
    this.events.emit('sync', {})
  }

  async start() {
    await this.#store.load()
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys')
    this.#authKeys = state.keys
    if (state.creds.me?.id) await this.#store.setAccount(state.creds.me.id)
    const logger = watchStickerActions(DEFAULT_CONNECTION_CONFIG.logger,
      (action) => this.#onStickerAction(action))
    const socket = makeWASocket({ auth: state, autoConnect: false, logger })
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
