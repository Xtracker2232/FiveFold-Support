// Captcha verification.
// /verify-panel posts a "Verify" button. The member gets a captcha image (only visible to them),
// types the code in a popup, and receives the role if it's correct.
// The button's customId is "verify_start:<roleId>", so each panel knows which role to give.
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  AttachmentBuilder,
} = require('discord.js');
const svgCaptcha = require('svg-captcha');
const { Resvg } = require('@resvg/resvg-js');
const { errorEmbed, successEmbed, getTextChannel } = require('../utils');
const config = require('../config');
const serverSettings = require('../serverSettings');

const CODE_LENGTH = 5;
const MAX_ATTEMPTS = 5; // total wrong codes allowed (a new image is shown after each one)
const EXPIRES_MS = 5 * 60 * 1000; // a captcha is valid 5 minutes
const COOLDOWN_MS = 60 * 1000; // wait after 3 wrong answers
// No look-alike characters (0/O, 1/I/l...)
const CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// both maps are keyed by server and member, so the same person can verify on two servers
const keyOf = (i) => `${i.guild.id}:${i.user.id}`;
const pending = new Map(); // key -> { code, roleId, expires, attempts }
const cooldowns = new Map(); // key -> timestamp when they can retry

// svg-captcha draws letters as paths (no system fonts needed), resvg turns it into a PNG for Discord
function makeCaptcha(key, roleId, attempts = 0) {
  const { text, data } = svgCaptcha.create({
    size: CODE_LENGTH,
    charPreset: CHARSET,
    noise: 4,
    color: true,
    background: '#f2f0ff',
    width: 300,
    height: 100,
    fontSize: 80,
  });
  pending.set(key, { code: text.toUpperCase(), roleId, expires: Date.now() + EXPIRES_MS, attempts });
  const png = new Resvg(data, { fitTo: { mode: 'width', value: 600 } }).render().asPng();
  return new AttachmentBuilder(png, { name: 'captcha.png' });
}

function captchaMessage(file, roleId, note) {
  const embed = new EmbedBuilder()
    .setColor(config.color)
    .setTitle('🔐 Verification')
    .setDescription(
      `${note ? `${note}\n\n` : ''}Type the code from the image by clicking **Enter code**.\n` +
        `Not case-sensitive. You get a **new image after each wrong code**, up to **${MAX_ATTEMPTS} attempts**. Each image is valid **5 minutes**.`,
    )
    .setImage('attachment://captcha.png');
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('verify_enter').setLabel('Enter code').setEmoji('⌨️').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`verify_new:${roleId}`).setLabel('New image').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row], files: [file] };
}

// Checks shared by "Verify" and "New image". Returns an error message, or null if OK.
function checkMember(i, role) {
  if (!role) return 'The verification role no longer exists. Please contact the staff.';
  if (i.member.roles.cache.has(role.id)) return 'You are already verified. 🎉';
  const until = cooldowns.get(keyOf(i));
  if (until && until > Date.now()) {
    return `Too many wrong answers. Try again <t:${Math.ceil(until / 1000)}:R>.`;
  }
  return null;
}

async function logVerification(guild, user) {
  const channel = await getTextChannel(guild, serverSettings.get(guild.id).modLogChannelId);
  if (!channel) return;
  const embed = new EmbedBuilder()
    .setColor(0x4ade80)
    .setDescription(`🔐 ${user} (\`${user.id}\`) passed the captcha verification.`)
    .setTimestamp();
  await channel.send({ embeds: [embed] }).catch(console.error);
}

const commands = [
  {
    data: new SlashCommandBuilder()
      .setName('verify-panel')
      .setDescription('Post the captcha verification panel')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addRoleOption((o) => o.setName('role').setDescription('Role given after verification').setRequired(true))
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setDescription('Where to post it (default: this channel)')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      ),
    async execute(i) {
      const role = i.options.getRole('role');
      const channel = i.options.getChannel('channel') ?? i.channel;

      const me = i.guild.members.me;
      if (role.managed || role.id === i.guild.id || role.position >= me.roles.highest.position) {
        return i.reply({
          embeds: [errorEmbed(`I can't give ${role}. Move my role **above** it in Server Settings → Roles.`)],
          ephemeral: true,
        });
      }

      const embed = new EmbedBuilder()
        .setColor(config.color)
        .setAuthor({ name: i.guild.name, iconURL: i.guild.iconURL() ?? undefined })
        .setTitle('🔐 Verification')
        .setDescription(
          `Welcome! To access the server, click **Verify** and type the code shown in the image.\n\n` +
            `You will get the ${role} role.`,
        )
        .setFooter({ text: 'This keeps bots and raids out of the server.' });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`verify_start:${role.id}`).setLabel('Verify').setEmoji('✅').setStyle(ButtonStyle.Success),
      );

      await channel.send({ embeds: [embed], components: [row] });
      await i.reply({ embeds: [successEmbed(`Verification panel posted in ${channel}.`)], ephemeral: true });
    },
  },
];

const components = {
  // "Verify" button on the panel
  async verify_start(i) {
    const roleId = i.customId.split(':')[1];
    const error = checkMember(i, i.guild.roles.cache.get(roleId));
    if (error) return i.reply({ embeds: [errorEmbed(error)], ephemeral: true });

    await i.reply({ ...captchaMessage(makeCaptcha(keyOf(i), roleId), roleId), ephemeral: true });
  },

  // "New image" button: replaces the captcha (keeps the number of wrong codes)
  async verify_new(i) {
    const roleId = i.customId.split(':')[1];
    const error = checkMember(i, i.guild.roles.cache.get(roleId));
    if (error) return i.update({ embeds: [errorEmbed(error)], components: [], files: [], attachments: [] });

    const attempts = pending.get(keyOf(i))?.attempts ?? 0;
    await i.update({ ...captchaMessage(makeCaptcha(keyOf(i), roleId, attempts), roleId), attachments: [] });
  },

  // "Enter code" button: opens the popup
  async verify_enter(i) {
    const modal = new ModalBuilder()
      .setCustomId('verify_modal')
      .setTitle('Verification')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('code')
            .setLabel('Code from the image')
            .setStyle(TextInputStyle.Short)
            .setMinLength(CODE_LENGTH)
            .setMaxLength(CODE_LENGTH)
            .setRequired(true),
        ),
      );
    await i.showModal(modal);
  },

  // Popup submitted: check the code
  async verify_modal(i) {
    const entry = pending.get(keyOf(i));
    if (!entry || entry.expires < Date.now()) {
      pending.delete(keyOf(i));
      return i.reply({
        embeds: [errorEmbed('This captcha has expired. Click **Verify** on the panel again.')],
        ephemeral: true,
      });
    }

    const answer = i.fields.getTextInputValue('code').trim().toUpperCase();
    if (answer !== entry.code) {
      entry.attempts += 1;
      const left = MAX_ATTEMPTS - entry.attempts;
      // The popup was opened from the captcha message, so we can edit that message directly
      const respond = (payload) => (i.isFromMessage() ? i.update({ ...payload, attachments: [] }) : i.reply({ ...payload, ephemeral: true }));
      if (left <= 0) {
        pending.delete(keyOf(i));
        cooldowns.set(keyOf(i), Date.now() + COOLDOWN_MS);
        return respond({
          embeds: [errorEmbed(`Wrong code. No attempts left, try again <t:${Math.ceil((Date.now() + COOLDOWN_MS) / 1000)}:R>.`)],
          components: [],
          files: [],
        });
      }
      // Wrong code: show a brand new image right away
      const note = `❌ Wrong code. Here is a new image — **${left} attempt${left > 1 ? 's' : ''} left**.`;
      return respond(captchaMessage(makeCaptcha(keyOf(i), entry.roleId, entry.attempts), entry.roleId, note));
    }

    pending.delete(keyOf(i));
    cooldowns.delete(keyOf(i));
    const role = i.guild.roles.cache.get(entry.roleId);
    if (!role) return i.reply({ embeds: [errorEmbed('The verification role no longer exists. Please contact the staff.')], ephemeral: true });

    try {
      await i.member.roles.add(role, 'Passed captcha verification');
    } catch (err) {
      console.error('Verification role failed:', err.message);
      return i.reply({ embeds: [errorEmbed("Correct code, but I couldn't give you the role. Please contact the staff.")], ephemeral: true });
    }

    const done = { embeds: [successEmbed(`You are verified! You now have the ${role} role. Welcome! 🎉`)], components: [], files: [] };
    if (i.isFromMessage()) await i.update({ ...done, attachments: [] });
    else await i.reply({ ...done, ephemeral: true });
    logVerification(i.guild, i.user);
  },
};

// Forget old captchas and cooldowns every 10 minutes
setInterval(() => {
  const now = Date.now();
  for (const [id, e] of pending) if (e.expires < now) pending.delete(id);
  for (const [id, t] of cooldowns) if (t < now) cooldowns.delete(id);
}, 10 * 60 * 1000).unref();

module.exports = { commands, components };
