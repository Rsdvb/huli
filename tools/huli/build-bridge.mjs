// @ts-check
// Huli: builds the protocol bridge (native/bridge, Go) for one target into
// resources/protocol-bridge/, which electron-builder.yml ships in the app's resources, with the
// notices of every Go module linked into it. Kettu downloads the bridge from its own servers
// through the signed native plugin manifest; Kite publishes none, so each build ships the bridge
// it compiled and the app installs that copy (src/main/native-plugins/bundled-bridge.ts).
//
// The release run calls it before `pnpm build`, whose notices file then takes the modules'
// licenses (tools/build/third-party-notices.ts). It needs Go on PATH, at the version go.mod names.
// A module without a license file, or under a copyleft license, stops the build until a person
// has looked at it.
//
// Usage: node tools/huli/build-bridge.mjs [--os darwin|linux|win32] [--arch arm64|x64] [--out <dir>]

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const MODULE_DIR = path.join(ROOT, 'native', 'bridge')
const GOOS = /** @type {Record<string, string>} */ ({
  darwin: 'darwin',
  linux: 'linux',
  win32: 'windows',
})
const GOARCH = /** @type {Record<string, string>} */ ({ arm64: 'arm64', x64: 'amd64' })

const LICENSE_FILE = /^(licen[cs]e|copying|notice|patents)([-._].*)?$/i

/** The common license texts, by the name the notices give them. */
const LICENSE_TEXTS = /** @type {[string, RegExp][]} */ ([
  ['AGPL', /GNU AFFERO GENERAL PUBLIC LICENSE/i],
  ['LGPL', /GNU LESSER GENERAL PUBLIC LICENSE/i],
  ['GPL', /GNU GENERAL PUBLIC LICENSE/i],
  ['MPL', /Mozilla Public License/i],
  ['Apache-2.0', /Apache License,? Version 2\.0/i],
  ['MIT', /Permission is hereby granted, free of charge/i],
  ['ISC', /Permission to use, copy, modify, and\/or distribute/i],
  [
    'BSD-3-Clause',
    /Redistribution and use in source and binary forms.*(Neither the name|names of its contributors)/i,
  ],
  ['BSD-2-Clause', /Redistribution and use in source and binary forms/i],
])

/**
 * The licenses a license file holds, as far as the common texts tell: one file may hold several,
 * as yaml.v3's holds MIT and Apache-2.0.
 * @param {string} text
 * @returns {string[]}
 */
export function licenseNames(text) {
  const t = text.replace(/\s+/g, ' ')
  const names = LICENSE_TEXTS.filter(([, pattern]) => pattern.test(t)).map(([name]) => name)
  return names.includes('BSD-3-Clause') ? names.filter((name) => name !== 'BSD-2-Clause') : names
}

const COPYLEFT = new Set(['AGPL', 'LGPL', 'GPL', 'MPL'])

/**
 * @param {string} command
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} [env]
 */
function capture(command, args, env) {
  const result = spawnSync(command, args, {
    cwd: MODULE_DIR,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr}`)
  }
  return result.stdout
}

/**
 * Every module linked into the bridge for the target, the main module left out.
 * @param {Record<string, string>} env
 * @returns {{ path: string, version: string, dir: string }[]}
 */
function linkedModules(env) {
  const format = '{{with .Module}}{{if not .Main}}{{.Path}}\t{{.Version}}\t{{.Dir}}{{end}}{{end}}'
  const out = capture('go', ['list', '-deps', '-f', format, '.'], env)
  /** @type {Map<string, { path: string, version: string, dir: string }>} */
  const modules = new Map()
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [modPath, version, dir] = line.split('\t')
    if (!modPath || !dir) continue
    modules.set(modPath, { path: modPath, version: version ?? '', dir })
  }
  return [...modules.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
}

/**
 * The license and notice files at a module's root.
 * @param {string} dir
 */
function licenseFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({ name, text: readFileSync(path.join(dir, name), 'utf8').trim() }))
}

function main() {
  const { values } = parseArgs({
    options: {
      os: { type: 'string', default: process.platform },
      arch: { type: 'string', default: process.arch },
      out: { type: 'string', default: path.join(ROOT, 'resources', 'protocol-bridge') },
    },
  })
  const goos = GOOS[values.os ?? '']
  const goarch = GOARCH[values.arch ?? '']
  if (!goos || !goarch) {
    console.error(
      'usage: node tools/huli/build-bridge.mjs [--os darwin|linux|win32] [--arch arm64|x64] [--out <dir>]',
    )
    return 2
  }
  const out = path.resolve(values.out ?? '')
  mkdirSync(out, { recursive: true })

  // Kettu's own build script: a static build (no cgo), trimmed, stamped with version.json's version.
  const build = spawnSync(
    process.execPath,
    [path.join(MODULE_DIR, 'build.mjs'), out, '--os', values.os ?? '', '--arch', values.arch ?? ''],
    { stdio: 'inherit' },
  )
  if (build.status !== 0) return build.status ?? 1

  const env = { GOOS: goos, GOARCH: goarch, CGO_ENABLED: '0', GOFLAGS: '-mod=readonly' }
  const goVersion = capture('go', ['env', 'GOVERSION']).trim()
  const goroot = capture('go', ['env', 'GOROOT']).trim()

  /** @type {{ name: string, version: string, license: string | null, files: { name: string, text: string }[], lines: string[] }[]} */
  const notices = [
    {
      name: 'Go standard library',
      version: goVersion,
      license: 'BSD-3-Clause',
      files: [{ name: 'LICENSE', text: readFileSync(path.join(goroot, 'LICENSE'), 'utf8').trim() }],
      lines: ['Compiled into the protocol bridge.'],
    },
  ]
  const problems = []
  for (const mod of linkedModules(env)) {
    const files = licenseFiles(mod.dir)
    const names = [...new Set(files.flatMap((file) => licenseNames(file.text)))]
    const license = names.length > 0 ? names.join(' AND ') : null
    console.log(
      `${mod.path} ${mod.version}: ${license ?? 'unrecognized'} (${files.map((f) => f.name).join(', ') || 'no license file'})`,
    )
    if (files.length === 0) problems.push(`${mod.path} ${mod.version} ships no license file`)
    for (const name of names) {
      if (COPYLEFT.has(name)) problems.push(`${mod.path} ${mod.version} is under ${name}`)
    }
    notices.push({
      name: mod.path,
      version: mod.version,
      license,
      files,
      lines: ['Linked into the protocol bridge.'],
    })
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`::error::protocol bridge: ${problem}`)
    return 1
  }

  writeFileSync(path.join(out, 'notices.json'), `${JSON.stringify(notices, null, 1)}\n`)
  const bridgeVersion = JSON.parse(
    readFileSync(path.join(MODULE_DIR, 'version.json'), 'utf8'),
  ).version
  writeFileSync(path.join(out, 'version'), `${bridgeVersion} ${goVersion} ${goos}/${goarch}\n`)
  const binary = path.join(
    out,
    goos === 'windows' ? 'kettu-protocol-bridge.exe' : 'kettu-protocol-bridge',
  )
  if (!existsSync(binary)) {
    console.error(`protocol bridge: ${binary} was not built`)
    return 1
  }
  console.log(
    `protocol bridge ${bridgeVersion} for ${goos}/${goarch} and ${notices.length} notices in ${out}`,
  )
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
