const fs = require('node:fs');
const path = require('node:path');
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelType,
  AttachmentBuilder,
  OverwriteType,
} = require('discord.js');
const { errorEmbed, successEmbed, isStaff, getTextChannel } = require('../utils');
const config = require('../config');
const translate = require('../i18n');

// ---------- settings (web panel → "Tickets" card), saved in DATA_DIR/tickets.json ----------
const file = path.join(config.dataDir, 'tickets.json');
const defaults = {
  staffRoleId: config.staffRoleId || '',
  categoryId: config.ticketCategoryId || '',
  logChannelId: config.modLogChannelId || '',
  maxOpen: 1,
  cooldown: 10, // minutes between two tickets of the same member (0 = off)
  maxPerDay: 5, // tickets a member can open in 24 h (0 = no limit)
  panel: {
    title: '🎫 Support Center',
    description: 'Need help from the team? Pick a category below and a **private ticket** will be created for you.',
    footer: 'Please do not open tickets for no reason.',
    placeholder: '📩 Choose a category to open a ticket',
    color: '#7c5cff',
  },
  welcome:
    'Hi {user}, thanks for reaching out!\n\nPlease describe your request with as much detail as possible ' +
    '(screenshots, Roblox username, game name...). A staff member will answer soon.',
  types: [
    { id: 'bug', label: 'Bug report', emoji: '🐛', description: 'Something is broken in one of our games' },
    { id: 'report', label: 'Player report', emoji: '🚨', description: 'Report a cheater or rule breaker' },
    { id: 'partner', label: 'Partnership', emoji: '🤝', description: 'Collabs, partnerships, business' },
    { id: 'other', label: 'Other', emoji: '❓', description: 'Any other question' },
  ],
};
let settings = load();
function load() {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...defaults, ...s, panel: { ...defaults.panel, ...s.panel } };
  } catch {
    return structuredClone(defaults);
  }
}
// Live object { id: { label, emoji, description } }, kept in sync with settings.types (other modules hold a reference)
const TYPES = {};
function apply() {
  for (const k of Object.keys(TYPES)) delete TYPES[k];
  for (const ty of settings.types) TYPES[ty.id] = { label: ty.label, emoji: ty.emoji, description: ty.description };
  // shortcut: the rest of the bot (staff checks, pings) reads these from config
  config.staffRoleId = settings.staffRoleId;
  config.ticketCategoryId = settings.categoryId;
}
apply();
function save() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  apply();
}

// The channel topic stores the ticket owner, type and Discord language: "ticket:<userId>:<type>:<locale>"
const ticketInfo = (channel) => {
  const [tag, ownerId, type, locale] = (channel.topic ?? '').split(':');
  return tag === 'ticket' ? { ownerId, type, locale: locale || 'en' } : null;
};

// Anti-spam: when each member opened their tickets (last 24 h). Staff are never limited.
const opens = new Map(); // userId -> [timestamps]
const DAY = 24 * 60 * 60 * 1000;
function spamCheck(member, locale) {
  if (isStaff(member)) return null;
  const now = Date.now();
  const list = (opens.get(member.id) ?? []).filter((ts) => now - ts < DAY);
  opens.set(member.id, list);
  const wait = settings.cooldown * 60_000 - (now - (list[list.length - 1] ?? 0));
  if (settings.cooldown > 0 && wait > 0) return translate(locale, 'cooldown').replace('{min}', Math.ceil(wait / 60_000));
  if (settings.maxPerDay > 0 && list.length >= settings.maxPerDay) {
    return translate(locale, 'dailyTickets').replace('{n}', settings.maxPerDay).replace('{h}', Math.ceil((DAY - (now - list[0])) / 3_600_000));
  }
  return null;
}

const colorOf = (hex) => {
  const n = parseInt(String(hex || '').replace('#', ''), 16);
  return Number.isNaN(n) ? config.color : n;
};

function ticketButtons(claimedBy) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket_claim')
      .setLabel(claimedBy ? `Claimed by ${claimedBy}` : 'Claim')
      .setEmoji('🙋')
      .setStyle(ButtonStyle.Success)
      .setDisabled(Boolean(claimedBy)),
    new ButtonBuilder().setCustomId('ticket_close').setLabel('Close').setEmoji('🔒').setStyle(ButtonStyle.Danger),
  );
}

// The "open a ticket" message (posted with /ticket-panel or from the web panel)
function panelMessage(guild) {
  const p = settings.panel;
  const embed = new EmbedBuilder()
    .setColor(colorOf(p.color))
    .setAuthor({ name: guild.name, iconURL: guild.iconURL() ?? undefined })
    .setTitle(p.title || '🎫 Support Center')
    .setDescription(
      [p.description, settings.types.map((ty) => `${ty.emoji} **${ty.label}** — ${ty.description}`).join('\n')]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 4096),
    );
  if (p.footer) embed.setFooter({ text: p.footer });
  const menu = new StringSelectMenuBuilder()
    .setCustomId('ticket_type')
    .setPlaceholder(p.placeholder || 'Choose a category')
    .addOptions(
      settings.types.map((ty) => ({
        value: ty.id,
        label: ty.label,
        emoji: ty.emoji || undefined,
        description: ty.description ? ty.description.slice(0, 100) : undefined,
      })),
    );
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

async function buildTranscript(channel) {
  const messages = await channel.messages.fetch({ limit: 100 });
  const lines = [...messages.values()].reverse().map((m) => {
    const extra = [
      m.embeds.length ? `[embed] ${m.embeds[0].description ?? ''}` : '',
      ...m.attachments.map((a) => a.url),
    ].filter(Boolean);
    return `[${m.createdAt.toISOString().slice(0, 16).replace('T', ' ')}] ${m.author.tag}: ${m.content} ${extra.join(' ')}`.trim();
  });
  return new AttachmentBuilder(Buffer.from(lines.join('\n'), 'utf8'), { name: `${channel.name}.txt` });
}

// Close a ticket: transcript in the log channel, then delete the channel
async function closeTicket(channel, closedBy) {
  const info = ticketInfo(channel);
  if (!info) throw new Error('Ce salon n\'est pas un ticket');
  await channel.send(`🔒 Ticket closed by ${closedBy}. This channel will be deleted in 5 seconds.`).catch(() => {});
  const log = await getTextChannel(channel.guild, settings.logChannelId);
  if (log) {
    const embed = new EmbedBuilder()
      .setColor(0x8a8aa0)
      .setTitle('🎫 Ticket closed')
      .addFields(
        { name: 'Ticket', value: channel.name, inline: true },
        { name: 'Opened by', value: `<@${info.ownerId}>`, inline: true },
        { name: 'Closed by', value: `${closedBy}`, inline: true },
      )
      .setTimestamp();
    await log.send({ embeds: [embed], files: [await buildTranscript(channel)] }).catch(console.error);
  }
  setTimeout(() => channel.delete().catch(console.error), 5000);
}

const commands = [
  {
    data: new SlashCommandBuilder()
      .setName('ticket-panel')
      .setDescription('Post the support ticket panel in this channel')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
    async execute(i) {
      await i.channel.send(panelMessage(i.guild));
      await i.reply({ content: 'Ticket panel posted.', ephemeral: true });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('add')
      .setDescription('Add someone to this ticket')
      .addUserOption((o) => o.setName('user').setDescription('Member to add').setRequired(true)),
    async execute(i) {
      const info = await checkTicketAccess(i);
      if (!info) return;
      const member = i.options.getMember('user');
      if (!member) return i.reply({ embeds: [errorEmbed('This user is not on the server.')], ephemeral: true });
      await i.channel.permissionOverwrites.edit(
        member.id,
        { ViewChannel: true, SendMessages: true, AttachFiles: true, ReadMessageHistory: true },
        { type: OverwriteType.Member },
      );
      await i.reply({ embeds: [successEmbed(`${member} has been added to the ticket by ${i.user}.`)] });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('delete')
      .setDescription('Remove someone from this ticket')
      .addUserOption((o) => o.setName('user').setDescription('Member to remove').setRequired(true)),
    async execute(i) {
      const info = await checkTicketAccess(i);
      if (!info) return;
      const user = i.options.getUser('user');
      if (user.id === info.ownerId) {
        return i.reply({ embeds: [errorEmbed('You cannot remove the ticket owner. Close the ticket instead.')], ephemeral: true });
      }
      if (user.id === i.client.user.id) {
        return i.reply({ embeds: [errorEmbed('You cannot remove the bot from the ticket.')], ephemeral: true });
      }
      if (!i.channel.permissionOverwrites.cache.has(user.id)) {
        return i.reply({ embeds: [errorEmbed(`${user} is not in this ticket.`)], ephemeral: true });
      }
      await i.channel.permissionOverwrites.delete(user.id);
      await i.reply({ embeds: [successEmbed(`${user} has been removed from the ticket by ${i.user}.`)] });
    },
  },
];

// /add and /delete: only inside a ticket, by staff or the ticket owner
async function checkTicketAccess(i) {
  const info = ticketInfo(i.channel);
  if (!info) {
    await i.reply({ embeds: [errorEmbed('This command only works inside a ticket.')], ephemeral: true });
    return null;
  }
  if (i.user.id !== info.ownerId && !isStaff(i.member)) {
    await i.reply({ embeds: [errorEmbed('Only staff or the ticket owner can do this.')], ephemeral: true });
    return null;
  }
  return info;
}

const components = {
  async ticket_type(i) {
    const type = TYPES[i.values[0]] ? i.values[0] : settings.types[settings.types.length - 1]?.id;
    if (!type) return i.reply({ embeds: [errorEmbed('Tickets are not set up yet.')], ephemeral: true });
    const open = i.guild.channels.cache.filter((c) => ticketInfo(c)?.ownerId === i.user.id);
    if (open.size >= settings.maxOpen) {
      return i.reply({ embeds: [errorEmbed(`You already have an open ticket: ${open.first()}`)], ephemeral: true });
    }
    const spam = spamCheck(i.member, i.locale);
    if (spam) return i.reply({ embeds: [errorEmbed(spam)], ephemeral: true });
    await i.deferReply({ ephemeral: true });

    const overwrites = [
      { id: i.guild.roles.everyone.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: i.user.id,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },
      {
        id: i.client.user.id,
        type: OverwriteType.Member,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.SendMessages],
      },
    ];
    const staffRole = settings.staffRoleId ? i.guild.roles.cache.get(settings.staffRoleId.trim()) : null;
    if (settings.staffRoleId && !staffRole) {
      console.warn(`⚠️ Ticket staff role "${settings.staffRoleId}" is not a role of this server, staff won't see tickets`);
    }
    if (staffRole) {
      overwrites.push({
        id: staffRole.id,
        type: OverwriteType.Role,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
      });
    }

    // Only use the ticket category if it really is a category, otherwise create at the top
    const category = settings.categoryId ? await i.guild.channels.fetch(settings.categoryId).catch(() => null) : null;
    if (settings.categoryId && category?.type !== ChannelType.GuildCategory) {
      console.warn('⚠️ The ticket category is not a category, creating ticket without category');
    }

    const t = TYPES[type];
    let channel;
    try {
      channel = await i.guild.channels.create({
        name: `${type}-${i.user.username}`.toLowerCase().slice(0, 90),
        type: ChannelType.GuildText,
        parent: category?.type === ChannelType.GuildCategory ? category.id : null,
        topic: `ticket:${i.user.id}:${type}:${i.locale}`,
        permissionOverwrites: overwrites,
      });
    } catch (err) {
      console.error('Ticket creation failed:', err);
      return i.editReply({
        embeds: [
          errorEmbed(
            `Could not create your ticket: \`${err.message}\`\n` +
              'Staff: make sure the bot has **Administrator** (or Manage Channels + Manage Roles) ' +
              'and that the staff role / ticket category in the web panel are correct.',
          ),
        ],
      });
    }

    // automatic answers on: the staff is pinged only if needed (button or unknown answer)
    const auto = require('../ai').handles(type);
    const embed = new EmbedBuilder()
      .setColor(config.color)
      .setTitle(`${t.emoji} ${t.label}`)
      .setDescription(
        (auto ? `${i.user} 👋\n\n${translate(i.locale, 'welcome')}` : settings.welcome.replaceAll('{user}', `${i.user}`)).slice(0, 4096),
      )
      .setTimestamp();
    await channel.send({
      content: `${i.user}${staffRole && !auto ? ` ${staffRole}` : ''}`,
      embeds: [embed],
      components: [ticketButtons()],
    });
    opens.set(i.user.id, [...(opens.get(i.user.id) ?? []), Date.now()]);
    await i.editReply(`✅ Your ticket has been created: ${channel}`);
  },

  async ticket_claim(i) {
    if (!isStaff(i.member)) return i.reply({ embeds: [errorEmbed('Only staff can claim tickets.')], ephemeral: true });
    await i.update({ components: [ticketButtons(i.user.username)] });
    await i.channel.send(`🙋 ${i.user} will handle this ticket.`);
  },

  async ticket_close(i) {
    const info = ticketInfo(i.channel);
    if (!info) return;
    if (i.user.id !== info.ownerId && !isStaff(i.member)) {
      return i.reply({ embeds: [errorEmbed('You cannot close this ticket.')], ephemeral: true });
    }
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_close_confirm').setLabel('Yes, close it').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('ticket_close_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    );
    await i.reply({ content: 'Are you sure you want to close this ticket?', components: [row], ephemeral: true });
  },

  async ticket_close_cancel(i) {
    await i.update({ content: 'Cancelled.', components: [] });
  },

  async ticket_close_confirm(i) {
    if (!ticketInfo(i.channel)) return;
    await i.update({ content: '🔒 Closing...', components: [] });
    await closeTicket(i.channel, i.user);
  },
};

// ---------- web panel ----------
function panelInfo(guild) {
  const list = (types) =>
    guild.channels.cache
      .filter((c) => types.includes(c.type))
      .sort((a, b) => a.rawPosition - b.rawPosition)
      .map((c) => ({ id: c.id, name: c.name }));
  const open = guild.channels.cache
    .filter((c) => ticketInfo(c))
    .sort((a, b) => b.createdTimestamp - a.createdTimestamp)
    .map((c) => {
      const info = ticketInfo(c);
      const owner = guild.members.cache.get(info.ownerId);
      return {
        id: c.id,
        name: c.name,
        type: TYPES[info.type] ? `${TYPES[info.type].emoji} ${TYPES[info.type].label}` : info.type,
        owner: owner ? owner.user.username : info.ownerId,
        createdAt: c.createdTimestamp,
        url: `https://discord.com/channels/${guild.id}/${c.id}`,
      };
    });
  return { settings, categories: list([ChannelType.GuildCategory]), open };
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function update(guild, body) {
  const s = body ?? {};
  const role = guild.roles.cache.get(str(s.staffRoleId, 30));
  const cat = guild.channels.cache.get(str(s.categoryId, 30));
  const log = guild.channels.cache.get(str(s.logChannelId, 30));
  const used = new Set();
  const types = (Array.isArray(s.types) ? s.types : [])
    .map((ty) => {
      const label = str(ty.label, 80);
      // id = stable key stored in each ticket's topic; new categories get one from their name
      let id = str(ty.id, 20).replace(/[^a-z0-9]/g, '') || label.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 20) || 'cat';
      while (used.has(id)) id += 'x';
      used.add(id);
      return { id, label, emoji: str(ty.emoji, 64), description: str(ty.description, 100) };
    })
    .filter((ty) => ty.label)
    .slice(0, 25);
  if (!types.length) throw new Error('Il faut au moins une catégorie de ticket');
  settings = {
    staffRoleId: role ? role.id : '',
    categoryId: cat?.type === ChannelType.GuildCategory ? cat.id : '',
    logChannelId: log?.isTextBased() ? log.id : '',
    maxOpen: Math.min(10, Math.max(1, Number(s.maxOpen) || 1)),
    cooldown: Math.min(1440, Math.max(0, Math.round(Number(s.cooldown) || 0))),
    maxPerDay: Math.min(100, Math.max(0, Math.round(Number(s.maxPerDay) || 0))),
    panel: {
      title: str(s.panel?.title, 256) || defaults.panel.title,
      description: str(s.panel?.description, 3000),
      footer: str(s.panel?.footer, 2048),
      placeholder: str(s.panel?.placeholder, 150) || defaults.panel.placeholder,
      color: /^#?[0-9a-f]{6}$/i.test(str(s.panel?.color, 7)) ? str(s.panel.color, 7) : defaults.panel.color,
    },
    welcome: str(s.welcome, 3500) || defaults.welcome,
    types,
  };
  save();
  return panelInfo(guild);
}

async function postPanel(guild, channelId) {
  const channel = guild.channels.cache.get(String(channelId || ''));
  if (!channel?.isTextBased()) throw new Error('Choisis un salon valide');
  const msg = await channel.send(panelMessage(guild));
  return msg.url;
}

async function closeFromPanel(guild, channelId) {
  const channel = guild.channels.cache.get(String(channelId || ''));
  if (!channel || !ticketInfo(channel)) throw new Error('Ticket introuvable');
  await closeTicket(channel, 'the web panel');
}

module.exports = { commands, components, ticketInfo, TYPES, closeTicket, panelInfo, update, postPanel, closeFromPanel };
