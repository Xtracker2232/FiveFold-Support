// Roblox game live info (player count + leaderboard), everything set from the web panel.
// Player count: public Roblox API, no key needed.
// Leaderboard: Open Cloud ordered data stores "DCScore_<board>", keys "u_<userId>". Needs ROBLOX_API_KEY (read only).
const fs = require('node:fs');
const path = require('node:path');
const { EmbedBuilder, ActivityType, ChannelType } = require('discord.js');
const config = require('./config');

const UNIVERSE = process.env.ROBLOX_UNIVERSE_ID || '10784053801';
const KEY = process.env.ROBLOX_API_KEY;
const BOARDS = {
  money: { name: 'Money', icon: '💰', fmt: (v) => '$' + v.toLocaleString('en-US') },
  xp: { name: 'XP', icon: '⭐', fmt: (v) => v.toLocaleString('en-US') + ' XP' },
  rep: { name: 'Reputation', icon: '🏆', fmt: (v) => v.toLocaleString('en-US') },
  clients: { name: 'Customers', icon: '🤝', fmt: (v) => v.toLocaleString('en-US') },
};

const file = path.join(config.dataDir, 'roblox.json');
const defaults = {
  status: { enabled: false, text: '{players} playing Data Center' },
  counter: { enabled: false, channelId: '', text: '🟢 Playing: {players}' },
  board: { enabled: false, channelId: '', boards: ['money'], size: 10, messageId: '', messageChannelId: '' },
};
let settings = load();
function load() {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { status: { ...defaults.status, ...s.status }, counter: { ...defaults.counter, ...s.counter }, board: { ...defaults.board, ...s.board } };
  } catch {
    return structuredClone(defaults);
  }
}
function save() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
}

// ---------- Roblox API ----------
const cache = new Map(); // url -> { at, data }
async function get(url, headers = {}, ttl = 60_000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Roblox API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  cache.set(url, { at: Date.now(), data });
  return data;
}

async function game() {
  const [g, icon] = await Promise.all([
    get(`https://games.roblox.com/v1/games?universeIds=${UNIVERSE}`),
    get(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${UNIVERSE}&size=256x256&format=Png`, {}, 3_600_000).catch(() => null),
  ]);
  const d = g.data?.[0];
  if (!d) throw new Error('Game not found (check ROBLOX_UNIVERSE_ID)');
  return {
    name: d.name,
    playing: d.playing ?? 0,
    visits: d.visits ?? 0,
    url: `https://www.roblox.com/games/${d.rootPlaceId}`,
    icon: icon?.data?.[0]?.imageUrl || null,
  };
}

const names = new Map(); // userId -> display name
async function top(board, size = 10) {
  if (!KEY) throw new Error('Set the ROBLOX_API_KEY variable');
  const ds = encodeURIComponent('DCScore_' + board);
  const h = { 'x-api-key': KEY };
  let entries;
  try {
    const r = await get(`https://apis.roblox.com/cloud/v2/universes/${UNIVERSE}/ordered-data-stores/${ds}/scopes/global/entries?maxPageSize=${size}&orderBy=value%20desc`, h);
    entries = (r.orderedDataStoreEntries || []).map((e) => ({ key: e.id, value: Number(e.value) }));
  } catch (e) {
    const r = await get(`https://apis.roblox.com/ordered-data-stores/v1/universes/${UNIVERSE}/orderedDataStores/${ds}/scopes/global/entries?max_page_size=${size}&order_by=desc`, h).catch(() => { throw e; });
    entries = (r.entries || []).map((x) => ({ key: x.id, value: Number(x.value) }));
  }
  const list = entries
    .map((x) => ({ id: (String(x.key).match(/^u_(\d+)$/) || [])[1], value: x.value }))
    .filter((x) => x.id);
  const want = list.map((x) => x.id).filter((id) => !names.has(id));
  if (want.length) {
    const res = await fetch('https://users.roblox.com/v1/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userIds: want.map(Number), excludeBannedUsers: true }),
    }).then((r) => r.json()).catch(() => ({}));
    for (const u of res.data || []) names.set(String(u.id), u.displayName || u.name);
  }
  return list.map((x) => ({ ...x, name: names.get(x.id) || `Player ${x.id}` }));
}

// ---------- what the bot shows ----------
const fill = (text, g) => String(text).replaceAll('{players}', g.playing.toLocaleString('en-US')).replaceAll('{visits}', g.visits.toLocaleString('en-US'));
const medal = (n) => ['🥇', '🥈', '🥉'][n] || `**${n + 1}.**`;

async function boardEmbeds(boards, size) {
  const g = await game().catch(() => null);
  const out = [];
  for (const b of boards) {
    const def = BOARDS[b];
    if (!def) continue;
    const list = await top(b, size);
    const e = new EmbedBuilder()
      .setColor(config.color)
      .setTitle(`${def.icon} Top ${size} · ${def.name}`)
      .setDescription(list.length ? list.map((x, n) => `${medal(n)} ${x.name} — **${def.fmt(x.value)}**`).join('\n') : 'No scores yet.');
    out.push(e);
  }
  if (out.length) {
    const last = out[out.length - 1];
    last.setFooter({ text: g ? `${g.name} · ${g.playing} playing now · updates every 5 min` : 'Updates every 5 min' }).setTimestamp();
    if (g?.icon) out[0].setThumbnail(g.icon);
    if (g?.url) out[0].setURL(g.url);
  }
  return out;
}

let client = null;
let lastCounter = '';
let lastStatus = '';
let lastError = '';

async function tickStatus(g) {
  if (!settings.status.enabled) {
    if (lastStatus) { client.user.setActivity('Fivefold Studio games', { type: ActivityType.Playing }); lastStatus = ''; }
    return;
  }
  const text = fill(settings.status.text, g).slice(0, 128);
  if (text !== lastStatus) { client.user.setActivity(text, { type: ActivityType.Watching }); lastStatus = text; }
}

async function tickCounter(g) {
  const c = settings.counter;
  if (!c.enabled || !c.channelId) return;
  const ch = client.guilds.cache.get(config.guildId)?.channels.cache.get(c.channelId);
  if (!ch) throw new Error('Counter channel not found');
  const name = fill(c.text, g).slice(0, 100);
  // Discord allows only 2 renames per 10 minutes per channel
  if (name !== ch.name && name !== lastCounter) { await ch.setName(name); lastCounter = name; }
}

async function tickBoard() {
  const b = settings.board;
  if (!b.enabled || !b.channelId || !b.boards.length) return;
  const ch = client.guilds.cache.get(config.guildId)?.channels.cache.get(b.channelId);
  if (!ch?.isTextBased()) throw new Error('Leaderboard channel not found');
  const embeds = await boardEmbeds(b.boards, b.size);
  let msg = null;
  if (b.messageId && b.messageChannelId === ch.id) msg = await ch.messages.fetch(b.messageId).catch(() => null);
  if (msg) await msg.edit({ embeds });
  else {
    msg = await ch.send({ embeds });
    b.messageId = msg.id; b.messageChannelId = ch.id; save();
  }
}

async function run(what) {
  const errors = [];
  let g = null;
  try { g = await game(); } catch (e) { errors.push(e.message); }
  if (g && what.status) await tickStatus(g).catch((e) => errors.push('Status: ' + e.message));
  if (g && what.counter) await tickCounter(g).catch((e) => errors.push('Counter: ' + e.message));
  if (what.board) await tickBoard().catch((e) => errors.push('Leaderboard: ' + e.message));
  lastError = errors.join(' · ');
  if (lastError) console.error('🎮 Roblox:', lastError);
}

function start(c) {
  client = c;
  run({ status: true, counter: true, board: true });
  setInterval(() => run({ status: true }), 60_000);
  setInterval(() => run({ counter: true }), 6 * 60_000);
  setInterval(() => run({ board: true }), 5 * 60_000);
}

// ---------- panel ----------
async function panelInfo() {
  const g = await game().catch((e) => ({ error: e.message }));
  return { settings, game: g, hasKey: Boolean(KEY), universe: UNIVERSE, boards: Object.entries(BOARDS).map(([id, b]) => ({ id, name: b.name, icon: b.icon })), lastError };
}

function update(body) {
  const s = body ?? {};
  const txt = (v, max, d) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d);
  const guild = client.guilds.cache.get(config.guildId);
  const okChannel = (id, text) => {
    const ch = guild?.channels.cache.get(String(id || ''));
    return ch && (!text || ch.isTextBased()) ? ch.id : '';
  };
  if (s.status) {
    settings.status.enabled = Boolean(s.status.enabled);
    settings.status.text = txt(s.status.text, 128, defaults.status.text);
  }
  if (s.counter) {
    settings.counter.enabled = Boolean(s.counter.enabled);
    settings.counter.channelId = okChannel(s.counter.channelId);
    settings.counter.text = txt(s.counter.text, 100, defaults.counter.text);
    if (settings.counter.enabled && !settings.counter.channelId) throw new Error('Pick a channel for the player counter');
  }
  if (s.board) {
    const was = settings.board.channelId;
    settings.board.enabled = Boolean(s.board.enabled);
    settings.board.channelId = okChannel(s.board.channelId, true);
    settings.board.boards = (Array.isArray(s.board.boards) ? s.board.boards : []).filter((b) => BOARDS[b]);
    settings.board.size = Math.min(25, Math.max(3, Number(s.board.size) || 10));
    if (settings.board.channelId !== was) settings.board.messageId = '';
    if (settings.board.enabled && !settings.board.channelId) throw new Error('Pick a channel for the leaderboard');
    if (settings.board.enabled && !settings.board.boards.length) throw new Error('Pick at least one leaderboard');
    if (settings.board.enabled && !KEY) throw new Error('The leaderboard needs the ROBLOX_API_KEY variable on Railway');
  }
  save();
  lastCounter = '';
  return run({ status: true, counter: true, board: true }).then(panelInfo);
}

// all channels the counter can rename (text, voice, announcement, stage)
function counterChannels() {
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return [];
  const types = [ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildAnnouncement, ChannelType.GuildStageVoice];
  return guild.channels.cache
    .filter((c) => types.includes(c.type))
    .sort((a, b) => (a.parent?.rawPosition ?? -1) - (b.parent?.rawPosition ?? -1) || a.rawPosition - b.rawPosition)
    .map((c) => ({ id: c.id, name: c.name, voice: c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice, category: c.parent?.name ?? 'No category' }));
}

module.exports = { start, panelInfo, update, counterChannels, boardEmbeds };
