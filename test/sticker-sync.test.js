import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_CONNECTION_CONFIG, processSyncAction } from '@whiskeysockets/baileys'
import { watchStickerActions } from '../src/Service/StickerSyncLogger.js'

test('capta StickerAction pelo campo decodificado, mesmo com outro índice', () => {
  const seen = []
  const logger = watchStickerActions(DEFAULT_CONNECTION_CONFIG.logger, (action) => seen.push(action))
  const action = { imageHash: 'figurinha-1', isFavorite: true }
  processSyncAction({
    index: ['indice-variavel', 'figurinha-1'],
    syncAction: { value: { stickerAction: action } }
  }, { emit() {} }, null, undefined, logger.child({ class: 'baileys' }))
  assert.deepEqual(seen, [action])
})
