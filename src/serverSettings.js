// Settings of each server, set from the web panel ("Serveur" tab), saved in DATA_DIR/server*.json.
// First start: the main server (GUILD_ID) takes them from the environment variables, the others start empty.
// AI_ADMIN_ID stays an environment variable on purpose: the panel password must not be enough to give AI access.
const config = require('./config');
const { perGuild, isMain } = require('./store');

const KEYS = ['welcomeChannelId', 'autoroleId', 'modLogChannelId', 'modRoleId', 'memberRoleId', 'announceChannelId', 'suggestionChannelId'];
const defaults = {
  welcomeEnabled: true,
  welcomeText: '**{name}** has joined the server.',
  welcomeAvatar: true,
  ownerAway: false,
  awayText: '🌙 {user}, the owner is away right now, please don\'t ping them. Open a ticket if you need help.',
};
const { get, set } = perGuild('server', (saved, guildId) => ({
  ...Object.fromEntries(KEYS.map((k) => [k, (isMain(guildId) && config[k]) || ''])),
  ...defaults,
  ...saved,
}));

// Each id must exist on the server: roles for *RoleId / autoroleId, text channels for *ChannelId
function update(guild, body) {
  const s = body ?? {};
  const next = { ...get(guild.id) };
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
  return set(guild.id, next);
}

// Away / present button: no other setting is checked or changed
const setAway = (guildId, on) => set(guildId, { ...get(guildId), ownerAway: Boolean(on) });
const awayText = (guildId, user) => get(guildId).awayText.replaceAll('{user}', `${user}`);

// {user} = mention, {name} = display name, {server} = server name, {count} = member count
const welcomeText = (member) =>
  get(member.guild.id).welcomeText
    .replaceAll('{user}', `${member}`)
    .replaceAll('{name}', member.user.displayName)
    .replaceAll('{server}', member.guild.name)
    .replaceAll('{count}', String(member.guild.memberCount));

module.exports = { get, update, setAway, welcomeText, awayText };
