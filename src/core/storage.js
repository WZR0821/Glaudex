'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const writes = new Map();
function writeFileAtomic(file, contents) {
  const next = (writes.get(file) || Promise.resolve()).catch(() => {}).then(() => replaceFile(file, contents));
  writes.set(file, next);
  const clear = () => { if (writes.get(file) === next) writes.delete(file); };
  next.then(clear, clear);
  return next;
}

let atomicWriteSerial = 0;

// 先写临时文件再改名：写到一半退出也不会留下半截 JSON。
async function replaceFile(file, contents) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  atomicWriteSerial += 1;
  const temp = `${file}.${process.pid}-${atomicWriteSerial}.tmp`;
  try {
    await fs.writeFile(temp, contents, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

// Synchronous final flush during before-quit.
function writeFileAtomicSync(file, contents) {
  const sync = require('node:fs');
  const temp = file + '.' + process.pid + '-exit.tmp';
  try {
    sync.writeFileSync(temp, contents, { encoding: 'utf8', mode: 0o600 });
    sync.renameSync(temp, file);
  } finally { sync.rmSync(temp, { force: true }); }
}

module.exports = { writeFileAtomic, writeFileAtomicSync };
