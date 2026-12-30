import { readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

// Keep the deck portable within a run tree. Never interpret a manifest entry as a URL.
function imageUrl(dir, root, image) {
  if (typeof image !== 'string' || !/\.png$/i.test(image) || /[:\x00-\x1f]/.test(image) ||
      image.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) {
    throw Error('截图必须使用目录内的 PNG 相对路径')
  }
  const file = resolve(root, image)
  const path = relative(dir, file)
  return isAbsolute(path) ? pathToFileURL(file).href : path.split(sep).map(encodeURIComponent).join('/')
}

export function writeGallery(dir, manifest, baselineDir) {
  if (!manifest.frames.length) throw Error('没有可播放的示教截图')
  const frames = manifest.frames.map(f => ({ ...f, image: imageUrl(dir, dir, f.image) }))
  const baseline = baselineDir && JSON.parse(readFileSync(resolve(baselineDir, 'manifest.json'), 'utf8'))
  const data = { createdAt: manifest.createdAt, source: manifest.source, frames, baseline: baseline?.frames.map(f => ({
    ...f, image: imageUrl(dir, baselineDir, f.image),
  })) }
  const template = readFileSync(new URL('./viewer.html', import.meta.url), 'utf8')
  const json = JSON.stringify(data).replaceAll('<', '\\u003c')
  writeFileSync(resolve(dir, 'index.html'), template.replace('<!--manifest-->', () => json))
}
