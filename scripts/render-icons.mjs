// ABOUTME: Renders the app icon for Apple touch, browser and installable web app use.
// ABOUTME: Produces the same PNGs for local development and production builds.
import { readFile, writeFile } from 'node:fs/promises'
import { initWasm, Resvg } from '@resvg/resvg-wasm'

const wasm = new URL(import.meta.resolve('@resvg/resvg-wasm/index_bg.wasm'))
await initWasm(await readFile(wasm))
const source = await readFile('public/icons/icon.svg')

for (const size of [180, 192, 512]) {
  const icon = new Resvg(source, { fitTo: { mode: 'width', value: size } })
  await writeFile(`public/icons/lift-${size}.png`, icon.render().asPng())
}
