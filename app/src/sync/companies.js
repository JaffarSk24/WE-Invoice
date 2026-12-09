// Which companies besides the open one an upload takes along. The engine
// syncs the open company every time; another company goes up with the
// next upload when this device changed it and switched away before the
// upload (its id is in `changed`), or when this device has never synced
// it at all (no saved entry for its file: created before signing in, or
// before this rule existed). A company this device has no data for is
// skipped by the engine itself, so data from another device that was
// never opened here costs nothing.
import { PATHS } from './remote.js';

export function companiesToUpload({ companyIds = [], activeId = null, changed = [], files = {} }) {
  const wanted = new Set(changed);
  return companyIds.filter(id => id !== activeId && (wanted.has(id) || !files[PATHS.company(id)]));
}
