// "Away" mode (button in the web panel). A bot cannot take back a ping once a message is sent, so while away:
// 1. a Discord AutoMod rule ("Owner away") blocks any message that contains a mention of the owner BEFORE it is
//    sent: no notification at all. The bot then posts the away text in the channel for 10 s, mentioning the sender.
//    (Discord does not apply AutoMod to admins.)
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
const ruleIds = new Map(); // guildId -> AutoMod rule id
const isRole = (guild, id) => guild.client.guilds.cache.some((g) => g.roles.cache.has(id)); // AI_ADMIN_ID may be a role of the main server
const owners = (guild) => [...new Set([guild.ownerId, config.aiAdminId])].filter((id) => /^\d+$/.test(id || '') && !isRole(guild, id));

// AutoMod shows this to the person whose message is blocked (150 characters max, no mentions)
const blockText = (guildId) =>
  serverSettings.get(guildId).awayText.replace(/\{user\}\s*,?\s*/g, '').replace(/\s{2,}/g, ' ').trim().slice(0, 150);

// Turns the AutoMod rule on or off to match the away setting. Returns an error text, or '' when all is fine.
async function syncAutomod(guild) {
  if (!guild) return '';
  const on = serverSettings.get(guild.id).ownerAway;
  try {
    const rule = (await guild.autoModerationRules.fetch()).find((r) => r.name === RULE);
    if (rule) ruleIds.set(guild.id, rule.id);
    if (!rule && !on) return '';
    const data = {
      triggerMetadata: { regexPatterns: owners(guild).map((id) => `<@!?${id}>`) },
      actions: [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: blockText(guild.id) } }],
      enabled: on,
      reason: on ? 'Owner is away' : 'Owner is back',
    };
    if (rule) await rule.edit(data);
    else {
      const created = await guild.autoModerationRules.create({
        name: RULE,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: AutoModerationRuleTriggerType.Keyword,
        ...data,
      });
      ruleIds.set(guild.id, created.id);
    }
    return '';
  } catch (err) {
    console.error('🌙 Away AutoMod rule:', err.message);
    return /permission/i.test(err.message)
      ? 'Le bot n\'a pas la permission « Gérer le serveur » : les pings ne peuvent pas être bloqués avant l\'envoi (ils sont seulement supprimés après).'
      : `Règle AutoMod impossible : ${err.message}`;
  }
}

// Posts the away text for 10 s in the channel, mentioning the person (at most once per person and channel every 10 s)
const recent = new Map();
function notice(channel, user) {
  const key = `${channel.id}:${user.id}`;
  if (Date.now() - (recent.get(key) || 0) < 10_000) return;
  recent.set(key, Date.now());
  channel
    .send({ content: serverSettings.awayText(channel.guild.id, user), allowedMentions: { users: [user.id] } })
    .then((m) => setTimeout(() => m.delete().catch(() => {}), 10_000))
    .catch(() => {});
}

// AutoMod just blocked a ping of the owner: tell the person, right in the channel
async function onBlocked(execution) {
  if (!serverSettings.get(execution.guild.id).ownerAway) return;
  if (execution.action.type !== AutoModerationActionType.BlockMessage) return;
  if (execution.ruleId !== ruleIds.get(execution.guild.id) && execution.autoModerationRule?.name !== RULE) return;
  const channel = execution.channel ?? (await execution.guild.channels.fetch(execution.channelId).catch(() => null));
  const user = execution.user ?? (await execution.guild.client.users.fetch(execution.userId).catch(() => null));
  if (channel?.isTextBased() && user) notice(channel, user);
}

function onMessage(message) {
  if (!message.guild || message.author.bot || !serverSettings.get(message.guild.id).ownerAway) return false;
  const ids = owners(message.guild);
  if (ids.includes(message.author.id)) return false;
  if (!ids.some((id) => message.mentions.users.has(id))) return false; // also true for a reply with ping on

  message.delete().catch((e) => console.error('🌙 Away: cannot delete the ping:', e.message));
  notice(message.channel, message.author);
  return true;
}

module.exports = { onMessage, onBlocked, syncAutomod };
