// `am init-agent` — repo-local, agent-agnostic onboarding drop-in.

import { describe, test, expect } from 'bun:test'
import { existsSync, lstatSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { initAgentFiles, AGENTS_MARKER, MCP_CONFIG_SAMPLE } from '../cli/init-agent.ts'
import { AGENT_INSTRUCTIONS } from '../cli/agent-instructions.ts'
import { useTempDirs } from './helpers/temp-dir.ts'
import { useTestChildren } from './helpers/test-child.ts'

const runChild = useTestChildren(20_000)

const temp = useTempDirs()

const REPO = join(import.meta.dir, '..', '..')

function tmp(): string {
  return temp.dir('am-init-agent-')
}

describe('initAgentFiles', () => {
  test('creates AGENTS.md, root skill bundle, and MCP config in a fresh dir', () => {
    const dir = tmp()
    const r = initAgentFiles({ dir })
    const agents = join(dir, 'AGENTS.md')
    const skill = join(dir, 'skills', 'agentic-mermaid-diagram-workflow', 'SKILL.md')
    const guide = join(dir, 'skills', 'agentic-mermaid-diagram-workflow', 'references', 'operating-guide.md')
    const mcp = join(dir, '.mcp.json')
    expect(existsSync(agents)).toBe(true)
    expect(existsSync(skill)).toBe(true)
    expect(existsSync(mcp)).toBe(true)
    expect(existsSync(join(dir, '.claude'))).toBe(false)
    expect(existsSync(join(dir, '.agents'))).toBe(false)
    expect(r.written).toEqual([agents, skill, guide, mcp])
    expect(r.appended).toEqual([])
    expect(r.skipped).toEqual([])

    const agentsText = readFileSync(agents, 'utf8')
    expect(agentsText).toContain(AGENTS_MARKER)
    expect(agentsText).toContain('skills/agentic-mermaid-diagram-workflow/references/operating-guide.md')
    expect(agentsText).toContain('https://agentic-mermaid.dev/llms.txt')
    expect(agentsText).toContain('npx agentic-mermaid --agent-instructions')

    const skillText = readFileSync(skill, 'utf8')
    expect(skillText).toContain('name: agentic-mermaid-diagram-workflow')
    const linkedGuide = [...skillText.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)]
      .map(match => match[1]!)
      .find(href => !href.includes('://') && !href.startsWith('#'))
    expect(linkedGuide).toBeDefined()
    expect(readFileSync(join(dir, 'skills', 'agentic-mermaid-diagram-workflow', linkedGuide!), 'utf8')).toBe(AGENT_INSTRUCTIONS)

    const mcpJson = JSON.parse(readFileSync(mcp, 'utf8'))
    const installedVersion = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version
    expect(mcpJson.mcpServers['agentic-mermaid'].args).toEqual(['-y', '--package', `agentic-mermaid@${installedVersion}`, 'agentic-mermaid-mcp'])
    expect(readFileSync(mcp, 'utf8')).toBe(MCP_CONFIG_SAMPLE)
  })

  test.skipIf(process.platform === 'win32')('a dangling symlink is absent: the file is created at its target', () => {
    const dir = tmp()
    const agents = join(dir, 'AGENTS.md'), mcp = join(dir, '.mcp.json')
    symlinkSync(join(dir, 'agents-target.md'), agents)
    symlinkSync(join(dir, 'mcp-target.json'), mcp)
    const r = initAgentFiles({ dir })
    expect({ written: r.written.includes(agents) && r.written.includes(mcp), skipped: r.skipped }).toEqual({ written: true, skipped: [] })
    expect(readFileSync(join(dir, 'agents-target.md'), 'utf8')).toContain(AGENTS_MARKER)
    expect(readFileSync(join(dir, 'mcp-target.json'), 'utf8')).toBe(MCP_CONFIG_SAMPLE)
    expect(lstatSync(agents).isSymbolicLink()).toBe(true)
  })

  test('appends to an existing AGENTS.md exactly once', () => {
    const dir = tmp()
    writeFileSync(join(dir, 'AGENTS.md'), '# My agents\n\nExisting content.\n')
    const first = initAgentFiles({ dir })
    expect(first.appended).toContain(join(dir, 'AGENTS.md'))
    const afterFirst = readFileSync(join(dir, 'AGENTS.md'), 'utf8')
    expect(afterFirst).toContain('Existing content.')
    expect(afterFirst.split(AGENTS_MARKER).length - 1).toBe(1)

    const second = initAgentFiles({ dir })
    expect(second.skipped).toContain(join(dir, 'AGENTS.md'))
    const afterSecond = readFileSync(join(dir, 'AGENTS.md'), 'utf8')
    expect(afterSecond.split(AGENTS_MARKER).length - 1).toBe(1)
  })

  test('skips existing skill/MCP files unless forced', () => {
    const dir = tmp()
    initAgentFiles({ dir })
    const skill = join(dir, 'skills', 'agentic-mermaid-diagram-workflow', 'SKILL.md')
    const guide = join(dir, 'skills', 'agentic-mermaid-diagram-workflow', 'references', 'operating-guide.md')
    writeFileSync(guide, 'Consumer-owned operating guide')
    const mcp = join(dir, '.mcp.json')
    const r2 = initAgentFiles({ dir })
    expect(r2.skipped).toContain(skill)
    expect(r2.skipped).toContain(mcp)
    expect(r2.skipped).toContain(guide)
    expect(readFileSync(guide, 'utf8')).toBe('Consumer-owned operating guide')

    const r3 = initAgentFiles({ dir, force: true })
    expect(r3.written).toContain(skill)
    expect(r3.written).toContain(mcp)
    expect(readFileSync(guide, 'utf8')).toBe(AGENT_INSTRUCTIONS)
  })
})

describe('am init-agent', () => {
  test('--json reports created paths and exits 0', async () => {
    const dir = tmp()
    const r = await runChild('bun', ['run', join(REPO, 'bin/am.ts'), 'init-agent', '--dir', dir, '--json'])
    expect({ status: r.status, stderr: r.stderr }).toEqual({ status: 0, stderr: '' })
    const payload = JSON.parse(r.stdout)
    expect(payload.ok).toBe(true)
    expect(payload.written).toContain(join(dir, '.mcp.json'))
    expect(payload.written).toContain(join(dir, 'skills', 'agentic-mermaid-diagram-workflow', 'SKILL.md'))
    expect(existsSync(join(dir, 'AGENTS.md'))).toBe(true)
  })
})
