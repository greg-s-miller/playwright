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

import fs from 'fs';

import { test, expect, writeFiles } from './fixtures';

test.use({ mcpServerType: 'test-mcp' });

function testFileWithWorkerFixture(markerFile: string, testBody: string) {
  return `
    import { test as base, expect } from '@playwright/test';
    import fs from 'fs';
    const test = base.extend<{}, { app: void }>({
      app: [async ({}, use) => {
        await use();
        fs.writeFileSync(${JSON.stringify(markerFile)}, 'torn down');
      }, { scope: 'worker', auto: true }],
    });
    ${testBody}
  `;
}

test('worker fixtures are torn down when the server shuts down while planner_setup_page is paused', async ({ startClient }, testInfo) => {
  const markerFile = testInfo.outputPath('worker-teardown.marker');
  await writeFiles({
    'a.test.ts': testFileWithWorkerFixture(markerFile, `
      test('seed', async ({ page }) => {
        await page.setContent('<button>Submit</button>');
      });
    `),
  });

  const { client } = await startClient();
  expect(await client.callTool({
    name: 'planner_setup_page',
    arguments: { seedFile: 'a.test.ts' },
  })).toHaveTextResponse(expect.stringContaining('### Paused at end of test'));
  expect(fs.existsSync(markerFile)).toBe(false);

  await client.close();

  await expect.poll(() => fs.existsSync(markerFile), { timeout: 15000 }).toBe(true);
});

test('worker fixtures are torn down when the server shuts down while test_debug is paused', async ({ startClient }, testInfo) => {
  const markerFile = testInfo.outputPath('worker-teardown.marker');
  await writeFiles({
    'a.test.ts': testFileWithWorkerFixture(markerFile, `
      test('fail', async ({ page }) => {
        await page.setContent('<button>Submit</button>');
        await expect(page.getByRole('button', { name: 'Missing' })).toBeVisible({ timeout: 1000 });
      });
    `),
  });

  const { client } = await startClient();
  const listResult = await client.callTool({ name: 'test_list' });
  const [, id] = listResult.content[0].text.match(/\[id=([^\]]+)\]/);
  expect(await client.callTool({
    name: 'test_debug',
    arguments: { test: { id, title: 'fail' } },
  })).toHaveTextResponse(expect.stringContaining('### Paused on error'));
  expect(fs.existsSync(markerFile)).toBe(false);

  await client.close();

  await expect.poll(() => fs.existsSync(markerFile), { timeout: 15000 }).toBe(true);
});
