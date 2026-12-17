// Server settings set from the web panel ("Réglages du serveur" card), saved in DATA_DIR/server.json.
// First start: taken from the environment variables. They are written into config, where the bot reads them.
// AI_ADMIN_ID stays an environment variable on purpose: the panel password must not be enough to give AI access.
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const file = path.join(config.dataDir, 'server.json');
const KEYS = ['welcomeChannelId', 'autoroleId', 'modLogChannelId', 'modRoleId', 'memberRoleId', 'announceChannelId', 'suggestionChannelId'];
const defaults = {
  ...Object.fromEntries(KEYS.map((k) => [k, config[k] || ''])),
  welcomeEnabled: true,
  welcomeText: '**{name}** has joined the server.',
  welcomeAvatar: true,
  ownerAway: false,
  awayText: '🌙 {user}, the owner is away right now, please don\'t ping them. Open a ticket if you need help.',
};
let settings = load();
function load() {
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    return structuredClone(defaults);
  }
}
const apply = () => KEYS.forEach((k) => (config[k] = settings[k]));
apply();

const get = () => settings;

// Each id must exist on the server: roles for *RoleId / autoroleId, text channels for *ChannelId
function update(guild, body) {
  const s = body ?? {};
  const next = { ...settings };
  for (const k of KEYS) {
    const id = typeof s[k] === 'string' ? s[k].trim() : '';
    const ok = k.endsWith('ChannelId') ? guild.channels.cache.get(id)?.isTextBased() : guild.roles.cache.has(id) && id !== guild.id;
    next[k] = ok ? id : '';
  }
  if (next.modRoleId && next.modRoleId === next.memberRoleId) throw new Error('Le rôle modo et le rôle membre doivent être différents');
  next.welcomeEnabled = Boolean(s.welcomeEnabled);
  next.welcomeText = typeof s.welcomeText === 'string' && s.welcomeText.trim() ? s.welcomeText.trim().slice(0, 2000) : defaults.welcomeText;
  next.welcomeAvatar = Boolean(s.welcomeAvatar);
  if ('ownerAway' in s) next.ownerAway = Boolean(s.ownerAway);
  if ('awayText' in s) next.awayText = typeof s.awayText === 'string' && s.awayText.trim() ? s.awayText.trim().slice(0, 500) : defaults.awayText;
  if (next.autoroleId) {
    const role = guild.roles.cache.get(next.autoroleId);
    if (role.managed) throw new Error('Ce rôle est géré par une intégration, le bot ne peut pas le donner');
    if (role.position >= guild.members.me.roles.highest.position) {
      throw new Error(`Place le rôle du bot au-dessus de « ${role.name} » (Paramètres du serveur → Rôles), sinon l'autorole ne marchera pas`);
    }
  }
  settings = next;
  save();
  return settings;
}
function save() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  apply();
}

// Away / present button: no other setting is checked or changed
function setAway(on) {
  settings = { ...settings, ownerAway: Boolean(on) };
  save();
  return settings;
}
const awayText = (user) => settings.awayText.replaceAll('{user}', `${user}`);

// {user} = mention, {name} = display name, {server} = server name, {count} = member count
const welcomeText = (member) =>
  settings.welcomeText
    .replaceAll('{user}', `${member}`)
    .replaceAll('{name}', member.user.displayName)
    .replaceAll('{server}', member.guild.name)
    .replaceAll('{count}', String(member.guild.memberCount));

module.exports = { get, update, setAway, welcomeText, awayText };
