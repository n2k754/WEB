# Outils MetaTrader 5 (Python, Windows)

| Fichier | Role |
|---|---|
| `setup_mt5_env.bat` / `.ps1` | Prepare Python 3.10 64-bit + MetaTrader5, numpy, pandas, scipy, pytz. Relancable. Options `-CheckOnly`, `-TestMT5`. |
| `mt5_check.py` | Audit du compte avant de developper : connexion, compte, paires forex (prefixes/suffixes), historique EURUSD M30, decalage serveur. Lecture seule. |
| `xau_fvg_ea.py` | EA XAUUSD M15 : biais BOS H1, entree limit sur retest de FVG M15, 1 % de risque, TP1 + BE, trailing, kill switch, 24/5. `DEMO_ONLY` et `DRY_RUN` actifs par defaut. |
| `check-ea.ps1` | Etat de l'EA en une commande (processus, terminal, fraicheur du log, erreurs). |

Ordre conseille :
1. Installer le terminal MT5 de ton broker, le lancer une fois, se connecter (compte demo).
2. Double-clic sur `setup_mt5_env.bat` (puis `setup_mt5_env.bat -TestMT5`).
3. `py -3.10 mt5_check.py` (ou le chemin complet de python.exe affiche par le script d'installation).
4. `py -3.10 xau_fvg_ea.py` : l'EA s'ouvre dans sa propre fenetre, en simulation (`DRY_RUN = True`).
5. `powershell -ExecutionPolicy Bypass -File .\check-ea.ps1` pour le suivi.

Mot de passe MT5 : jamais dans un fichier. Si le terminal n'est pas deja connecte :
`$env:MT5_PASSWORD = Read-Host 'Mot de passe MT5'` dans la meme fenetre PowerShell.

Ces scripts ne garantissent aucun resultat : teste longtemps en demo avant tout compte reel.
