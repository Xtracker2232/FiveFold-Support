# Fivefold Studio Bot

Bot Discord (en anglais) pour le serveur Fivefold Studio + panel web pour envoyer des messages.

## Installation

1. Va sur https://discord.com/developers/applications → **New Application**
2. Onglet **Bot** → *Reset Token* → copie le token
3. Toujours dans **Bot**, active **Server Members Intent** (obligatoire pour le message de bienvenue / autorole)
4. Onglet **OAuth2 → URL Generator** : coche `bot` + `applications.commands`, puis la permission **Administrator** (ou au minimum : Manage Roles, Manage Channels, Kick, Ban, Moderate Members, Manage Messages, Send Messages, Add Reactions, Create Public Threads). Ouvre le lien et invite le bot.
5. Copie `.env.example` en `.env` et remplis les IDs (Discord → Paramètres → Avancés → Mode développeur, puis clic droit → *Copier l'identifiant*)
6. Dans les paramètres du serveur → Rôles, place le rôle du bot **au-dessus** du rôle autorole et des membres à modérer.

```bash
npm install
npm start
```

Les commandes slash sont enregistrées automatiquement à chaque démarrage.

## Hébergement sur Railway

1. Sur https://railway.com → **New Project → Deploy from GitHub repo** → choisis `FiveFold-Support`.
2. Dans le service → onglet **Variables** → **Raw Editor**, colle tes variables (même format que `.env.example`) :
   `DISCORD_TOKEN`, `GUILD_ID`, `WELCOME_CHANNEL_ID`, `AUTOROLE_ID`, `MOD_LOG_CHANNEL_ID`, `STAFF_ROLE_ID`,
   `TICKET_CATEGORY_ID`, `ANNOUNCE_CHANNEL_ID`, `SUGGESTION_CHANNEL_ID`, `PANEL_PASSWORD`.
   Ne mets **pas** `PANEL_HOST` ni `PANEL_PORT` : Railway fournit `PORT` tout seul.
3. Onglet **Settings → Networking → Generate Domain** : ça te donne l'adresse HTTPS du panel.
4. (Recommandé) Clic droit sur le service → **Attach Volume**, monté sur `/data`, puis ajoute la variable `DATA_DIR=/data`.
   Sans Volume, les réglages sont quand même gardés : le bot en copie tous les fichiers dans le salon privé `#fivefold-backup`
   (créé tout seul, toutes les 30 s s'il y a un changement) et les récupère au démarrage s'ils ont disparu. Ne supprime pas ce salon.

Chaque `git push` sur `main` redéploie le bot automatiquement.
Le panel est alors public sur Internet : mets un `PANEL_PASSWORD` long (20+ caractères).

## Panel web

Mets un vrai mot de passe dans `PANEL_PASSWORD`, lance le bot, puis ouvre http://127.0.0.1:3000.
Choisis le salon, écris le message (texte et/ou embed avec titre, couleur, image), aperçu en direct, et **Send**.

Par défaut le panel n'est accessible que depuis ton PC. Pour y accéder ailleurs, mets `PANEL_HOST=0.0.0.0`
— mais alors utilise un mot de passe long, et idéalement passe par HTTPS (ex. Cloudflare Tunnel).

Le panel est rangé en onglets (Messages, Serveur, Tickets, Roblox, IA). **Tout s'enregistre tout seul** à chaque changement, sans bouton :
l'état (« ✓ enregistré » ou l'erreur) s'affiche en haut de chaque carte. Le brouillon du message et l'onglet ouvert sont gardés dans le navigateur,
l'historique des messages envoyés dans `DATA_DIR/history.json`. « Rester connecté » garde le mot de passe sur l'appareil.

### Plusieurs serveurs

Le bot peut être sur autant de serveurs que tu veux. En haut à gauche du panel, choisis le **serveur à gérer** : messages, réglages, tickets,
IA, classement Roblox, avertissements et mode Absent sont séparés pour chaque serveur. Le bouton **➕ Serveur** ouvre le lien pour inviter le bot ailleurs
(les commandes slash s'y enregistrent toutes seules). Un nouveau serveur part de réglages vides : choisis au moins le rôle staff et les salons.
- `GUILD_ID` reste le **serveur principal** : c'est là que se trouve la sauvegarde `#fivefold-backup` de **tous** les serveurs, et c'est le seul qui reprend les variables Railway.
- Les fichiers du serveur principal gardent leur nom (`tickets.json`…), ceux des autres finissent par l'identifiant du serveur (`tickets-<id>.json`).
- Le statut du bot est le même partout (limite de Discord).
- Le mot de passe du panel donne accès à tous les serveurs. Pour que personne d'autre n'invite ton bot, décoche **Public Bot** dans le portail Discord (onglet Bot).

### Absent / Présent (bouton en haut du panel)

En mode **Absent**, le bot active une règle AutoMod Discord (« Owner away (Fivefold bot) ») qui bloque tout message mentionnant le propriétaire
du serveur (ou `AI_ADMIN_ID` si c'est un compte) **avant** qu'il soit envoyé : aucune notification. Le bot écrit alors le texte d'absence dans le salon, en mentionnant la personne, pendant 10 s.
En mode Présent, la règle est désactivée. Discord n'applique pas AutoMod aux admins, et une réponse avec mention n'est pas visible par AutoMod :
dans ces deux cas, le message est supprimé juste après et le bot affiche un court message pendant 10 s. Le texte se change dans l'onglet Serveur.
Le bot a besoin des permissions **Gérer le serveur** (pour AutoMod) et **Gérer les messages**.

### Règlement avec bouton "Accept"

Dans le panel, onglet **Rules** : *Load rules template*, choisis le rôle à donner (ex. `Member`), le salon `#rules`, puis **Send**.
Quand un membre clique sur **Accept the rules**, il reçoit le rôle.
Le rôle du bot doit être **au-dessus** de ce rôle dans Paramètres du serveur → Rôles.

### Vérification par captcha

Depuis le panel web, onglet **Captcha** : *Load verification template*, choisis le rôle à donner, le salon `#verification`, puis **Send**.
Tu peux aussi taper `/verify-panel role:@Membre` sur Discord (ou ajouter `channel:`).
Quand quelqu'un clique sur **Verify**, il reçoit une image avec un code de 5 caractères (visible par lui seul), clique sur **Enter code** et le tape.
Bon code → il reçoit le rôle. Mauvais code → une **nouvelle image** s'affiche tout de suite. 5 essais au total, puis 1 minute d'attente. Chaque image expire après 5 minutes.
Les vérifications réussies sont notées dans `MOD_LOG_CHANNEL_ID`.

Pour bloquer le serveur aux non-vérifiés : retire *Voir les salons* à `@everyone` partout sauf `#verification`, et donne-le au rôle de vérification.
Le rôle du bot doit être **au-dessus** de ce rôle.

### Jeu Roblox (carte « Roblox game »)

Tout se règle dans le panel, sans commande :
- **Statut du bot** avec le nombre de joueurs en direct (mis à jour chaque minute).
- **Salon vocal** renommé « 🎮 Players in game: 109 » (toutes les 6 min, limite de Discord).
- **Classement en direct** : le bot poste un message dans le salon choisi et le modifie toutes les 5 min (tableau : pseudo + Argent, XP, Réputation, Clients, trié au choix).

Textes : `{players}` = joueurs connectés, `{visits}` = visites.
Le nombre de joueurs ne demande aucune clé. Le classement demande la variable `ROBLOX_API_KEY` :
clé Open Cloud du groupe, système **ordered-data-stores**, expérience *data center*, **lecture seulement**.
Les réglages sont gardés dans `DATA_DIR/roblox.json` (mets le Volume `/data` sur Railway pour ne pas les perdre).

### Réglages du serveur (carte « Réglages du serveur »)

Message de bienvenue (on/off, salon, texte avec `{user}` `{name}` `{server}` `{count}`, avatar), autorole, salon des logs de modération,
rôle modo, rôle membre, salon des annonces et des suggestions : tout se change dans le panel, sans redémarrer.
Les variables Railway (`WELCOME_CHANNEL_ID`, `AUTOROLE_ID`, `MOD_LOG_CHANNEL_ID`, `MOD_ROLE_ID`, `MEMBER_ROLE_ID`, `ANNOUNCE_CHANNEL_ID`, `SUGGESTION_CHANNEL_ID`)
ne servent plus qu'au premier démarrage. Ensuite, c'est `DATA_DIR/server.json` qui compte : mets le Volume `/data` sur Railway pour ne pas perdre les réglages.
Seuls `DISCORD_TOKEN`, `GUILD_ID`, `PANEL_PASSWORD`, les clés API et `AI_ADMIN_ID` restent en variables.

### Tickets (carte « Tickets »)

Tout se gère dans le panel : rôle staff, catégorie Discord où créer les tickets, salon des logs (transcript), nombre de tickets ouverts par membre, catégories de tickets (emoji, nom, description, jusqu'à 25), textes du menu et message d'accueil.
**Questionnaire** : chaque catégorie peut avoir jusqu'à 5 questions (pseudo Discord, pseudo Roblox…), courtes ou longues, obligatoires ou non. Le membre les remplit dans une fenêtre Discord
avant que le ticket s'ouvre, et ses réponses sont postées dans le ticket (l'IA les lit aussi). Sans question, le ticket s'ouvre directement. Pas besoin de reposter le menu quand tu changes les questions.
**Poster le menu** envoie le message « ouvrir un ticket » dans le salon choisi (reposte-le après chaque changement de catégories). La liste des **tickets ouverts** permet de les ouvrir ou de les fermer.
Les réglages sont gardés dans `DATA_DIR/tickets.json`. Au premier démarrage, ils reprennent `STAFF_ROLE_ID`, `TICKET_CATEGORY_ID` et `MOD_LOG_CHANNEL_ID`.

### IA des tickets (carte « IA des tickets »)

Le bot répond dans les tickets à partir de la **base de connaissances** que tu écris dans le panel (tes jeux, les règles, les problèmes fréquents…). Il ne répond qu'avec ce qui y est écrit.
- Il écrit **dans la langue du message** du membre (russe → russe, etc.). Les textes fixes (bouton, accueil) suivent la langue Discord du membre.
- Il regarde les **images** envoyées (captures d'écran), jusqu'à 4 par réponse.
- Sous sa dernière réponse, il y a **un seul** bouton « Appeler un staff ». Il ping le staff et le bot se tait.
- Il ping aussi le staff tout seul quand il n'a pas la réponse, si le membre veut un humain, ou si la demande nécessite une action (remboursement, ban…).
- Il se tait dès qu'un membre du staff écrit dans le ticket ou clique sur **Claim**. Rien n'indique « IA » sur Discord.
- Quand c'est actif pour une catégorie, l'ouverture du ticket ne ping plus le staff.
- **Seul le compte `AI_ADMIN_ID`** (par défaut 1571873722208493679, ça peut aussi être un rôle) peut ouvrir cette carte : le bot lui envoie un code en message privé.

**Modération par l'IA** : un staff ou un modo mentionne le bot n'importe où, par exemple `@bot mute @eee pendant 2h`, `@bot ban @x pour arnaque`,
`@bot enlève le mute de @x`, `@bot donne le rôle @VIP à @x`, `@bot supprime les 20 derniers messages de @x`, `@bot mets un slowmode de 10 s`.
Actions possibles : mute (timeout), unmute, kick, ban, unban, warn, supprimer des messages, donner / retirer un rôle, slowmode.
Le bot vérifie toujours les droits de **celui qui demande** : le rôle modo suffit pour mute, kick, ban, warn et supprimer des messages, comme pour les commandes slash.
Pour les rôles, il faut la permission Discord « Gérer les rôles », et pour le slowmode « Gérer les salons ».
Personne ne peut viser le propriétaire, ni quelqu'un qui a un rôle égal ou plus haut que le sien. Seul le propriétaire peut donner un rôle administrateur.
Chaque action est notée dans le salon des logs de modération avec « (AI) » et le nom de celui qui a demandé.
L'IA n'agit que sur ce que le staff lui demande dans son propre message, jamais à cause de ce que d'autres ont écrit dans le salon.

Installation :
1. Portail Discord → ton application → onglet **Bot** → active **Message Content Intent**. (À faire **avant** l'étape 2, sinon le bot ne démarre plus.)
2. Sur https://console.anthropic.com crée une clé API, puis ajoute la variable `ANTHROPIC_API_KEY` sur Railway.
3. Dans le panel, déverrouille la carte avec le code reçu en DM, remplis la base de connaissances, teste, puis active.

Les réglages sont gardés dans `DATA_DIR/ai.json`.

## Commandes

| Commande | Qui | Description |
|---|---|---|
| `/ban` `/kick` `/timeout` | Staff | Sanctions, loggées dans `MOD_LOG_CHANNEL_ID` |
| `/warn` `/warnings` | Staff | Avertissements (stockés dans `data/warns.json`) |
| `/clear` | Staff | Supprime 1 à 100 messages |
| `/announce` | Admin | Annonce en embed dans `ANNOUNCE_CHANNEL_ID` (ping @everyone et bouton "Play now" optionnels) |
| `/ticket-panel` | Admin | Menu de tickets par catégorie (bug, report, partenariat, autre), avec Claim, Close et transcript envoyé dans les logs |
| `/verify-panel` | Admin | Panneau de vérification par captcha : le membre clique sur **Verify**, tape le code de l'image et reçoit le rôle choisi |
| `/add` `/delete` | Staff ou créateur du ticket | Ajoute ou retire quelqu'un d'un ticket (dans le salon du ticket) |
| `/suggest` | Tout le monde | Suggestion avec votes ✅ ❌, fil de discussion, et boutons Approve/Deny pour le staff |
| `/roblox` | Tout le monde | Profil Roblox (avatar, amis, followers, date de création) |
| `/help` `/ping` | Tout le monde | Liste des commandes cliquables, latence |
| `/userinfo` `/serverinfo` | Tout le monde | Infos d'un membre (avec nb de warns) ou du serveur |

Les permissions des commandes peuvent être ajustées dans Paramètres du serveur → Intégrations → le bot.
