/**
 * dsh-nai-imagegen — About info, update checker & safe auto-updater.
 *
 * Supports both installation shapes cleanly without external dependencies:
 *   1. Git clone (`<packageRoot>/.git` exists) -> `git fetch --tags` + fast-forward
 *      with dirty-tree protection and automatic rollback to previous HEAD.
 *   2. Extracted friend-zip / release archive -> download via `lib/net.js`
 *      (proxy + redirect + optional mirror support), optional SHA256 verification,
 *      in-process `unzip()` from `lib/nai.js`, staged validation, backup & swap
 *      preserving user/local files, and automatic rollback on failure.
 *
 * Never kills or restarts the host process: after applying files on disk it
 * marks `pendingRestart: true` so the panel shows a calm restart banner.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { STATE_DIR } from './config.js'
import { atomicWriteFile, readJsonSafe, withFileLock } from './json-store.js'
import { logEvent } from './log.js'
import { unzip } from './nai.js'
import { httpRequest } from './net.js'
import { resolveWithin } from './util.js'

const execFileAsync = promisify(execFile)

/** Persisted update-check cache & pending-restart flag. */
export const UPDATE_STATE_FILE = join(STATE_DIR, 'update-state.json')
/** Where pre-update backups of package code are kept (last 3 retained). */
export const UPDATE_BACKUPS_DIR = join(STATE_DIR, 'backups')

const DEFAULT_REPO_OWNER = 'kalinkamineral'
const DEFAULT_REPO_NAME = 'dsh-nai-imagegen'
const DEFAULT_API_BASE = 'https://api.github.com'
const CHECK_TTL_MS = 24 * 60 * 60 * 1000
const SOFT_CACHE_MS = 5 * 60 * 1000
const MAX_REDIRECTS = 6
const MAX_ZIP_DOWNLOAD_BYTES = 48 * 1024 * 1024
const MAX_BACKUPS = 3

/** Top-level directories/files in `packageRoot` that belong to the user/runtime, never overwritten or deleted. */
const PRESERVED_ROOT_ENTRIES = new Set([
  '.git',
  'node_modules',
  '_in',
  '_out',
  'logs',
  'dist',
  'config.json',
  'config.local.json',
  '.env'
])
/** Nested paths inside `packageRoot` preserved across zip updates. */
const PRESERVED_REL_PREFIXES = ['assets/thumbs/', 'assets/full/', 'antigravity/data/', 'antigravity/node_modules/']

/** Live in-memory job progress for the About panel's progress bar. */
let currentJob = {
  status: 'idle', // idle | checking | downloading | verifying | backing-up | applying | done | error
  stage: '',
  received: 0,
  total: null,
  targetVersion: '',
  startedAt: 0,
  finishedAt: 0,
  error: ''
}
let activeUpdatePromise = null

/** @returns a snapshot of the live update job state. */
export function getUpdateJob() {
  return { ...currentJob }
}

function setJob(patch) {
  currentJob = { ...currentJob, ...patch }
}

/**
 * Parse a SemVer string (`v0.9.8`, `1.2.3-rc.1`, etc.).
 * @param raw - version string.
 * @returns `{ major, minor, patch, pre }` or `null`.
 */
export function parseSemver(raw) {
  const text = String(raw ?? '').trim().replace(/^v/i, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (match === null) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split('.') : []
  }
}

/**
 * Compare two SemVer strings: returns `-1`, `0`, or `1`.
 * Unparseable strings fall back to lexicographical comparison.
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (pa === null || pb === null) {
    const sa = String(a ?? '').trim().replace(/^v/i, '')
    const sb = String(b ?? '').trim().replace(/^v/i, '')
    return sa === sb ? 0 : sa > sb ? 1 : -1
  }
  for (const field of ['major', 'minor', 'patch']) {
    if (pa[field] !== pb[field]) return pa[field] > pb[field] ? 1 : -1
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0
  if (pa.pre.length === 0) return 1
  if (pb.pre.length === 0) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i += 1) {
    if (i >= pa.pre.length) return -1
    if (i >= pb.pre.length) return 1
    const xa = pa.pre[i]
    const xb = pb.pre[i]
    const na = /^\d+$/.test(xa) ? Number(xa) : null
    const nb = /^\d+$/.test(xb) ? Number(xb) : null
    if (na !== null && nb !== null) {
      if (na !== nb) return na > nb ? 1 : -1
    } else if (na !== null) {
      return -1
    } else if (nb !== null) {
      return 1
    } else if (xa !== xb) {
      return xa > xb ? 1 : -1
    }
  }
  return 0
}

/**
 * Extract GitHub `{ owner, repo }` from a `package.json` repository URL.
 * @param pkg - parsed package.json object.
 */
function repoFromPackage(pkg) {
  const raw = typeof pkg?.repository === 'string' ? pkg.repository : String(pkg?.repository?.url ?? '')
  const match = /github\.com[/:]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?$/i.exec(raw.trim())
  if (match !== null) return { owner: match[1], repo: match[2] }
  return { owner: DEFAULT_REPO_OWNER, repo: DEFAULT_REPO_NAME }
}

/** Run git safely with a short timeout and optional proxy env. */
async function runGit(args, cwd, options = {}) {
  const { timeout = 30000, proxy = null } = options
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  if (typeof proxy === 'string' && proxy.trim() !== '') {
    env.HTTP_PROXY = proxy
    env.HTTPS_PROXY = proxy
    env.http_proxy = proxy
    env.https_proxy = proxy
  }
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    env,
    timeout,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024
  })
  return { stdout: String(stdout ?? '').trim(), stderr: String(stderr ?? '').trim() }
}

/**
 * Inspect the current plugin installation (version, git/zip mode, runtime info).
 * @param packageRoot - absolute path to the plugin root directory.
 */
export async function detectInstallInfo(packageRoot) {
  const root = resolve(packageRoot)
  let pkg = {}
  try {
    pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  } catch {
    pkg = {}
  }
  const { owner, repo } = repoFromPackage(pkg)
  const hasGitDir = existsSync(join(root, '.git'))
  let git = null
  if (hasGitDir) {
    try {
      const [branchRes, commitRes, statusRes] = await Promise.all([
        runGit(['rev-parse', '--abbrev-ref', 'HEAD'], root, { timeout: 3000 }),
        runGit(['rev-parse', '--short', 'HEAD'], root, { timeout: 3000 }),
        runGit(['status', '--porcelain'], root, { timeout: 3000 })
      ])
      git = {
        branch: branchRes.stdout || 'HEAD',
        commit: commitRes.stdout || '',
        dirty: statusRes.stdout.length > 0
      }
    } catch {
      git = null
    }
  }
  return {
    name: String(pkg.name || 'dsh-nai-imagegen'),
    version: String(pkg.version || '0.0.0'),
    description: String(pkg.description || ''),
    license: String(pkg.license || 'MIT'),
    repoOwner: owner,
    repoName: repo,
    homepage: String(pkg.homepage || `https://github.com/${owner}/${repo}`),
    releasesUrl: `https://github.com/${owner}/${repo}/releases`,
    issuesUrl: String(pkg.bugs?.url || `https://github.com/${owner}/${repo}/issues`),
    packageRoot: root,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    installMode: git !== null ? 'git' : 'zip',
    git
  }
}

/** @returns the stored update-state document, normalized. */
export async function readUpdateState() {
  const loaded = await readJsonSafe(UPDATE_STATE_FILE)
  const raw = loaded.data !== null && typeof loaded.data === 'object' ? loaded.data : {}
  return {
    etag: typeof raw.etag === 'string' ? raw.etag : '',
    lastCheckedAt: typeof raw.lastCheckedAt === 'string' ? raw.lastCheckedAt : '',
    lastError: typeof raw.lastError === 'string' ? raw.lastError : '',
    latest: raw.latest !== null && typeof raw.latest === 'object' ? raw.latest : null,
    pendingRestart: raw.pendingRestart === true,
    appliedVersion: typeof raw.appliedVersion === 'string' ? raw.appliedVersion : '',
    appliedAt: typeof raw.appliedAt === 'string' ? raw.appliedAt : '',
    lastBackupDir: typeof raw.lastBackupDir === 'string' ? raw.lastBackupDir : ''
  }
}

/** Persist a partial update to `update-state.json`. */
export async function writeUpdateState(patch) {
  return withFileLock(UPDATE_STATE_FILE, async () => {
    const current = await readUpdateState()
    const next = { ...current, ...(patch ?? {}) }
    await atomicWriteFile(UPDATE_STATE_FILE, `${JSON.stringify(next, null, 2)}\n`)
    return next
  })
}

/**
 * Prefix a GitHub download URL with an optional user-configured mirror.
 * Only applies to `https://github.com/` or `https://objects.githubusercontent.com/`.
 */
export function applyMirrorUrl(url, mirror) {
  const m = String(mirror ?? '').trim()
  if (m === '') return url
  if (!/^https?:\/\//i.test(m)) return url
  if (!/^https:\/\/(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)\//i.test(url)) {
    return url
  }
  return `${m.replace(/\/+$/, '')}/${url}`
}

/**
 * Perform an HTTP GET via `lib/net.js` following up to `maxRedirects` 3xx redirects.
 * Strips `Authorization` when crossing origins so credentials never leak to CDNs.
 */
export async function httpGetFollowRedirects(options) {
  const {
    url,
    headers = {},
    proxy = null,
    signal = null,
    timeoutMs = 30000,
    totalTimeoutMs = 120000,
    maxBytes = MAX_ZIP_DOWNLOAD_BYTES,
    onProgress = null,
    maxRedirects = MAX_REDIRECTS
  } = options

  let currentUrl = url
  let currentHeaders = { ...headers }

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await httpRequest({
      url: currentUrl,
      method: 'GET',
      headers: currentHeaders,
      proxy,
      signal,
      timeoutMs,
      totalTimeoutMs,
      maxBytes,
      onProgress: hop === maxRedirects ? onProgress : (info) => {
        // Only emit progress when not a tiny redirect response (avoid flicker).
        if (typeof onProgress === 'function' && (info.total === null || info.total > 1024)) onProgress(info)
      }
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers?.location
      if (!location) return response
      const prevOrigin = new URL(currentUrl).origin
      const nextUrl = new URL(String(location), currentUrl).toString()
      if (new URL(nextUrl).origin !== prevOrigin) {
        const cleaned = {}
        for (const [k, v] of Object.entries(currentHeaders)) {
          if (k.toLowerCase() !== 'authorization') cleaned[k] = v
        }
        currentHeaders = cleaned
      }
      currentUrl = nextUrl
      continue
    }
    return response
  }
  throw new Error(`下载重定向次数过多（>${maxRedirects}）`)
}

/**
 * Parse a `SHA256SUMS.txt` file and return the expected lowercase hex digest for `targetName`.
 * @param text - contents of SHA256SUMS.txt.
 * @param targetName - asset filename to match.
 */
export function parseSha256Sums(text, targetName) {
  const wanted = basename(String(targetName ?? ''))
  if (wanted === '') return null
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line)
    if (match === null) continue
    if (basename(match[2].trim()) === wanted) return match[1].toLowerCase()
  }
  return null
}

/** Build the combined About + Update snapshot returned by `GET /about`. */
export async function getAboutInfo({ packageRoot, config = null }) {
  const [install, state] = await Promise.all([detectInstallInfo(packageRoot), readUpdateState()])
  // If the running process already booted on (or above) `appliedVersion`, clear the stale restart flag.
  let pendingRestart = state.pendingRestart
  if (pendingRestart && state.appliedVersion && compareSemver(install.version, state.appliedVersion) >= 0) {
    pendingRestart = false
    writeUpdateState({ pendingRestart: false }).catch(() => {})
  }
  const latestVersion = state.latest?.version ?? ''
  const updateAvailable = latestVersion !== '' && compareSemver(latestVersion, install.version) > 0
  return {
    ...install,
    update: {
      available: updateAvailable,
      latest: state.latest,
      lastCheckedAt: state.lastCheckedAt,
      lastError: state.lastError,
      pendingRestart,
      appliedVersion: state.appliedVersion,
      appliedAt: state.appliedAt,
      lastBackupDir: state.lastBackupDir,
      job: getUpdateJob()
    },
    settings: config
      ? {
          autoCheckUpdate: config.autoCheckUpdate !== false,
          autoApplyUpdate: config.autoApplyUpdate === true,
          updateMirror: String(config.updateMirror ?? '')
        }
      : null
  }
}

/**
 * Query GitHub Releases for the latest release and cache the outcome.
 */
export async function checkForUpdates(options) {
  const {
    packageRoot,
    config = null,
    proxy = null,
    force = false,
    apiBaseUrl = DEFAULT_API_BASE,
    signal = null
  } = options

  const install = await detectInstallInfo(packageRoot)
  const state = await readUpdateState()
  const nowMs = Date.now()
  const lastMs = state.lastCheckedAt ? Date.parse(state.lastCheckedAt) : 0
  const ttl = force ? 0 : SOFT_CACHE_MS

  if (!force && Number.isFinite(lastMs) && lastMs > 0 && nowMs - lastMs < ttl && state.latest !== null) {
    return getAboutInfo({ packageRoot, config })
  }

  setJob({ status: 'checking', stage: 'checking', received: 0, total: null, error: '', startedAt: nowMs })
  const apiUrl = `${String(apiBaseUrl).replace(/\/+$/, '')}/repos/${install.repoOwner}/${install.repoName}/releases/latest`
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `${install.name}/${install.version}`
  }
  if (!force && state.etag) headers['If-None-Match'] = state.etag

  try {
    const response = await httpGetFollowRedirects({
      url: apiUrl,
      headers,
      proxy,
      signal,
      timeoutMs: 20000,
      totalTimeoutMs: 30000,
      maxBytes: 2 * 1024 * 1024
    })
    const checkedAt = new Date().toISOString()

    if (response.status === 304) {
      await writeUpdateState({ lastCheckedAt: checkedAt, lastError: '' })
      setJob({ status: 'idle', stage: '', finishedAt: Date.now() })
      return getAboutInfo({ packageRoot, config })
    }

    if (response.status === 404) {
      const msg = '仓库尚未发布任何 Release'
      await writeUpdateState({ lastCheckedAt: checkedAt, lastError: msg })
      setJob({ status: 'error', stage: 'checking', error: msg, finishedAt: Date.now() })
      return getAboutInfo({ packageRoot, config })
    }

    if (response.status === 403) {
      const resetSec = Number(response.headers?.['x-ratelimit-reset'])
      const resetHint = Number.isFinite(resetSec) && resetSec > 0
        ? `（将在 ${new Date(resetSec * 1000).toLocaleTimeString()} 恢复）`
        : ''
      const msg = `GitHub API 触发匿名限流（HTTP 403）${resetHint}`
      await writeUpdateState({ lastCheckedAt: checkedAt, lastError: msg })
      setJob({ status: 'error', stage: 'checking', error: msg, finishedAt: Date.now() })
      throw new Error(msg)
    }

    if (response.status < 200 || response.status >= 300) {
      const msg = `检查更新失败（HTTP ${response.status}）`
      await writeUpdateState({ lastCheckedAt: checkedAt, lastError: msg })
      setJob({ status: 'error', stage: 'checking', error: msg, finishedAt: Date.now() })
      throw new Error(msg)
    }

    const release = JSON.parse(response.body.toString('utf8'))
    const tag = String(release.tag_name ?? '').trim()
    const version = tag.replace(/^v/i, '')
    const assets = Array.isArray(release.assets) ? release.assets : []
    const zipAsset =
      assets.find((a) => /^dsh-nai-imagegen-friend.*\.zip$/i.test(String(a?.name ?? ''))) ??
      assets.find((a) => /\.zip$/i.test(String(a?.name ?? ''))) ??
      null
    const shaAsset = assets.find((a) => /^sha256sums(\.txt)?$/i.test(String(a?.name ?? ''))) ?? null

    const latest = {
      tag,
      version,
      name: String(release.name || tag),
      body: String(release.body ?? '').slice(0, 12000),
      htmlUrl: String(release.html_url || install.releasesUrl),
      publishedAt: String(release.published_at ?? ''),
      assetName: zipAsset ? String(zipAsset.name) : '',
      assetUrl: zipAsset ? String(zipAsset.browser_download_url ?? '') : String(release.zipball_url ?? ''),
      assetSize: zipAsset ? Number(zipAsset.size) || 0 : 0,
      sha256Url: shaAsset ? String(shaAsset.browser_download_url ?? '') : ''
    }

    const etag = typeof response.headers?.etag === 'string' ? response.headers.etag : ''
    await writeUpdateState({ etag, lastCheckedAt: checkedAt, lastError: '', latest })
    setJob({ status: 'idle', stage: '', finishedAt: Date.now(), error: '' })
    logEvent('update', {
      level: 'info',
      summary: `检查更新：当前 v${install.version}，最新 ${tag || '未知'}`,
      current: install.version,
      latest: version
    })
    return getAboutInfo({ packageRoot, config })
  } catch (error) {
    const message = String(error?.message ?? error)
    await writeUpdateState({ lastCheckedAt: new Date().toISOString(), lastError: message }).catch(() => {})
    setJob({ status: 'error', stage: 'checking', error: message, finishedAt: Date.now() })
    logEvent('update', { level: 'warn', summary: `检查更新失败：${message.slice(0, 100)}`, error: message })
    throw error
  }
}

/** Check whether a relative POSIX path inside `packageRoot` must be preserved untouched. */
function isPreservedRelPath(relPosix) {
  const clean = relPosix.replace(/^\/+/, '')
  const first = clean.split('/')[0]
  if (PRESERVED_ROOT_ENTRIES.has(first)) return true
  return PRESERVED_REL_PREFIXES.some((prefix) => clean.startsWith(prefix) || `${clean}/` === prefix)
}

/** Recursively list all managed (non-preserved) relative file paths under `root`. */
async function listManagedFiles(root, dir = root, out = []) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(dir, entry.name)
    const relPosix = relative(root, full).replace(/\\/g, '/')
    if (isPreservedRelPath(relPosix)) continue
    if (entry.isDirectory()) {
      await listManagedFiles(root, full, out)
    } else if (entry.isFile()) {
      out.push(relPosix)
    }
  }
  return out
}

/** Remove oldest backup directories, keeping at most `MAX_BACKUPS`. */
async function pruneBackups() {
  try {
    const entries = await readdir(UPDATE_BACKUPS_DIR, { withFileTypes: true })
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort()
    while (dirs.length > MAX_BACKUPS) {
      const oldest = dirs.shift()
      await rm(join(UPDATE_BACKUPS_DIR, oldest), { recursive: true, force: true }).catch(() => {})
    }
  } catch {
    // backups dir may not exist yet
  }
}

/**
 * Unpack a release zip buffer into `stageDir`, stripping its envelope prefix
 * (`dsh-nai-imagegen-friend/plugin/dsh-nai-imagegen/` or GitHub zipball root).
 * @param zipBuf - downloaded zip bytes.
 * @param stageDir - empty temporary staging directory.
 * @returns list of staged relative POSIX file paths.
 */
const MAX_RELEASE_ZIP_ENTRIES = 4096

export async function extractReleaseZip(zipBuf, stageDir) {
  const members = unzip(zipBuf, { maxEntries: MAX_RELEASE_ZIP_ENTRIES })
  if (members.length === 0) throw new Error('更新包为空')
  const normalized = members.map((m) => ({
    name: String(m.name ?? '').replace(/\\/g, '/').replace(/^\/+/, ''),
    data: m.data
  }))

  // Locate the plugin root inside the archive by finding `package.json`.
  const pkgCandidates = normalized
    .filter((m) => (m.name === 'package.json' || m.name.endsWith('/package.json')) && !m.name.endsWith('/antigravity/package.json'))
    .sort((a, b) => {
      const aFriend = a.name.includes('/plugin/dsh-nai-imagegen/package.json') ? 0 : 1
      const bFriend = b.name.includes('/plugin/dsh-nai-imagegen/package.json') ? 0 : 1
      if (aFriend !== bFriend) return aFriend - bFriend
      return a.name.length - b.name.length
    })
  if (pkgCandidates.length === 0) throw new Error('更新包中未找到 package.json')
  const prefix = pkgCandidates[0].name.slice(0, pkgCandidates[0].name.length - 'package.json'.length)

  await mkdir(stageDir, { recursive: true })
  const written = []
  for (const member of normalized) {
    if (!member.name.startsWith(prefix)) continue
    const rel = member.name.slice(prefix.length)
    if (rel === '' || rel.endsWith('/')) continue
    if (isPreservedRelPath(rel)) continue
    // Reject Zip Slip path escapes before touching the filesystem.
    const dest = resolveWithin(stageDir, rel)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, member.data)
    written.push(rel)
  }

  // Validate essential plugin entrypoints exist and package.json is readable.
  const pkgRaw = await readFile(join(stageDir, 'package.json'), 'utf8')
  const pkg = JSON.parse(pkgRaw)
  if (typeof pkg?.version !== 'string' || pkg.version.trim() === '') {
    throw new Error('更新包的 package.json 缺少有效的 version 字段')
  }
  for (const reqFile of ['index.js', 'client.js']) {
    if (!existsSync(join(stageDir, reqFile))) {
      throw new Error(`更新包不完整：缺少 ${reqFile}`)
    }
  }
  return { files: written, version: pkg.version.trim() }
}

/**
 * Swap staged files into `packageRoot` with full backup and automatic rollback.
 */
async function swapStagedIntoRoot(packageRoot, stageDir, stagedFiles, oldVersion) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupDir = join(UPDATE_BACKUPS_DIR, `v${oldVersion}-${stamp}`)
  await mkdir(backupDir, { recursive: true })

  const existingFiles = await listManagedFiles(packageRoot)
  for (const rel of existingFiles) {
    const src = resolveWithin(packageRoot, rel)
    const dst = resolveWithin(backupDir, rel)
    await mkdir(dirname(dst), { recursive: true })
    await cp(src, dst)
  }

  const stagedSet = new Set(stagedFiles)
  try {
    // Write all new/updated files.
    for (const rel of stagedFiles) {
      const src = resolveWithin(stageDir, rel)
      const dst = resolveWithin(packageRoot, rel)
      await mkdir(dirname(dst), { recursive: true })
      await cp(src, dst, { force: true })
    }
    // Remove stale managed files that are no longer present in the new version.
    for (const rel of existingFiles) {
      if (stagedSet.has(rel)) continue
      await rm(resolveWithin(packageRoot, rel), { force: true }).catch(() => {})
    }
  } catch (swapErr) {
    // Roll back from backup so the plugin directory is never left half-updated.
    for (const rel of stagedFiles) {
      if (!existingFiles.includes(rel)) {
        await rm(resolveWithin(packageRoot, rel), { force: true }).catch(() => {})
      }
    }
    for (const rel of existingFiles) {
      const src = resolveWithin(backupDir, rel)
      const dst = resolveWithin(packageRoot, rel)
      await mkdir(dirname(dst), { recursive: true }).catch(() => {})
      await cp(src, dst, { force: true }).catch(() => {})
    }
    throw new Error(`覆盖文件失败，已自动回滚到 v${oldVersion}：${swapErr.message}`)
  }

  await pruneBackups()
  return backupDir
}

/**
 * Apply the latest update safely (Git fast-forward OR Zip download + verify + backup + swap).
 */
export async function applyUpdate(options) {
  if (activeUpdatePromise !== null) return activeUpdatePromise

  const run = async () => {
    const {
      packageRoot,
      config = null,
      proxy = null,
      mirror = '',
      apiBaseUrl = DEFAULT_API_BASE,
      allowDirty = false,
      signal = null
    } = options

    const startedAt = Date.now()
    setJob({ status: 'checking', stage: '检查目标版本…', received: 0, total: null, error: '', startedAt, finishedAt: 0 })

    try {
      const install = await detectInstallInfo(packageRoot)
      let state = await readUpdateState()
      if (!state.latest || !state.latest.version) {
        await checkForUpdates({ packageRoot, config, proxy, force: true, apiBaseUrl, signal })
        state = await readUpdateState()
      }
      const latest = state.latest
      if (!latest || !latest.version) throw new Error('未获取到最新版本信息，请先检查更新')

      const targetVersion = latest.version
      setJob({ targetVersion })

      if (install.installMode === 'git') {
        if (install.git?.dirty && !allowDirty) {
          throw new Error('检测到本地 Git 工作区有未提交改动，为避免覆盖你的修改，请先 git stash 或提交后再更新。')
        }
        setJob({ status: 'downloading', stage: '正在从远程仓库拉取更新…' })
        const oldHead = (await runGit(['rev-parse', 'HEAD'], install.packageRoot, { timeout: 5000 })).stdout
        await runGit(['fetch', '--tags', '--force', 'origin'], install.packageRoot, { timeout: 60000, proxy })

        setJob({ status: 'applying', stage: '正在快进合并到新版本…' })
        let updated = false
        try {
          if (latest.tag) {
            await runGit(['merge', '--ff-only', latest.tag], install.packageRoot, { timeout: 30000 })
            updated = true
          }
        } catch {
          // Fallback: try fast-forwarding current tracking branch
        }
        if (!updated) {
          try {
            await runGit(['pull', '--ff-only'], install.packageRoot, { timeout: 30000, proxy })
          } catch (err) {
            throw new Error(`无法快进合并（本地分支可能已分叉），未改动文件：${err.message}`)
          }
        }
        // Post-update sanity check
        try {
          const nextPkg = JSON.parse(await readFile(join(install.packageRoot, 'package.json'), 'utf8'))
          if (!existsSync(join(install.packageRoot, 'index.js')) || !existsSync(join(install.packageRoot, 'client.js'))) {
            throw new Error('关键文件缺失')
          }
          const appliedVersion = String(nextPkg.version || targetVersion)
          await writeUpdateState({
            pendingRestart: true,
            appliedVersion,
            appliedAt: new Date().toISOString(),
            lastError: ''
          })
          setJob({ status: 'done', stage: `已更新至 v${appliedVersion}，请重启 DSH 生效`, finishedAt: Date.now(), error: '' })
          logEvent('update', { level: 'info', summary: `Git 更新完成：v${install.version} → v${appliedVersion}`, mode: 'git' })
          return getAboutInfo({ packageRoot, config })
        } catch (verifyErr) {
          await runGit(['reset', '--hard', oldHead], install.packageRoot, { timeout: 15000 }).catch(() => {})
          throw new Error(`更新校验失败，已自动回滚到 ${oldHead.slice(0, 7)}：${verifyErr.message}`)
        }
      }

      // ---- Zip / friend-bundle install path ----
      if (!latest.assetUrl) throw new Error('该 Release 没有可下载的压缩包资产')
      const downloadUrl = applyMirrorUrl(latest.assetUrl, mirror)
      setJob({ status: 'downloading', stage: `正在下载 ${latest.assetName || latest.tag}…`, received: 0, total: latest.assetSize || null })

      const dl = await httpGetFollowRedirects({
        url: downloadUrl,
        headers: { 'User-Agent': `${install.name}/${install.version}`, Accept: 'application/octet-stream' },
        proxy,
        signal,
        timeoutMs: 60000,
        totalTimeoutMs: 300000,
        maxBytes: MAX_ZIP_DOWNLOAD_BYTES,
        onProgress: ({ received, total }) => {
          setJob({ received, total: total ?? (latest.assetSize || null) })
        }
      })
      if (dl.status < 200 || dl.status >= 300) {
        throw new Error(`下载更新包失败（HTTP ${dl.status}）`)
      }

      // Optional SHA256 verification when the Release ships SHA256SUMS.txt
      if (latest.sha256Url && latest.assetName) {
        setJob({ status: 'verifying', stage: '正在校验 SHA256 完整性…' })
        const sumRes = await httpGetFollowRedirects({
          url: applyMirrorUrl(latest.sha256Url, mirror),
          headers: { 'User-Agent': `${install.name}/${install.version}` },
          proxy,
          signal,
          timeoutMs: 20000,
          totalTimeoutMs: 30000,
          maxBytes: 256 * 1024
        })
        if (sumRes.status >= 200 && sumRes.status < 300) {
          const expected = parseSha256Sums(sumRes.body.toString('utf8'), latest.assetName)
          if (expected !== null) {
            const actual = createHash('sha256').update(dl.body).digest('hex')
            if (actual !== expected) {
              throw new Error(`SHA256 校验失败（期望 ${expected.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…），已中止更新`)
            }
          }
        }
      }

      setJob({ status: 'backing-up', stage: '正在解压并校验更新包…' })
      const stageDir = join(STATE_DIR, `update-stage-${Date.now()}`)
      try {
        const extracted = await extractReleaseZip(dl.body, stageDir)
        setJob({ status: 'applying', stage: '正在备份旧版本并替换文件…' })
        const backupDir = await swapStagedIntoRoot(install.packageRoot, stageDir, extracted.files, install.version)
        const appliedVersion = extracted.version || targetVersion
        await writeUpdateState({
          pendingRestart: true,
          appliedVersion,
          appliedAt: new Date().toISOString(),
          lastBackupDir: backupDir,
          lastError: ''
        })
        setJob({ status: 'done', stage: `已更新至 v${appliedVersion}，请重启 DSH 生效`, finishedAt: Date.now(), error: '' })
        logEvent('update', {
          level: 'info',
          summary: `压缩包更新完成：v${install.version} → v${appliedVersion}`,
          mode: 'zip',
          backupDir
        })
        return getAboutInfo({ packageRoot, config })
      } finally {
        await rm(stageDir, { recursive: true, force: true }).catch(() => {})
      }
    } catch (error) {
      const message = String(error?.message ?? error)
      await writeUpdateState({ lastError: message }).catch(() => {})
      setJob({ status: 'error', stage: '', error: message, finishedAt: Date.now() })
      logEvent('update', { level: 'error', summary: `更新失败：${message.slice(0, 100)}`, error: message })
      throw error
    } finally {
      activeUpdatePromise = null
    }
  }

  activeUpdatePromise = run()
  return activeUpdatePromise
}

/**
 * Start a gentle, unref'd background timer that checks for updates once per 24h
 * (and optionally applies them if `config.autoApplyUpdate === true`).
 * Returns a disposer function.
 */
export function startAutoUpdateTimer({ packageRoot, getConfig, getProxy }) {
  if (process.env.NAI_NO_AUTO_UPDATE === '1') return () => {}
  let disposed = false

  const tick = async () => {
    if (disposed) return
    try {
      const config = await getConfig()
      if (config.autoCheckUpdate === false) return
      const state = await readUpdateState()
      const lastMs = state.lastCheckedAt ? Date.parse(state.lastCheckedAt) : 0
      if (Number.isFinite(lastMs) && lastMs > 0 && Date.now() - lastMs < CHECK_TTL_MS) {
        return
      }
      const proxy = getProxy(config)
      const about = await checkForUpdates({ packageRoot, config, proxy, force: false })
      if (disposed) return
      if (config.autoApplyUpdate === true && about.update?.available === true && !about.update?.pendingRestart) {
        if (about.installMode === 'zip' || (about.installMode === 'git' && !about.git?.dirty)) {
          await applyUpdate({
            packageRoot,
            config,
            proxy,
            mirror: config.updateMirror
          }).catch(() => {})
        }
      }
    } catch {
      // Silent background failure; recorded in update-state.json & debug log.
    }
  }

  const initialTimer = setTimeout(tick, 15000)
  if (typeof initialTimer.unref === 'function') initialTimer.unref()
  const periodicTimer = setInterval(tick, 6 * 60 * 60 * 1000)
  if (typeof periodicTimer.unref === 'function') periodicTimer.unref()

  return () => {
    disposed = true
    clearTimeout(initialTimer)
    clearInterval(periodicTimer)
  }
}
