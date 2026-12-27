const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  AttachmentBuilder,
  OverwriteType,
} = require('discord.js');
const { errorEmbed, successEmbed, isStaff, getTextChannel } = require('../utils');
const config = require('../config');
const translate = require('../i18n');
const ticketSettings = require('../ticketSettings');

// Colour of the "form answers" message (one step from the brand colour: invisible), so ai.js can recognise it
const FORM_COLOR = config.color - 2;
const MAX_QUESTIONS = 5; // Discord allows 5 fields in a popup

// The channel topic stores the ticket owner, type and Discord language: "ticket:<userId>:<type>:<locale>"
const ticketInfo = (channel) => {
  const [tag, ownerId, type, locale] = (channel.topic ?? '').split(':');
  return tag === 'ticket' ? { ownerId, type, locale: locale || 'en' } : null;
};

// Anti-spam: when each member opened their tickets (last 24 h). Staff are never limited.
const opens = new Map(); // "guildId:userId" -> [timestamps]
const DAY = 24 * 60 * 60 * 1000;
function spamCheck(member, locale) {
  if (isStaff(member)) return null;
  const settings = ticketSettings.get(member.guild.id);
  const key = `${member.guild.id}:${member.id}`;
  const now = Date.now();
  const list = (opens.get(key) ?? []).filter((ts) => now - ts < DAY);
  opens.set(key, list);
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
  const settings = ticketSettings.get(guild.id);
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
  const log = await getTextChannel(channel.guild, ticketSettings.get(channel.guild.id).logChannelId);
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

// Why this member cannot open a ticket right now, or null
function refusal(i) {
  const open = i.guild.channels.cache.filter((c) => ticketInfo(c)?.ownerId === i.user.id);
  if (open.size >= ticketSettings.get(i.guild.id).maxOpen) return `You already have an open ticket: ${open.first()}`;
  return spamCheck(i.member, i.locale);
}

// Popup with the questions of a category. Each field's customId is "<number>:<question>": the answers keep
// the question that was really asked, even if the form is changed in the panel meanwhile.
function ticketForm(type) {
  return new ModalBuilder()
    .setCustomId(`ticket_form:${type.id}`)
    .setTitle(type.label.slice(0, 45))
    .addComponents(
      type.questions.map((q, n) => {
        const input = new TextInputBuilder()
          .setCustomId(`${n}:${q.label}`)
          .setLabel(q.label)
          .setStyle(q.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
          .setRequired(q.required)
          .setMaxLength(q.long ? 700 : 200); // 5 answers fit in one embed (4096)
        if (q.placeholder) input.setPlaceholder(q.placeholder);
        return new ActionRowBuilder().addComponents(input);
      }),
    );
}

// Creates the ticket channel. answers = [{ question, answer }] from the form (empty when there is no form)
async function openTicket(i, t, answers = []) {
  const settings = ticketSettings.get(i.guild.id);
  const type = t.id;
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
  const auto = require('../ai').handles(i.guild.id, type);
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
  if (answers.length) {
    await channel.send({
      embeds: [
        new EmbedBuilder()
          .setColor(FORM_COLOR)
          .setTitle('📋 Form')
          .setDescription(answers.map((a) => `**${a.question}**\n${a.answer}`).join('\n\n').slice(0, 4096)),
      ],
    });
  }
  const key = `${i.guild.id}:${i.user.id}`;
  opens.set(key, [...(opens.get(key) ?? []), Date.now()]);
  await i.editReply(`✅ Your ticket has been created: ${channel}`);
}

const components = {
  // Category chosen in the menu: show its form, or open the ticket right away when it has no question
  async ticket_type(i) {
    // put the menu back to its placeholder, otherwise Discord does not let the member pick the same category again
    const resetMenu = () => i.message.edit({ components: i.message.components }).catch(() => {});
    const type = ticketSettings.getType(i.guild.id, i.values[0]) ?? ticketSettings.get(i.guild.id).types.at(-1);
    const refused = refusal(i);
    if (refused) await i.reply({ embeds: [errorEmbed(refused)], ephemeral: true });
    else if (type.questions.length) await i.showModal(ticketForm(type));
    else await openTicket(i, type);
    await resetMenu();
  },

  // Form sent: check again (another ticket may have been opened meanwhile), then open the ticket with the answers
  async ticket_form(i) {
    const type = ticketSettings.getType(i.guild.id, i.customId.split(':')[1]) ?? ticketSettings.get(i.guild.id).types.at(-1);
    const refused = refusal(i);
    if (refused) return i.reply({ embeds: [errorEmbed(refused)], ephemeral: true });
    const answers = [...i.fields.fields.values()].map((f) => ({
      question: f.customId.slice(f.customId.indexOf(':') + 1),
      answer: f.value?.trim() || '—',
    }));
    await openTicket(i, type, answers);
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
      const ty = ticketSettings.getType(guild.id, info.type);
      return {
        id: c.id,
        name: c.name,
        type: ty ? `${ty.emoji} ${ty.label}` : info.type,
        owner: owner ? owner.user.username : info.ownerId,
        createdAt: c.createdTimestamp,
        url: `https://discord.com/channels/${guild.id}/${c.id}`,
      };
    });
  return { settings: ticketSettings.get(guild.id), categories: list([ChannelType.GuildCategory]), open };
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
      const questions = (Array.isArray(ty.questions) ? ty.questions : [])
        .map((q) => ({ label: str(q?.label, 45), placeholder: str(q?.placeholder, 100), long: Boolean(q?.long), required: Boolean(q?.required) }))
        .filter((q) => q.label)
        .slice(0, MAX_QUESTIONS);
      return { id, label, emoji: str(ty.emoji, 64), description: str(ty.description, 100), questions };
    })
    .filter((ty) => ty.label)
    .slice(0, 25);
  if (!types.length) throw new Error('Il faut au moins une catégorie de ticket');
  const { defaults } = ticketSettings;
  ticketSettings.set(guild.id, {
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
  });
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

module.exports = { commands, components, ticketInfo, closeTicket, FORM_COLOR, panelInfo, update, postPanel, closeFromPanel };
