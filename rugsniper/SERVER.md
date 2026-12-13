# RugSniper serveur — le bot tourne 24 h/24, téléphone éteint

Un téléphone éteint (ou une app fermée) ne peut rien exécuter : pour que le bot tourne en continu, il faut le
faire tourner sur un serveur. Cette version serveur utilise **exactement le même cerveau** que l'app
(`src/`), mais **en simulation uniquement** : aucune clé privée n'est jamais chargée sur le serveur et le mode
réel est impossible à activer à distance. Ton téléphone sert de tableau de bord (une page web protégée par un jeton).

## Déployer (≈ 10 min, depuis le téléphone ou un ordinateur)

### Option A — Railway (la plus simple, depuis GitHub)
1. Crée un compte sur railway.com, puis *New Project → Deploy from GitHub repo* → `n2k754/web`, branche `claude/adoring-wright-3zpgtz`.
2. *Settings → Root Directory* : `rugsniper` (Railway détecte le `Dockerfile`).
3. *Variables* : `TOKEN` = un mot de passe long de ton choix (c'est ton jeton d'accès) et `DATA_DIR` = `/data`.
4. *Volumes → Add Volume*, point de montage `/data` (sans lui, l'historique est perdu à chaque redéploiement).
5. *Settings → Networking → Generate Domain* : ouvre l'adresse `https://….up.railway.app`, entre ton jeton, appuie sur **Lancer**.

### Option B — Fly.io
Dans le dossier `rugsniper/` : `fly launch --no-deploy --copy-config`, `fly volumes create data --size 1 --region cdg`,
`fly secrets set TOKEN=ton-mot-de-passe`, `fly deploy`. L'adresse est `https://rugsniper-server.fly.dev`.

### Option C — Un VPS ou un Raspberry Pi
`docker build -t rugsniper . && docker run -d --restart=always -p 8080:8080 -v rugsniper-data:/data -e TOKEN=ton-mot-de-passe rugsniper`
(mets un reverse proxy HTTPS devant, par exemple Caddy ou Cloudflare Tunnel).

Ces hébergements sont **payants** (quelques dollars par mois ; vérifie les tarifs actuels sur leur site). Évite les
offres gratuites qui mettent le service en veille : un bot en veille ne trade pas.

## Fonctionnement
- Le bot reprend tout seul après un redémarrage du serveur s'il était lancé (état et réglages sont sur le volume `/data`).
- Le tableau de bord affiche capital, PnL du jour, positions, garde-fous, entonnoir de décision, derniers trades, journal, réglages rapides, bouton *Vendre tout*.
- Sans variable `TOKEN`, un jeton est généré au premier démarrage et affiché dans les logs du serveur.
- API (en-tête `Authorization: Bearer <TOKEN>`) : `GET /api/state`, `POST /api/start`, `/api/stop`, `/api/panic`, `/api/settings`. `GET /health` ne demande pas de jeton.

## Limites à connaître
- Simulation seulement : les résultats montrent ce que le bot aurait fait ; en réel, frais, slippage et rugs rendent les résultats pires.
- Les sources de données (DexScreener, GeckoTerminal) limitent le nombre de requêtes ; le bot ralentit tout seul si besoin.
- Garde ton jeton secret : quiconque le possède peut piloter le bot (jamais retirer de fonds, il n'y en a pas).
