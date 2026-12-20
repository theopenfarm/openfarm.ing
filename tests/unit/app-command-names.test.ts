import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getCommandNames } from '@stacksjs/buddy/lazy-commands'
import { describe, expect, it } from 'bun:test'
import type { CommandRegistry } from '../../app/Commands'
import appRegistry from '../../app/Commands'

/**
 * buddy runs its built-in command when an app command has the same name, and
 * the app's never loads. Nothing says so: the built-in runs instead, with its
 * own flags, so a documented app command simply stops working. db:backup and
 * docs:screenshots were both lost this way.
 */
const builtIn = new Set(getCommandNames())
const registry: CommandRegistry = appRegistry

describe('app command names', () => {
  it('registers no name or alias that a built-in command already has', () => {
    const names = Object.entries(registry).flatMap(([name, entry]) => [name, ...(typeof entry === 'object' ? entry.aliases ?? [] : [])])
    expect(names.length).toBeGreaterThan(0)
    expect(names.filter(name => builtIn.has(name))).toEqual([])
  })

  it('declares no built-in name inside a command file either', () => {
    const dir = 'app/Commands'
    const declared = readdirSync(dir).filter(file => file.endsWith('.ts')).flatMap((file) => {
      const source = readFileSync(join(dir, file), 'utf8')
      return [...source.matchAll(/\.command\(\s*'([^']+)'|^\s+name:\s*'([^']+)'/gm)].map(match => `${file}: ${match[1] ?? match[2]}`)
    })
    expect(declared.length).toBeGreaterThan(20)
    expect(declared.filter(entry => builtIn.has(entry.split(': ')[1]!))).toEqual([])
  })
})
