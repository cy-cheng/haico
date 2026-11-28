import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const entrypoint = new URL('../deploy/docker-entrypoint.sh', import.meta.url).pathname
const dockerfile = readFileSync(new URL('../deploy/Dockerfile', import.meta.url), 'utf8')

test('the container drops root through the entrypoint, which runs the command unchanged when it is not root', () => {
  execFileSync('sh', ['-n', entrypoint])
  assert.match(dockerfile, /ENTRYPOINT \["\/usr\/local\/bin\/waymark-entrypoint"\]/)
  assert.doesNotMatch(dockerfile, /^USER /m, 'the entrypoint, not USER, drops root, so it can fix the volume first')
  assert.match(readFileSync(entrypoint, 'utf8'), /setpriv --reuid=node/)
  if (process.getuid?.() === 0) return
  const dir = mkdtempSync(join(tmpdir(), 'waymark-entry-'))
  try {
    const run = spawnSync('sh', [entrypoint, 'sh', '-c', 'printf "%s" "$1-$2"', '_', 'a', 'b'], { encoding: 'utf8', env: { ...process.env, WAYMARK_DB_PATH: join(dir, 'x.sqlite') } })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(run.stdout, 'a-b')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
