/** Import before any plugin modules, including when running verify.mjs directly. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tempHome = mkdtempSync(join(tmpdir(), 'dsh-nai-verify-'))
// Configuration and logs use DSH_HOME, but reference indexes default to
// USERPROFILE/Downloads. Isolate both before any fixture can write to them.
process.env.DSH_HOME = tempHome
process.env.USERPROFILE = tempHome
process.env.NAI_NO_AUTO_UPDATE = '1'
delete process.env.NAI_TOKEN
process.once('exit', () => {
  try { rmSync(tempHome, { recursive: true, force: true }) } catch { /* Windows handle lag */ }
})
