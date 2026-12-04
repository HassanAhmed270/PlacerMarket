const fs = require('node:fs');
const path = require('node:path');

describe('FR-84: supported Node runtime is pinned to Node 22', () => {
  test('both package manifests and .node-version files require Node 22 without Node 23+', () => {
    const repository = path.join(__dirname, '../..');
    for (const directory of ['backend', 'frontend']) {
      const packageJson = JSON.parse(fs.readFileSync(path.join(repository, '..', directory, 'package.json'), 'utf8'));
      expect(packageJson.engines?.node).toBe('>=22.12.0 <23');
      expect(fs.readFileSync(path.join(repository, '..', directory, '.node-version'), 'utf8').trim()).toBe('22');
    }
  });
});
