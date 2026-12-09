import assert from 'node:assert/strict'
import test from 'node:test'
import { isTransferImage, thumbnailSize } from './transfer-image.ts'

test('recognizes raster file metadata including files without a MIME type', () => {
  const file = { kind: 'file' as const, name: 'cross-device', sha256: '', mime: 'image/WEBP; quality=1' }
  assert.ok(isTransferImage(file))
  assert.ok(isTransferImage({ ...file, name: 'Screenshot.PNG', mime: 'application/octet-stream' }))
  assert.equal(isTransferImage({ ...file, name: 'vector.svg', mime: 'image/svg+xml' }), false)
  assert.equal(isTransferImage({ ...file, kind: 'text' }), false)
  assert.equal(isTransferImage(undefined), false)
})

test('fits landscape and tall screenshots without cropping, stretching, or enlarging them', () => {
  assert.deepEqual(thumbnailSize(1200, 600, 400), { width: 232, height: 116 })
  assert.deepEqual(thumbnailSize(900, 1800, 400), { width: 152, height: 304 })
  assert.deepEqual(thumbnailSize(16, 9, 320), { width: 16, height: 9 })
  assert.deepEqual(thumbnailSize(1600, 800, 300), { width: 186, height: 93 })
})
