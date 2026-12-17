const { Client, GatewayIntentBits, Events, EmbedBuilder, ActivityType, PermissionFlagsBits } = require('discord.js');
const config = require('./config');
const serverSettings = require('./serverSettings'); // load first: fills config with the panel settings
const { commands, components } = require('./commands');
const { errorEmbed, getTextChannel } = require('./utils');
const startPanel = require('./panel/server');
const roblox = require('./roblox');
const ai = require('./ai');
const away = require('./away');
const backup = require('./backup');

const missing = ['DISCORD_TOKEN', 'GUILD_ID'].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`❌ Missing environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    // messages (mentions only, no text) for the "away" mode that blocks pings of the owner
    GatewayIntentBits.GuildMessages,
    // AutoMod blocked a ping of the owner (away mode): the bot then posts the away text
    GatewayIntentBits.AutoModerationExecution,
    // AI ticket answers read the text: only asked when ANTHROPIC_API_KEY is set, because
    // "Message Content Intent" must then be turned on in the Discord developer portal (Bot tab)
    ...(ai.enabled ? [GatewayIntentBits.MessageContent] : []),
  ],
});

client.on(Events.AutoModerationActionExecution, (execution) => away.onBlocked(execution).catch(console.error));
client.on(Events.MessageCreate, (message) => {
  if (away.onMessage(message)) return;
  if (ai.enabled) ai.onMessage(message);
});

const commandMap = new Map(commands.map((c) => [c.data.name, c]));

// Register slash commands on the configured server
async function registerCommands(guild) {
  try {
    const list = await guild.commands.set(commands.map((c) => c.data.toJSON()));
    console.log(`✅ Registered ${list.size} slash commands on "${guild.name}"`);
  } catch (e) {
    console.error('❌ Command registration failed:', e.message);
  }
}

client.once(Events.ClientReady, async (c) => {
  console.log(`🤖 Logged in as ${c.user.tag}`);
  c.user.setActivity('Fivefold Studio games', { type: ActivityType.Playing });

  const guild = c.guilds.cache.get(config.guildId);
  if (guild) {
    await registerCommands(guild);
    away.syncAutomod(guild); // away mode survives a restart
  }
  else console.error('❌ The bot is not in the server set in GUILD_ID (invite it, commands will register automatically)');

  startPanel(client);
  roblox.start(client);
  backup.start(client);
});

// Bot invited after it started: register right away, no restart needed
client.on(Events.GuildCreate, (guild) => {
  if (guild.id === config.guildId) registerCommands(guild);
});

// Welcome message + autorole
client.on(Events.GuildMemberAdd, async (member) => {
  if (config.autoroleId) {
    await member.roles.add(config.autoroleId).catch((e) => console.error('Autorole failed:', e.message));
  }

  if (!serverSettings.get().welcomeEnabled) return;
  const channel = await getTextChannel(member.guild, config.welcomeChannelId);
  if (!channel) return;

  const embed = new EmbedBuilder().setColor(config.color).setDescription(serverSettings.welcomeText(member).slice(0, 4096));
  if (serverSettings.get().welcomeAvatar) embed.setThumbnail(member.user.displayAvatarURL({ size: 256 }));

  await channel.send({ embeds: [embed] }).catch(console.error);
});

// Role rules: mod role → moderation commands; member role → no command at all.
// Admins (Manage Server) can always use everything.
function commandDenied(member, cmd) {
  if (!member || member.permissions.has(PermissionFlagsBits.ManageGuild)) return null;
  const isMod = member.roles.cache.has(config.modRoleId);
  if (cmd.mod) return isMod ? null : 'Only moderators can use this command.';
  if (!cmd.open && !isMod && member.roles.cache.has(config.memberRoleId)) return 'You are not allowed to use bot commands.';
  return null;
}

// Slash commands, buttons, select menus and popups (modals)
client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isChatInputCommand()) {
      const cmd = commandMap.get(i.commandName);
      if (!cmd) return;
      const denied = commandDenied(i.member, cmd);
      if (denied) return i.reply({ embeds: [errorEmbed(denied)], ephemeral: true });
      await cmd.execute(i);
    } else if (i.isButton() || i.isStringSelectMenu() || i.isModalSubmit()) {
      await components[i.customId.split(':')[0]]?.(i);
    }
  } catch (err) {
    console.error(err);
    const payload = { embeds: [errorEmbed(`Something went wrong: \`${String(err.message).slice(0, 300)}\``)], ephemeral: true };
    if (i.replied || i.deferred) await i.followUp(payload).catch(() => {});
    else await i.reply(payload).catch(() => {});
  }
});

client.login(config.token);
