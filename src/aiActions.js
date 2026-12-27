// Moderation actions the AI can take when a staff member mentions the bot ("mute @x for 2h", "ban @y", ...).
// Each action is checked against the permissions of the person who ASKED (never more than they could do
// themselves), the role order, and what the bot itself can do. Every action goes to the mod log.
const { PermissionFlagsBits: P } = require('discord.js');
const serverSettings = require('./serverSettings');
const { modLog, addWarn } = require('./utils');

const user = { type: 'string', description: 'Discord user id (the number), taken from the mentions in the message' };
const reason = { type: 'string', description: 'Short reason, in English' };
const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });

// perm = Discord permission the requester needs; mod = the panel's mod role is also enough (same as the slash commands)
const ACTIONS = {
  timeout_member: {
    perm: P.ModerateMembers, mod: true,
    description: 'Mute (timeout) a member for a number of minutes (max 40320 = 28 days). "2h" = 120.',
    schema: obj({ user_id: user, minutes: { type: 'integer', minimum: 1, maximum: 40320 }, reason }, ['user_id', 'minutes']),
  },
  remove_timeout: {
    perm: P.ModerateMembers, mod: true,
    description: 'Unmute a member (remove their timeout).',
    schema: obj({ user_id: user, reason }, ['user_id']),
  },
  kick_member: {
    perm: P.KickMembers, mod: true,
    description: 'Kick a member from the server.',
    schema: obj({ user_id: user, reason }, ['user_id']),
  },
  ban_member: {
    perm: P.BanMembers, mod: true,
    description: 'Ban a user from the server. delete_message_hours: also delete their messages from the last hours (0-168).',
    schema: obj({ user_id: user, reason, delete_message_hours: { type: 'integer', minimum: 0, maximum: 168 } }, ['user_id']),
  },
  unban_user: {
    perm: P.BanMembers, mod: true,
    description: 'Unban a user (by user id).',
    schema: obj({ user_id: user, reason }, ['user_id']),
  },
  warn_member: {
    perm: P.ModerateMembers, mod: true,
    description: 'Give a warning to a member (saved, and sent to them by DM).',
    schema: obj({ user_id: user, reason }, ['user_id', 'reason']),
  },
  delete_messages: {
    perm: P.ManageMessages, mod: true,
    description: 'Delete the last messages of THIS channel (1-100, younger than 14 days). With user_id: only that user\'s messages among the last 100.',
    schema: obj({ amount: { type: 'integer', minimum: 1, maximum: 100 }, user_id: user }, ['amount']),
  },
  add_role: {
    perm: P.ManageRoles,
    description: 'Give a role to a member.',
    schema: obj({ user_id: user, role_id: { type: 'string', description: 'Role id' }, reason }, ['user_id', 'role_id']),
  },
  remove_role: {
    perm: P.ManageRoles,
    description: 'Remove a role from a member.',
    schema: obj({ user_id: user, role_id: { type: 'string', description: 'Role id' }, reason }, ['user_id', 'role_id']),
  },
  set_slowmode: {
    perm: P.ManageChannels,
    description: 'Set the slowmode of THIS channel in seconds (0 = off, max 21600).',
    schema: obj({ seconds: { type: 'integer', minimum: 0, maximum: 21600 } }, ['seconds']),
  },
};

const tools = Object.entries(ACTIONS).map(([name, a]) => ({ name, description: a.description, input_schema: a.schema }));

const isOwner = (m) => m.id === m.guild.ownerId;
const top = (m) => m.roles.highest.position;
const allowed = (requester, a) => {
  const { modRoleId } = serverSettings.get(requester.guild.id);
  return (
    requester.permissions.has(P.Administrator) ||
    requester.permissions.has(a.perm) ||
    Boolean(a.mod && modRoleId && requester.roles.cache.has(modRoleId))
  );
};

// Can the requester act on this member? (same rule as Discord: only on people below you)
function checkTarget(requester, target) {
  if (target.id === requester.client.user.id) return 'I will not act on myself.';
  if (isOwner(target)) return 'The server owner cannot be targeted.';
  if (target.id === requester.id) return 'You cannot do this to yourself.';
  if (!isOwner(requester) && top(target) >= top(requester)) return `${target.user.tag} has a role equal to or higher than yours.`;
  return null;
}

async function run(name, input, { requester, channel, request }) {
  const a = ACTIONS[name];
  if (!a) return { error: 'Unknown action.' };
  if (!allowed(requester, a)) return { error: `${requester.displayName} does not have the permission for this action.` };
  const guild = requester.guild;
  const why = `${input.reason || 'No reason provided'} (asked by ${requester.user.tag} via AI)`;
  const getMember = async () => {
    const m = await guild.members.fetch(String(input.user_id || '')).catch(() => null);
    if (!m) throw new Error('Member not found on the server.');
    const bad = checkTarget(requester, m);
    if (bad) throw new Error(bad);
    return m;
  };
  const log = (action, target, color) => modLog(guild, { action: `${action} (AI)`, target, moderator: requester.user, reason: why, color });

  try {
    switch (name) {
      case 'timeout_member': {
        const m = await getMember();
        if (!m.moderatable) throw new Error('My role is not high enough to mute this member.');
        const minutes = Math.min(40320, Math.max(1, Math.round(Number(input.minutes) || 0)));
        await m.timeout(minutes * 60_000, why);
        await log(`Timeout (${minutes} min)`, m.user, 0xffd43b);
        return { ok: `${m.user.tag} is muted for ${minutes} minutes.` };
      }
      case 'remove_timeout': {
        const m = await getMember();
        if (!m.moderatable) throw new Error('My role is not high enough for this member.');
        await m.timeout(null, why);
        await log('Timeout removed', m.user, 0x4ade80);
        return { ok: `${m.user.tag} is no longer muted.` };
      }
      case 'kick_member': {
        const m = await getMember();
        if (!m.kickable) throw new Error('My role is not high enough to kick this member.');
        await m.send(`You have been kicked from **${guild.name}**. Reason: ${input.reason || 'No reason provided'}`).catch(() => {});
        await m.kick(why);
        await log('Kick', m.user, 0xffa94d);
        return { ok: `${m.user.tag} has been kicked.` };
      }
      case 'ban_member': {
        const id = String(input.user_id || '');
        const m = await guild.members.fetch(id).catch(() => null);
        if (m) {
          const bad = checkTarget(requester, m);
          if (bad) throw new Error(bad);
          if (!m.bannable) throw new Error('My role is not high enough to ban this member.');
          await m.send(`You have been banned from **${guild.name}**. Reason: ${input.reason || 'No reason provided'}`).catch(() => {});
        }
        const target = m?.user ?? (await requester.client.users.fetch(id).catch(() => null));
        if (!target) throw new Error('User not found.');
        const hours = Math.min(168, Math.max(0, Math.round(Number(input.delete_message_hours) || 0)));
        await guild.members.ban(target, { reason: why, deleteMessageSeconds: hours * 3600 });
        await log('Ban', target);
        return { ok: `${target.tag} has been banned.` };
      }
      case 'unban_user': {
        const target = await guild.bans.remove(String(input.user_id || ''), why).catch(() => null);
        if (!target) throw new Error('This user is not banned (or the id is wrong).');
        await log('Unban', target, 0x4ade80);
        return { ok: `${target.tag} has been unbanned.` };
      }
      case 'warn_member': {
        const m = await getMember();
        const count = addWarn(guild.id, m.id, { reason: String(input.reason).slice(0, 500), moderator: requester.id, date: Date.now() });
        await m.send(`You have been warned in **${guild.name}**. Reason: ${input.reason}`).catch(() => {});
        await log(`Warn #${count}`, m.user, 0xffd43b);
        return { ok: `${m.user.tag} has been warned (total: ${count}).` };
      }
      case 'delete_messages': {
        const amount = Math.min(100, Math.max(1, Math.round(Number(input.amount) || 0)));
        let list = await channel.messages.fetch({ limit: 100, before: request.id }); // the staff request itself stays
        if (input.user_id) list = list.filter((msg) => msg.author.id === String(input.user_id));
        const deleted = await channel.bulkDelete([...list.values()].slice(0, amount), true);
        return { ok: `${deleted.size} message(s) deleted.` };
      }
      case 'add_role':
      case 'remove_role': {
        const m = await getMember();
        const role = guild.roles.cache.get(String(input.role_id || ''));
        if (!role || role.id === guild.id || role.managed) throw new Error('Role not found (or managed by an integration).');
        if (!isOwner(requester) && role.position >= top(requester)) throw new Error(`The role ${role.name} is equal to or higher than your highest role.`);
        if (role.position >= top(guild.members.me)) throw new Error(`My role is below ${role.name}.`);
        if (role.permissions.has(P.Administrator) && !isOwner(requester)) throw new Error('Only the server owner can give or remove an administrator role.');
        if (name === 'add_role') await m.roles.add(role, why);
        else await m.roles.remove(role, why);
        await log(`${name === 'add_role' ? 'Role added' : 'Role removed'}: ${role.name}`, m.user, 0x7c5cff);
        return { ok: `${role.name} ${name === 'add_role' ? 'given to' : 'removed from'} ${m.user.tag}.` };
      }
      case 'set_slowmode': {
        if (!channel.setRateLimitPerUser) throw new Error('This channel has no slowmode.');
        const s = Math.min(21600, Math.max(0, Math.round(Number(input.seconds) || 0)));
        await channel.setRateLimitPerUser(s, why);
        return { ok: s ? `Slowmode set to ${s} s.` : 'Slowmode off.' };
      }
    }
  } catch (err) {
    return { error: err.message };
  }
  return { error: 'Unknown action.' };
}

module.exports = { tools, run };
