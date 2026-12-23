import { spawn } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'

const maxAudioBytes = 10 * 1024 * 1024
const maxConvertedBytes = 12 * 1024 * 1024

export class InvalidAudioError extends Error {}

export function convertToVoiceNote(input) {
  if (!Buffer.isBuffer(input) || !input.length || input.length > maxAudioBytes) {
    throw new InvalidAudioError('O áudio deve ter até 10 MB.')
  }
  if (!ffmpegPath) throw new Error('FFmpeg não está disponível.')

  return new Promise((resolve, reject) => {
    const process = spawn(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn',
      '-c:a', 'libopus', '-ac', '1', '-avoid_negative_ts', 'make_zero',
      '-f', 'ogg', 'pipe:1'
    ], { stdio: ['pipe', 'pipe', 'pipe'] })
    const chunks = []
    let size = 0
    let errorOutput = ''
    let exceeded = false
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      process.kill()
    }, 60000)

    process.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > maxConvertedBytes) {
        exceeded = true
        process.kill()
      } else {
        chunks.push(chunk)
      }
    })
    process.stderr.on('data', (chunk) => {
      errorOutput = (errorOutput + chunk.toString()).slice(-2000)
    })
    process.stdin.on('error', () => {})
    process.on('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    process.on('close', (code) => {
      clearTimeout(timeout)
      if (timedOut) reject(new Error('Tempo limite ao converter áudio.'))
      else if (exceeded) reject(new InvalidAudioError('O áudio convertido ficou grande demais.'))
      else if (code !== 0 || !size) reject(new InvalidAudioError(errorOutput || 'Áudio inválido.'))
      else resolve(Buffer.concat(chunks))
    })
    process.stdin.end(input)
  })
}
