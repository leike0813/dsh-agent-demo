// Private interactive launch by default. Provisioning is explicit and create-only.
if (process.argv.length === 2) process.argv.push('--manual')
else if (process.argv.length !== 3 || !['--prepare', '--check'].includes(process.argv[2])) {
  throw Error('用法：node examples/walkthrough.mjs [--prepare | --check]')
}
const { launch } = await import('./verify-web.mjs')
await launch()
