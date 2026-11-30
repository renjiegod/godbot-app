// Android release candidates. A published APK is built once, by the release tool
// (godbot-server release/) running `build` below in a clean checkout of an exact
// commit on main, signed with the release key from the release machine's
// keychain, and staged on a draft GitHub release with app-metadata.json beside it
// (version, versionCode, signing certificate, SHA-256). The release tool verifies
// that APK and attaches verification.json. After pushing the version tag it runs
// `promote`, which publishes the draft only when the tag, the APK and both
// records agree: nothing is rebuilt, and a published release is never changed.
// The relay's /app/latest.json is switched to the published APK afterwards. No
// GitHub Actions workflow builds, signs or publishes a release.
//
//   node scripts/release-apk.mjs build --commit <sha> --out <dir> [--repo <owner/name>]
//   node scripts/release-apk.mjs check-signature <apk>
//   node scripts/release-apk.mjs describe <apk> --commit <sha> [--run-url <url>] [--repo <owner/name>]
//   node scripts/release-apk.mjs promote --repo <owner/name> --tag <vX.Y.Z> [--dry-run] [--before-tag] [--no-download]
//
// build runs in a checkout at <sha> with nothing changed and its dependencies
// installed, with the release key in GODBOT_ANDROID_KEYSTORE (a file),
// GODBOT_ANDROID_KEYSTORE_PASSWORD, GODBOT_ANDROID_KEY_ALIAS and
// GODBOT_ANDROID_KEY_PASSWORD, JAVA_HOME (JDK 17) and ANDROID_HOME. It writes into
// <dir> everything the draft release carries plus release.json, which names them
// and the draft's title.
//
// promote --no-download checks the APK and its gzip copy by the SHA-256 GitHub
// records for the stored assets instead of downloading them: verify downloaded
// and checked exactly those bytes (its verification.json names the gzip copy's
// SHA-256 too). (The release tool looks for "[--before-tag] [--no-download]" in
// the usage line above to know a commit's promote takes the flag.)
//
// A failed check exits 1. A command that could not finish for another reason,
// such as GitHub not answering or a download cut short, exits 75 (EX_TEMPFAIL):
// the release tool runs such a check again.
//
// apksigner and aapt2 come from the newest build-tools in ANDROID_HOME (or
// ANDROID_SDK_ROOT); apksigner needs Java on PATH.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'

export const CANDIDATE_SCHEMA = 'godbot.android-candidate.v1'
export const VERIFICATION_SCHEMA = 'godbot.android-verification.v1'
export const PACKAGE = 'io.github.renjiegod.godbot'
// What verification.json must show passed (or waived, with a reason) for a release.
export const REQUIRED_CHECKS = ['signature', 'version-code', 'upgrade-install']
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const COMMIT = /^[0-9a-f]{40}$/
const TAG = /^v(\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?)$/

export class ReleaseError extends Error {}
const fail = message => { throw new ReleaseError(message) }
const sha256 = data => createHash('sha256').update(data).digest('hex')
export const apkName = version => `godbot-${version}.apk`

export function tagVersion(tag) {
  return TAG.exec(String(tag ?? ''))?.[1] ?? fail(`${tag} is not a version tag like v1.2.3`)
}

/** A certificate fingerprint in the AB:CD:… form, from that form or plain hex. */
export function fingerprint(text) {
  const hex = String(text ?? '').replace(/:/g, '').trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(hex)) fail(`${text} is not a SHA-256 certificate fingerprint`)
  return hex.toUpperCase().match(/../g).join(':')
}

/** The release certificate every published APK is signed with (release/signing-cert.sha256). */
export function pinnedCertificate(root = ROOT) {
  const line = readFileSync(join(root, 'release/signing-cert.sha256'), 'utf8').split('\n').map(text => text.trim()).find(text => text && !text.startsWith('#'))
  return fingerprint(line)
}

/** The versionCode app.config.js gives a version: the one Android compares. */
export function expectedVersionCode(version, root = ROOT) {
  return createRequire(join(root, 'package.json'))('./app.config.js').versionCode(version)
}

/** apksigner and aapt2 from the newest build-tools of the Android SDK. */
export function buildTools(env = process.env) {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || fail('Set ANDROID_HOME to the Android SDK (apksigner and aapt2 come from its build-tools)')
  const dir = join(sdk, 'build-tools')
  const versions = existsSync(dir) ? readdirSync(dir).filter(name => /^\d+(\.\d+)*$/.test(name)) : []
  versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const newest = versions.at(-1) ?? fail(`No build-tools in ${dir}`)
  return { apksigner: join(dir, newest, 'apksigner'), aapt2: join(dir, newest, 'aapt2') }
}

const runTool = (file, args) => execFileSync(file, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

/** The signers apksigner verified on an APK. apksigner exits non-zero when any signature fails to verify. */
export function readSignature(output) {
  const schemes = Object.fromEntries([...output.matchAll(/^Verified using (v[\d.]+) scheme[^:]*: (true|false)$/gm)].map(([, scheme, ok]) => [scheme, ok === 'true']))
  const signers = Number(/^Number of signers: (\d+)$/m.exec(output)?.[1] ?? NaN)
  const certificates = [...new Set([...output.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/gi)].map(([, hex]) => fingerprint(hex)))]
  return { schemes, signers, certificates }
}

/** package name, versionCode and versionName from `aapt2 dump badging`. */
export function readBadging(output) {
  const line = output.split('\n').find(text => text.startsWith('package:')) ?? fail('aapt2 printed no package line')
  const field = name => new RegExp(`\\b${name}='([^']*)'`).exec(line)?.[1]
  return { name: field('name'), versionCode: Number(field('versionCode')), versionName: field('versionName') }
}

/** The APK is signed by exactly one signer, with the pinned release certificate, under v2 or v3. */
export function checkSignature(apk, { tools = buildTools(), run = runTool, pin = pinnedCertificate() } = {}) {
  let output
  try { output = run(tools.apksigner, ['verify', '--print-certs', '--verbose', apk]) } catch (error) { fail(`apksigner could not verify ${apk}: ${String(error.stderr ?? error.message).trim()}`) }
  const signature = readSignature(output)
  if (!signature.schemes.v2 && !signature.schemes.v3) fail(`${apk} has no verified v2 or v3 signature`)
  if (signature.signers !== 1 || signature.certificates.length !== 1) fail(`${apk} has ${signature.signers} signers (${signature.certificates.join(', ') || 'no certificate'}); a release has exactly one`)
  if (signature.certificates[0] !== pin) fail(`${apk} is signed with ${signature.certificates[0]}, not the release certificate ${pin}. A debug or other key can never update installed copies.`)
  return { certSha256: pin, schemes: signature.schemes }
}

const runGh = (args, { binary = false } = {}) =>
  execFileSync('gh', args, { encoding: binary ? 'buffer' : 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const runGit = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function newer(a, b) {
  const parts = text => { const [core, pre] = text.split(/-(.*)/s); return { nums: core.split('.').map(Number), pre: pre ?? null } }
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] > y.nums[i]
  if (x.pre === y.pre) return false
  if (x.pre === null) return true
  if (y.pre === null) return false
  return x.pre.localeCompare(y.pre, 'en', { numeric: true }) > 0
}

const releaseVersion = release => TAG.exec(String(release?.tag_name ?? ''))?.[1] ?? null
const assetDownload = (gh, repo, asset) => Buffer.from(gh(['api', '-H', 'Accept: application/octet-stream', `repos/${repo}/releases/assets/${asset.id}`], { binary: true }))

/**
 * The newest published release before `version`, with its versionCode and signing
 * certificate: from its app-metadata.json, or read from its APK for releases made
 * before app-metadata.json existed.
 */
export function previousRelease({ repo, version, gh = runGh, tools, run = runTool }) {
  const releases = JSON.parse(gh(['api', `repos/${repo}/releases?per_page=100`]))
  const published = releases.filter(item => !item?.draft && releaseVersion(item) && newer(version, releaseVersion(item)))
  published.sort((a, b) => (newer(releaseVersion(a), releaseVersion(b)) ? -1 : 1))
  const release = published[0]
  if (!release) return null
  const versionName = releaseVersion(release)
  const metadata = release.assets?.find(item => item?.name === 'app-metadata.json')
  if (metadata) {
    const record = JSON.parse(assetDownload(gh, repo, metadata).toString('utf8'))
    return { versionName, versionCode: record.versionCode, certSha256: record.certSha256 }
  }
  const apk = release.assets?.find(item => item?.name === apkName(versionName)) ?? fail(`${release.tag_name} has neither app-metadata.json nor ${apkName(versionName)}`)
  const dir = mkdtempSync(join(tmpdir(), 'godbot-previous-apk-'))
  try {
    const file = join(dir, apk.name)
    writeFileSync(file, assetDownload(gh, repo, apk))
    const badge = readBadging(run(tools.aapt2, ['dump', 'badging', file]))
    const signature = readSignature(run(tools.apksigner, ['verify', '--print-certs', '--verbose', file]))
    return { versionName, versionCode: badge.versionCode, certSha256: signature.certificates.length === 1 ? signature.certificates[0] : null }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * app-metadata.json for a release build of `commit`: it must carry this
 * package's version and versionCode, be signed with the release certificate, and
 * come after the newest published release, which must have the same certificate.
 */
export function describe(apk, { commit, runUrl = null, repo = null, root = ROOT, tools = buildTools(), run = runTool, gh = runGh }) {
  if (!COMMIT.test(String(commit ?? ''))) fail('describe needs --commit with a full 40-character commit SHA')
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const badge = readBadging(run(tools.aapt2, ['dump', 'badging', apk]))
  const problems = []
  if (badge.name !== PACKAGE) problems.push(`The APK is ${badge.name}, not ${PACKAGE}`)
  if (badge.versionName !== version) problems.push(`The APK is version ${badge.versionName}, not package.json's ${version}`)
  if (badge.versionCode !== expectedVersionCode(version, root)) problems.push(`The APK's versionCode is ${badge.versionCode}, not ${expectedVersionCode(version, root)}`)
  const pin = pinnedCertificate(root)
  const { certSha256 } = checkSignature(apk, { tools, run, pin })
  const previous = repo ? previousRelease({ repo, version, gh, tools, run }) : null
  if (previous && !(badge.versionCode > previous.versionCode)) problems.push(`versionCode ${badge.versionCode} does not come after ${previous.versionName}'s ${previous.versionCode}`)
  if (previous?.certSha256 && previous.certSha256 !== pin) problems.push(`${previous.versionName} was signed with ${previous.certSha256}, not the pinned ${pin}`)
  const source = JSON.parse(readFileSync(join(root, 'godbot/SOURCE.json'), 'utf8')).godbot
  if (source?.dirty !== false || !COMMIT.test(String(source?.commit ?? ''))) problems.push('godbot/SOURCE.json does not name a committed dsh-godbot revision')
  if (problems.length) fail(`This APK cannot be a release:\n- ${problems.join('\n- ')}`)
  const bytes = readFileSync(apk)
  return {
    schema: CANDIDATE_SCHEMA,
    package: PACKAGE,
    versionName: version,
    versionCode: badge.versionCode,
    tag: 'v' + version,
    commit,
    apk: { name: apkName(version), sha256: sha256(bytes), size: statSync(apk).size },
    certSha256,
    godbot: { commit: source.commit },
    previous: previous ? { versionName: previous.versionName, versionCode: previous.versionCode } : null,
    built: { runUrl },
    createdAt: new Date().toISOString(),
  }
}

// The release key comes in these, never from the repository; app.config.js signs with them.
export const SIGNING_ENV = ['GODBOT_ANDROID_KEYSTORE', 'GODBOT_ANDROID_KEYSTORE_PASSWORD', 'GODBOT_ANDROID_KEY_ALIAS', 'GODBOT_ANDROID_KEY_PASSWORD']
const DSH_GODBOT = 'https://github.com/renjiegod/dsh-godbot.git'

// A release builds the same on any machine: in CI's locale and time zone, whatever the release machine's are.
export const BUILD_ENV = { LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'UTC' }

/** What a release command runs, its output shown as it comes; tests pass their own. */
const runStep = (file, args, { cwd, env } = {}) => {
  console.error(`$ ${file} ${args.join(' ')}`)
  execFileSync(file, args, { cwd, env: { ...process.env, ...BUILD_ENV, ...env }, stdio: ['ignore', 'inherit', 'inherit'] })
}
const readCommand = (file, args, { cwd } = {}) => execFileSync(file, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A line in the format of `sha256sum`, which .sha256 files and `sha256sum -c` use. */
export const checksumLine = (name, bytes) => `${sha256(bytes)}  ${name}\n`

/**
 * Build the release APK of `commit` in `cwd`, a checkout at that commit with
 * nothing changed and its dependencies installed, signed with the release key
 * named by SIGNING_ENV: type checks and tests, the shared Godbot files checked
 * against the committed dsh-godbot revision they came from (GODBOT_SRC, a checkout
 * of it; cloned when unset), Expo prebuild and Gradle. Writes into `out` the APK,
 * its .sha256, the gzip copy the relay serves, app-metadata.json (describe: the
 * pinned certificate, a versionCode after the last release of `repo`), and
 * release.json: the draft release that carries them. Answers release.json.
 */
export async function build({ commit, out, repo = null, cwd = ROOT, env = process.env, run = runStep, read = readCommand, tools = null, describeApk = describe, log = message => console.error(message) }) {
  if (!COMMIT.test(String(commit ?? ''))) fail('build needs --commit with a full 40-character commit SHA')
  if (!out) fail('build needs --out <dir>')
  const head = read('git', ['rev-parse', 'HEAD'], { cwd })
  if (head !== commit) fail(`This checkout is at ${head}, not ${commit}`)
  if (read('git', ['status', '--porcelain'], { cwd })) fail('This checkout has local changes; a release is built from the commit alone')
  const missing = SIGNING_ENV.filter(name => !env[name])
  if (missing.length) fail(`A release is signed with the release key, never the debug key: set ${missing.join(', ')}`)
  if (!existsSync(env.GODBOT_ANDROID_KEYSTORE)) fail(`There is no keystore at ${env.GODBOT_ANDROID_KEYSTORE}`)
  if (!env.JAVA_HOME) fail('Set JAVA_HOME to a JDK 17 for Gradle')
  const sdkTools = tools ?? buildTools(env)
  const { version } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true, mode: 0o700 })

  run('npm', ['ci', '--no-audit', '--no-fund'], { cwd })
  run('npm', ['run', 'typecheck'], { cwd })
  run('npm', ['test'], { cwd })
  // The shared files must be the committed dsh-godbot revision SOURCE.json names.
  const source = JSON.parse(readFileSync(join(cwd, 'godbot/SOURCE.json'), 'utf8')).godbot
  if (source?.dirty !== false || !COMMIT.test(String(source?.commit ?? ''))) fail('godbot/ was synced from uncommitted dsh-godbot changes; a release needs a committed source')
  let godbotSrc = env.GODBOT_SRC
  let clone = null
  if (godbotSrc) {
    const at = read('git', ['-C', godbotSrc, 'rev-parse', 'HEAD'])
    if (at !== source.commit) fail(`GODBOT_SRC is at ${at}, not the dsh-godbot commit ${source.commit} that godbot/SOURCE.json names`)
  } else {
    clone = mkdtempSync(join(tmpdir(), 'godbot-src-'))
    godbotSrc = join(clone, 'dsh-godbot')
    run('git', ['clone', '--quiet', '--filter=blob:none', DSH_GODBOT, godbotSrc])
    run('git', ['-C', godbotSrc, 'checkout', '--quiet', '--detach', source.commit])
  }
  try {
    run('npm', ['run', 'check:godbot'], { cwd, env: { GODBOT_SRC: godbotSrc } })
  } finally {
    if (clone) rmSync(clone, { recursive: true, force: true })
  }

  run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], { cwd })
  const android = join(cwd, 'android')
  try {
    run('./gradlew', ['assembleRelease', '-PreactNativeArchitectures=arm64-v8a'], { cwd: android })
  } finally {
    // The daemon would outlive the checkout it built.
    try { run('./gradlew', ['--stop'], { cwd: android }) } catch { /* not running */ }
  }
  const name = apkName(version)
  const apk = join(out, name)
  copyFileSync(join(android, 'app/build/outputs/apk/release/app-release.apk'), apk)
  const metadata = describeApk(apk, { commit, repo, root: cwd, tools: sdkTools })
  metadata.built = { ...metadata.built, by: 'godbot-release', platform: `${process.platform}-${process.arch}`, node: process.version }
  writeFileSync(join(out, 'app-metadata.json'), JSON.stringify(metadata, null, 2) + '\n')
  writeFileSync(apk + '.sha256', checksumLine(name, readFileSync(apk)))
  // The relay serves this copy with Content-Encoding: gzip to clients that accept it.
  run('gzip', ['-9', '-k', '-n', apk], { cwd: out })
  if (!existsSync(apk + '.gz')) fail(`gzip wrote no ${name}.gz`)
  const release = {
    tag: metadata.tag,
    version,
    title: `Godbot for Android ${version}`,
    prerelease: version.includes('-'),
    notes: '',
    generateNotes: true,
    assets: [name, name + '.sha256', name + '.gz', 'app-metadata.json'],
  }
  writeFileSync(join(out, 'release.json'), JSON.stringify(release, null, 2) + '\n')
  log(`Built ${name} ${metadata.apk.sha256}, versionCode ${metadata.versionCode}, signed with ${metadata.certSha256}`)
  return release
}

/** Problems with a verification.json record for `metadata`; empty when it vouches for the APK. */
export function verificationProblems(verified, metadata, pin) {
  if (verified?.schema !== VERIFICATION_SCHEMA) return [`verification.json is not a ${VERIFICATION_SCHEMA} record`]
  const problems = []
  if (verified.apk?.sha256 !== metadata?.apk?.sha256) problems.push(`verification.json verified ${verified.apk?.sha256}, not ${metadata?.apk?.sha256}`)
  if (verified.versionCode !== metadata?.versionCode) problems.push(`verification.json names versionCode ${verified.versionCode}, not ${metadata?.versionCode}`)
  if (verified.certSha256 !== pin) problems.push(`verification.json names the certificate ${verified.certSha256}, not ${pin}`)
  if (verified.result !== 'passed') problems.push('verification.json does not say passed')
  const checks = new Map((Array.isArray(verified.checks) ? verified.checks : []).map(item => [item?.id, item]))
  for (const id of REQUIRED_CHECKS) {
    const check = checks.get(id)
    if (!check) problems.push(`verification.json has no ${id} check`)
    else if (check.status !== 'passed' && !(check.status === 'waived' && String(check.reason ?? '').trim())) problems.push(`The ${id} check is ${check.status}`)
  }
  return problems
}

/** The SHA-256 GitHub records for a release asset, or null when it records none. */
export const recordedDigest = asset => /^sha256:([0-9a-f]{64})$/.exec(String(asset?.digest ?? ''))?.[1] ?? null

/**
 * Publish the draft release for `tag` once its APK, app-metadata.json,
 * verification.json, the gzip copy and the tag agree, or re-check a release that
 * is already published. With `beforeTag` the tag does not have to exist yet.
 *
 * With `download: false` the APK is not downloaded: GitHub's recorded SHA-256 for
 * it must be app-metadata.json's, and the gzip copy's must be the one
 * verification.json names (the gzip copy is downloaded and unpacked when it names
 * none). The records and the sidecar are small and always read.
 */
export async function promote({ repo, tag, dryRun = false, beforeTag = false, download = true, cwd = ROOT, gh = runGh, git = runGit, log = message => console.error(message) }) {
  const version = tagVersion(tag)
  const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  if (pkg.version !== version) fail(`${tag} does not match package.json version ${pkg.version}`)
  const pin = pinnedCertificate(cwd)
  const releases = JSON.parse(gh(['api', `repos/${repo}/releases?per_page=100`]))
  const matching = releases.filter(item => item?.tag_name === tag)
  if (matching.length === 0) fail(`There is no release candidate for ${tag}: build one on its commit first (godbot-release candidate android)`)
  if (matching.length > 1) fail(`${matching.length} releases name ${tag}; delete the stale drafts first`)
  const [release] = matching
  const assetOf = name => release.assets?.find(item => item?.name === name) ?? fail(`The ${tag} release has no ${name}`)
  // A download that fails is not a failed check: it leaves this function as is (exit 75).
  const json = (name) => {
    const bytes = assetDownload(gh, repo, assetOf(name))
    try { return JSON.parse(bytes.toString('utf8')) } catch { return fail(`${name} is not readable JSON`) }
  }
  const metadata = json('app-metadata.json')
  const verified = json('verification.json')
  const apkAsset = assetOf(apkName(version))
  const gzAsset = assetOf(apkAsset.name + '.gz')
  const recorded = recordedDigest(apkAsset)
  // The APK's SHA-256: hashed from its bytes, or without the download the one GitHub records.
  const actual = download ? sha256(assetDownload(gh, repo, apkAsset)) : recorded
  const problems = []
  const expect = (ok, message) => { if (!ok) problems.push(message) }
  expect(metadata?.schema === CANDIDATE_SCHEMA, `app-metadata.json is not a ${CANDIDATE_SCHEMA} record`)
  expect(metadata?.tag === tag && metadata?.versionName === version, `app-metadata.json describes ${metadata?.tag}, not ${tag}`)
  expect(metadata?.certSha256 === pin, `app-metadata.json names the certificate ${metadata?.certSha256}, not the pinned ${pin}`)
  if (release.draft) expect(release.target_commitish === metadata?.commit, `The draft targets ${release.target_commitish}, not ${metadata?.commit}`)
  if (download) {
    expect(actual === metadata?.apk?.sha256, `The release APK's SHA-256 is ${actual}, not app-metadata.json's ${metadata?.apk?.sha256}`)
    expect(recorded === actual, `GitHub records ${apkAsset.digest ?? 'no digest'} for ${apkAsset.name}`)
  } else {
    expect(recorded === metadata?.apk?.sha256, `GitHub records ${apkAsset.digest ?? 'no digest'} for ${apkAsset.name}, not app-metadata.json's sha256:${metadata?.apk?.sha256}`)
  }
  expect(apkAsset.size === metadata?.apk?.size, `${apkAsset.name} has ${apkAsset.size} bytes, not ${metadata?.apk?.size}`)
  const sidecar = assetDownload(gh, repo, assetOf(apkAsset.name + '.sha256')).toString('utf8').trim().split(/\s+/)[0]?.toLowerCase()
  expect(sidecar === actual, `${apkAsset.name}.sha256 does not state the APK's SHA-256`)
  const verifiedGzip = /^[0-9a-f]{64}$/.test(String(verified?.gzip?.sha256 ?? '')) ? verified.gzip.sha256 : null
  if (download || !verifiedGzip) {
    const gz = assetDownload(gh, repo, gzAsset)
    let unzipped = null
    try { unzipped = sha256(gunzipSync(gz, { maxOutputLength: 512 * 1024 * 1024 })) } catch { /* not gzip: the check below fails */ }
    expect(unzipped === actual, `${apkAsset.name}.gz does not unpack to the APK`)
  } else {
    expect(recordedDigest(gzAsset) === verifiedGzip, `GitHub records ${gzAsset.digest ?? 'no digest'} for ${gzAsset.name}, not the sha256:${verifiedGzip} verification.json names`)
  }
  problems.push(...verificationProblems(verified, metadata, pin))
  let tagged = ''
  try { tagged = git(['rev-parse', '--verify', '--quiet', 'refs/tags/' + tag + '^{commit}'], cwd) } catch { /* no such tag */ }
  if (tagged ? tagged !== metadata?.commit : !beforeTag) problems.push(`${tag} points at ${tagged || 'nothing'}, not the candidate's commit ${metadata?.commit}`)
  git(['fetch', '--quiet', 'origin', 'main'], cwd)
  try { git(['merge-base', '--is-ancestor', String(metadata?.commit), 'origin/main'], cwd) } catch { problems.push(`The candidate's commit ${metadata?.commit} is not on main`) }
  for (const other of releases) {
    const otherVersion = releaseVersion(other)
    if (other !== release && !other?.draft && otherVersion && newer(otherVersion, version)) problems.push(`${other.tag_name} is already published; ${tag} would come out after a newer release`)
  }
  if (problems.length) fail(`${tag} cannot be published:\n- ${problems.join('\n- ')}`)
  const how = download ? '' : ' (checked by the SHA-256 GitHub records; not downloaded)'
  if (!release.draft) {
    log(`${tag} is already published with the verified APK ${actual}${how}`)
    return { tag, published: true, changed: false, downloaded: download, metadata }
  }
  if (dryRun) {
    log(`${tag} is ready to publish (dry run): ${apkAsset.name} ${actual}${how}`)
    return { tag, published: false, changed: false, downloaded: download, metadata }
  }
  gh(['api', '-X', 'PATCH', `repos/${repo}/releases/${release.id}`, '-F', 'draft=false', '-f', `make_latest=${version.includes('-') ? 'false' : 'true'}`])
  log(`Published ${tag}: ${apkAsset.name} ${actual}${how}`)
  return { tag, published: true, changed: true, downloaded: download, metadata }
}

/**
 * The exit status for an error: 1 when a check failed or the command was used
 * wrongly, which another try will not change; 75 (EX_TEMPFAIL) for anything else,
 * such as GitHub not answering or a download cut short, which may pass on another try.
 */
export const exitCode = error => error instanceof ReleaseError ? 1 : 75

function options(rest) {
  try {
    return parseArgs({ args: rest, allowPositionals: true, options: {
      commit: { type: 'string' }, 'run-url': { type: 'string' }, repo: { type: 'string' }, tag: { type: 'string' }, out: { type: 'string' },
      'dry-run': { type: 'boolean' }, 'before-tag': { type: 'boolean' }, 'no-download': { type: 'boolean' },
    } })
  } catch (error) {
    fail(error.message)
  }
}

export async function main(argv) {
  const [command, ...rest] = argv
  const { values, positionals } = options(rest)
  const print = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n')
  const need = (value, flag) => value ?? fail(`${command} needs ${flag}`)
  switch (command) {
    case 'build':
      return print(await build({ commit: need(values.commit, '--commit'), out: resolve(need(values.out, '--out')), repo: values.repo ?? null }))
    case 'check-signature': {
      const apk = need(positionals[0], '<apk>')
      const result = checkSignature(apk)
      console.error(`${apk} is signed with the release certificate ${result.certSha256}`)
      return print(result)
    }
    case 'describe':
      return print(describe(need(positionals[0], '<apk>'), { commit: values.commit, runUrl: values['run-url'] ?? null, repo: values.repo ?? null }))
    case 'promote': {
      const { metadata, ...result } = await promote({ repo: need(values.repo, '--repo'), tag: need(values.tag, '--tag'), dryRun: values['dry-run'] === true, beforeTag: values['before-tag'] === true, download: values['no-download'] !== true })
      return print({ ...result, sha256: metadata.apk.sha256, versionCode: metadata.versionCode, commit: metadata.commit })
    }
    default:
      fail('Use: build | check-signature | describe | promote (see the top of scripts/release-apk.mjs)')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof ReleaseError ? error.message : error.stack ?? error)
    process.exitCode = exitCode(error)
  })
}
