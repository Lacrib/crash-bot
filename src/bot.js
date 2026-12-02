/**
 * BotController — the core betting engine.
 *
 * Keeps all mutable state in one place so the Telegram controller
 * can start/stop/reconfigure it without touching the socket.
 */

import { loadCookies, getBalance, validateCookies } from './auth.js';
import { CrashSocket }                         from './socket.js';
import { createStrategy, QuarterBalanceStrategy } from './strategy.js';
import { log }                                 from './notify.js';

export class BotController {
  constructor(config) {
    this.email      = config.email;
    this.password   = config.password;

    // Runtime state
    this.running       = false;
    this.cookie        = null;
    this.socket        = null;
    this.qbStrat       = null;
    this.genStrat      = null;
    this.strategyName  = config.strategy ?? 'quarter-balance';
    this.cashOutAt     = parseFloat(config.cashOutAt ?? '2.0');
    this.pendingBet       = false;
    this.pendingBetGameId = 0;
    this.lastBetAmount = 0;
    this.roundsPlayed  = 0;
    this.sessionPnl    = 0;
    this.history       = []; // last 20 rounds { won, amount, gameId, rate }

    // Strategy params (defaults, overridable via /strategy command)
    this._stratConfig = {
      type:       config.strategy ?? 'quarter-balance',
      baseBet:    parseFloat(config.baseBet ?? '100'),
      multiplier: parseFloat(config.multiplier ?? '2'),
      maxBet:     parseFloat(config.maxBet ?? '50000'),
      intervalMs: parseFloat(config.intervalMinutes ?? '5') * 60_000,
    };

    // Notify callbacks (set by index.js)
    this.onResult = null;
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  async start() {
    if (this.running) throw new Error('Already running');

    // Load cookies from session file
    const session = loadCookies();
    if (!session?.cookie) throw new Error('No cookies set. Send /setcookies from Telegram first.');

    this.cookie = session.cookie;

    // Validate session is alive
    const user = await validateCookies(this.cookie);
    if (!user) throw new Error('Cookies are invalid or expired. Send /setcookies with fresh cookies.');

    const balance = await getBalance(this.cookie);
    log(`[bot] Logged in as: ${user.name ?? user.email} | Balance: NGN ${balance}`);

    this._buildStrategy(balance);

    // Reset session counters
    this.pendingBet       = false;
    this.pendingBetGameId = 0;
    this.lastBetAmount    = 0;
    this.roundsPlayed  = 0;
    this.sessionPnl    = 0;
    this.running       = true;

    // Connect socket if needed
    if (!this.socket) {
      this.socket = this._buildSocket();
      this.socket.connect();
    }

    // Start QB timer
    if (this.strategyName === 'quarter-balance') {
      this.qbStrat.startTimer(() => this._onQbWindow());
    }

    // Periodic cookie health check every 30 minutes
    this._startCookieWatcher();

    log('[bot] Started');
  }

  stop() {
    this.running = false;
    this.qbStrat?.stop();
    clearInterval(this._cookieWatcher);
    log('[bot] Stopped (socket stays connected)');
  }

  updateStrategy(config) {
    this.strategyName = config.type;
    Object.assign(this._stratConfig, config);
    // Will take effect on next start()
    log(`[bot] Strategy updated to: ${config.type}`);
  }

  async fetchBalance() {
    const session = loadCookies();
    if (!session?.cookie) throw new Error('No cookies set. Send /setcookies first.');
    return getBalance(session.cookie);
  }

  async fetchHistory() {
    const res  = await fetch('https://bc.game/api/game/bet/multi/history', {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cookie':       this.cookie,
        'Origin':       'https://bc.game',
        'Referer':      'https://bc.game/',
      },
      body: JSON.stringify({ gameUrl: 'crash', page: 1, pageSize: 10 }),
    });
    const json = await res.json();
    return (json.data?.list ?? []).map(e => {
      const detail = JSON.parse(e.gameDetail ?? '{}');
      const rate   = parseFloat(detail.rate ?? '0');
      return { gameId: e.gameId, betAmount: e.betAmount, rate, won: rate >= this.cashOutAt };
    });
  }

  // ── Internal ────────────────────────────────────────────────────────────────

  _buildStrategy(currentBalance) {
    const c = this._stratConfig;

    if (c.type === 'quarter-balance') {
      this.qbStrat  = new QuarterBalanceStrategy({
        intervalMs:      c.intervalMs,
        startingBalance: currentBalance,
        cashOutAt:       this.cashOutAt,
      });
      this.genStrat = null;
    } else {
      this.genStrat = createStrategy({
        type:       c.type,
        baseBet:    c.baseBet,
        multiplier: c.multiplier,
        maxBet:     c.maxBet,
      });
      this.qbStrat  = null;
    }

    this.strategyName = c.type;
    log(`[bot] Strategy: ${c.type}`);
  }

  _buildSocket() {
    return new CrashSocket({
      cookie: this.cookie,

      onRoundState: ({ gameId }) => {
        const wr = this.qbStrat?.windowReady;
        const bw = this.qbStrat?.betThisWindow;
        log(`[round] pr gameId=${gameId} running=${this.running} pendingBet=${this.pendingBet} windowReady=${wr} betThisWindow=${bw}`);
        this.pendingBet       = false;
        this.pendingBetGameId = 0;

        if (!this.running) return;

        if (this.strategyName === 'quarter-balance') {
          if (this.qbStrat?.windowReady && !this.qbStrat?.betThisWindow) {
            this._placeQbBet();
          } else {
            log(`[round] skipping bet — windowReady=${wr} betThisWindow=${bw}`);
          }
        } else {
          this._placeGenBet();
        }
      },

      onRoundStart: ({ gameId }) => {
        log(`[round] Flying — gameId=${gameId}`);
      },

      onRoundEnd: async ({ gameId, rate }) => {
        log(`[round] Ended — gameId=${gameId} rate=${rate}x`);

        if (!this.pendingBet) {
          this.roundsPlayed++;
          return;
        }

        if (gameId !== this.pendingBetGameId) {
          log(`[round] Ignoring ed for gameId=${gameId} — pending bet is for gameId=${this.pendingBetGameId}`);
          return;
        }

        this.roundsPlayed++;

        const won = rate >= this.cashOutAt;
        const pnl = won
          ? this.lastBetAmount * (this.cashOutAt - 1)
          : -this.lastBetAmount;

        this.sessionPnl += pnl;
        this.history.unshift({ gameId, won, amount: this.lastBetAmount, pnl, rate });
        if (this.history.length > 20) this.history.pop();

        log(`[round] ${won ? 'WIN' : 'LOSS'} | bet=${this.lastBetAmount} rate=${rate}x pnl=${pnl.toFixed(2)}`);

        if (this.strategyName === 'quarter-balance' && this.qbStrat) {
          const state = this.qbStrat.recordResult(won);
          log(`[QB] balance=${state.balance.toFixed(2)} streak=${state.consecWins}`);
        } else if (this.genStrat) {
          this.lastBetAmount = this.genStrat.nextBet(won);
        }

        this.pendingBet       = false;
        this.pendingBetGameId = 0;
        this.onResult?.({ won, pnl, gameId, rate, roundsPlayed: this.roundsPlayed, sessionPnl: this.sessionPnl });
      },

      onBetConfirmed: ({ gameId, amount }) => {
        log(`[bet] Confirmed gameId=${gameId} amount=${amount}`);
      },

      onProgress: () => {},
    });
  }

  _onQbWindow() {
    if (!this.running) return;
    log('[QB] Window fired');
    // If betting is already open, place immediately.
    // Otherwise leave windowReady=true so the next pr handler picks it up.
    if (this.socket?.phase === 'betting') {
      this._placeQbBet();
    } else {
      log(`[QB] Phase is "${this.socket?.phase}" — holding window for next pr`);
    }
  }

  _placeQbBet() {
    log(`[QB] _placeQbBet called — betThisWindow=${this.qbStrat?.betThisWindow} windowReady=${this.qbStrat?.windowReady} phase=${this.socket?.phase}`);
    if (!this.qbStrat || this.qbStrat.betThisWindow) return;
    const amount = this.qbStrat.computeBet();
    if (amount <= 0) { log('[QB] balance zero — skipping'); return; }

    const placed = this.socket.placeBet({ amount, cashOutMultiplier: this.cashOutAt });
    if (placed) {
      this.qbStrat.recordBet(amount);
      this.lastBetAmount  = amount;
      this.pendingBet     = true;
      this.pendingBetGameId = this.socket.gameId;
    }
  }

  _placeGenBet() {
    if (!this.genStrat) return;
    const amount = this.lastBetAmount || this._stratConfig.baseBet;
    const placed = this.socket.placeBet({ amount, cashOutMultiplier: this.cashOutAt });
    if (placed) {
      this.lastBetAmount    = amount;
      this.pendingBet       = true;
      this.pendingBetGameId = this.socket.gameId;
    }
  }

  async _checkResult(gameId) {
    try {
      const res  = await fetch('https://bc.game/api/game/bet/multi/history', {
        method:  'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cookie':       this.cookie,
          'Origin':       'https://bc.game',
          'Referer':      'https://bc.game/',
        },
        body: JSON.stringify({ gameUrl: 'crash', page: 1, pageSize: 5 }),
      });
      const json  = await res.json();
      const entry = (json.data?.list ?? []).find(e => e.gameId === String(gameId));
      if (!entry) return false;
      const rate  = parseFloat(JSON.parse(entry.gameDetail ?? '{}').rate ?? '0');
      return rate >= this.cashOutAt;
    } catch (e) {
      log(`[result] check failed: ${e.message}`);
      return false;
    }
  }

  _startCookieWatcher() {
    clearInterval(this._cookieWatcher);
    // Check every 30 minutes — alert if cookies have expired
    this._cookieWatcher = setInterval(async () => {
      try {
        const user = await validateCookies(this.cookie);
        if (!user) {
          log('[bot] ⚠️ Cookies expired — stopping bot');
          this.stop();
          this.onCookiesExpired?.();
        }
      } catch {
        // network blip — don't stop, try again next interval
      }
    }, 30 * 60 * 1000);
  }
}
