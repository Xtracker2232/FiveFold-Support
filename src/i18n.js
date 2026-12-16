// Fixed ticket texts in the member's Discord language (interaction.locale, e.g. "ru", "fr", "en-US", "pt-BR").
// Automatic answers themselves are written by the model in the language of the member's message.
const TEXTS = {
  en: {
    callStaff: 'Call a staff member',
    staffNotified: 'Staff notified',
    handoff: 'A staff member has been notified and will answer you here as soon as possible.',
    alreadyCalled: 'The staff has already been notified, they will answer you here.',
    welcome: 'Please describe your request with as much detail as possible (screenshots, Roblox username, game name...). We will answer you right here.',
  },
  fr: {
    callStaff: 'Appeler un staff',
    staffNotified: 'Staff prévenu',
    handoff: 'Un membre du staff a été prévenu et va te répondre ici dès que possible.',
    alreadyCalled: 'Le staff a déjà été prévenu, il va te répondre ici.',
    welcome: 'Décris ta demande avec le plus de détails possible (captures d\'écran, pseudo Roblox, nom du jeu...). On te répond ici.',
  },
  ru: {
    callStaff: 'Позвать персонал',
    staffNotified: 'Персонал уведомлён',
    handoff: 'Персонал уведомлён и ответит тебе здесь как можно скорее.',
    alreadyCalled: 'Персонал уже уведомлён и ответит тебе здесь.',
    welcome: 'Опиши свою проблему как можно подробнее (скриншоты, ник в Roblox, название игры...). Мы ответим тебе здесь.',
  },
  uk: {
    callStaff: 'Покликати персонал',
    staffNotified: 'Персонал повідомлено',
    handoff: 'Персонал повідомлено, тобі відповідять тут якнайшвидше.',
    alreadyCalled: 'Персонал уже повідомлено, тобі відповідять тут.',
    welcome: 'Опиши свій запит якомога детальніше (скріншоти, нік у Roblox, назва гри...). Ми відповімо тобі тут.',
  },
  es: {
    callStaff: 'Llamar al staff',
    staffNotified: 'Staff avisado',
    handoff: 'Un miembro del staff ha sido avisado y te responderá aquí lo antes posible.',
    alreadyCalled: 'El staff ya ha sido avisado, te responderá aquí.',
    welcome: 'Describe tu solicitud con el mayor detalle posible (capturas, usuario de Roblox, nombre del juego...). Te responderemos aquí.',
  },
  pt: {
    callStaff: 'Chamar a staff',
    staffNotified: 'Staff avisada',
    handoff: 'Um membro da staff foi avisado e vai te responder aqui o mais rápido possível.',
    alreadyCalled: 'A staff já foi avisada, vão te responder aqui.',
    welcome: 'Descreva seu pedido com o máximo de detalhes possível (prints, nome no Roblox, nome do jogo...). Vamos te responder aqui.',
  },
  de: {
    callStaff: 'Staff rufen',
    staffNotified: 'Staff benachrichtigt',
    handoff: 'Ein Teammitglied wurde benachrichtigt und antwortet dir hier so bald wie möglich.',
    alreadyCalled: 'Das Team wurde bereits benachrichtigt und antwortet dir hier.',
    welcome: 'Beschreibe dein Anliegen so genau wie möglich (Screenshots, Roblox-Name, Spielname...). Wir antworten dir hier.',
  },
  it: {
    callStaff: 'Chiama lo staff',
    staffNotified: 'Staff avvisato',
    handoff: 'Un membro dello staff è stato avvisato e ti risponderà qui il prima possibile.',
    alreadyCalled: 'Lo staff è già stato avvisato, ti risponderà qui.',
    welcome: 'Descrivi la tua richiesta con più dettagli possibile (screenshot, nome Roblox, nome del gioco...). Ti risponderemo qui.',
  },
  tr: {
    callStaff: 'Yetkili çağır',
    staffNotified: 'Yetkililere haber verildi',
    handoff: 'Bir yetkiliye haber verildi, sana en kısa sürede burada cevap verecek.',
    alreadyCalled: 'Yetkililere zaten haber verildi, sana burada cevap verecekler.',
    welcome: 'Talebini olabildiğince detaylı anlat (ekran görüntüsü, Roblox adı, oyun adı...). Sana burada cevap vereceğiz.',
  },
  pl: {
    callStaff: 'Wezwij administrację',
    staffNotified: 'Administracja powiadomiona',
    handoff: 'Administracja została powiadomiona i odpowie ci tutaj jak najszybciej.',
    alreadyCalled: 'Administracja już została powiadomiona i odpowie ci tutaj.',
    welcome: 'Opisz swoją prośbę jak najdokładniej (zrzuty ekranu, nick w Roblox, nazwa gry...). Odpowiemy ci tutaj.',
  },
  nl: {
    callStaff: 'Staff roepen',
    staffNotified: 'Staff ingelicht',
    handoff: 'Een staflid is ingelicht en antwoordt je hier zo snel mogelijk.',
    alreadyCalled: 'De staff is al ingelicht en antwoordt je hier.',
    welcome: 'Beschrijf je vraag zo gedetailleerd mogelijk (screenshots, Roblox-naam, naam van de game...). We antwoorden je hier.',
  },
};

module.exports = function t(locale, key) {
  const lang = String(locale || 'en').split('-')[0];
  return (TEXTS[lang] ?? TEXTS.en)[key] ?? TEXTS.en[key];
};
