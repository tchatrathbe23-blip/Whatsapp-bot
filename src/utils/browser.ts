import { exec } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Opens the dashboard URL in the user's default browser once per parent watcher session
 * so `tsx watch` restarts on file saves do not spawn duplicate browser tabs.
 */
export function openBrowserOnce(url: string): void {
  const lockFile = path.join(os.tmpdir(), `wa-assistant-browser-${process.ppid}.lock`)
  if (fs.existsSync(lockFile)) {
    return
  }

  try {
    fs.writeFileSync(lockFile, new Date().toISOString())
  } catch {
    // Ignore lock write errors and proceed
  }

  if (process.platform === 'win32') {
    exec(`cmd /c start "" "${url}"`)
  } else if (process.platform === 'darwin') {
    exec(`open "${url}"`)
  } else {
    exec(`xdg-open "${url}"`)
  }
}
