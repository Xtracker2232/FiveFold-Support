// One-time code that unlocks the "IA des tickets" card of the web panel.
// Only AI_ADMIN_ID (a Discord user id, or a role id) can get it: by DM, or with /panel-code (private reply).
const crypto = require('node:crypto');
const config = require('./config');

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
let current = null; // { code, until, tries }
const tokens = new Map(); // panel token -> expiry

const isAdmin = (member) =>
  Boolean(member && (member.id === config.aiAdminId || member.roles?.cache.has(config.aiAdminId)));

function newCode() {
  current = { code: String(crypto.randomInt(100000, 1000000)), until: Date.now() + 5 * 60_000, tries: 0 };
  return current.code;
}

// returns a panel token valid 7 days, or throws
function verify(given) {
  if (!current || Date.now() > current.until || current.tries >= 5) throw new Error('Code expiré, demandes-en un nouveau');
  current.tries++;
  if (!crypto.timingSafeEqual(hash(String(given ?? '').trim()), hash(current.code))) throw new Error('Code incorrect');
  current = null;
  const token = crypto.randomBytes(32).toString('hex');
  tokens.set(token, Date.now() + 7 * 24 * 3600_000);
  return token;
}

const valid = (token) => {
  const until = tokens.get(token);
  return Boolean(until && Date.now() < until);
};

module.exports = { isAdmin, newCode, verify, valid };
