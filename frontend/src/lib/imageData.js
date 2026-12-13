const MAX_IMAGE_PREVIEW_BYTES = 12 * 1024 * 1024

export function isPreviewableImage(file) {
  return Boolean(file) &&
    typeof file.type === 'string' &&
    file.type.toLowerCase().startsWith('image/') &&
    Number.isFinite(file.size) &&
    file.size < MAX_IMAGE_PREVIEW_BYTES
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== 'function') {
      blob.arrayBuffer().then((buffer) => {
        const bytes = new Uint8Array(buffer)
        let binary = ''
        for (const byte of bytes) binary += String.fromCharCode(byte)
        resolve(`data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`)
      }).catch(reject)
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('The image preview could not be read.'))
    }
    reader.onerror = () => reject(reader.error || new Error('The image preview could not be read.'))
    reader.onabort = () => reject(new Error('The image preview was cancelled.'))
    reader.readAsDataURL(blob)
  })
}
