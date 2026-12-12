// English texts: exports, imports, migration, backup and the move file (WP-EXIM), in three files
// merged here; a key lives in exactly one of them.
import exportTexts from './exim/export.js';
import importTexts from './exim/import.js';
import moveTexts from './exim/move.js';

export default { ...exportTexts, ...importTexts, ...moveTexts };
