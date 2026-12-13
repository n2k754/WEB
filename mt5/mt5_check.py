# -*- coding: ascii -*-
"""
mt5_check.py - audit d'un compte MetaTrader 5 avant de developper une strategie.

Lecture seule : aucun ordre, aucun export, aucun chargement complet d'historique.

Connexion :
  1. chemin de terminal64.exe detecte automatiquement (ou force par MT5_PATH) ;
  2. reprend la session du terminal s'il est deja connecte a un compte ;
  3. sinon se connecte avec les variables d'environnement MT5_LOGIN, MT5_PASSWORD, MT5_SERVER
     (le mot de passe n'est jamais ecrit dans ce fichier).

Lancement :  python mt5_check.py
"""
import glob
import os
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime, timezone

try:
    import MetaTrader5 as mt5
except ImportError:
    print("ERREUR : module MetaTrader5 absent. Lance d'abord setup_mt5_env.bat.")
    sys.exit(2)

# Codes qui ne sont pas des devises (metaux, crypto, indices) : exclus de la liste forex
NOT_FX = {"XAU", "XAG", "XPT", "XPD", "XBR", "XTI", "BTC", "ETH", "LTC", "XRP", "BCH", "DOG", "ADA", "SOL"}


def line(title=""):
    print("")
    print("=" * 72)
    if title:
        print(title)
        print("-" * 72)


def fail(msg, code=1):
    print("ERREUR : " + msg)
    try:
        mt5.shutdown()
    except Exception:
        pass
    sys.exit(code)


# ------------------------------------------------------------------ 1. terminal + connexion
def _read_origin(path):
    try:
        raw = open(path, "rb").read()
    except OSError:
        return ""
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        txt = raw.decode("utf-16", "ignore")
    elif len(raw) > 1 and raw[1:2] == b"\x00":
        txt = raw.decode("utf-16-le", "ignore")
    else:
        txt = raw.decode("utf-8", "ignore")
    return txt.replace("\x00", "").strip()


def _running_terminals():
    """Chemins des terminal64.exe en cours d'execution (via PowerShell, sans module externe)."""
    if os.name != "nt":
        return []
    try:
        out = subprocess.run(
            ["powershell.exe", "-NoProfile", "-Command",
             "Get-Process terminal64 -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }"],
            capture_output=True, text=True, timeout=20)
        return [l.strip() for l in out.stdout.splitlines() if l.strip().lower().endswith("terminal64.exe")]
    except Exception:
        return []


def find_terminals():
    """Liste des terminal64.exe : MT5_PATH, terminal en cours, dossiers de donnees, registre, disque."""
    cands = []
    env = os.environ.get("MT5_PATH", "").strip().strip('"')
    if env:
        if os.path.isfile(env):
            cands.append(env)
        else:
            print("ATTENTION : MT5_PATH=%s n'existe pas, detection automatique." % env)
    cands += _running_terminals()
    appdata = os.environ.get("APPDATA", "")
    for origin in glob.glob(os.path.join(appdata, "MetaQuotes", "Terminal", "*", "origin.txt")):
        exe = os.path.join(_read_origin(origin), "terminal64.exe")
        if os.path.isfile(exe):
            cands.append(exe)
    try:
        import winreg
        keys = ((winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
                (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
                (winreg.HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"))
        for hive, key in keys:
            try:
                root = winreg.OpenKey(hive, key)
            except OSError:
                continue
            for i in range(winreg.QueryInfoKey(root)[0]):
                try:
                    sub = winreg.OpenKey(root, winreg.EnumKey(root, i))
                except OSError:
                    continue
                vals = {}
                for name in ("DisplayName", "Publisher", "InstallLocation", "DisplayIcon"):
                    try:
                        vals[name] = str(winreg.QueryValueEx(sub, name)[0])
                    except OSError:
                        pass
                if "MetaTrader 5" not in vals.get("DisplayName", "") and "MetaQuotes" not in vals.get("Publisher", ""):
                    continue
                for v in (vals.get("InstallLocation"), vals.get("DisplayIcon")):
                    if not v:
                        continue
                    v = v.strip().strip('"').split(",")[0]
                    d = os.path.dirname(v) if v.lower().endswith(".exe") else v
                    exe = os.path.join(d, "terminal64.exe")
                    if os.path.isfile(exe):
                        cands.append(exe)
    except ImportError:
        pass
    for root in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)"),
                 os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs")):
        if root:
            cands += glob.glob(os.path.join(root, "*", "terminal64.exe"))
    seen, out = set(), []
    for c in cands:
        k = os.path.normcase(os.path.abspath(c))
        if k not in seen:
            seen.add(k)
            out.append(c)
    return out


def connect():
    terms = find_terminals()
    if not terms:
        fail("aucun terminal64.exe trouve. Installe le terminal MT5 de ton broker et lance-le une fois.")
    path = terms[0]
    print("Terminal       : %s" % path)
    if len(terms) > 1:
        print("Autres         : %s" % " ; ".join(terms[1:]))
    if not mt5.initialize(path, timeout=60000):
        fail("initialize() : %s" % (mt5.last_error(),))
    ti = mt5.terminal_info()
    ai = mt5.account_info()
    if ai is not None and ti is not None and ti.connected:
        print("Connexion      : session en cours reprise (compte %s)" % ai.login)
        env_login = os.environ.get("MT5_LOGIN", "").strip()
        if env_login and env_login != str(ai.login):
            print("ATTENTION      : MT5_LOGIN=%s ignore, le terminal est deja connecte au compte %s." % (env_login, ai.login))
        return ti, ai
    login = os.environ.get("MT5_LOGIN", "").strip()
    password = os.environ.get("MT5_PASSWORD", "")
    server = os.environ.get("MT5_SERVER", "").strip()
    if not (login and password and server):
        fail("le terminal n'est connecte a aucun compte. Connecte-toi dans le terminal, ou definis\n"
             "         MT5_LOGIN, MT5_PASSWORD et MT5_SERVER, par exemple dans PowerShell :\n"
             "           $env:MT5_LOGIN='12345678'; $env:MT5_SERVER='Broker-Demo'\n"
             "           $env:MT5_PASSWORD = Read-Host 'Mot de passe MT5'")
    if not login.isdigit():
        fail("MT5_LOGIN doit etre un numero de compte.")
    if not mt5.login(int(login), password=password, server=server, timeout=60000):
        fail("login %s sur %s refuse : %s" % (login, server, mt5.last_error()))
    for _ in range(30):
        ti = mt5.terminal_info()
        ai = mt5.account_info()
        if ti is not None and ti.connected and ai is not None:
            break
        time.sleep(0.5)
    if ai is None:
        fail("connecte, mais aucune information de compte : %s" % (mt5.last_error(),))
    print("Connexion      : login %s (variables d'environnement)" % login)
    return ti, ai


# ------------------------------------------------------------------ 3. paires forex
def forex_pairs():
    calc_fx = {getattr(mt5, "SYMBOL_CALC_MODE_FOREX", 0), getattr(mt5, "SYMBOL_CALC_MODE_FOREX_NO_LEVERAGE", 5)}
    out = []
    for s in mt5.symbols_get() or ():
        base, quote = (s.currency_base or "").upper(), (s.currency_profit or "").upper()
        core = base + quote
        if s.trade_calc_mode not in calc_fx or len(base) != 3 or len(quote) != 3:
            continue
        if base in NOT_FX or quote in NOT_FX or base == quote:
            continue
        i = s.name.upper().find(core)
        if i < 0:
            continue
        out.append({"s": s, "core": core, "prefix": s.name[:i], "suffix": s.name[i + 6:]})
    return sorted(out, key=lambda x: (x["core"], x["s"].name))


def fmt_affixes(counter):
    if not counter:
        return "-"
    parts = []
    for k, n in counter.most_common():
        parts.append("%s (%d)" % ("'%s'" % k if k else "aucun", n))
    return ", ".join(parts)


# ------------------------------------------------------------------ 4. historique EURUSD
def bar_at(sym, pos):
    """Une seule barre M30 a la position pos (0 = barre en cours). None si au-dela de l'historique."""
    for attempt in range(2):
        r = mt5.copy_rates_from_pos(sym, mt5.TIMEFRAME_M30, pos, 1)
        if r is not None and len(r) > 0:
            return r[0]
        if attempt == 0:
            time.sleep(0.3)   # l'historique se charge a la demande : un second essai
    return None


def oldest_m30(sym):
    """Recherche dichotomique de la barre la plus ancienne : ~2 x log2(N) requetes d'une seule barre."""
    newest = None
    for _ in range(20):
        newest = bar_at(sym, 0)
        if newest is not None:
            break
        time.sleep(0.5)
    if newest is None:
        return None, None, 0
    lo, hi = 0, 1
    while bar_at(sym, hi) is not None:
        lo, hi = hi, hi * 2
        if hi > 1 << 26:
            break
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if bar_at(sym, mid) is not None:
            lo = mid
        else:
            hi = mid
    return bar_at(sym, lo), newest, lo + 1


def server_offset(sym):
    """Decalage serveur - UTC, d'apres le dernier tick (horloge du PC a l'heure requise)."""
    tick = mt5.symbol_info_tick(sym)
    if tick is None or not tick.time:
        return None
    t = tick.time_msc / 1000.0 if getattr(tick, "time_msc", 0) else float(tick.time)
    diff = t - time.time()
    half_hours = round(diff / 1800.0)
    if abs(diff - half_hours * 1800.0) > 180:   # tick trop ancien (marche ferme) : pas de mesure fiable
        return None
    return half_hours / 2.0


def utc_label(h):
    sign = "+" if h >= 0 else "-"
    h = abs(h)
    return "UTC%s%d%s" % (sign, int(h), ":30" if h % 1 else "")


def main():
    line("1. CONNEXION")
    ti, ai = connect()
    algo = bool(ti.trade_allowed)
    print("AlgoTrading    : %s" % ("ACTIF" if algo else "INACTIF -> clique sur le bouton 'Algo Trading' du terminal"))
    if not getattr(ai, "trade_allowed", True):
        print("ATTENTION      : le trading est desactive sur ce compte (compte investisseur / lecture seule ?)")
    if not getattr(ai, "trade_expert", True):
        print("ATTENTION      : le serveur interdit le trading automatique sur ce compte")

    line("2. COMPTE")
    mode = {0: "DEMO", 1: "CONCOURS", 2: "REEL"}.get(ai.trade_mode, str(ai.trade_mode))
    print("Login          : %s" % ai.login)
    print("Serveur        : %s" % ai.server)
    print("Devise         : %s" % ai.currency)
    print("Solde          : %.2f %s" % (ai.balance, ai.currency))
    print("Equity         : %.2f %s" % (ai.equity, ai.currency))
    print("Levier         : 1:%s" % ai.leverage)
    print("Type           : %s" % mode)

    line("3. PAIRES FOREX DU BROKER")
    fx = forex_pairs()
    if not fx:
        print("Aucune paire forex trouvee.")
    else:
        pre = Counter(x["prefix"] for x in fx)
        suf = Counter(x["suffix"] for x in fx)
        print("%d paires | prefixes : %s | suffixes : %s" % (len(fx), fmt_affixes(pre), fmt_affixes(suf)))
        print("")
        print("%-16s %7s %12s %9s" % ("Symbole", "Digits", "Spread(pts)", "Lot min"))
        hidden = 0
        for x in fx:
            s = x["s"]
            mark = "" if s.visible else "*"
            hidden += 0 if s.visible else 1
            print("%-16s %7d %12s %9s" % (s.name, s.digits, "%d%s" % (s.spread, mark), s.volume_min))
        if hidden:
            print("* hors Market Watch : spread non actualise (dernier connu)")

    line("4. HISTORIQUE EURUSD (M30)")
    eur = [x for x in fx if x["core"] == "EURUSD"]
    if not eur:
        fail("EURUSD introuvable chez ce broker.")
    full = getattr(mt5, "SYMBOL_TRADE_MODE_FULL", 4)
    eur.sort(key=lambda x: (x["s"].name.upper() != "EURUSD", x["s"].trade_mode != full, not x["s"].visible, len(x["s"].name)))
    sym = eur[0]["s"].name
    if len(eur) > 1:
        print("Variantes      : %s (retenu : %s)" % (", ".join(x["s"].name for x in eur), sym))
    if not mt5.symbol_select(sym, True):
        fail("impossible de selectionner %s : %s" % (sym, mt5.last_error()))
    print("Symbole        : %s" % sym)
    oldest, newest, count = oldest_m30(sym)
    if oldest is None:
        print("Barre la plus ancienne : indisponible (historique pas encore charge, relance dans 1 minute)")
    else:
        t0 = datetime.fromtimestamp(int(oldest["time"]), timezone.utc)
        t1 = datetime.fromtimestamp(int(newest["time"]), timezone.utc)
        years = (t1 - t0).total_seconds() / (365.25 * 86400)
        print("Plus ancienne  : %s (heure serveur)" % t0.strftime("%Y-%m-%d %H:%M"))
        print("Profondeur     : %.1f ans (%d barres M30)" % (years, count))
        maxbars = getattr(ti, "maxbars", 0) or 0
        if maxbars and count >= maxbars - 2:
            print("ATTENTION      : limite par 'Nb max de barres dans le graphique' (%d). Outils > Options >" % maxbars)
            print("                 Graphiques : mets 'Unlimited' pour voir tout l'historique du broker.")
    off = server_offset(sym)
    if off is None:
        print("Decalage serveur : indeterminable maintenant (pas de tick recent : marche ferme ?). Relance en semaine.")
    else:
        print("Decalage serveur : %s (heure serveur = UTC %+g h)" % (utc_label(off), off))

    mt5.shutdown()
    line()
    print("Audit termine.")


if __name__ == "__main__":
    main()
