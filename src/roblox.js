// Roblox game live info (player count + leaderboard), everything set from the web panel.
// Player count: public Roblox API, no key needed.
// Leaderboard: Open Cloud ordered data stores "DCScore_<board>", keys "u_<userId>". Needs ROBLOX_API_KEY (read only).
const { EmbedBuilder, ActivityType, ChannelType, PermissionFlagsBits, escapeMarkdown } = require('discord.js');
const config = require('./config');
const { perGuild } = require('./store');

const UNIVERSE = process.env.ROBLOX_UNIVERSE_ID || '10784053801';
const KEY = process.env.ROBLOX_API_KEY;
const short = (v) => {
  const a = Math.abs(v);
  const f = (n, u) => (n >= 100 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, '')) + u;
  if (a >= 1e12) return f(v / 1e12, 'T');
  if (a >= 1e9) return f(v / 1e9, 'B');
  if (a >= 1e6) return f(v / 1e6, 'M');
  if (a >= 1e3) return f(v / 1e3, 'K');
  return String(Math.round(v));
};
const BOARDS = {
  money: { name: 'Money', fr: 'Argent', col: 'Money', icon: '💰', fmt: (v) => '$' + short(v) },
  xp: { name: 'XP', fr: 'XP', col: 'XP', icon: '⭐', fmt: short },
  rep: { name: 'Reputation', fr: 'Réputation', col: 'Rep', icon: '👍', fmt: short },
  clients: { name: 'Customers', fr: 'Clients', col: 'Cust.', icon: '🤝', fmt: short },
};

// Settings of each server, saved in DATA_DIR/roblox*.json. The bot has one single status for all servers:
// it is always read from the main server's file, whatever server it was changed from.
const defaults = {
  status: { enabled: false, text: '{players} playing Data Center' },
  counter: { enabled: false, channelId: '', text: '🎮 Players in game: {players}' },
  board: { enabled: false, channelId: '', sort: 'money', size: 10, messageId: '', messageChannelId: '' },
};
const store = perGuild('roblox', (s) => {
  const r = { status: { ...defaults.status, ...s.status }, counter: { ...defaults.counter, ...s.counter }, board: { ...defaults.board, ...s.board } };
  if (r.counter.text === '🟢 Playing: {players}') r.counter.text = defaults.counter.text;
  return r;
});
const statusSettings = () => store.get(config.guildId).status;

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
  if (!d) throw new Error('Jeu introuvable (vérifie ROBLOX_UNIVERSE_ID)');
  return {
    name: d.name,
    playing: d.playing ?? 0,
    visits: d.visits ?? 0,
    url: `https://www.roblox.com/games/${d.rootPlaceId}`,
    icon: icon?.data?.[0]?.imageUrl || null,
  };
}

const names = new Map(); // userId -> username
const ds = (board) => encodeURIComponent('DCScore_' + board);
const auth = () => {
  if (!KEY) throw new Error('Ajoute la variable ROBLOX_API_KEY sur Railway');
  return { 'x-api-key': KEY };
};
const V2 = (board) => `https://apis.roblox.com/cloud/v2/universes/${UNIVERSE}/ordered-data-stores/${ds(board)}/scopes/global/entries`;
const V1 = (board) => `https://apis.roblox.com/ordered-data-stores/v1/universes/${UNIVERSE}/orderedDataStores/${ds(board)}/scopes/global/entries`;

async function top(board, size = 10) {
  const h = auth();
  let entries;
  try {
    const r = await get(`${V2(board)}?maxPageSize=${size}&orderBy=value%20desc`, h);
    entries = (r.orderedDataStoreEntries || []).map((e) => ({ key: e.id, value: Number(e.value) }));
  } catch (e) {
    if (String(e.message).includes('403')) throw new Error(e.message + ' · ' + (await keyScopes()));
    const r = await get(`${V1(board)}?max_page_size=${size}&order_by=desc`, h).catch(() => { throw e; });
    entries = (r.entries || []).map((x) => ({ key: x.id, value: Number(x.value) }));
  }
  return entries.map((x) => ({ id: (String(x.key).match(/^u_(\d+)$/) || [])[1], value: x.value })).filter((x) => x.id);
}

// what the key can really do (Roblox introspection), shown in the panel when access is refused
async function keyScopes() {
  try {
    const res = await fetch('https://apis.roblox.com/api-keys/v1/introspect', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: KEY }),
    });
    const d = await res.json();
    if (!res.ok) return `clé refusée par Roblox (${res.status})`;
    if (!Array.isArray(d.scopes)) return 'réponse Roblox : ' + JSON.stringify(d).replaceAll(KEY, '***').slice(0, 600);
    const scopes = d.scopes.map((x) => `${x.name} [${(x.operations || []).join(', ')}]`).join(' ; ') || 'aucune';
    return `Clé « ${d.name || '?'} »${d.enabled === false ? ' DÉSACTIVÉE' : ''}${d.expired ? ' EXPIRÉE' : ''} · droits : ${scopes}` +
      (d.universeIds?.length ? ` · jeux : ${d.universeIds.join(', ')}` : '') + ` · jeu attendu : ${UNIVERSE}`;
  } catch (e) {
    return 'vérification de la clé impossible : ' + e.message;
  }
}

// one player's score on a board (null = none)
async function entry(board, id) {
  const h = auth();
  const key = encodeURIComponent('u_' + id);
  for (const url of [`${V2(board)}/${key}`, `${V1(board)}/${key}`]) {
    const res = await fetch(url, { headers: h }).catch(() => null);
    if (res?.status === 404) continue;
    if (res?.ok) { const d = await res.json(); return Number(d.value); }
  }
  return null;
}

async function usernames(ids) {
  const want = ids.filter((id) => !names.has(id));
  if (want.length) {
    const res = await fetch('https://users.roblox.com/v1/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userIds: want.map(Number), excludeBannedUsers: false }),
    }).then((r) => r.json()).catch(() => ({}));
    for (const u of res.data || []) names.set(String(u.id), u.name);
  }
  return ids.map((id) => names.get(id) || `#${id}`);
}

// top players of `sort`, with every score of each player
async function table(sort, size) {
  const list = await top(sort, size);
  const users = await usernames(list.map((x) => x.id));
  // all the other scores at once (in parallel), not one request after the other
  return Promise.all(list.map(async (x, n) => {
    const row = { name: users[n], [sort]: x.value };
    await Promise.all(Object.keys(BOARDS).filter((b) => b !== sort).map(async (b) => { row[b] = await entry(b, x.id); }));
    return row;
  }));
}

// ---------- what the bot shows ----------
const fill = (text, g) => String(text).replaceAll('{players}', g.playing.toLocaleString('en-US')).replaceAll('{visits}', g.visits.toLocaleString('en-US'));
const medal = (n) => ['🥇', '🥈', '🥉'][n] || `**${n + 1}.**`;

const RANK = ['🥇', '🥈', '🥉'];

// one block per player: name on its own line, all scores under it (nothing to misalign, works on phones too)
async function boardEmbeds(sort, size) {
  const def = BOARDS[sort] || BOARDS.money;
  const [g, rows] = await Promise.all([game().catch(() => null), table(sort, size)]);
  const cols = [sort, ...Object.keys(BOARDS).filter((c) => c !== sort)];
  const block = (r, n) => {
    const scores = cols.map((c) => {
      const t = `${BOARDS[c].icon} ${r[c] == null ? '—' : BOARDS[c].fmt(r[c])}${c === 'xp' && r[c] != null ? ' XP' : ''}`;
      return c === sort ? `**${t}**` : t;
    });
    return `${RANK[n] || `\`#${n + 1}\``} **${escapeMarkdown(r.name)}**\n${scores.join('  ·  ')}`;
  };
  const e = new EmbedBuilder()
    .setColor(config.color)
    .setTitle(`🏆 Data Center Leaderboard`)
    .setDescription(
      rows.length
        ? `Sorted by **${def.icon} ${def.name}**\n-# ${Object.values(BOARDS).map((b) => `${b.icon} ${b.name}`).join(' · ')}\n\n` + rows.map(block).join('\n\n')
        : 'No scores yet.',
    )
    .setFooter({ text: (g ? `🟢 ${g.playing} playing now · ` : '') + 'Updates every 5 min' })
    .setTimestamp();
  if (g?.icon) e.setThumbnail(g.icon);
  if (g?.url) e.setURL(g.url);
  return [e];
}

let client = null;
let running = Promise.resolve();
let lastStatus = '';
// what happens on each server: guildId -> { counter, renaming (when the current rename started, 0 = none), renamedAt, lastError }
const live = new Map();
function liveOf(guildId) {
  if (!live.has(guildId)) live.set(guildId, { counter: { current: '', wanted: '', error: '' }, renaming: 0, renamedAt: 0, lastError: '' });
  return live.get(guildId);
}

async function tickStatus(g) {
  const status = statusSettings();
  if (!status.enabled) {
    if (lastStatus) { client.user.setActivity('Fivefold Studio games', { type: ActivityType.Playing }); lastStatus = ''; }
    return;
  }
  const text = fill(status.text, g).slice(0, 128);
  if (text !== lastStatus) { client.user.setActivity(text, { type: ActivityType.Watching }); lastStatus = text; }
}

async function tickCounter(guild, g) {
  const c = store.get(guild.id).counter;
  const state = liveOf(guild.id);
  const { counter } = state;
  if (!c.enabled || !c.channelId) return;
  const ch = guild.channels.cache.get(c.channelId);
  if (!ch) throw new Error('Salon vocal du compteur introuvable');
  if (!ch.permissionsFor(ch.guild.members.me)?.has(PermissionFlagsBits.ManageChannels)) { counter.error = 'Le bot n\'a pas la permission « Gérer les salons » sur ce salon vocal'; return; }
  const name = fill(c.text, g).slice(0, 100);
  counter.current = ch.name;
  counter.wanted = name;
  // Discord allows 2 renames per 10 min: never wait in its queue (that blocked the panel), retry on the next tick
  if (state.renaming || name === ch.name || Date.now() - state.renamedAt < 5 * 60_000) return;
  state.renaming = Date.now();
  ch.setName(name)
    .then(() => { state.renamedAt = Date.now(); counter.error = ''; counter.current = name; })
    .catch((e) => { counter.error = e.message; console.error('🎮 Roblox counter:', e.message); })
    .finally(() => { state.renaming = 0; });
}

// render = boardEmbeds, or a version that remembers its result when several servers show the same board
async function tickBoard(guild, render) {
  const settings = store.get(guild.id);
  const b = settings.board;
  if (!b.enabled || !b.channelId) return;
  const ch = guild.channels.cache.get(b.channelId);
  if (!ch?.isTextBased()) throw new Error('Salon du classement introuvable');
  const embeds = await render(b.sort, b.size);
  let msg = null;
  if (b.messageId && b.messageChannelId === ch.id) msg = await ch.messages.fetch(b.messageId).catch(() => null);
  if (msg) await msg.edit({ embeds });
  else {
    msg = await ch.send({ embeds });
    b.messageId = msg.id; b.messageChannelId = ch.id; store.set(guild.id, settings);
  }
}

async function run(what, guilds = [...client.guilds.cache.values()]) {
  const common = []; // errors that concern every server
  let g = null;
  try { g = await game(); } catch (e) { common.push(e.message); }
  if (g && what.status) await tickStatus(g).catch((e) => common.push('Statut : ' + e.message));
  const boards = new Map(); // same board on several servers: ask Roblox once
  const render = (sort, size) => {
    const key = `${sort}:${size}`;
    if (!boards.has(key)) boards.set(key, boardEmbeds(sort, size));
    return boards.get(key);
  };
  for (const guild of guilds) {
    const errors = [...common];
    if (g && what.counter) await tickCounter(guild, g).catch((e) => errors.push('Compteur : ' + e.message));
    if (what.board) await tickBoard(guild, render).catch((e) => errors.push('Classement : ' + e.message));
    const state = liveOf(guild.id);
    state.lastError = errors.join(' · ');
    if (state.lastError) console.error(`🎮 Roblox (${guild.name}):`, state.lastError);
  }
}

function start(c) {
  client = c;
  run({ status: true, counter: true, board: true });
  setInterval(() => run({ status: true }), 60_000);
  setInterval(() => run({ counter: true }), 60_000); // checks every minute, renames at most every 5 min
  setInterval(() => run({ board: true }), 5 * 60_000);
}

// ---------- panel ----------
async function panelInfo(guild) {
  const g = await game().catch((e) => ({ error: e.message }));
  const min = (t) => (t ? Math.round((Date.now() - t) / 60000) : null);
  const { counter, renamedAt, renaming, lastError } = liveOf(guild.id);
  const settings = { ...store.get(guild.id), status: statusSettings() };
  const counterInfo = { ...counter, renamedMinAgo: min(renamedAt), waitingMin: min(renaming) };
  return { settings, game: g, counter: counterInfo, hasKey: Boolean(KEY), universe: UNIVERSE, boards: Object.entries(BOARDS).map(([id, b]) => ({ id, name: b.fr, icon: b.icon })), lastError };
}

function update(guild, body) {
  const s = body ?? {};
  const settings = structuredClone(store.get(guild.id)); // saved at the end, only if everything is valid
  let status = null;
  const txt = (v, max, d) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d);
  const okChannel = (id, text) => {
    const ch = guild.channels.cache.get(String(id || ''));
    return ch && (!text || ch.isTextBased()) ? ch.id : '';
  };
  if (s.status) {
    status = { enabled: Boolean(s.status.enabled), text: txt(s.status.text, 128, defaults.status.text) };
  }
  if (s.counter) {
    settings.counter.enabled = Boolean(s.counter.enabled);
    if (okChannel(s.counter.channelId) !== settings.counter.channelId) liveOf(guild.id).renamedAt = 0;
    settings.counter.channelId = okChannel(s.counter.channelId);
    if (settings.counter.channelId && !guild.channels.cache.get(settings.counter.channelId).isVoiceBased()) throw new Error('Le compteur doit être un salon vocal');
    settings.counter.text = txt(s.counter.text, 100, defaults.counter.text);
    if (settings.counter.enabled && !settings.counter.channelId) throw new Error('Choisis un salon vocal pour le compteur de joueurs');
  }
  if (s.board) {
    const was = settings.board.channelId;
    settings.board.enabled = Boolean(s.board.enabled);
    settings.board.channelId = okChannel(s.board.channelId, true);
    settings.board.sort = BOARDS[s.board.sort] ? s.board.sort : 'money';
    settings.board.size = Math.min(25, Math.max(3, Number(s.board.size) || 10));
    if (settings.board.channelId !== was) settings.board.messageId = '';
    if (settings.board.enabled && !settings.board.channelId) throw new Error('Choisis un salon pour le classement');
    if (settings.board.enabled && !KEY) throw new Error('Le classement a besoin de la variable ROBLOX_API_KEY sur Railway');
  }
  store.set(guild.id, settings);
  if (status) store.set(config.guildId, { ...store.get(config.guildId), status });
  // answer the panel right away; the Discord updates run in the background
  running = running.then(() => run({ status: true, counter: true, board: true }, [guild])).catch(() => {});
  return panelInfo(guild);
}

// all channels the counter can rename (text, voice, announcement, stage)
function counterChannels(guild) {
  const types = [ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildAnnouncement, ChannelType.GuildStageVoice];
  return guild.channels.cache
    .filter((c) => types.includes(c.type))
    .sort((a, b) => (a.parent?.rawPosition ?? -1) - (b.parent?.rawPosition ?? -1) || a.rawPosition - b.rawPosition)
    .map((c) => ({ id: c.id, name: c.name, voice: c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice, category: c.parent?.name ?? 'Sans catégorie' }));
}

module.exports = { start, panelInfo, update, counterChannels, boardEmbeds };
