'use strict';

const { execFile } = require('node:child_process');

// security's interactive mode keeps the password out of process listings.
// Only trusted service/account names enter the command, and secrets are hex.
function writeKeychainSecret(service, account, secret) {
  if (![service, account].every(s => typeof s === 'string' && s && !/["\\\r\n\0]/.test(s))) {
    throw new Error('Invalid keychain item');
  }
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/security', ['-i'], { timeout: 10000 }, (err, stdout, stderr) => {
      if (err || /SecKeychain|error:|usage:|failed/i.test(stderr)) reject(new Error('Keychain write failed'));
      else resolve();
    });
    child.stdin.on('error', reject);
    child.stdin.end(`add-generic-password -U -s "${service}" -a "${account}" -X ${Buffer.from(secret).toString('hex')}\n`);
  });
}

module.exports = { writeKeychainSecret };
