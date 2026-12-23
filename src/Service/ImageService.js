import sharp from 'sharp'

export class InvalidImageError extends Error {}

export async function prepareImage(input, kind) {
  if (!Buffer.isBuffer(input) || !input.length || input.length > 10 * 1024 * 1024 ||
    !['image', 'sticker'].includes(kind)) throw new InvalidImageError('Imagem inválida.')
  try {
    const image = sharp(input, { limitInputPixels: 30_000_000, animated: false })
    const metadata = await image.metadata()
    if (!['jpeg', 'png', 'webp'].includes(metadata.format)) throw new InvalidImageError('Formato de imagem inválido.')
    if (kind === 'image') {
      const data = await image.resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer()
      return { data, mimeType: 'image/jpeg' }
    }
    let data = await image.resize(512, 512, {
      fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }
    }).webp({ quality: 80 }).toBuffer()
    if (data.length > 1024 * 1024) {
      data = await sharp(data).webp({ quality: 55 }).toBuffer()
    }
    if (data.length > 1024 * 1024) throw new InvalidImageError('Figurinha maior que 1 MB.')
    return { data, mimeType: 'image/webp' }
  } catch (error) {
    if (error instanceof InvalidImageError) throw error
    throw new InvalidImageError('Não foi possível processar a imagem.')
  }
}
