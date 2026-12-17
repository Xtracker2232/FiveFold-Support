// Copy of every DATA_DIR/*.json file in a private Discord channel (#fivefold-backup), so settings
// survive a Railway redeploy even without a Volume. At start, missing files are restored from it.
const fs = require('node:fs');
const path = require('node:path');
const { ChannelType, PermissionFlagsBits, AttachmentBuilder } = require('discord.js');
const config = require('./config');

const CHANNEL = 'fivefold-backup';
const FILE = 'fivefold-backup.json';
const safeName = (n) => /^[a-z0-9_-]+\.json$/i.test(n);

function readAll() {
  try {
    return Object.fromEntries(
      fs.readdirSync(config.dataDir).filter(safeName).sort().map((n) => [n, fs.readFileSync(path.join(config.dataDir, n), 'utf8')]),
    );
  } catch {
    return {};
  }
}

// Runs before the other modules load their settings: plain REST calls, the client is not logged in yet
async function restore() {
  const api = (p) =>
    fetch(`https://discord.com/api/v10${p}`, { headers: { Authorization: `Bot ${config.token}` } }).then((r) => {
      if (!r.ok) throw new Error(`${r.status} on ${p}`);
      return r.json();
    });
  try {
    const channel = (await api(`/guilds/${config.guildId}/channels`)).find((c) => c.name === CHANNEL && c.type === 0);
    if (!channel) return;
    const msg = (await api(`/channels/${channel.id}/messages?limit=20`)).find((m) => m.attachments?.some((a) => a.filename === FILE));
    if (!msg) return;
    const res = await fetch(msg.attachments.find((a) => a.filename === FILE).url);
    const { files } = await res.json();
    fs.mkdirSync(config.dataDir, { recursive: true });
    const restored = [];
    for (const [name, content] of Object.entries(files ?? {})) {
      const target = path.join(config.dataDir, name);
      if (!safeName(name) || typeof content !== 'string' || fs.existsSync(target)) continue;
      fs.writeFileSync(target, content);
      restored.push(name);
    }
    if (restored.length) console.log(`💾 Restored from #${CHANNEL}: ${restored.join(', ')}`);
  } catch (err) {
    console.error('💾 Backup restore failed:', err.message);
  }
}

async function getChannel(guild) {
  const found = guild.channels.cache.find((c) => c.name === CHANNEL && c.type === ChannelType.GuildText);
  if (found) return found;
  return guild.channels.create({
    name: CHANNEL,
    type: ChannelType.GuildText,
    topic: 'Automatic backup of the bot settings. Do not delete.',
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: guild.members.me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory] },
    ],
  });
}

let last = '';
let lastAt = 0;
async function backup(client) {
  const files = readAll();
  const json = JSON.stringify({ at: new Date().toISOString(), files });
  const key = JSON.stringify(files);
  if (key === last || !Object.keys(files).length) return;
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return;
  const channel = await getChannel(guild);
  const sent = await channel.send({ files: [new AttachmentBuilder(Buffer.from(json), { name: FILE })] });
  last = key;
  lastAt = Date.now();
  // keep only the newest copy
  const old = (await channel.messages.fetch({ limit: 20 })).filter((m) => m.id !== sent.id && m.author.id === client.user.id);
  for (const m of old.values()) await m.delete().catch(() => {});
}

function start(client) {
  const run = () => backup(client).catch((err) => console.error('💾 Backup failed:', err.message));
  run();
  setInterval(run, 30_000);
}

const status = () => ({ lastAt });

module.exports = { restore, start, status };
