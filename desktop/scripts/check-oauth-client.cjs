// electron-builder beforePack hook: a build must carry the same Google OAuth
// client as the releases before it. Google binds a refresh token to the
// client that issued it and the Drive scope drive.file to the files that
// client made, so a build with another client signs every user out of Google
// and would not see the encrypted workspace the earlier client wrote to Drive.
// As a hook it runs on every way of building (npm scripts, a direct
// electron-builder call, the release workflow). The client id is not kept
// here, only its SHA-256. Changing the client is a decision of its own:
// change the hash on purpose.
//
// A test build without Google sign-in (the Windows install check in CI) sets
// WE_BUILD_WITHOUT_GOOGLE=1 and must have no oauth-credentials.json at all.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const EXPECTED_CLIENT_SHA256 = 'f72ff553ec91cfd505ad36167d57715b24227aea459e3df6a681f2b509ded684';
const FILE = 'oauth-credentials.json';

function checkOauthClient(file, { expected = EXPECTED_CLIENT_SHA256, withoutGoogle = false } = {}) {
  const name = path.basename(file);
  if (withoutGoogle) {
    return fs.existsSync(file)
      ? { ok: false, reason: `${name} is present although the build is made without Google sign-in; remove it or unset WE_BUILD_WITHOUT_GOOGLE` }
      : { ok: true };
  }
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    return { ok: false, reason: `${name} is missing or not JSON (${e.code || e.message}); a build without it has no Google sign-in` };
  }
  if (!data || typeof data.clientId !== 'string' || !data.clientId || typeof data.clientSecret !== 'string' || !data.clientSecret) {
    return { ok: false, reason: `${name} needs clientId and clientSecret` };
  }
  const sha = crypto.createHash('sha256').update(data.clientId).digest('hex');
  if (sha !== expected) {
    return { ok: false, reason: `${name} holds another OAuth client than the earlier releases; a build with it signs every user out of Google. Take the file of the released client.` };
  }
  return { ok: true };
}

const withoutGoogle = () => process.env.WE_BUILD_WITHOUT_GOOGLE === '1';

async function beforePack(context) {
  const projectDir = (context && context.packager && context.packager.projectDir) || process.cwd();
  const res = checkOauthClient(path.join(projectDir, FILE), { withoutGoogle: withoutGoogle() });
  if (!res.ok) throw new Error(`OAuth client check failed: ${res.reason}`);
}

module.exports = beforePack;
module.exports.default = beforePack;
module.exports.checkOauthClient = checkOauthClient;
module.exports.EXPECTED_CLIENT_SHA256 = EXPECTED_CLIENT_SHA256;

if (require.main === module) {
  const res = checkOauthClient(path.resolve(process.argv[2] || FILE), { withoutGoogle: withoutGoogle() });
  if (!res.ok) { console.error(`OAuth client check failed: ${res.reason}`); process.exit(1); }
  console.info('OAuth client check passed');
}
