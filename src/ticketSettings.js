// Ticket settings of each server (web panel → "Tickets" tab), saved in DATA_DIR/tickets*.json.
// Kept apart from commands/tickets.js because utils.js (staff checks) needs them too.
const config = require('./config');
const serverSettings = require('./serverSettings');
const { perGuild, isMain } = require('./store');

const defaults = {
  staffRoleId: '',
  categoryId: '',
  logChannelId: '',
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
  // questions = form shown before the ticket opens: [{ label, placeholder, long, required }], empty = no form
  types: [
    { id: 'bug', label: 'Bug report', emoji: '🐛', description: 'Something is broken in one of our games', questions: [] },
    { id: 'report', label: 'Player report', emoji: '🚨', description: 'Report a cheater or rule breaker', questions: [] },
    { id: 'partner', label: 'Partnership', emoji: '🤝', description: 'Collabs, partnerships, business', questions: [] },
    { id: 'other', label: 'Other', emoji: '❓', description: 'Any other question', questions: [] },
  ],
};

const store = perGuild('tickets', (saved, guildId) => {
  const base = structuredClone(defaults);
  if (isMain(guildId)) {
    // first start: the main server takes its ids from the environment variables
    base.staffRoleId = config.staffRoleId || '';
    base.categoryId = config.ticketCategoryId || '';
    base.logChannelId = serverSettings.get(guildId).modLogChannelId;
  }
  const s = { ...base, ...saved, panel: { ...base.panel, ...saved.panel } };
  s.types = s.types.map((ty) => ({ ...ty, questions: ty.questions ?? [] })); // files saved before the form existed
  return s;
});

const getType = (guildId, id) => store.get(guildId).types.find((ty) => ty.id === id);

module.exports = { get: store.get, set: store.set, getType, defaults };
