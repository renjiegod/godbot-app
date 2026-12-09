import type { TransferMeta } from './transfer-crypto.ts'

export function isTransferImage(meta?: TransferMeta): boolean {
  if (meta?.kind !== 'file') return false
  const mime = meta.mime.split(';', 1)[0].trim().toLowerCase()
  return /^image\/(png|apng|jpeg|gif|webp|bmp|x-icon|vnd\.microsoft\.icon|avif)$/.test(mime) ||
    /\.(png|apng|jpe?g|jfif|gif|webp|bmp|ico|avif)$/i.test(meta.name)
}

export function thumbnailSize(width: number, height: number, screenWidth: number) {
  const scale = Math.min(1, Math.min(232, screenWidth * 0.62) / width, 304 / height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
