/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { test, expect, writeFiles } from './fixtures';
import { utils } from '../../packages/playwright-core/lib/coreBundle';
import path from 'path';
import fs from 'fs';

const { spawnAsync } = utils;

async function runInitAgents(options?: { args?: string[], cwd?: string }): Promise<{stdout: string, stderr: string, code: number | null, error?: Error}> {
  const result = await spawnAsync('npx', [
    'playwright', 'init-agents',
    ...(options?.args || []),
  ], {
    cwd: options?.cwd,
    shell: true,
  });
  return result;
}

test('create seed file default', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `
      module.exports = {};
    `,
  });

  await runInitAgents({
    cwd: baseDir,
    args: ['--loop', 'claude'],
  });
  expect(fs.existsSync(path.join(baseDir, 'seed.spec.ts'))).toBe(true);
});

test('create seed file with --project', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `
      module.exports = { projects: [{ name: 'foo', testDir: 'foo/e2e' }, { name: 'bar', testDir: 'bar/e2e' }, ] };
    `,
  });

  await runInitAgents({
    cwd: baseDir,
    args: ['--loop', 'vscode', '--project', 'bar'],
  });
  expect(fs.existsSync(path.join(baseDir, 'bar', 'e2e', 'seed.spec.ts'))).toBe(true);
});

test('create seed file with --config', async ({  }) => {
  const baseDir = await writeFiles({
    'custom/playwright.config.ts': `
      module.exports = { projects: [{ name: 'foo', testDir: 'foo/e2e' }, { name: 'bar', testDir: 'bar/e2e' }, ] };
    `,
  });

  await runInitAgents({
    cwd: baseDir,
    args: ['--loop', 'vscode', '--config', 'custom/playwright.config.ts', '--project', 'bar'],
  });
  expect(fs.existsSync(path.join(baseDir, 'custom', 'bar', 'e2e', 'seed.spec.ts'))).toBe(true);
});

test('claude generates correct mcp config', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `module.exports = {};`,
  });

  await runInitAgents({ cwd: baseDir, args: ['--loop', 'claude'] });

  const mcpJson = JSON.parse(fs.readFileSync(path.join(baseDir, '.mcp.json'), 'utf-8'));
  if (process.platform === 'win32') {
    expect(mcpJson.mcpServers['playwright-test'].command).toBe('cmd');
    expect(mcpJson.mcpServers['playwright-test'].args).toEqual(['/c', 'npx', 'playwright', 'run-test-mcp-server']);
  } else {
    expect(mcpJson.mcpServers['playwright-test'].command).toBe('npx');
    expect(mcpJson.mcpServers['playwright-test'].args).toEqual(['playwright', 'run-test-mcp-server']);
  }
});

test('codex generates agent toml files', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `module.exports = {};`,
  });

  await runInitAgents({ cwd: baseDir, args: ['--loop', 'codex'] });

  const agentsDir = path.join(baseDir, '.codex', 'agents');
  expect(fs.existsSync(agentsDir)).toBe(true);

  const plannerToml = fs.readFileSync(path.join(agentsDir, 'playwright_test_planner.toml'), 'utf-8');
  expect(plannerToml).toContain(`name = "playwright_test_planner"`);
  expect(plannerToml).toContain(`[mcp_servers.playwright-test]`);
  expect(plannerToml).toContain(`developer_instructions = """`);
  if (process.platform === 'win32') {
    expect(plannerToml).toContain(`command = "cmd"`);
    expect(plannerToml).toContain(`args = ["/c", "npx", "playwright", "run-test-mcp-server"]`);
  } else {
    expect(plannerToml).toContain(`command = "npx"`);
    expect(plannerToml).toContain(`args = ["playwright", "run-test-mcp-server"]`);
  }

  expect(plannerToml).toContain(`sandbox_mode = "read-only"`);
  expect(plannerToml).toMatch(/enabled_tools = \[[^\]]*"planner_save_plan"[^\]]*\]/);
  expect(plannerToml).toMatch(/enabled_tools = \[[^\]]*"browser_navigate"[^\]]*\]/);

  const healerToml = fs.readFileSync(path.join(agentsDir, 'playwright_test_healer.toml'), 'utf-8');
  expect(healerToml).toContain(`sandbox_mode = "workspace-write"`);
  expect(healerToml).toMatch(/enabled_tools = \[[^\]]*"test_debug"[^\]]*\]/);
});

function listFiles(root: string): string[] {
  const result: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory())
        walk(full);
      else
        result.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root);
  return result.sort();
}

type KiroAgent = {
  name: string;
  description: string;
  prompt: string;
  includeMcpJson: boolean;
  mcpServers: Record<string, { command: string, args: string[] }>;
  tools: string[];
};

const kiroAgentNames = ['playwright-test-generator', 'playwright-test-healer', 'playwright-test-planner'];

test('kiro generates agent json files', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `module.exports = {};`,
  });

  const result = await runInitAgents({ cwd: baseDir, args: ['--loop', 'kiro'] });
  expect(result.code).toBe(0);

  const agentsDir = path.join(baseDir, '.kiro', 'agents');
  expect(fs.readdirSync(agentsDir).sort()).toEqual(kiroAgentNames.map(name => `${name}.json`));

  const agents: Record<string, KiroAgent> = {};
  for (const name of kiroAgentNames) {
    const agent: KiroAgent = JSON.parse(fs.readFileSync(path.join(agentsDir, `${name}.json`), 'utf-8'));
    agents[name] = agent;
    expect(agent.name).toBe(name);
    expect(typeof agent.description).toBe('string');
    expect(agent.description.length).toBeGreaterThan(0);
    expect(typeof agent.prompt).toBe('string');
    expect(agent.prompt.length).toBeGreaterThan(0);
    expect(agent.includeMcpJson).toBe(false);

    const server = agent.mcpServers['playwright-test'];
    if (process.platform === 'win32') {
      expect(server.command).toBe('cmd');
      expect(server.args).toEqual(['/c', 'npx', 'playwright', 'run-test-mcp-server']);
    } else {
      expect(server.command).toBe('npx');
      expect(server.args).toEqual(['playwright', 'run-test-mcp-server']);
    }
  }

  const planner = agents['playwright-test-planner'];
  expect(planner.tools).toContain('read');
  expect(planner.tools).toContain('@playwright-test/planner_save_plan');
  expect(planner.tools).not.toContain('write');

  const healer = agents['playwright-test-healer'];
  expect(healer.tools).toContain('write');
  expect(healer.tools).toContain('@playwright-test/test_debug');

  const generator = agents['playwright-test-generator'];
  expect(generator.tools).toContain('@playwright-test/generator_write_test');
});

test('kiro writes only agents, seed and specs readme', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `module.exports = {};`,
  });

  const result = await runInitAgents({ cwd: baseDir, args: ['--loop', 'kiro'] });
  expect(result.code).toBe(0);

  const fixtureFiles = ['package.json', 'playwright.config.ts', 'tsconfig.json'];
  expect(listFiles(baseDir).filter(file => !fixtureFiles.includes(file))).toEqual([
    '.kiro/agents/playwright-test-generator.json',
    '.kiro/agents/playwright-test-healer.json',
    '.kiro/agents/playwright-test-planner.json',
    'seed.spec.ts',
    'specs/README.md',
  ]);
  expect(fs.existsSync(path.join(baseDir, '.github'))).toBe(false);
});

test('kiro writes prompts with --prompts', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `module.exports = {};`,
  });

  const result = await runInitAgents({ cwd: baseDir, args: ['--loop', 'kiro', '--prompts'] });
  expect(result.code).toBe(0);

  const promptsDir = path.join(baseDir, '.kiro', 'prompts');
  expect(fs.existsSync(promptsDir)).toBe(true);
  expect(fs.readdirSync(promptsDir).length).toBeGreaterThan(0);
});

test('kiro second run overwrites agents and keeps specs and seed', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `module.exports = {};`,
  });
  const plannerFile = path.join(baseDir, '.kiro', 'agents', 'playwright-test-planner.json');
  const readmeFile = path.join(baseDir, 'specs', 'README.md');
  const seedFile = path.join(baseDir, 'seed.spec.ts');

  await runInitAgents({ cwd: baseDir, args: ['--loop', 'kiro'] });
  const originalPlanner = fs.readFileSync(plannerFile, 'utf-8');

  fs.writeFileSync(plannerFile, '{}');
  fs.writeFileSync(readmeFile, 'custom readme');
  fs.writeFileSync(seedFile, '// custom seed\n');

  const second = await runInitAgents({ cwd: baseDir, args: ['--loop', 'kiro'] });
  expect(second.code).toBe(0);
  expect(fs.readFileSync(plannerFile, 'utf-8')).toBe(originalPlanner);
  expect(fs.readFileSync(readmeFile, 'utf-8')).toBe('custom readme');
  expect(fs.readFileSync(seedFile, 'utf-8')).toBe('// custom seed\n');

  fs.rmSync(path.join(baseDir, 'specs'), { recursive: true });
  const third = await runInitAgents({ cwd: baseDir, args: ['--loop', 'kiro'] });
  expect(third.code).toBe(0);
  expect(fs.existsSync(readmeFile)).toBe(true);
  expect(fs.readFileSync(readmeFile, 'utf-8')).not.toBe('custom readme');
});

test('init-agents --help lists kiro as a loop choice', async ({  }) => {
  const baseDir = await writeFiles({});

  const result = await runInitAgents({ cwd: baseDir, args: ['--help'] });
  expect(result.code).toBe(0);
  expect(result.stdout).toMatch(/--loop <loop>[\s\S]*\bkiro\b/);
});

test('init-agents rejects unknown loop nokiro', async ({  }) => {
  const baseDir = await writeFiles({
    'playwright.config.ts': `module.exports = {};`,
  });

  const result = await runInitAgents({ cwd: baseDir, args: ['--loop', 'nokiro'] });
  expect(result.code).not.toBe(0);
  expect(fs.existsSync(path.join(baseDir, '.kiro'))).toBe(false);
});
test('init-skills installs all skills', async ({  }) => {
  const baseDir = await writeFiles({});

  await spawnAsync('npx', ['playwright', 'init-skills'], { cwd: baseDir, shell: true });

  for (const skill of ['playwright-cli', 'playwright-component-testing', 'playwright-trace'])
    expect(fs.existsSync(path.join(baseDir, '.claude', 'skills', skill, 'SKILL.md'))).toBe(true);
  expect(fs.existsSync(path.join(baseDir, '.claude', 'skills', 'playwright-cli', 'references', 'tracing.md'))).toBe(true);

  const traceSkill = fs.readFileSync(path.join(baseDir, '.claude', 'skills', 'playwright-trace', 'SKILL.md'), 'utf-8');
  expect(traceSkill.match(/^allowed-tools: .*/gm)).toEqual(['allowed-tools: Bash(npx playwright trace:*)']);
});

test('init-skills installs into .agents with --loop agents', async ({  }) => {
  const baseDir = await writeFiles({});

  await spawnAsync('npx', ['playwright', 'init-skills', '--loop', 'agents'], { cwd: baseDir, shell: true });

  for (const skill of ['playwright-cli', 'playwright-component-testing', 'playwright-trace'])
    expect(fs.existsSync(path.join(baseDir, '.agents', 'skills', skill, 'SKILL.md'))).toBe(true);
});
