/**
 * Telegram bot controller.
 *
 * Uses long-polling (no webhook needed — works on Render free tier
 * without a public HTTPS endpoint for the bot itself).
 *
 * Commands:
 *   /start          — start the betting bot
 *   /stop           — stop betting (stays connected to WS)
 *   /status         — current state, strategy, session PnL
 *   /balance        — fetch live balance from BC Game
 *   /strategy <name> [params]  — switch strategy on the fly
 *                     e.g. /strategy quarter-balance 5
 *                          /strategy fixed 200
 *                          /strategy martingale 100 2 5000
 *   /cashout <mult> — change auto cash-out multiplier
 *   /history        — last 5 rounds
 *   /help           — command list
 */

const BASE = (token) => `https://api.telegram.org/bot${token}`;

export class TelegramController {
  constructor({ token, chatId, bot }) {
    if (!token || !chatId) throw new Error('TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required');
    this.token   = token;
    this.chatId  = String(chatId);
    this.bot     = bot;          // BotController instance
    this.offset  = 0;
    this._active = false;
  }

  async send(text, extra = {}) {
    try {
      await fetch(`${BASE(this.token)}/sendMessage`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          chat_id:    this.chatId,
          text,
          parse_mode: 'HTML',
          ...extra,
        }),
      });
    } catch (e) {
      console.error('[tg] send failed:', e.message);
    }
  }

  startPolling() {
    this._active = true;
    this._poll();
  }

  stopPolling() {
    this._active = false;
  }

  async _poll() {
    while (this._active) {
      try {
        const res  = await fetch(
          `${BASE(this.token)}/getUpdates?offset=${this.offset}&timeout=25&allowed_updates=["message"]`,
          { signal: AbortSignal.timeout(30_000) }
        );
        const json = await res.json();

        for (const update of json.result ?? []) {
          this.offset = update.update_id + 1;

          const msg = update.message;
          if (!msg?.text) continue;

          // Only accept messages from the authorised chat
          if (String(msg.chat.id) !== this.chatId) {
            await this.send(`⛔ Unauthorised chat: ${msg.chat.id}`);
            continue;
          }

          await this._handle(msg.text.trim());
        }
      } catch (e) {
        if (e.name !== 'TimeoutError') {
          console.error('[tg] poll error:', e.message);
          await new Promise(r => setTimeout(r, 5000));
        }
      }
    }
  }

  async _handle(text) {
    const [cmd, ...args] = text.split(/\s+/);

    switch (cmd.toLowerCase()) {
      case '/start':
      case '/go':
        return this._cmdStart();

      case '/stop':
        return this._cmdStop();

      case '/setcookies':
      case '/cookies':
        return this._cmdSetCookies(args, text);

      case '/status':
      case '/s':
        return this._cmdStatus();

      case '/balance':
      case '/bal':
        return this._cmdBalance();

      case '/strategy':
      case '/strat':
        return this._cmdStrategy(args);

      case '/cashout':
      case '/co':
        return this._cmdCashout(args);

      case '/history':
      case '/h':
        return this._cmdHistory();

      case '/help':
      case '/?':
        return this._cmdHelp();

      default:
        await this.send(`Unknown command. Send /help for the list.`);
    }
  }

  async _cmdStart() {
    if (this.bot.running) {
      return this.send('⚠️ Bot is already running.\nSend /status to see current state.');
    }
    await this.send('▶️ Starting bot…');
    try {
      await this.bot.start();
      const bal = await this.bot.fetchBalance();
      await this.send(
        `✅ <b>Bot started</b>\n` +
        `Strategy: <b>${this.bot.strategyName}</b>\n` +
        `Balance: <b>NGN ${fmt(bal)}</b>`
      );
    } catch (e) {
      await this.send(`❌ Start failed: ${e.message}`);
    }
  }

  async _cmdStop() {
    if (!this.bot.running) {
      return this.send('⚠️ Bot is not running.');
    }
    this.bot.stop();
    await this.send(
      `⏹ <b>Bot stopped</b>\n` +
      `Rounds played: ${this.bot.roundsPlayed}\n` +
      `Session PnL: NGN ${fmt(this.bot.sessionPnl)}`
    );
  }

  async _cmdStatus() {
    const status = this.bot.running ? '🟢 Running' : '🔴 Stopped';
    const phase  = this.bot.socket?.phase ?? 'disconnected';
    const lines  = [
      `<b>Status:</b> ${status}`,
      `<b>Strategy:</b> ${this.bot.strategyName}`,
      `<b>Round phase:</b> ${phase}`,
      `<b>Rounds played:</b> ${this.bot.roundsPlayed}`,
      `<b>Session PnL:</b> NGN ${fmt(this.bot.sessionPnl)}`,
      `<b>Last bet:</b> NGN ${fmt(this.bot.lastBetAmount)}`,
    ];
    if (this.bot.strategyName === 'quarter-balance' && this.bot.qbStrat) {
      lines.push(`<b>Tracked balance:</b> NGN ${fmt(this.bot.qbStrat.balance)}`);
      lines.push(`<b>Win streak:</b> ${this.bot.qbStrat.consecWins}`);
      lines.push(`<b>Next bet:</b> NGN ${fmt(this.bot.qbStrat.computeBet())}`);
    }
    await this.send(lines.join('\n'));
  }

  async _cmdBalance() {
    try {
      await this.send('⏳ Fetching balance…');
      const bal = await this.bot.fetchBalance();
      await this.send(`💰 <b>Balance: NGN ${fmt(bal)}</b>`);
    } catch (e) {
      await this.send(`❌ ${e.message}`);
    }
  }

  async _cmdStrategy(args) {
    // /strategy <name> [baseBet] [multiplier] [maxBet]
    // /strategy quarter-balance [intervalMinutes]
    const name = args[0]?.toLowerCase();
    const valid = ['quarter-balance', 'fixed', 'martingale', 'anti-martingale', 'fibonacci', 'labouchere'];

    if (!name || !valid.includes(name)) {
      return this.send(
        `Usage: /strategy <name> [params]\n\n` +
        `Available strategies:\n` +
        valid.map(s => `  • <code>${s}</code>`).join('\n') + '\n\n' +
        `Examples:\n` +
        `  /strategy quarter-balance 5\n` +
        `  /strategy fixed 200\n` +
        `  /strategy martingale 100 2 5000`
      );
    }

    const wasRunning = this.bot.running;
    if (wasRunning) this.bot.stop();

    try {
      if (name === 'quarter-balance') {
        const intervalMins = parseFloat(args[1] ?? '5');
        this.bot.updateStrategy({ type: name, intervalMs: intervalMins * 60_000 });
        await this.send(`✅ Strategy set to <b>quarter-balance</b>\nInterval: ${intervalMins} min`);
      } else {
        const baseBet    = parseFloat(args[1] ?? process.env.BASE_BET ?? '100');
        const multiplier = parseFloat(args[2] ?? process.env.MULTIPLIER ?? '2');
        const maxBet     = parseFloat(args[3] ?? process.env.MAX_BET ?? '50000');
        this.bot.updateStrategy({ type: name, baseBet, multiplier, maxBet });
        await this.send(
          `✅ Strategy set to <b>${name}</b>\n` +
          `Base bet: NGN ${fmt(baseBet)}\n` +
          `Multiplier: ${multiplier}×\n` +
          `Max bet: NGN ${fmt(maxBet)}`
        );
      }

      if (wasRunning) {
        await this.bot.start();
        await this.send('▶️ Bot restarted with new strategy.');
      }
    } catch (e) {
      await this.send(`❌ Strategy update failed: ${e.message}`);
    }
  }

  async _cmdCashout(args) {
    const mult = parseFloat(args[0]);
    if (isNaN(mult) || mult < 1.01) {
      return this.send('Usage: /cashout <multiplier>\nExample: /cashout 1.50');
    }
    this.bot.cashOutAt = mult;
    if (this.bot.qbStrat) this.bot.qbStrat.cashOutAt = mult;
    await this.send(`✅ Auto cash-out set to <b>${mult}×</b>`);
  }

  async _cmdHistory() {
    try {
      const history = await this.bot.fetchHistory();
      if (!history.length) return this.send('No recent bets found.');

      const lines = history.slice(0, 5).map(r => {
        const icon = r.won ? '✅' : '❌';
        return `${icon} Round ${r.gameId}\n   Bet: NGN ${r.betAmount} @ ${r.rate}×`;
      });

      await this.send(`<b>Last ${lines.length} bets:</b>\n\n` + lines.join('\n\n'));
    } catch (e) {
      await this.send(`❌ ${e.message}`);
    }
  }

  async _cmdSetCookies(args, fullText) {
    // Accepts two formats:
    // 1. JSON array from Cookie Editor: /setcookies [{"name":"TK","value":"..."},...]
    // 2. Raw cookie string: /setcookies TK=xxx; SESSION=yyy; JSESSIONID=zzz
    const payload = fullText.slice('/setcookies'.length).trim();

    if (!payload) {
      return this.send(
        `Usage:\n\n` +
        `<b>Option A — Cookie Editor JSON:</b>\n` +
        `Export cookies from bc.game using the Cookie Editor extension, then send:\n` +
        `<code>/setcookies [{"name":"TK","value":"..."},...]</code>\n\n` +
        `<b>Option B — raw cookie string:</b>\n` +
        `<code>/setcookies TK=xxx; SESSION=yyy; JSESSIONID=zzz</code>`
      );
    }

    let cookieStr = '';

    // Try JSON array
    if (payload.trimStart().startsWith('[')) {
      try {
        const arr = JSON.parse(payload);
        cookieStr = arr
          .filter(c => c.domain?.includes('bc.game') || !c.domain)
          .map(c => `${c.name}=${c.value}`)
          .join('; ');
      } catch {
        return this.send('❌ Invalid JSON. Make sure you paste the full array from Cookie Editor.');
      }
    } else {
      // Raw string
      cookieStr = payload;
    }

    if (!cookieStr.includes('TK=') && !cookieStr.includes('SESSION=')) {
      return this.send('❌ Cookies must include at least TK and SESSION values from bc.game.');
    }

    // Save and validate
    const { saveCookies, validateCookies } = await import('./auth.js');
    saveCookies(cookieStr);

    await this.send('⏳ Validating cookies…');
    const user = await validateCookies(cookieStr);

    if (!user) {
      return this.send('❌ Cookies are invalid or expired. Please export fresh cookies from bc.game and try again.');
    }

    // Update the bot's cookie
    this.bot.cookie = cookieStr;

    await this.send(
      `✅ <b>Cookies saved</b>\n` +
      `Logged in as: <b>${user.name ?? user.email ?? 'unknown'}</b>\n\n` +
      `Send /start to begin betting.`
    );
  }

  async _cmdHelp() {
    await this.send(
      `<b>🤖 Crash Bot Commands</b>\n\n` +
      `<b>Setup</b>\n` +
      `/setcookies — set BC Game session cookies\n\n` +
      `<b>Control</b>\n` +
      `/start — start betting\n` +
      `/stop — stop betting\n` +
      `/status — current state &amp; PnL\n\n` +
      `<b>Account</b>\n` +
      `/balance — live NGN balance\n` +
      `/history — last 5 bets\n\n` +
      `<b>Strategy</b>\n` +
      `/strategy &lt;name&gt; [params] — switch strategy\n` +
      `/cashout &lt;mult&gt; — change cash-out target\n\n` +
      `<b>Strategies:</b>\nquarter-balance, fixed, martingale,\nanti-martingale, fibonacci, labouchere`
    );
  }
}

function fmt(n) {
  return Number(n ?? 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
