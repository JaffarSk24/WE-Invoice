// Which companies that are not open an upload takes along.
import { describe, it, expect } from 'vitest';
import { companiesToUpload } from './companies.js';
import { PATHS } from './remote.js';

describe('companies to upload', () => {
  it('takes changed and never synced companies, never the open one', () => {
    const files = { [PATHS.company('a')]: { version: '1' }, [PATHS.company('b')]: { version: '1' } };
    expect(companiesToUpload({ companyIds: ['a', 'b', 'c'], activeId: 'a', changed: ['a', 'b'], files })).toEqual(['b', 'c']);
    expect(companiesToUpload({ companyIds: ['a', 'b'], activeId: 'a', changed: [], files })).toEqual([]);
    expect(companiesToUpload({ companyIds: ['a'], activeId: null, changed: ['gone'], files: {} })).toEqual(['a']);
  });
});
