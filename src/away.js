// "Away" mode (button in the web panel): while it is on, a message that pings the owner is deleted
// (that also removes the mention notification) and the bot posts a short notice that deletes itself.
// Protected: the server owner, and AI_ADMIN_ID when it is an account (not a role).
const config = require('./config');
const serverSettings = require('./serverSettings');

function onMessage(message) {
  const s = serverSettings.get();
  if (!s.ownerAway || message.author.bot || !message.guild || message.guild.id !== config.guildId) return false;
  const owners = [message.guild.ownerId, config.aiAdminId].filter((id) => id && !message.guild.roles.cache.has(id));
  if (owners.includes(message.author.id)) return false;
  if (!owners.some((id) => message.mentions.users.has(id))) return false; // also true for a reply with ping on

  message.delete().catch((e) => console.error('🌙 Away: cannot delete the ping:', e.message));
  message.channel
    .send({ content: serverSettings.awayText(message.author), allowedMentions: { users: [message.author.id] } })
    .then((m) => setTimeout(() => m.delete().catch(() => {}), 10_000))
    .catch(() => {});
  return true;
}

module.exports = { onMessage };
