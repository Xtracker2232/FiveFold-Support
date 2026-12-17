// "Away" mode (button in the web panel). A bot cannot take back a ping once a message is sent, so while away:
// 1. a Discord AutoMod rule ("Owner away") blocks any message that contains a mention of the owner BEFORE it is
//    sent: no notification at all, and the sender sees the away text. (Discord does not apply AutoMod to admins.)
// 2. for what AutoMod cannot see (a reply with ping on, a message from an admin), the message is deleted
//    and the bot posts a short notice that deletes itself.
// Protected: the server owner, and AI_ADMIN_ID when it is an account (not a role).
const {
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  AutoModerationActionType,
} = require('discord.js');
const config = require('./config');
const serverSettings = require('./serverSettings');

const RULE = 'Owner away (Fivefold bot)';
const owners = (guild) => [...new Set([guild.ownerId, config.aiAdminId])].filter((id) => /^\d+$/.test(id || '') && !guild.roles.cache.has(id));

// AutoMod shows this to the person whose message is blocked (150 characters max, no mentions)
const blockText = () =>
  serverSettings.get().awayText.replace(/\{user\}\s*,?\s*/g, '').replace(/\s{2,}/g, ' ').trim().slice(0, 150);

// Turns the AutoMod rule on or off to match the away setting. Returns an error text, or '' when all is fine.
async function syncAutomod(guild) {
  if (!guild) return '';
  const on = serverSettings.get().ownerAway;
  try {
    const rule = (await guild.autoModerationRules.fetch()).find((r) => r.name === RULE);
    if (!rule && !on) return '';
    const data = {
      triggerMetadata: { regexPatterns: owners(guild).map((id) => `<@!?${id}>`) },
      actions: [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: blockText() } }],
      enabled: on,
      reason: on ? 'Owner is away' : 'Owner is back',
    };
    if (rule) await rule.edit(data);
    else {
      await guild.autoModerationRules.create({
        name: RULE,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: AutoModerationRuleTriggerType.Keyword,
        ...data,
      });
    }
    return '';
  } catch (err) {
    console.error('🌙 Away AutoMod rule:', err.message);
    return /permission/i.test(err.message)
      ? 'Le bot n\'a pas la permission « Gérer le serveur » : les pings ne peuvent pas être bloqués avant l\'envoi (ils sont seulement supprimés après).'
      : `Règle AutoMod impossible : ${err.message}`;
  }
}

function onMessage(message) {
  const s = serverSettings.get();
  if (!s.ownerAway || message.author.bot || !message.guild || message.guild.id !== config.guildId) return false;
  const ids = owners(message.guild);
  if (ids.includes(message.author.id)) return false;
  if (!ids.some((id) => message.mentions.users.has(id))) return false; // also true for a reply with ping on

  message.delete().catch((e) => console.error('🌙 Away: cannot delete the ping:', e.message));
  message.channel
    .send({ content: serverSettings.awayText(message.author), allowedMentions: { users: [message.author.id] } })
    .then((m) => setTimeout(() => m.delete().catch(() => {}), 10_000))
    .catch(() => {});
  return true;
}

module.exports = { onMessage, syncAutomod };
