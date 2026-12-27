// Settings saved per Discord server, in DATA_DIR.
// The main server (GUILD_ID) keeps the original file names (tickets.json); every other server gets
// its own copy (tickets-<serverId>.json). The names stay flat, so backup.js picks them all up.
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const isMain = (guildId) => guildId === config.guildId;
const fileOf = (name, guildId) => path.join(config.dataDir, isMain(guildId) ? `${name}.json` : `${name}-${guildId}.json`);

// parse(saved, guildId) turns the saved object ({} when there is no file yet) into complete settings
function perGuild(name, parse) {
  const cache = new Map(); // guildId -> settings
  return {
    get(guildId) {
      if (!cache.has(guildId)) {
        let saved = {};
        try {
          saved = JSON.parse(fs.readFileSync(fileOf(name, guildId), 'utf8'));
        } catch {}
        cache.set(guildId, parse(saved, guildId));
      }
      return cache.get(guildId);
    },
    set(guildId, value) {
      fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(fileOf(name, guildId), JSON.stringify(value, null, 2));
      cache.set(guildId, value);
      return value;
    },
  };
}

module.exports = { perGuild, isMain };
