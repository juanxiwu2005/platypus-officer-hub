const { workerData, parentPort, isMainThread } = require("node:worker_threads")
const { inflateRawSync } = require("node:zlib")
// The function imports this module so Netlify traces its parser packages.
if (!isMainThread && workerData?.playbookParser === true) {
  const { mime, original, maximum } = workerData
  const bytes = Buffer.from(original)
  const limit = message => { throw new RangeError(message) }

  function ensureWordZip() {
    // Check the central directory before invoking a decompressor. ZIP64 and multipart files
    // exceed this importer's size/complexity limits.
    let offset = bytes.length - 22
    const oldest = Math.max(0, offset - 65535)
    while (offset >= oldest && bytes.readUInt32LE(offset) !== 0x06054b50) offset--
    if (offset < oldest || offset + 22 + bytes.readUInt16LE(offset + 20) !== bytes.length) limit("This Word file could not be read.")
    const count = bytes.readUInt16LE(offset + 10), size = bytes.readUInt32LE(offset + 12), central = bytes.readUInt32LE(offset + 16)
    if (count > 500 || central + size !== offset || bytes.readUInt32LE(offset + 4) !== 0) limit("This Word file is too complex to import.")
    let expanded = 0, member = central, main = false
    for (let index = 0; index < count; index++) {
      if (member + 46 > offset || bytes.readUInt32LE(member) !== 0x02014b50) limit("This Word file could not be read.")
      const nameLength = bytes.readUInt16LE(member + 28), extraLength = bytes.readUInt16LE(member + 30), commentLength = bytes.readUInt16LE(member + 32)
      if (member + 46 + nameLength + extraLength + commentLength > offset) limit("This Word file could not be read.")
      const name = bytes.toString("utf8", member + 46, member + 46 + nameLength)
      main ||= name === "word/document.xml"
      const uncompressed = bytes.readUInt32LE(member + 24), compressed = bytes.readUInt32LE(member + 20)
      const local = bytes.readUInt32LE(member + 42), method = bytes.readUInt16LE(member + 10)
      expanded += uncompressed
      if (expanded > 24_000_000 || local + 30 > central || bytes.readUInt32LE(local) !== 0x04034b50
        || bytes.readUInt16LE(member + 8) & 1 || bytes.readUInt16LE(local + 8) !== method) limit("This Word file is too complex to import.")
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28)
      if (start + compressed > central) limit("This Word file could not be read.")
      if (method === 0 && compressed !== uncompressed) limit("This Word file could not be read.")
      if (method === 8 && inflateRawSync(bytes.subarray(start, start + compressed), { maxOutputLength: Math.max(1, uncompressed) }).length !== uncompressed) {
        limit("This Word file could not be read.")
      }
      if (method !== 0 && method !== 8) limit("This Word file could not be read.")
      member += 46 + nameLength + extraLength + commentLength
    }
    if (!main || member !== offset) limit("This is not a readable Word document.")
  }

  async function extract() {
    if (mime === "application/pdf") {
      // Static imports let Netlify trace the parser, Node canvas and PDF worker.
      await import("@napi-rs/canvas")
      globalThis.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
      const load = pdfjs.getDocument({
        data: new Uint8Array(bytes), stopAtErrors: true, useSystemFonts: false,
        disableFontFace: true, isOffscreenCanvasSupported: false, isImageDecoderSupported: false, maxImageSize: 1_000_000,
      })
      try {
        const pdf = await load.promise
        if (pdf.numPages > 80) limit("Use a PDF with up to 80 pages.")
        const sections = []
        let length = 0
        for (let number = 1; number <= pdf.numPages; number++) {
          const page = await pdf.getPage(number)
          try {
            const content = await page.getTextContent()
            const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("")
            length += text.length
            if (length > maximum) limit("This file has too much text. Split it into smaller handoff documents.")
            if (text.trim()) sections.push({ label: "Page " + number, text })
          } finally { page.cleanup() }
        }
        return sections
      } finally { await load.destroy() }
    }
    let text
    if (mime === "application/msword") {
      const { default: WordExtractor } = await import("word-extractor")
      text = (await new WordExtractor().extract(bytes)).getBody()
    } else {
      ensureWordZip()
      const { default: mammoth } = await import("mammoth")
      text = (await mammoth.extractRawText({ buffer: bytes })).value
    }
    if (text.length > maximum) limit("This file has too much text. Split it into smaller handoff documents.")
    return [{ label: "Word document", text }]
  }
  extract().then(sections => parentPort.postMessage({ sections })).catch(error => {
    const fallback = "This document could not be read. Paste its text or upload a fresh copy."
    parentPort.postMessage({ error: error instanceof RangeError && error.message.length < 100 ? error.message : fallback })
  })
}
