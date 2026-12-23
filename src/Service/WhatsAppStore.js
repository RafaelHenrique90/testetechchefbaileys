import { readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { jidNormalizedUser, normalizeMessageContent } from '@whiskeysockets/baileys'

const individualJid = /^\d+@(s\.whatsapp\.net|lid)$/

export function normalizeContactJid(value) {
  if (typeof value !== 'string') return null
  const jid = jidNormalizedUser(value)
  return individualJid.test(jid) ? jid : null
}

function timestampToIso(value) {
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000).toISOString()
    : new Date().toISOString()
}

function messageText(message) {
  const content = normalizeMessageContent(message)
  return content?.conversation ?? content?.extendedTextMessage?.text ??
    content?.imageMessage?.caption ?? content?.videoMessage?.caption ??
    content?.documentMessage?.caption ?? ''
}

function messageKind(message) {
  const content = normalizeMessageContent(message)
  if (content?.imageMessage) return 'image'
  if (content?.videoMessage) return 'video'
  if (content?.audioMessage) return 'audio'
  if (content?.documentMessage) return 'document'
  if (content?.stickerMessage) return 'sticker'
  return messageText(message) ? 'text' : 'other'
}

function publicMessage(item) {
  const { audioFile, visualFile, stickerHash, ...result } = item
  return result
}

export class WhatsAppStore {
  #file
  #data = { accountId: null, aliases: {}, contacts: {}, chats: {}, messages: {}, favoriteStickers: {} }
  #pending = Promise.resolve()

  constructor(file = resolve('data/whatsapp.json')) {
    this.#file = file
  }

  async load() {
    try {
      const saved = JSON.parse(await readFile(this.#file, 'utf8'))
      this.#data = {
        accountId: saved.accountId ?? null,
        aliases: saved.aliases ?? {},
        contacts: saved.contacts ?? {},
        chats: saved.chats ?? {},
        messages: saved.messages ?? {},
        favoriteStickers: saved.favoriteStickers ?? {}
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }

  async flush() {
    await this.#pending
  }

  #save() {
    const snapshot = JSON.stringify(this.#data)
    this.#pending = this.#pending.then(async () => {
      await mkdir(dirname(this.#file), { recursive: true })
      await writeFile(`${this.#file}.tmp`, snapshot)
      await rename(`${this.#file}.tmp`, this.#file)
    }).catch((error) => {
      console.error('Falha ao salvar conversas:', error)
    })
    return this.#pending
  }

  #resolve(jid) {
    let current = jid
    const seen = new Set()
    while (this.#data.aliases[current] && !seen.has(current)) {
      seen.add(current)
      current = this.#data.aliases[current]
    }
    return current
  }

  #link(from, to) {
    from = this.#resolve(from)
    to = this.#resolve(to)
    if (from === to) return
    this.#data.aliases[from] = to
    const fromContact = this.#data.contacts[from] ?? {}
    const toContact = this.#data.contacts[to] ?? {}
    this.#data.contacts[to] = { ...fromContact, ...toContact }
    for (const field of ['name', 'notify', 'verifiedName', 'importedName']) {
      this.#data.contacts[to][field] = toContact[field] || fromContact[field] || null
    }
    this.#data.contacts[to].phoneNumber = toContact.phoneNumber || fromContact.phoneNumber ||
      (to.endsWith('@s.whatsapp.net') ? to : from.endsWith('@s.whatsapp.net') ? from : null)
    delete this.#data.contacts[from]
    this.#data.chats[to] = { ...this.#data.chats[from], ...this.#data.chats[to] }
    delete this.#data.chats[from]
    const existing = this.#data.messages[to] ?? []
    const moved = (this.#data.messages[from] ?? []).map((item) => ({ ...item, jid: to }))
    const combined = new Map()
    for (const item of [...existing, ...moved]) {
      const key = `${item.id}:${item.fromMe}`
      if (!combined.get(key)?.audioAvailable && !combined.get(key)?.visualAvailable ||
        item.audioAvailable || item.visualAvailable) combined.set(key, item)
    }
    this.#data.messages[to] = [...combined.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    delete this.#data.messages[from]
  }

  setAccount(jid) {
    if (!jid) return Promise.resolve()
    const accountId = jidNormalizedUser(jid)
    if (this.#data.accountId && this.#data.accountId !== accountId) {
      this.#data = { accountId, aliases: {}, contacts: {}, chats: {}, messages: {}, favoriteStickers: {} }
    } else {
      this.#data.accountId = accountId
    }
    return this.#save()
  }

  linkLid(lid, phoneNumber) {
    const lidJid = normalizeContactJid(lid)
    const phoneJid = normalizeContactJid(phoneNumber)
    if (!lidJid?.endsWith('@lid') || !phoneJid?.endsWith('@s.whatsapp.net')) return
    this.#link(phoneJid, lidJid)
    void this.#save()
  }

  upsertContacts(contacts) {
    let changed = false
    for (const contact of contacts) {
      const id = normalizeContactJid(contact.id)
      if (!id) continue
      const lid = normalizeContactJid(contact.lid)
      const phoneNumber = normalizeContactJid(contact.phoneNumber)
      const canonical = this.#resolve(lid ?? id)
      for (const alias of [id, lid, phoneNumber]) {
        if (alias) this.#link(alias, canonical)
      }
      const previous = this.#data.contacts[canonical] ?? {}
      const updates = Object.fromEntries(
        ['name', 'notify', 'verifiedName', 'username'].filter((key) =>
          typeof contact[key] === 'string' && contact[key].trim()).map((key) => [key, contact[key].trim()])
      )
      this.#data.contacts[canonical] = {
        ...previous, ...updates, id: canonical,
        phoneNumber: phoneNumber ?? previous.phoneNumber ??
          (id.endsWith('@s.whatsapp.net') ? id : null)
      }
      changed = true
    }
    if (changed) void this.#save()
    return changed
  }

  upsertChats(chats) {
    let changed = false
    for (const chat of chats) {
      const id = normalizeContactJid(chat.id)
      if (!id) continue
      const jid = this.#resolve(id)
      const previous = this.#data.chats[jid] ?? {}
      this.#data.chats[jid] = {
        id: jid,
        timestamp: chat.conversationTimestamp
          ? timestampToIso(chat.conversationTimestamp) : previous.timestamp ?? null
      }
      changed = true
    }
    if (changed) void this.#save()
    return changed
  }

  async importContactNames(entries) {
    let imported = 0
    let matched = 0
    for (const { phone, name } of entries) {
      const jid = normalizeContactJid(`${phone}@s.whatsapp.net`)
      if (!jid || typeof name !== 'string' || !name.trim()) continue
      const canonical = this.#resolve(jid)
      if (this.#data.contacts[canonical] || this.#data.chats[canonical] ||
        this.#data.messages[canonical]) matched++
      const contact = this.#data.contacts[canonical] ?? { id: canonical, phoneNumber: jid }
      if (contact.importedName === name) continue
      contact.importedName = name
      this.#data.contacts[canonical] = contact
      imported++
    }
    if (imported) await this.#save()
    return { matched, imported }
  }

  upsertMessages(messages) {
    const added = []
    for (const message of messages) {
      const id = message?.key?.id
      const rawJid = normalizeContactJid(message?.key?.remoteJid)
      if (!id || !rawJid || !message.message) continue
      const jid = this.#resolve(rawJid)
      const kind = messageKind(message.message)
      const content = normalizeMessageContent(message.message)
      const item = {
        id,
        jid,
        fromMe: Boolean(message.key.fromMe),
        text: messageText(message.message),
        kind,
        timestamp: timestampToIso(message.messageTimestamp),
        audioAvailable: false,
        audioMimeType: kind === 'audio' ? content?.audioMessage?.mimetype ?? 'audio/ogg' : null,
        visualAvailable: false,
        visualMimeType: kind === 'image' ? content?.imageMessage?.mimetype ?? 'image/jpeg'
          : kind === 'sticker' ? 'image/webp' : null
      }
      const list = this.#data.messages[jid] ??= []
      if (list.some((current) => current.id === id && current.fromMe === item.fromMe)) continue
      list.push(item)
      list.sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      added.push(publicMessage(item))
    }
    if (added.length) void this.#save()
    return added
  }

  listConversations() {
    const ids = new Set([
      ...Object.keys(this.#data.contacts),
      ...Object.keys(this.#data.chats),
      ...Object.keys(this.#data.messages)
    ])
    return [...ids].map((id) => {
      const jid = this.#resolve(id)
      const contact = this.#data.contacts[jid] ?? {}
      const messages = this.#data.messages[jid] ?? []
      const lastMessage = messages.at(-1) ?? null
      const phone = contact.phoneNumber?.split('@')[0] ??
        (jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : null)
      return {
        id: jid,
        name: contact.importedName || contact.name || contact.verifiedName || contact.notify || phone || jid,
        phone,
        lastMessage: lastMessage?.text || (lastMessage ? `[${lastMessage.kind}]` : null),
        updatedAt: lastMessage?.timestamp ?? this.#data.chats[jid]?.timestamp ?? null
      }
    }).filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index)
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') ||
        a.name.localeCompare(b.name, 'pt-BR'))
  }

  listMessages(id) {
    const jid = normalizeContactJid(id)
    return jid ? (this.#data.messages[this.#resolve(jid)] ?? []).map(publicMessage) : null
  }

  #findMessage(jid, id, fromMe, kind) {
    const normalized = normalizeContactJid(jid)
    if (!normalized || typeof id !== 'string') return null
    return (this.#data.messages[this.#resolve(normalized)] ?? []).find((item) =>
      item.id === id && item.fromMe === fromMe && item.kind === kind) ?? null
  }

  hasAudio(jid, id, fromMe) {
    return Boolean(this.#findMessage(jid, id, fromMe, 'audio')?.audioAvailable)
  }

  async saveAudio(jid, id, fromMe, data, mimeType) {
    const message = this.#findMessage(jid, id, fromMe, 'audio')
    if (!message || !Buffer.isBuffer(data) || !data.length) return null
    const file = message.audioFile ?? randomUUID()
    const path = join(dirname(this.#file), 'media', file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(`${path}.tmp`, data)
    await rename(`${path}.tmp`, path)
    message.audioFile = file
    message.audioAvailable = true
    message.audioMimeType = mimeType
    await this.#save()
    return publicMessage(message)
  }

  async readAudio(jid, id, fromMe) {
    const message = this.#findMessage(jid, id, fromMe, 'audio')
    if (!message?.audioAvailable || !/^[0-9a-f-]{36}$/.test(message.audioFile ?? '')) return null
    try {
      return {
        data: await readFile(join(dirname(this.#file), 'media', message.audioFile)),
        mimeType: message.audioMimeType || 'audio/ogg'
      }
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  hasVisual(jid, id, fromMe, kind) {
    return Boolean(this.#findMessage(jid, id, fromMe, kind)?.visualAvailable)
  }

  async saveVisual(jid, id, fromMe, kind, data, mimeType) {
    if (!['image', 'sticker'].includes(kind) ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) return null
    const message = this.#findMessage(jid, id, fromMe, kind)
    if (!message || !Buffer.isBuffer(data) || !data.length) return null
    const file = message.visualFile ?? randomUUID()
    const path = join(dirname(this.#file), 'media', file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(`${path}.tmp`, data)
    await rename(`${path}.tmp`, path)
    message.visualFile = file
    message.visualAvailable = true
    message.visualMimeType = mimeType
    if (kind === 'sticker') message.stickerHash = createHash('sha256').update(data).digest('hex')
    await this.#save()
    return publicMessage(message)
  }

  async readVisual(jid, id, fromMe, kind) {
    const message = this.#findMessage(jid, id, fromMe, kind)
    if (!message?.visualAvailable || !/^[0-9a-f-]{36}$/.test(message.visualFile ?? '')) return null
    try {
      return {
        data: await readFile(join(dirname(this.#file), 'media', message.visualFile)),
        mimeType: message.visualMimeType
      }
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  async listStickers() {
    const unique = new Map()
    let changed = false
    for (const messages of Object.values(this.#data.messages)) {
      for (const message of messages) {
        if (message.kind !== 'sticker' || !message.visualAvailable) continue
        const visual = await this.readVisual(message.jid, message.id, message.fromMe, 'sticker')
        if (!visual) continue
        if (!message.stickerHash) {
          message.stickerHash = createHash('sha256').update(visual.data).digest('hex')
          changed = true
        }
        const previous = unique.get(message.stickerHash)
        if (!previous || previous.timestamp < message.timestamp) {
          unique.set(message.stickerHash, { id: message.stickerHash, timestamp: message.timestamp, favorite: false })
        }
      }
    }
    for (const favorite of Object.values(this.#data.favoriteStickers)) {
      const previous = unique.get(favorite.hash)
      unique.set(favorite.hash, {
        id: favorite.hash,
        timestamp: previous?.timestamp > favorite.timestamp ? previous.timestamp : favorite.timestamp,
        favorite: true
      })
    }
    if (changed) await this.#save()
    return [...unique.values()].sort((a, b) => Number(b.favorite) - Number(a.favorite) ||
      b.timestamp.localeCompare(a.timestamp))
  }

  async saveFavoriteSticker(key, data) {
    if (!/^[0-9a-f]{64}$/.test(key) || !Buffer.isBuffer(data) || !data.length) return null
    const hash = createHash('sha256').update(data).digest('hex')
    const file = this.#data.favoriteStickers[key]?.file ?? randomUUID()
    const path = join(dirname(this.#file), 'media', file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(`${path}.tmp`, data)
    await rename(`${path}.tmp`, path)
    this.#data.favoriteStickers[key] = { hash, file, timestamp: new Date().toISOString() }
    await this.#save()
    return hash
  }

  hasFavoriteSticker(key) {
    return Boolean(this.#data.favoriteStickers[key])
  }

  async removeFavoriteSticker(key) {
    if (!this.#data.favoriteStickers[key]) return false
    delete this.#data.favoriteStickers[key]
    await this.#save()
    return true
  }

  async readSticker(hash) {
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return null
    for (const favorite of Object.values(this.#data.favoriteStickers)) {
      if (favorite.hash !== hash || !/^[0-9a-f-]{36}$/.test(favorite.file ?? '')) continue
      try {
        const data = await readFile(join(dirname(this.#file), 'media', favorite.file))
        if (createHash('sha256').update(data).digest('hex') === hash) {
          return { data, mimeType: 'image/webp' }
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    if (Object.values(this.#data.messages).some((messages) => messages.some((message) =>
      message.kind === 'sticker' && message.visualAvailable && !message.stickerHash))) {
      await this.listStickers()
    }
    for (const messages of Object.values(this.#data.messages)) {
      for (const message of messages) {
        if (message.kind === 'sticker' && message.visualAvailable && message.stickerHash === hash) {
          const visual = await this.readVisual(message.jid, message.id, message.fromMe, 'sticker')
          if (visual && createHash('sha256').update(visual.data).digest('hex') === hash) return visual
        }
      }
    }
    return null
  }
}
