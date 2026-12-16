'use strict';

function toFiniteNumber(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function stableUser(authorization) {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1], 'base64url'));
    return payload.sub || payload.email || 'default';
  } catch { return 'default'; }
}

module.exports = { toFiniteNumber, stableUser };
