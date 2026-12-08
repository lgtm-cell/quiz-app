/** 图片压缩：长边 1600px，输出 webp（不支持时浏览器会回退到 png） */

export const MAX_IMAGE_SIDE = 1600
export const IMAGE_QUALITY = 0.82

export interface CompressedImage {
  blob: Blob
  width: number
  height: number
  mime: string
}

export async function compressImage(
  source: Blob,
  maxSide: number = MAX_IMAGE_SIDE,
  quality: number = IMAGE_QUALITY,
): Promise<CompressedImage> {
  const bitmap = await createImageBitmap(source)
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height

    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('当前浏览器无法创建 Canvas 2D 上下文')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, width, height)

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('图片压缩失败：toBlob 返回 null'))),
        'image/webp',
        quality,
      )
    })

    return { blob, width, height, mime: blob.type }
  } finally {
    bitmap.close()
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}
