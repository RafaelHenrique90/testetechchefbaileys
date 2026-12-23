import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import ffmpegPath from 'ffmpeg-static'
import { convertToVoiceNote, InvalidAudioError } from '../src/Service/AudioService.js'

function silentWav() {
  const samples = 800
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  return wav
}

test('converte áudio para Ogg/Opus e rejeita arquivo inválido', async () => {
  const webm = spawnSync(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
    '-c:a', 'libopus', '-f', 'webm', 'pipe:1'
  ], { input: silentWav() })
  assert.equal(webm.status, 0)
  const voiceNote = await convertToVoiceNote(webm.stdout)
  assert.equal(voiceNote.subarray(0, 4).toString(), 'OggS')
  assert.match(voiceNote.toString('binary'), /OpusHead/)
  await assert.rejects(convertToVoiceNote(Buffer.from('não é áudio')), InvalidAudioError)
})
