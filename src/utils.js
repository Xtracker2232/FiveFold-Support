const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const serverSettings = require('./serverSettings');
const ticketSettings = require('./ticketSettings');
const { perGuild } = require('./store');

async function getTextChannel(guild, id) {
  if (!id) return null;
  const channel = await guild.channels.fetch(id).catch(() => null);
  return channel?.isTextBased() ? channel : null;
}

function isStaff(member) {
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  const { staffRoleId } = ticketSettings.get(member.guild.id);
  return Boolean(staffRoleId && member.roles.cache.has(staffRoleId));
}

// --- Mod log ---------------------------------------------------------------
async function modLog(guild, { action, target, moderator, reason, color = 0xff5c5c }) {
  const channel = await getTextChannel(guild, serverSettings.get(guild.id).modLogChannelId);
  if (!channel) return;
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`🔨 ${action}`)
    .addFields(
      { name: 'User', value: `${target} (\`${target.id}\`)`, inline: true },
      { name: 'Moderator', value: `${moderator}`, inline: true },
      { name: 'Reason', value: reason || 'No reason provided' },
    )
    .setTimestamp();
  await channel.send({ embeds: [embed] }).catch(console.error);
}

// --- Warnings of each server (DATA_DIR/warns*.json): { userId: [{ reason, moderator, date }] } ---
const warns = perGuild('warns', (saved) => saved);

function addWarn(guildId, userId, warn) {
  const list = [...getWarns(guildId, userId), warn];
  warns.set(guildId, { ...warns.get(guildId), [userId]: list });
  return list.length;
}

function getWarns(guildId, userId) {
  return warns.get(guildId)[userId] ?? [];
}

const errorEmbed = (text) => new EmbedBuilder().setColor(0xff5c5c).setDescription(`❌ ${text}`);
const successEmbed = (text) => new EmbedBuilder().setColor(0x4ade80).setDescription(`✅ ${text}`);

module.exports = { getTextChannel, isStaff, modLog, addWarn, getWarns, errorEmbed, successEmbed };
