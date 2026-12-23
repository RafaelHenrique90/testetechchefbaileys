import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { WhatsAppStore } from '../src/Service/WhatsAppStore.js'

test('sincroniza contatos e mensagens, une telefone e LID e conserva o histórico', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'whatsapp-store-'))
  try {
    const file = join(directory, 'whatsapp.json')
    const store = new WhatsAppStore(file)
    await store.setAccount('5511000000000@s.whatsapp.net')
    store.upsertMessages([{
      key: { id: 'm1', remoteJid: '5511999999999@s.whatsapp.net', fromMe: false },
      message: { conversation: 'Olá' }, messageTimestamp: 1766491200
    }])
    store.upsertContacts([{
      id: '123456789@lid', lid: '123456789@lid',
      phoneNumber: '5511999999999@s.whatsapp.net', name: 'Ana'
    }])
    store.upsertMessages([{
      key: { id: 'm1', remoteJid: '123456789@lid', fromMe: false },
      message: { conversation: 'Olá' }, messageTimestamp: 1766491200
    }])
    await store.flush()

    const restored = new WhatsAppStore(file)
    await restored.load()
    assert.equal(restored.listConversations().length, 1)
    assert.equal(restored.listConversations()[0].name, 'Ana')
    assert.equal(restored.listConversations()[0].id, '123456789@lid')
    assert.equal(restored.listConversations()[0].phone, '5511999999999')
    assert.equal(restored.listMessages('5511999999999@s.whatsapp.net').length, 1)
    assert.equal(restored.listMessages('123456789@lid')[0].text, 'Olá')
    restored.upsertContacts([{ id: '123456789@lid', name: null }])
    assert.equal(restored.listConversations()[0].name, 'Ana')
    assert.deepEqual(await restored.importContactNames([
      { phone: '5511999999999', name: 'Ana da agenda' },
      { phone: '5511888888888', name: 'Contato sem conversa' }
    ]), { matched: 1, imported: 2 })
    assert.equal(restored.listConversations()[0].name, 'Ana da agenda')
    assert.equal(restored.listConversations().length, 2)
    assert.equal(restored.listConversations().find((item) => item.phone === '5511888888888').name, 'Contato sem conversa')
    assert.deepEqual(restored.listMessages('5511888888888@s.whatsapp.net'), [])
    await restored.flush()
    const withNames = new WhatsAppStore(file)
    await withNames.load()
    assert.equal(withNames.listConversations()[0].name, 'Ana da agenda')
    assert.equal(withNames.listConversations().length, 2)

    restored.upsertMessages([{
      key: { id: 'audio-1', remoteJid: '5511999999999@s.whatsapp.net', fromMe: false },
      message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } },
      messageTimestamp: 1766491201
    }])
    const audio = Buffer.from('OggS-para-teste')
    const savedAudio = await restored.saveAudio('123456789@lid', 'audio-1', false, audio, 'audio/ogg')
    assert.equal(savedAudio.audioAvailable, true)
    assert.equal(savedAudio.audioFile, undefined)
    assert.deepEqual((await restored.readAudio('5511999999999@s.whatsapp.net', 'audio-1', false)).data, audio)
    await restored.flush()
    const reloaded = new WhatsAppStore(file)
    await reloaded.load()
    assert.equal(reloaded.listMessages('123456789@lid').find((item) => item.id === 'audio-1').audioAvailable, true)

    restored.upsertMessages([{
      key: { id: 'image-1', remoteJid: '5511999999999@s.whatsapp.net', fromMe: false },
      message: { imageMessage: { mimetype: 'image/jpeg' } }, messageTimestamp: 1766491202
    }, {
      key: { id: 'sticker-1', remoteJid: '123456789@lid', fromMe: true },
      message: { stickerMessage: { mimetype: 'image/webp' } }, messageTimestamp: 1766491203
    }])
    const image = Buffer.from('imagem-para-teste')
    const sticker = Buffer.from('figurinha-para-teste')
    assert.equal((await restored.saveVisual('123456789@lid', 'image-1', false, 'image', image, 'image/jpeg')).visualAvailable, true)
    assert.equal((await restored.saveVisual('123456789@lid', 'sticker-1', true, 'sticker', sticker, 'image/webp')).visualAvailable, true)
    await restored.flush()
    const legacy = JSON.parse(await readFile(file, 'utf8'))
    delete legacy.messages['123456789@lid'].find((item) => item.id === 'sticker-1').stickerHash
    await writeFile(file, JSON.stringify(legacy))
    const withVisuals = new WhatsAppStore(file)
    await withVisuals.load()
    assert.deepEqual((await withVisuals.readVisual('5511999999999@s.whatsapp.net', 'image-1', false, 'image')).data, image)
    assert.deepEqual((await withVisuals.readVisual('123456789@lid', 'sticker-1', true, 'sticker')).data, sticker)
    const gallery = await withVisuals.listStickers()
    assert.equal(gallery.length, 1)
    assert.deepEqual((await withVisuals.readSticker(gallery[0].id)).data, sticker)
    withVisuals.upsertMessages([{
      key: { id: 'sticker-2', remoteJid: '123456789@lid', fromMe: false },
      message: { stickerMessage: { mimetype: 'image/webp' } }, messageTimestamp: 1766491204
    }])
    await withVisuals.saveVisual('123456789@lid', 'sticker-2', false, 'sticker', sticker, 'image/webp')
    assert.equal((await withVisuals.listStickers()).length, 1)
    assert.equal(await withVisuals.readSticker('x'.repeat(64)), null)
    const favoriteKey = 'a'.repeat(64)
    await withVisuals.saveFavoriteSticker(favoriteKey, sticker)
    assert.equal((await withVisuals.listStickers())[0].favorite, true)
    assert.deepEqual((await withVisuals.readSticker(gallery[0].id)).data, sticker)
    const favoriteOnly = Buffer.from('outra-figurinha')
    const favoriteHash = await withVisuals.saveFavoriteSticker('b'.repeat(64), favoriteOnly)
    assert.equal((await withVisuals.listStickers()).length, 2)
    assert.deepEqual((await withVisuals.readSticker(favoriteHash)).data, favoriteOnly)
    const favoritesRestored = new WhatsAppStore(file)
    await favoritesRestored.load()
    assert.deepEqual((await favoritesRestored.readSticker(favoriteHash)).data, favoriteOnly)
    assert.equal(await withVisuals.removeFavoriteSticker('b'.repeat(64)), true)
    assert.equal((await withVisuals.listStickers()).length, 1)
    assert.equal(withVisuals.listMessages('123456789@lid').find((item) => item.id === 'image-1').visualFile, undefined)
    assert.equal(await withVisuals.readVisual('123456789@lid', 'image-1', true, 'image'), null)

    await restored.setAccount('5511888888888@s.whatsapp.net')
    assert.deepEqual(restored.listConversations(), [])
  } finally {
    if (!directory.startsWith(tmpdir())) throw new Error('Diretório de teste inesperado')
    await rm(directory, { recursive: true, force: true })
  }
})
