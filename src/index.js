// Restore missing settings files from the Discord backup first, then start the bot (which reads them)
require('./backup')
  .restore()
  .finally(() => require('./bot'));
