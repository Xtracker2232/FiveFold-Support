const { SlashCommandBuilder } = require('discord.js');
const panelCode = require('../panelCode');
const { errorEmbed } = require('../utils');

module.exports = [
  {
    // checked here (AI_ADMIN_ID only), so the member-role rule does not apply to it
    open: true,
    data: new SlashCommandBuilder().setName('panel-code').setDescription('Get a code to unlock the AI settings of the web panel'),
    async execute(i) {
      if (!panelCode.isAdmin(i.member)) {
        return i.reply({ embeds: [errorEmbed('You are not allowed to use this command.')], ephemeral: true });
      }
      await i.reply({
        content: `🔐 Code pour la carte « IA des tickets » du panel : **${panelCode.newCode()}** (valable 5 min). Ce message n'est visible que par toi.`,
        ephemeral: true,
      });
    },
  },
];
