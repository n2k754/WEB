# -*- coding: ascii -*-
"""
xau_fvg_ea.py - EA Python pour MetaTrader 5 : XAUUSD M15, retest de FVG dans le sens du BOS H1.

STRATEGIE
  Biais   : direction du dernier BOS en H1 (structure par fractales de 2 bougies de chaque cote ;
            BOS haussier = cloture au-dessus du dernier sommet fractal, baissier = sous le dernier creux).
  Entree  : ordre LIMIT sur le retest d'un FVG M15 dans le sens du biais.
            FVG haussier : low[i] > high[i-2] ; FVG baissier : high[i] < low[i-2]. Couleur ignoree.
  Filtres : taille du FVG >= 3 % de l'ADR14 D1, spread <= 0,40 $, une seule position a la fois,
            jamais deux fois le meme FVG. Session 09h-22h heure de Paris (DST gere), pas le week-end.
RISQUE
  1 % de l'equity par trade, SL fixe 5,00 $. TP1 a +5,00 $ : 50 % ferme, SL au BE + 0,10 $.
  Runner : trailing sur le dernier swing M15, cloture forcee a 22h (Paris).
  Kill switch : -3 % sur la journee (Paris) -> positions fermees, arret jusqu'au lendemain. 5 trades/jour max.
  Magic number dedie : les positions manuelles ne sont jamais touchees.
EXPLOITATION 24/5
  Boucle incassable (pause 30 s apres une exception, arret propre apres 20 erreurs consecutives),
  reconnexion automatique au terminal, ligne "VIVANT" toutes les 15 min, verrou anti double-lancement,
  logs console + xau_fvg_ea.log (ASCII).

Lancement : python xau_fvg_ea.py          (AUTO_DETACH : se relance dans sa propre fenetre PowerShell)
            python xau_fvg_ea.py --no-detach   (dans la console actuelle)
"""
import argparse
import glob
import json
import logging
import math
import os
import socket
import subprocess
import sys
import time
import traceback
from datetime import datetime, timedelta, timezone
from logging.handlers import RotatingFileHandler
from types import SimpleNamespace

import pytz

try:
    import MetaTrader5 as mt5
except ImportError:
    mt5 = None

# =============================================================================
# CONFIGURATION
# =============================================================================
TERMINAL_PATH = r"C:\Program Files\MetaTrader 5\terminal64.exe"  # force ; repli sur la detection auto s'il n'existe pas
DEMO_ONLY = True          # refuse de demarrer sur un compte reel
DRY_RUN = True            # True = simulation (aucun ordre envoye) ; False = ordres reels
AUTO_DETACH = True        # se relance dans une fenetre PowerShell dediee et rend la main

SYMBOL_BASE = "XAUUSD"    # nom de base, le suffixe/prefixe du broker est resolu automatiquement
MAGIC = 26061501          # identifiant des ordres de cet EA (les autres positions sont ignorees)
COMMENT = "XAUFVG"

RISK_PCT = 1.0            # % de l'equity risque par trade
SL_USD = 5.00             # stop fixe (5,00 $ = 50 pips or)
TP1_USD = 5.00            # premier objectif
TP1_CLOSE_PCT = 50.0      # part fermee au TP1
BE_OFFSET_USD = 0.10      # SL deplace au prix d'entree + 0,10 $ apres le TP1
TRAIL_BUFFER_USD = 0.00   # marge sous/au-dessus du swing M15 pour le trailing

FRACTAL_N = 2             # fractales : 2 bougies de chaque cote
H1_BARS = 300
M15_BARS = 200
FVG_LOOKBACK = 96         # FVG cherches sur les 96 dernieres bougies M15 (24 h)
FVG_MIN_ADR_PCT = 3.0     # taille minimale du FVG en % de l'ADR
ADR_DAYS = 14
ENTRY_AT = "edge"         # "edge" : bord proche du FVG ; "mid" : milieu du FVG
MAX_SPREAD_USD = 0.40

SESSION_START_H = 9       # heure de Paris
SESSION_END_H = 22        # cloture forcee de tout a partir de cette heure
DAILY_LOSS_PCT = 3.0
MAX_TRADES_DAY = 5
DEVIATION_POINTS = 30

LOOP_SEC = 5              # frequence de la boucle
ERROR_PAUSE_SEC = 30      # pause apres une exception
MAX_CONSEC_ERRORS = 20    # au-dela : fermeture des positions et arret propre
RECONNECT_PAUSE_SEC = 30  # attente entre deux tentatives de reconnexion
HEARTBEAT_MIN = 15        # ligne VIVANT dans le log
LOCK_PORT = 47815         # verrou reseau anti double-lancement (127.0.0.1)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
LOG_FILE = os.path.join(BASE_DIR, "xau_fvg_ea.log")
STATE_FILE = os.path.join(BASE_DIR, "xau_fvg_ea_state.json")
PARIS = pytz.timezone("Europe/Paris")

RET_DONE = 10009
RET_PLACED = 10008
RET_INVALID_FILL = 10030

log = logging.getLogger("xau_fvg_ea")


# =============================================================================
# LOGS (ASCII pur, console + fichier)
# =============================================================================
class AsciiFormatter(logging.Formatter):
    def format(self, record):
        return super().format(record).encode("ascii", "replace").decode("ascii")


def setup_logging():
    log.setLevel(logging.INFO)
    if log.handlers:
        return
    fmt = AsciiFormatter("%(asctime)s | %(levelname)-8s | %(message)s", "%Y-%m-%d %H:%M:%S")
    fh = RotatingFileHandler(LOG_FILE, maxBytes=5 * 1024 * 1024, backupCount=5, encoding="ascii", errors="replace")
    fh.setFormatter(fmt)
    ch = logging.StreamHandler(sys.stdout)
    ch.setFormatter(fmt)
    log.addHandler(fh)
    log.addHandler(ch)


# =============================================================================
# TEMPS (Paris, DST gere par pytz)
# =============================================================================
def now_utc():
    return datetime.now(timezone.utc)


def now_paris():
    return now_utc().astimezone(PARIS)


def in_session(p=None):
    p = p or now_paris()
    return p.weekday() < 5 and SESSION_START_H <= p.hour < SESSION_END_H


def paris_day(p=None):
    return (p or now_paris()).strftime("%Y-%m-%d")


def paris_day_start_utc(p=None):
    p = p or now_paris()
    return PARIS.localize(datetime(p.year, p.month, p.day)).astimezone(timezone.utc)


# =============================================================================
# ANALYSE (fonctions pures : barres = liste de tuples (t, o, h, l, c), plus ancienne en premier)
# =============================================================================
def fractal_flags(bars, n=FRACTAL_N):
    hi = [False] * len(bars)
    lo = [False] * len(bars)
    for j in range(n, len(bars) - n):
        h, l = bars[j][2], bars[j][3]
        if all(h > bars[j - k][2] for k in range(1, n + 1)) and all(h >= bars[j + k][2] for k in range(1, n + 1)):
            hi[j] = True
        if all(l < bars[j - k][3] for k in range(1, n + 1)) and all(l <= bars[j + k][3] for k in range(1, n + 1)):
            lo[j] = True
    return hi, lo


def h1_bias(bars, n=FRACTAL_N):
    """Direction du dernier BOS : ('buy'|'sell'|None, heure du BOS, niveau casse)."""
    hi, lo = fractal_flags(bars, n)
    last_hi = last_lo = None   # [prix, deja casse]
    bias, bos_t, level = None, None, None
    for i in range(len(bars)):
        j = i - n
        if j >= 0:
            if hi[j]:
                last_hi = [bars[j][2], False]
            if lo[j]:
                last_lo = [bars[j][3], False]
        c = bars[i][4]
        if last_hi and not last_hi[1] and c > last_hi[0]:
            bias, bos_t, level = "buy", bars[i][0], last_hi[0]
            last_hi[1] = True
        if last_lo and not last_lo[1] and c < last_lo[0]:
            bias, bos_t, level = "sell", bars[i][0], last_lo[0]
            last_lo[1] = True
    return bias, bos_t, level


def adr(d1_bars, days=ADR_DAYS):
    rng = [b[2] - b[3] for b in d1_bars[-days:]]
    return sum(rng) / len(rng) if len(rng) >= days else None


def find_fvgs(bars, side, min_size, lookback=FVG_LOOKBACK):
    """FVG frais (jamais retouches depuis leur formation), du plus recent au plus ancien."""
    out = []
    start = max(2, len(bars) - lookback)
    for i in range(start, len(bars)):
        if side == "buy" and bars[i][3] > bars[i - 2][2]:
            bottom, top = bars[i - 2][2], bars[i][3]
        elif side == "sell" and bars[i][2] < bars[i - 2][3]:
            bottom, top = bars[i][2], bars[i - 2][3]
        else:
            continue
        if top - bottom < min_size:
            continue
        mid = (top + bottom) / 2.0
        entry = mid if ENTRY_AT == "mid" else (top if side == "buy" else bottom)
        later = bars[i + 1:]
        touched = any(b[3] <= entry for b in later) if side == "buy" else any(b[2] >= entry for b in later)
        if touched:
            continue
        out.append({"id": "%s%d" % ("B" if side == "buy" else "S", int(bars[i][0])), "side": side,
                    "top": top, "bottom": bottom, "entry": entry, "size": top - bottom, "t": bars[i][0]})
    out.reverse()
    return out


def last_swing(bars, side, n=FRACTAL_N):
    """Dernier creux fractal (position acheteuse) ou sommet fractal (vendeuse) confirme."""
    hi, lo = fractal_flags(bars, n)
    for j in range(len(bars) - 1, -1, -1):
        if side == "buy" and lo[j]:
            return bars[j][3]
        if side == "sell" and hi[j]:
            return bars[j][2]
    return None


# =============================================================================
# TERMINAL : detection, connexion, symbole
# =============================================================================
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


def detect_terminal():
    cands = []
    for origin in glob.glob(os.path.join(os.environ.get("APPDATA", ""), "MetaQuotes", "Terminal", "*", "origin.txt")):
        exe = os.path.join(_read_origin(origin), "terminal64.exe")
        if os.path.isfile(exe):
            cands.append(exe)
    try:
        import winreg
        for hive, key in ((winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
                          (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
                          (winreg.HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall")):
            try:
                root = winreg.OpenKey(hive, key)
            except OSError:
                continue
            for i in range(winreg.QueryInfoKey(root)[0]):
                try:
                    sub = winreg.OpenKey(root, winreg.EnumKey(root, i))
                    name = str(winreg.QueryValueEx(sub, "DisplayName")[0])
                except OSError:
                    continue
                if "MetaTrader 5" not in name:
                    continue
                for vname in ("InstallLocation", "DisplayIcon"):
                    try:
                        v = str(winreg.QueryValueEx(sub, vname)[0]).strip().strip('"').split(",")[0]
                    except OSError:
                        continue
                    d = os.path.dirname(v) if v.lower().endswith(".exe") else v
                    exe = os.path.join(d, "terminal64.exe")
                    if os.path.isfile(exe):
                        cands.append(exe)
    except ImportError:
        pass
    for root in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)")):
        if root:
            cands += glob.glob(os.path.join(root, "*", "terminal64.exe"))
    return cands[0] if cands else None


def terminal_path():
    if TERMINAL_PATH and os.path.isfile(TERMINAL_PATH):
        return TERMINAL_PATH
    found = detect_terminal()
    log.warning("TERMINAL_PATH introuvable (%s) : detection auto -> %s", TERMINAL_PATH, found or "aucun terminal")
    return found


def resolve_symbol(base):
    names = [s.name for s in (mt5.symbols_get("*%s*" % base) or ())]
    exact = [n for n in names if n.upper() == base.upper()]
    starts = [n for n in names if n.upper().startswith(base.upper())]
    contains = [n for n in names if base.upper() in n.upper()]
    pool = exact or starts or contains
    if not pool and base.upper() == "XAUUSD":
        pool = [s.name for s in (mt5.symbols_get("*GOLD*") or ())]
    if not pool:
        raise RuntimeError("symbole %s introuvable chez ce broker" % base)
    sym = sorted(pool, key=len)[0]
    if not mt5.symbol_select(sym, True):
        raise RuntimeError("symbol_select(%s) : %s" % (sym, mt5.last_error()))
    return sym


class Connection:
    """Connexion au terminal, avec reconnexion automatique et controle du compte."""

    def __init__(self):
        self.path = None
        self.login = None
        self.down = False
        self.last_down_log = 0.0

    def open(self):
        self.path = terminal_path()
        ok = mt5.initialize(self.path, timeout=60000) if self.path else mt5.initialize(timeout=60000)
        if not ok:
            raise ConnectionError("initialize() : %s" % (mt5.last_error(),))
        ai = mt5.account_info()
        if ai is None:
            raise ConnectionError("aucun compte connecte dans le terminal : %s" % (mt5.last_error(),))
        self.check_account(ai)
        return ai

    def check_account(self, ai):
        if DEMO_ONLY and ai.trade_mode != getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", 0):
            raise SystemExit("DEMO_ONLY : le compte %s n'est pas un compte demo. Arret." % ai.login)
        if self.login is None:
            self.login = ai.login
        elif ai.login != self.login:
            raise SystemExit("le terminal est passe sur un autre compte (%s au lieu de %s). Arret par securite." % (ai.login, self.login))

    def ensure(self):
        """True si le terminal repond et est connecte au serveur ; sinon tente de reconnecter et renvoie False."""
        ti = mt5.terminal_info()
        ai = mt5.account_info() if ti is not None else None
        if ti is not None and ti.connected and ai is not None:
            self.check_account(ai)
            if self.down:
                log.info("Connexion retablie (compte %s)", ai.login)
                self.down = False
            return True
        now = time.time()
        if not self.down or now - self.last_down_log > 600:
            log.warning("Terminal %s : reconnexion en cours", "injoignable" if ti is None else "deconnecte du serveur")
            self.last_down_log = now
        self.down = True
        if ti is None:   # API perdue (terminal ferme, plantage) : nouvelle initialisation, qui relance le terminal
            try:
                mt5.shutdown()
            except Exception:
                pass
            try:
                self.open()
                log.info("Terminal reinitialise")
            except SystemExit:
                raise
            except Exception as e:
                log.warning("Reconnexion impossible pour l'instant : %s", e)
        return False


# =============================================================================
# EXECUTION : reelle (MT5) ou simulee (DRY_RUN), meme interface
# =============================================================================
def floor_step(vol, step):
    if step <= 0:
        return vol
    n = math.floor(vol / step + 1e-9)
    dec = max(0, -int(math.floor(math.log10(step)))) if step < 1 else 0
    return round(n * step, dec)


class LiveBroker:
    def __init__(self, sym):
        self.sym = sym

    def info(self):
        i = mt5.symbol_info(self.sym)
        if i is None:
            raise RuntimeError("symbol_info(%s) : %s" % (self.sym, mt5.last_error()))
        return i

    def tick(self):
        t = mt5.symbol_info_tick(self.sym)
        if t is None:
            raise RuntimeError("symbol_info_tick(%s) : %s" % (self.sym, mt5.last_error()))
        return t

    def equity(self):
        ai = mt5.account_info()
        if ai is None:
            raise RuntimeError("account_info : %s" % (mt5.last_error(),))
        return ai.equity

    def positions(self):
        res = mt5.positions_get(symbol=self.sym)
        if res is None:
            raise RuntimeError("positions_get : %s" % (mt5.last_error(),))
        return [SimpleNamespace(ticket=p.ticket, side="buy" if p.type == mt5.POSITION_TYPE_BUY else "sell",
                                volume=p.volume, price_open=p.price_open, sl=p.sl, tp=p.tp,
                                identifier=p.identifier, comment=p.comment)
                for p in res if p.magic == MAGIC]

    def orders(self):
        res = mt5.orders_get(symbol=self.sym)
        if res is None:
            raise RuntimeError("orders_get : %s" % (mt5.last_error(),))
        kinds = {mt5.ORDER_TYPE_BUY_LIMIT: "buy", mt5.ORDER_TYPE_SELL_LIMIT: "sell"}
        return [SimpleNamespace(ticket=o.ticket, side=kinds.get(o.type, "?"), price=o.price_open, sl=o.sl,
                                volume=o.volume_current, comment=o.comment)
                for o in res if o.magic == MAGIC]

    def _filling(self):
        fm = self.info().filling_mode
        if fm & 1:
            return mt5.ORDER_FILLING_FOK
        if fm & 2:
            return mt5.ORDER_FILLING_IOC
        return mt5.ORDER_FILLING_RETURN

    def _send(self, req, what):
        r = mt5.order_send(req)
        if r is None:
            raise RuntimeError("%s : order_send sans reponse %s" % (what, mt5.last_error()))
        if r.retcode == RET_INVALID_FILL and req.get("type_filling") == mt5.ORDER_FILLING_RETURN:
            req = dict(req, type_filling=self._filling())
            r = mt5.order_send(req)
            if r is None:
                raise RuntimeError("%s : order_send sans reponse %s" % (what, mt5.last_error()))
        if r.retcode not in (RET_DONE, RET_PLACED):
            log.error("%s refuse : retcode %s (%s)", what, r.retcode, r.comment)
            return None
        return r

    def place_limit(self, side, price, sl, volume, comment):
        req = {"action": mt5.TRADE_ACTION_PENDING, "symbol": self.sym, "volume": volume,
               "type": mt5.ORDER_TYPE_BUY_LIMIT if side == "buy" else mt5.ORDER_TYPE_SELL_LIMIT,
               "price": price, "sl": sl, "tp": 0.0, "deviation": DEVIATION_POINTS, "magic": MAGIC,
               "comment": comment[:31], "type_time": mt5.ORDER_TIME_GTC, "type_filling": mt5.ORDER_FILLING_RETURN}
        r = self._send(req, "Ordre limit %s" % side)
        return r.order if r else None

    def cancel(self, ticket):
        return self._send({"action": mt5.TRADE_ACTION_REMOVE, "order": ticket, "magic": MAGIC}, "Annulation %s" % ticket) is not None

    def close(self, pos, volume, reason):
        t = self.tick()
        req = {"action": mt5.TRADE_ACTION_DEAL, "symbol": self.sym, "position": pos.ticket, "volume": volume,
               "type": mt5.ORDER_TYPE_SELL if pos.side == "buy" else mt5.ORDER_TYPE_BUY,
               "price": t.bid if pos.side == "buy" else t.ask, "deviation": DEVIATION_POINTS, "magic": MAGIC,
               "comment": ("%s %s" % (COMMENT, reason))[:31], "type_time": mt5.ORDER_TIME_GTC, "type_filling": self._filling()}
        return self._send(req, "Cloture %s lot %s (%s)" % (pos.ticket, volume, reason)) is not None

    def modify_sl(self, pos, sl):
        req = {"action": mt5.TRADE_ACTION_SLTP, "symbol": self.sym, "position": pos.ticket, "sl": sl, "tp": pos.tp, "magic": MAGIC}
        return self._send(req, "Modification SL %s" % pos.ticket) is not None

    def trades_today(self, day_start_utc, srv_offset_h):
        frm = day_start_utc - timedelta(days=2)
        to = now_utc() + timedelta(days=2)
        deals = mt5.history_deals_get(frm, to)
        if deals is None:
            raise RuntimeError("history_deals_get : %s" % (mt5.last_error(),))
        start = day_start_utc.timestamp()
        n = 0
        for d in deals:
            if d.magic == MAGIC and d.symbol == self.sym and d.entry == mt5.DEAL_ENTRY_IN and d.time - srv_offset_h * 3600 >= start:
                n += 1
        return n

    def update(self, tick):
        pass


class PaperBroker(LiveBroker):
    """DRY_RUN : prix reels du terminal, ordres simules (remplissage au prix limite, stop au prix du SL)."""

    def __init__(self, sym, start_equity):
        super().__init__(sym)
        self.start_equity = start_equity
        self.realized = 0.0
        self.pos, self.ord, self.fills = [], [], []
        self.next_ticket = 1
        self.contract = self.info().trade_contract_size or 100.0
        self.last_tick = None

    def _pnl(self, p, price, vol):
        return (price - p.price_open) * (1 if p.side == "buy" else -1) * vol * self.contract

    def equity(self):
        t = self.last_tick or self.tick()
        floating = sum(self._pnl(p, t.bid if p.side == "buy" else t.ask, p.volume) for p in self.pos)
        return self.start_equity + self.realized + floating

    def positions(self):
        return list(self.pos)

    def orders(self):
        return list(self.ord)

    def place_limit(self, side, price, sl, volume, comment):
        tk = self.next_ticket
        self.next_ticket += 1
        self.ord.append(SimpleNamespace(ticket=tk, side=side, price=price, sl=sl, volume=volume, comment=comment[:31]))
        log.info("[DRY_RUN] Ordre limit %s %.2f lot %s SL %.2f (ticket simule %d)", side, price, volume, sl, tk)
        return tk

    def cancel(self, ticket):
        self.ord = [o for o in self.ord if o.ticket != ticket]
        log.info("[DRY_RUN] Ordre %d annule", ticket)
        return True

    def close(self, pos, volume, reason, price=None):
        t = self.last_tick or self.tick()
        px = price if price is not None else (t.bid if pos.side == "buy" else t.ask)
        pnl = self._pnl(pos, px, volume)
        self.realized += pnl
        pos.volume = round(pos.volume - volume, 8)
        if pos.volume <= 1e-9:
            self.pos = [p for p in self.pos if p.ticket != pos.ticket]
        log.info("[DRY_RUN] Cloture %s lot %s a %.2f (%s) : %+.2f", pos.ticket, volume, px, reason, pnl)
        return True

    def modify_sl(self, pos, sl):
        for p in self.pos:
            if p.ticket == pos.ticket:
                p.sl = sl
        log.info("[DRY_RUN] SL de %s deplace a %.2f", pos.ticket, sl)
        return True

    def trades_today(self, day_start_utc, srv_offset_h):
        return sum(1 for t in self.fills if t >= day_start_utc.timestamp())

    def update(self, tick):
        self.last_tick = tick
        for o in list(self.ord):
            if (o.side == "buy" and tick.ask <= o.price) or (o.side == "sell" and tick.bid >= o.price):
                self.ord.remove(o)
                self.pos.append(SimpleNamespace(ticket=o.ticket, side=o.side, volume=o.volume, price_open=o.price,
                                                sl=o.sl, tp=0.0, identifier=o.ticket, comment=o.comment))
                self.fills.append(time.time())
                log.info("[DRY_RUN] Ordre %d execute : %s %s a %.2f", o.ticket, o.side, o.volume, o.price)
        for p in list(self.pos):
            if p.sl and ((p.side == "buy" and tick.bid <= p.sl) or (p.side == "sell" and tick.ask >= p.sl)):
                self.close(p, p.volume, "stop", price=p.sl)


# =============================================================================
# EA
# =============================================================================
class EA:
    def __init__(self):
        self.conn = Connection()
        self.sym = None
        self.broker = None
        self.state = self.load_state()
        self.cache = {}
        self.srv_offset_h = 0.0
        self.offset_checked = 0.0
        self.last_heartbeat = 0.0
        self.warned = {}

    # ---------- etat persistant (redemarrage sans perte)
    def load_state(self):
        try:
            with open(STATE_FILE, "r") as f:
                st = json.load(f)
        except (OSError, ValueError):
            st = {}
        st.setdefault("used", [])
        st.setdefault("positions", {})
        st.setdefault("pending", {})
        return st

    def save_state(self):
        tmp = STATE_FILE + ".tmp"
        with open(tmp, "w") as f:
            json.dump(self.state, f, indent=1)
        os.replace(tmp, STATE_FILE)

    def warn_once(self, key, msg, every_sec=900):
        now = time.time()
        if now - self.warned.get(key, 0) >= every_sec:
            self.warned[key] = now
            log.warning(msg)

    # ---------- demarrage
    def start(self):
        if mt5 is None:
            raise SystemExit("module MetaTrader5 absent : lance setup_mt5_env.bat")
        ai = self.conn.open()
        ti = mt5.terminal_info()
        mode = {0: "DEMO", 1: "CONCOURS", 2: "REEL"}.get(ai.trade_mode, str(ai.trade_mode))
        self.sym = resolve_symbol(SYMBOL_BASE)
        log.info("Demarrage : compte %s (%s) sur %s, symbole %s, magic %d, %s", ai.login, mode, ai.server, self.sym, MAGIC,
                 "DRY_RUN (simulation)" if DRY_RUN else "EXECUTION REELLE")
        if not DRY_RUN and not ti.trade_allowed:
            log.warning("AlgoTrading INACTIF dans le terminal : aucun ordre ne passera tant qu'il n'est pas active")
        self.broker = PaperBroker(self.sym, ai.equity) if DRY_RUN else LiveBroker(self.sym)
        self.refresh_offset(force=True)

    def refresh_offset(self, force=False):
        if not force and time.time() - self.offset_checked < 3600:
            return
        self.offset_checked = time.time()
        t = mt5.symbol_info_tick(self.sym)
        if t is None or not t.time:
            return
        diff = (t.time_msc / 1000.0 if getattr(t, "time_msc", 0) else float(t.time)) - time.time()
        half = round(diff / 1800.0)
        if abs(diff - half * 1800.0) <= 180:
            if half / 2.0 != self.srv_offset_h:
                log.info("Decalage serveur : UTC%+g h", half / 2.0)
            self.srv_offset_h = half / 2.0

    # ---------- donnees
    def bars(self, tf, count):
        r = mt5.copy_rates_from_pos(self.sym, tf, 1, count)   # position 1 : bougies cloturees seulement
        if r is None or len(r) == 0:
            raise RuntimeError("copy_rates_from_pos(%s) : %s" % (tf, mt5.last_error()))
        return [(int(x["time"]), float(x["open"]), float(x["high"]), float(x["low"]), float(x["close"])) for x in r]

    def cached(self, key, tf, count):
        """Bougies relues seulement quand une nouvelle bougie a cloture."""
        last = mt5.copy_rates_from_pos(self.sym, tf, 1, 1)
        stamp = int(last[0]["time"]) if last is not None and len(last) else None
        c = self.cache.get(key)
        if c and stamp is not None and c[0] == stamp:
            return c[1]
        b = self.bars(tf, count)
        self.cache[key] = (b[-1][0], b)
        return b

    # ---------- journee, kill switch
    def roll_day(self, equity):
        d = paris_day()
        if self.state.get("day") != d:
            self.state["day"] = d
            self.state["day_start_equity"] = equity
            self.state["killed"] = False
            log.info("Nouvelle journee %s : equity de depart %.2f", d, equity)
            self.save_state()

    def close_all(self, reason):
        for o in self.broker.orders():
            self.broker.cancel(o.ticket)
        for p in self.broker.positions():
            self.broker.close(p, p.volume, reason)
        self.state["pending"] = {}

    # ---------- une iteration
    def step(self):
        tick = self.broker.tick()
        self.broker.update(tick)
        self.refresh_offset()
        p = now_paris()
        equity = self.broker.equity()
        self.roll_day(equity)
        positions = self.broker.positions()
        orders = self.broker.orders()
        self.track_fills(positions, orders)

        # Kill switch journalier
        if self.state.get("killed"):
            if positions or orders:
                self.close_all("kill switch")
            return
        start_eq = self.state.get("day_start_equity") or equity
        if equity <= start_eq * (1 - DAILY_LOSS_PCT / 100.0):
            log.warning("KILL SWITCH : equity %.2f <= -%.1f %% de %.2f. Positions fermees, arret jusqu'a demain.",
                        equity, DAILY_LOSS_PCT, start_eq)
            self.state["killed"] = True
            self.close_all("kill switch")
            self.save_state()
            return

        # Hors session (22h, nuit, week-end) : tout est ferme et annule
        if not in_session(p):
            if positions or orders:
                log.info("Hors session (%s Paris) : cloture forcee", p.strftime("%H:%M"))
                self.close_all("fin de session")
                self.save_state()
            return

        if positions:
            for pos in positions:
                self.manage(pos, tick)
            for o in orders:   # une seule position a la fois : pas d'ordre en attente en plus
                self.broker.cancel(o.ticket)
            self.state["pending"] = {}
            return
        self.entries(tick, orders, equity)

    def track_fills(self, positions, orders):
        """Ordre devenu position : FVG marque comme utilise ; positions disparues : nettoyage de l'etat."""
        pend = self.state.get("pending") or {}
        known = self.state["positions"]
        for pos in positions:
            k = str(pos.ticket)
            if k in known:
                continue
            fvg = pend.get("fvg") if pend.get("ticket") in (pos.identifier, pos.ticket) else None
            if not fvg and pos.comment.startswith(COMMENT + " "):
                fvg = pos.comment.split(" ", 1)[1]
            # apres un redemarrage : SL deja au-dela du prix d'entree = TP1 deja pris
            tp1 = bool(pos.sl) and ((pos.sl >= pos.price_open) if pos.side == "buy" else (pos.sl <= pos.price_open))
            known[k] = {"entry": pos.price_open, "vol0": pos.volume, "tp1": tp1, "fvg": fvg}
            if fvg and fvg not in self.state["used"]:
                self.state["used"] = (self.state["used"] + [fvg])[-500:]
            log.info("Position %s ouverte : %s %s a %.2f, SL %.2f (FVG %s)", pos.ticket, pos.side, pos.volume, pos.price_open, pos.sl, fvg)
            self.state["pending"] = {}
            self.save_state()
        live = {str(p.ticket) for p in positions}
        for k in [k for k in known if k not in live]:
            log.info("Position %s fermee", k)
            del known[k]
            self.save_state()
        if pend and not any(o.ticket == pend.get("ticket") for o in orders) and not positions:
            self.state["pending"] = {}

    # ---------- gestion de position : TP1, break-even, trailing
    def manage(self, pos, tick):
        info = self.broker.info()
        meta = self.state["positions"].setdefault(str(pos.ticket), {"entry": pos.price_open, "vol0": pos.volume, "tp1": False})
        d = 1 if pos.side == "buy" else -1
        exit_px = tick.bid if pos.side == "buy" else tick.ask
        stop_dist = max(info.trade_stops_level, getattr(info, "trade_freeze_level", 0)) * info.point
        be = round(pos.price_open + d * BE_OFFSET_USD, info.digits)

        if not meta.get("tp1"):
            if (exit_px - pos.price_open) * d >= TP1_USD:
                half = floor_step(pos.volume * TP1_CLOSE_PCT / 100.0, info.volume_step)
                if half >= info.volume_min and pos.volume - half >= info.volume_min - 1e-9:
                    runner = round(pos.volume - half, 8)
                    if not self.broker.close(pos, half, "TP1"):
                        return
                    log.info("TP1 atteint sur %s : %s lot ferme, runner %s lot", pos.ticket, half, runner)
                else:
                    log.info("TP1 atteint sur %s : lot %s trop petit pour fractionner, cloture totale", pos.ticket, pos.volume)
                    self.broker.close(pos, pos.volume, "TP1")
                    return
                meta["tp1"] = True
                self.save_state()
            else:
                return
        # Apres TP1 : 1) SL au break-even + 0,10 $ tout de suite (sans attendre les donnees M15)
        cur = pos.sl
        if self.move_sl(pos, be, cur, exit_px, d, info, stop_dist, "break-even + %.2f" % BE_OFFSET_USD):
            cur = be
        # 2) trailing : sous le dernier creux M15 (achat) / au-dessus du dernier sommet M15 (vente)
        swing = last_swing(self.cached("m15", mt5.TIMEFRAME_M15, M15_BARS), pos.side)
        if swing is not None:
            self.move_sl(pos, round(swing - d * TRAIL_BUFFER_USD, info.digits), cur, exit_px, d, info, stop_dist, "trailing swing M15")

    def move_sl(self, pos, target, cur, exit_px, d, info, stop_dist, why):
        """Deplace le SL seulement dans le sens favorable, et seulement si le broker l'accepte (stops_level)."""
        if cur and (target - cur) * d <= info.point / 2:
            return False
        if (exit_px - target) * d < stop_dist + info.point:
            self.warn_once("room%s" % pos.ticket, "SL %.2f trop proche du prix (stops_level) : nouvel essai au prochain tick" % target, 300)
            return False
        if self.broker.modify_sl(pos, target):
            log.info("SL de %s : %.2f -> %.2f (%s)", pos.ticket, cur, target, why)
            return True
        return False

    # ---------- entree
    def entries(self, tick, orders, equity):
        info = self.broker.info()
        pend = self.state.get("pending") or {}

        def cancel_all(why):
            for o in orders:
                if self.broker.cancel(o.ticket):
                    log.info("Ordre %s annule : %s", o.ticket, why)
            self.state["pending"] = {}

        n_today = self.broker.trades_today(paris_day_start_utc(), self.srv_offset_h)
        if n_today >= MAX_TRADES_DAY:
            if orders:
                cancel_all("%d trades aujourd'hui (max %d)" % (n_today, MAX_TRADES_DAY))
            self.warn_once("maxtrades", "%d trades aujourd'hui : plus d'entree avant demain" % n_today, 3600)
            return
        spread = tick.ask - tick.bid
        if spread > MAX_SPREAD_USD:
            if orders:
                cancel_all("spread %.2f $" % spread)
            self.warn_once("spread", "Spread %.2f $ > %.2f $ : pas d'entree" % (spread, MAX_SPREAD_USD), 600)
            return

        bias, bos_t, level = h1_bias(self.cached("h1", mt5.TIMEFRAME_H1, H1_BARS))
        if bias is None:
            if orders:
                cancel_all("pas de biais H1")
            return
        a = adr(self.cached("d1", mt5.TIMEFRAME_D1, ADR_DAYS + 2))
        if not a:
            self.warn_once("adr", "ADR14 indisponible (historique D1 insuffisant)")
            return
        m15 = self.cached("m15", mt5.TIMEFRAME_M15, M15_BARS)
        stop_dist = info.trade_stops_level * info.point
        fresh = find_fvgs(m15, bias, a * FVG_MIN_ADR_PCT / 100.0)
        # L'ordre en place reste tant que son FVG est intact (meme si le prix s'en approche)
        if orders and len(orders) == 1 and pend.get("ticket") == orders[0].ticket and orders[0].side == bias \
                and any(f["id"] == pend.get("fvg") for f in fresh):
            return
        best = None
        for f in fresh:
            if f["id"] in self.state["used"]:
                continue
            entry = round(f["entry"], info.digits)
            # Un ordre limit doit rester du bon cote du prix, a la distance minimale du broker
            if bias == "buy" and tick.ask - entry < stop_dist + info.point:
                continue
            if bias == "sell" and entry - tick.bid < stop_dist + info.point:
                continue
            best = dict(f, entry=entry)
            break
        if best is None:
            if orders:
                cancel_all("plus de FVG valide dans le sens du biais")
            return

        if orders:
            cancel_all("remplace par le FVG %s" % best["id"])

        d = 1 if bias == "buy" else -1
        sl = round(best["entry"] - d * SL_USD, info.digits)
        if SL_USD < stop_dist:
            self.warn_once("slstop", "SL de %.2f $ < stops_level du broker (%.2f $) : pas d'ordre" % (SL_USD, stop_dist))
            return
        lots = self.lot_size(info, bias, best["entry"], sl, equity)
        if lots <= 0:
            return
        tk = self.broker.place_limit(bias, best["entry"], sl, lots, "%s %s" % (COMMENT, best["id"]))
        if tk:
            self.state["pending"] = {"ticket": tk, "fvg": best["id"]}
            self.save_state()
            log.info("Ordre limit %s %s lot a %.2f, SL %.2f | biais H1 %s (BOS %.2f) | FVG %.2f-%.2f (%.2f $ = %.0f %% ADR)",
                     bias, lots, best["entry"], sl, bias, level, best["bottom"], best["top"], best["size"], best["size"] / a * 100)

    def lot_size(self, info, side, entry, sl, equity):
        risk = equity * RISK_PCT / 100.0
        loss = mt5.order_calc_profit(mt5.ORDER_TYPE_BUY if side == "buy" else mt5.ORDER_TYPE_SELL, self.sym, 1.0, entry, sl)
        if loss is None or loss >= 0:
            if not info.trade_tick_size:
                return 0
            loss = -abs(entry - sl) / info.trade_tick_size * info.trade_tick_value
        lots = floor_step(risk / abs(loss), info.volume_step)
        if lots < info.volume_min:
            self.warn_once("lot", "Risque 1 %% = %.2f : lot calcule %.4f < lot minimum %s, pas d'ordre" % (risk, risk / abs(loss), info.volume_min))
            return 0
        return min(lots, info.volume_max)

    # ---------- ligne de vie
    def heartbeat(self, connected=True):
        if time.time() - self.last_heartbeat < HEARTBEAT_MIN * 60:
            return
        self.last_heartbeat = time.time()
        p = now_paris()
        if connected and self.broker:
            try:
                eq = "%.2f" % self.broker.equity()
                npos = len(self.broker.positions())
                nord = len(self.broker.orders())
            except Exception:
                eq, npos, nord = "n/a", "?", "?"
        else:
            eq, npos, nord = "n/a (deconnecte)", "?", "?"
        log.info("VIVANT | %s Paris | equity %s | positions %s | ordres %s | en session %s",
                 p.strftime("%Y-%m-%d %H:%M"), eq, npos, nord, "OUI" if in_session(p) else "NON")

    def emergency_stop(self):
        log.critical("%d erreurs consecutives : fermeture des positions de l'EA et arret", MAX_CONSEC_ERRORS)
        try:
            if self.broker:
                self.close_all("arret d'urgence")
                self.save_state()
        except Exception as e:
            log.critical("Fermeture impossible (%s) : verifie les positions dans le terminal (magic %d)", e, MAGIC)


# =============================================================================
# BOUCLE PRINCIPALE INCASSABLE
# =============================================================================
def run(max_loops=None):
    ea = EA()
    errors = 0
    loops = 0
    while True:
        try:
            if ea.broker is None:
                try:
                    ea.start()
                except ConnectionError as e:   # terminal ferme ou pas encore connecte : on attend, ce n'est pas une erreur
                    log.warning("Terminal indisponible (%s) : nouvel essai dans %d s", e, RECONNECT_PAUSE_SEC)
                    ea.heartbeat(connected=False)
                    time.sleep(RECONNECT_PAUSE_SEC)
                    continue
            if not ea.conn.ensure():
                ea.heartbeat(connected=False)
                time.sleep(RECONNECT_PAUSE_SEC)
                continue
            ea.step()
            errors = 0
            ea.heartbeat()
            loops += 1
            if max_loops and loops >= max_loops:
                log.info("Arret apres %d boucles (--max-loops)", loops)
                break
            time.sleep(LOOP_SEC)
        except (KeyboardInterrupt, SystemExit):
            raise
        except Exception:
            errors += 1
            log.error("Exception %d/%d%s :\n%s", errors, MAX_CONSEC_ERRORS, ", reprise dans %d s" % ERROR_PAUSE_SEC if errors < MAX_CONSEC_ERRORS else "", traceback.format_exc().rstrip())
            if errors >= MAX_CONSEC_ERRORS:
                ea.emergency_stop()
                break
            time.sleep(ERROR_PAUSE_SEC)
    try:
        mt5.shutdown()
    except Exception:
        pass
    log.info("EA arrete proprement")


# =============================================================================
# LANCEMENT : verrou, fenetre dediee
# =============================================================================
def take_lock():
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
        s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    try:
        s.bind(("127.0.0.1", LOCK_PORT))
        s.listen(1)
        return s
    except OSError:
        s.close()
        return None


def detach():
    """Relance l'EA dans une fenetre PowerShell dediee et rend la main tout de suite."""
    q = lambda x: "'" + x.replace("'", "''") + "'"
    cmd = "$host.UI.RawUI.WindowTitle = 'XAU FVG EA'; Set-Location -LiteralPath %s; & %s %s --child" % (q(BASE_DIR), q(sys.executable), q(os.path.abspath(__file__)))
    subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-NoExit", "-Command", cmd],
                     creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0), close_fds=True, cwd=BASE_DIR)


def main():
    ap = argparse.ArgumentParser(description="EA XAUUSD M15 : retest de FVG dans le sens du BOS H1")
    ap.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--no-detach", action="store_true", help="tourner dans la console actuelle")
    ap.add_argument("--max-loops", type=int, default=None, help=argparse.SUPPRESS)
    args = ap.parse_args()

    lock = take_lock()
    if lock is None:
        print("L'EA tourne deja (port de verrou %d occupe). Rien n'a ete lance." % LOCK_PORT)
        sys.exit(1)
    if AUTO_DETACH and not args.child and not args.no_detach and os.name == "nt":
        lock.close()
        detach()
        print("EA lance dans une fenetre PowerShell dediee. Suivi : check-ea.ps1 ou %s" % LOG_FILE)
        return

    setup_logging()
    log.info("=" * 60)
    log.info("XAU FVG EA - %s - DEMO_ONLY=%s - pid %d", "DRY_RUN" if DRY_RUN else "EXECUTION REELLE", DEMO_ONLY, os.getpid())
    try:
        run(args.max_loops)
    except KeyboardInterrupt:
        log.warning("Arret manuel (Ctrl+C) : les positions ouvertes gardent leur SL, mais ne sont plus gerees")
    except SystemExit as e:
        if e.code not in (None, 0):
            log.critical("%s", e.code)
        raise
    finally:
        lock.close()


if __name__ == "__main__":
    main()
