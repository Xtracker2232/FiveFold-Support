const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const {
  ChannelType,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const config = require('../config');
const roblox = require('../roblox');
const ai = require('../ai');
const tickets = require('../commands/tickets');
const serverSettings = require('../serverSettings');
const panelCode = require('../panelCode');
const backup = require('../backup');
const away = require('../away');
const { perGuild } = require('../store');

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
const checkPassword = (given) => crypto.timingSafeEqual(hash(given ?? ''), hash(config.panel.password));
const isUrl = (s) => typeof s === 'string' && /^https?:\/\/\S+$/i.test(s.trim());
const str = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

function buildEmbed(e) {
  if (!e) return null;
  const embed = new EmbedBuilder();
  let hasContent = false;

  const author = str(e.author, 256);
  if (author) {
    embed.setAuthor({ name: author, iconURL: isUrl(e.authorIcon) ? e.authorIcon.trim() : undefined });
    hasContent = true;
  }
  const title = str(e.title, 256);
  if (title) {
    embed.setTitle(title);
    if (isUrl(e.url)) embed.setURL(e.url.trim());
    hasContent = true;
  }
  const description = str(e.description, 4096);
  if (description) {
    embed.setDescription(description);
    hasContent = true;
  }
  const fields = (Array.isArray(e.fields) ? e.fields : [])
    .slice(0, 25)
    .map((f) => ({ name: str(f.name, 256), value: str(f.value, 1024), inline: Boolean(f.inline) }))
    .filter((f) => f.name && f.value);
  if (fields.length) {
    embed.addFields(fields);
    hasContent = true;
  }
  if (isUrl(e.image)) {
    embed.setImage(e.image.trim());
    hasContent = true;
  }
  if (isUrl(e.thumbnail)) embed.setThumbnail(e.thumbnail.trim());
  const footer = str(e.footer, 2048);
  if (footer) embed.setFooter({ text: footer });
  if (e.timestamp) embed.setTimestamp();
  if (!hasContent) return null;

  const color = parseInt(String(e.color || '').replace('#', ''), 16);
  embed.setColor(Number.isNaN(color) ? config.color : color);
  return embed;
}

function buildButtons(list, extra = []) {
  const buttons = (Array.isArray(list) ? list : [])
    .filter((b) => str(b.label, 80) && isUrl(b.url))
    .map((b) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(str(b.label, 80)).setURL(b.url.trim()));
  buttons.unshift(...extra.filter(Boolean));
  return buttons.length ? [new ActionRowBuilder().addComponents(buttons.slice(0, 5))] : [];
}

// "Verify" button (captcha, handled in commands/verify.js): gives the chosen role after the captcha
function buildRoleButton(guild, opts, { prefix, name, defaultLabel }) {
  if (!opts?.enabled) return { button: null };
  const role = guild.roles.cache.get(String(opts.roleId));
  if (!role || role.managed || role.id === guild.id) return { error: `Choisis un rôle valide pour le bouton « ${name} »` };
  if (role.position >= guild.members.me.roles.highest.position) {
    return { error: `Place le rôle du bot au-dessus de « ${role.name} » dans Paramètres du serveur → Rôles, sinon il ne peut pas le donner` };
  }
  const button = new ButtonBuilder()
    .setCustomId(`${prefix}:${role.id}`)
    .setStyle(ButtonStyle.Success)
    .setLabel(str(opts.label, 80) || defaultLabel);
  return { button };
}
const buildCaptchaButton = (guild, captcha) =>
  buildRoleButton(guild, captcha, { prefix: 'verify_start', name: 'Verify', defaultLabel: '🔐 Verify' });

module.exports = function startPanel(client) {
  const { host, port, password } = config.panel;
  if (!password || password.startsWith('change-me')) {
    console.warn('⚠️  Web panel disabled: set a real PANEL_PASSWORD');
    return;
  }

  // last messages sent from the panel on each server, kept in DATA_DIR/history*.json
  const history = perGuild('history', (saved) => (Array.isArray(saved) ? saved : []));
  const app = express();
  app.use(express.json({ limit: '200kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  app.use('/api', (req, res, next) => {
    if (!checkPassword(req.get('x-panel-password'))) return res.status(401).json({ error: 'Mot de passe incorrect' });
    next();
  });

  const mainGuild = () => client.guilds.cache.get(config.guildId);

  // The server chosen in the panel comes in the x-guild-id header. Every route below needs one the bot is in,
  // so a setting is never saved on the wrong server. Only /api/info falls back to another one (first visit, bot removed).
  app.use('/api', (req, res, next) => {
    req.guild = client.guilds.cache.get(req.get('x-guild-id') || '');
    if (!req.guild && req.path === '/info') req.guild = mainGuild() ?? client.guilds.cache.first();
    if (!req.guild) return res.status(400).json({ error: 'Le bot n\'est pas (ou plus) sur ce serveur. Recharge la page.' });
    next();
  });

  app.get('/api/info', (req, res) => {
    const { guild } = req;
    const me = guild.members.me;

    const channels = guild.channels.cache
      .filter(
        (c) =>
          (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement) &&
          c.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]),
      )
      .sort((a, b) => (a.parent?.rawPosition ?? -1) - (b.parent?.rawPosition ?? -1) || a.rawPosition - b.rawPosition)
      .map((c) => ({
        id: c.id,
        name: c.name,
        category: c.parent?.name ?? 'Sans catégorie',
        announcement: c.type === ChannelType.GuildAnnouncement,
      }));

    const roles = guild.roles.cache
      .filter((r) => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.hexColor }));

    res.json({
      guilds: client.guilds.cache
        .map((g) => ({ id: g.id, name: g.name }))
        .sort((a, b) => (b.id === config.guildId) - (a.id === config.guildId) || a.name.localeCompare(b.name)),
      invite: `https://discord.com/oauth2/authorize?client_id=${client.application.id}&permissions=8&scope=bot%20applications.commands`,
      guild: { id: guild.id, name: guild.name, icon: guild.iconURL(), members: guild.memberCount },
      bot: { name: client.user.username, avatar: client.user.displayAvatarURL(), ping: client.ws.ping },
      channels,
      roles,
      history: history.get(guild.id),
      owner: { away: serverSettings.get(guild.id).ownerAway },
      backup: { ...backup.status(), volume: Boolean(process.env.DATA_DIR) },
    });
  });

  app.post('/api/send', async (req, res) => {
    const { channelId, content, embed, buttons, captcha } = req.body ?? {};
    const { guild } = req;
    const channel = guild.channels.cache.get(channelId);
    if (!channel?.isTextBased()) return res.status(400).json({ error: 'Choisis un salon valide' });
    const { button: captchaButton, error: captchaError } = buildCaptchaButton(guild, captcha);
    if (captchaError) return res.status(400).json({ error: captchaError });

    const payload = { allowedMentions: { parse: ['users', 'roles', 'everyone'] } };
    const text = str(content, 2000);
    if (text) payload.content = text;
    const builtEmbed = buildEmbed(embed);
    if (builtEmbed) payload.embeds = [builtEmbed];
    payload.components = buildButtons(buttons, [captchaButton]);

    if (!payload.content && !payload.embeds) return res.status(400).json({ error: 'Le message est vide' });

    try {
      const msg = await channel.send(payload);
      const entry = {
        channel: channel.name,
        preview: (text || builtEmbed?.data.title || builtEmbed?.data.description || 'Embed').slice(0, 90),
        url: msg.url,
        at: Date.now(),
      };
      const list = history.set(guild.id, [entry, ...history.get(guild.id)].slice(0, 20));
      console.log(`📨 Panel message sent in #${channel.name} (${guild.name})`);
      res.json({ ok: true, url: msg.url, history: list });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  });

  // Roblox game: live player counter, bot status, auto-updating leaderboard
  app.get('/api/roblox', async (req, res) => {
    res.json({ ...(await roblox.panelInfo(req.guild)), channels: roblox.counterChannels(req.guild) });
  });
  app.post('/api/roblox', async (req, res) => {
    try {
      res.json({ ...(await roblox.update(req.guild, req.body)), channels: roblox.counterChannels(req.guild) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Server settings: welcome, autorole, logs, mod/member roles, announcement and suggestion channels
  app.get('/api/server', (req, res) => res.json(serverSettings.get(req.guild.id)));
  app.post('/api/server', (req, res) => {
    try {
      const { guild } = req;
      const before = serverSettings.get(guild.id).awayText;
      const saved = serverSettings.update(guild, req.body);
      if (saved.awayText !== before) away.syncAutomod(guild); // text shown by the AutoMod block
      res.json(saved);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Away / present button (top bar): while away, pings of the owner are deleted
  app.post('/api/away', async (req, res) => {
    const on = serverSettings.setAway(req.guild.id, req.body?.away).ownerAway;
    res.json({ away: on, warning: await away.syncAutomod(req.guild) });
  });

  // Tickets: settings, "open a ticket" message, open tickets
  const guarded = (fn) => async (req, res) => {
    try {
      res.json(await fn(req.guild, req.body ?? {}));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  };
  app.get('/api/tickets', guarded((guild) => tickets.panelInfo(guild)));
  app.post('/api/tickets', guarded((guild, body) => tickets.update(guild, body)));
  app.post('/api/tickets/post', guarded(async (guild, body) => ({ url: await tickets.postPanel(guild, body.channelId) })));
  app.post('/api/tickets/close', guarded(async (guild, body) => {
    await tickets.closeFromPanel(guild, body.channelId);
    return { ok: true };
  }));

  // AI answers in tickets: only for AI_ADMIN_ID (a user, or a role), who unlocks the card with a one-time code
  // received by DM here, or with the /panel-code command on Discord (private reply, no DM needed)
  const slash = ' Tu peux aussi taper /panel-code sur Discord : le code s\'affiche juste pour toi.';
  app.post('/api/ai/login', async (req, res) => {
    try {
      const guild = mainGuild(); // AI_ADMIN_ID, when it is a role, is a role of the main server
      const id = config.aiAdminId;
      const role = guild?.roles.cache.get(id);
      let users;
      if (role) {
        users = [...(await guild.members.fetch()).filter((m) => m.roles.cache.has(id)).values()].map((m) => m.user);
        if (!users.length) throw new Error(`Personne n'a le rôle « ${role.name} » (AI_ADMIN_ID).` + slash);
      } else {
        const user = await client.users.fetch(id).catch(() => null);
        if (!user) throw new Error(`AI_ADMIN_ID (${id}) n'est ni un compte Discord ni un rôle du serveur. Vérifie la variable sur Railway.`);
        users = [user];
      }
      const code = panelCode.newCode();
      const text = `🔐 Code pour gérer l'IA des tickets dans le panel : **${code}** (valable 5 min). Si ce n'est pas toi, ignore ce message.`;
      const sent = await Promise.allSettled(users.map((u) => u.send(text)));
      const failed = sent.filter((r) => r.status === 'rejected');
      if (failed.length === sent.length) {
        const why = failed[0].reason?.message || 'erreur inconnue';
        console.error('🔐 Panel code DM failed:', why);
        throw new Error(`Discord refuse le DM (${why}).` + slash);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
  app.post('/api/ai/verify', (req, res) => {
    try {
      res.json({ token: panelCode.verify(req.body?.code) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
  app.use('/api/ai', (req, res, next) => {
    if (!panelCode.valid(req.get('x-ai-token'))) return res.status(403).json({ error: 'locked' });
    next();
  });
  app.get('/api/ai', (req, res) => res.json(ai.panelInfo(req.guild)));
  app.post('/api/ai', (req, res) => {
    try {
      res.json(ai.update(req.guild, req.body));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
  app.post('/api/ai/test', async (req, res) => {
    try {
      const { question, knowledge, model } = req.body ?? {};
      res.json(await ai.test(req.guild, question, knowledge, model));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.listen(port, host, () => console.log(`🌐 Web panel: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
};
