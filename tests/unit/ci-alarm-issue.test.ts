import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

const root = resolve(import.meta.dir, '../..')
const folder = mkdtempSync(join(tmpdir(), 'alarm-issue-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const bot = { login: 'app/github-actions' }
const title = 'The documentation site does not answer'

/** A stand-in for gh: lists what each test puts there and writes down what else it is asked to do. */
writeFileSync(join(folder, 'gh'), `#!/usr/bin/env bash
if [ "$1 $2" = "issue list" ]; then
  # What GitHub really answers to this filter.
  case "$*" in *--author*) echo '[]' ;; *) cat "${folder}/issues.json" ;; esac
  exit 0
fi
echo "$*" >> "${folder}/calls"
`)
chmodSync(join(folder, 'gh'), 0o755)

function alarm(action: string, issues: object[]): string[] {
  writeFileSync(join(folder, 'issues.json'), JSON.stringify(issues))
  const ran = Bun.spawnSync([join(root, '.github/scripts/alarm-issue.sh'), action, title, 'the latest run'], { env: { PATH: `${folder}:${process.env.PATH}`, GH_REPO: 'farm/repo' }, stderr: 'pipe', timeout: 20_000 })
  expect(ran.stderr.toString()).toBe('')
  expect(ran.exitCode).toBe(0)
  return readFileSync(join(folder, 'calls'), 'utf8').split('\n').filter(Boolean)
}
beforeEach(() => writeFileSync(join(folder, 'calls'), ''))

describe('alarm issues', () => {
  it('opens one, and then keeps that one up to date', () => {
    const others = [{ number: 3, title, author: { login: 'somebody' } }, { number: 4, title: 'Another problem', author: bot }]
    expect(alarm('open', others)).toEqual([`issue create --title ${title} --body the latest run`])
    writeFileSync(join(folder, 'calls'), '')
    expect(alarm('open', [...others, { number: 48, title, author: bot }])).toEqual(['api --silent --method PATCH repos/farm/repo/issues/48 -f body=the latest run'])
  })

  it('closes every one it opened, and nobody else\'s', () => {
    expect(alarm('close', [{ number: 51, title, author: bot }, { number: 48, title, author: bot }, { number: 3, title, author: { login: 'somebody' } }]))
      .toEqual(['issue close 48 --comment the latest run', 'issue close 51 --comment the latest run'])
    writeFileSync(join(folder, 'calls'), '')
    expect(alarm('close', [])).toEqual([])
  })

  it('is what every workflow that watches something uses', () => {
    const directory = join(root, '.github/workflows')
    const texts = Object.fromEntries(readdirSync(directory).filter(name => name.endsWith('.yml')).map(name => [name, readFileSync(join(directory, name), 'utf8')]))
    for (const name of ['watch.yml', 'advisories.yml', 'native-e2e.yml']) {
      expect(texts[name], name).toContain('alarm-issue.sh open')
      expect(texts[name], name).toContain('alarm-issue.sh close')
    }
    expect(Object.keys(texts).filter(name => /gh issue list[^\n]*--author/.test(texts[name]!))).toEqual([])
  })

  it('follows what the watch on production found', () => {
    const { jobs } = Bun.YAML.parse(readFileSync(join(root, '.github/workflows/watch.yml'), 'utf8')) as { jobs: { probe: { steps: { name: string, run?: string }[] } } }
    const script = jobs.probe.steps.find(step => step.name === 'Open or close the issue')!.run!
    const watch = (ok: string) => {
      writeFileSync(join(folder, 'calls'), '')
      const ran = Bun.spawnSync(['bash', '-e', '-c', script], { cwd: root, env: { PATH: `${folder}:${process.env.PATH}`, GH_REPO: 'farm/repo', OK: ok, TITLE: title, URL: 'https://farm.test/docs/', CODE: '403', RUN: 'run' }, timeout: 20_000 })
      expect(ran.exitCode).toBe(0)
      return readFileSync(join(folder, 'calls'), 'utf8').split('\n').filter(Boolean).map(call => call.split(' ').slice(0, 3).join(' '))
    }
    writeFileSync(join(folder, 'issues.json'), JSON.stringify([{ number: 48, title, author: bot }]))
    expect(watch('true')).toEqual(['issue close 48'])
    writeFileSync(join(folder, 'issues.json'), '[]')
    expect(watch('false')).toEqual(['issue create --title'])
    expect(watch('true')).toEqual([])
  })

  it('reports the native app test unless a newer run replaced it', () => {
    const { jobs } = Bun.YAML.parse(readFileSync(join(root, '.github/workflows/native-e2e.yml'), 'utf8')) as { jobs: Record<string, { if?: string, needs?: string, permissions?: object }> }
    expect(jobs.report).toMatchObject({ needs: 'macos', if: '${{ !cancelled() }}', permissions: { issues: 'write' } })
  })
})
