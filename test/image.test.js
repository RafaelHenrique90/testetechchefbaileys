import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { InvalidImageError, prepareImage } from '../src/Service/ImageService.js'

test('prepara imagem comum e figurinha WebP a partir de PNG', async () => {
  const input = await sharp({
    create: { width: 200, height: 100, channels: 4, background: '#ff0000' }
  }).png().toBuffer()
  const image = await prepareImage(input, 'image')
  const sticker = await prepareImage(input, 'sticker')
  assert.equal((await sharp(image.data).metadata()).format, 'jpeg')
  assert.equal(image.mimeType, 'image/jpeg')
  assert.equal((await sharp(sticker.data).metadata()).format, 'webp')
  assert.equal((await sharp(sticker.data).metadata()).width, 512)
  assert.equal(sticker.mimeType, 'image/webp')
  await assert.rejects(prepareImage(Buffer.from('arquivo inválido'), 'sticker'), InvalidImageError)
})
