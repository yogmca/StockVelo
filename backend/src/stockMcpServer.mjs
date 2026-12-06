import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';
import axios from 'axios';

function calcEma(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function calcRsi(values, period = 14) {
  if (values.length < 2) return 50;
  let gains = 0;
  let losses = 0;
  const start = Math.max(1, values.length - period);
  for (let i = start; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function attachMcpAndAiBot(app, deps) {
  const {
    loadNseScripMaster,
    getMcxCommodities,
    fetchSmartApiQuotes,
    fetchSmartApiCandles,
    getOrdersForClient,
    getAiBrainForClient,
  } = deps;

  const tools = {
    async search_instruments({ query, limit = 8 }) {
      const q = String(query || "").trim().toUpperCase();
      const nse = await loadNseScripMaster();
      const mcx = getMcxCommodities();
      const all = [...nse, ...mcx];
      const matches = all
        .filter((i) => String(i.symbol || "").includes(q) || String(i.name || "").toUpperCase().includes(q) || String(i.tradingSymbol || "").includes(q))
        .slice(0, 25);
      if (matches.length === 0) return { query: q, count: 0, results: new Array() };
      const nseTokens = matches.filter((m) => (m.exchange || "NSE") === "NSE").map((m) => m.token);
      const quotes = nseTokens.length ? await fetchSmartApiQuotes(nseTokens, "NSE") : new Array();
      const byTok = new Map(quotes.map((x) => [String(x.token), x]));
      const enriched = matches
        .map((m) => ({ symbol: m.symbol, tradingSymbol: m.tradingSymbol, exchange: m.exchange || "NSE", quote: byTok.get(String(m.token)) || null }))
        .sort((a, b) => (b.quote?.volume || 0) - (a.quote?.volume || 0))
        .slice(0, limit);
      return { query: q, count: enriched.length, results: enriched };
    },

    async get_live_quote({ symbol }) {
      const q = String(symbol || '').trim().toUpperCase();
      const nse = await loadNseScripMaster();
      const mcx = getMcxCommodities();
      const match =
        nse.find((i) => i.symbol === q || i.tradingSymbol === q) ||
        mcx.find((i) => i.symbol === q || i.tradingSymbol === q) ||
        (q.length >= 5 ? nse.find((i) => i.symbol === q) : null);

      if (!match) return { found: false, message: "Symbol '" + symbol + "' not found in NSE/MCX catalog." };
      const exch = match.exchange || 'NSE';
      const quotes = await fetchSmartApiQuotes([match.token], exch);
      const quote = quotes[0] || null;
      return {
        found: true,
        symbol: match.symbol,
        tradingSymbol: match.tradingSymbol,
        exchange: exch,
        token: match.token,
        quote,
      };
    },

    async analyze_stock_technicals({ symbol }) {
      const info = await tools.get_live_quote({ symbol });
      if (!info.found) return info;
      const candles = await fetchSmartApiCandles(info.token, 'FIVE_MINUTE', 50, null, info.exchange);
      const closes = candles.map((c) => c.close);
      const ltp = info.quote?.ltp || closes[closes.length - 1] || 0;
      const ema20 = calcEma(closes, 20);
      const ema50 = calcEma(closes, 50);
      const rsi14 = calcRsi(closes, 14);
      const vwap = info.quote?.vwap || ltp;

      let bias = 'NEUTRAL / SIDEWAYS';
      if (ltp > ema20 && ema20 > ema50 && rsi14 >= 55 && rsi14 < 78) bias = 'BULLISH MOMENTUM';
      else if (rsi14 >= 78) bias = 'OVERBOUGHT (REVERSAL WATCH)';
      else if (rsi14 <= 30) bias = 'OVERSOLD (MEAN-REVERSION WATCH)';
      else if (ltp < ema20 && ema20 < ema50) bias = 'BEARISH TREND';

      return {
        symbol: info.symbol,
        exchange: info.exchange,
        ltp,
        pctChange: info.quote?.pctChange ?? 0,
        vwap: Number(vwap.toFixed(2)),
        ema20: Number(ema20.toFixed(2)),
        ema50: Number(ema50.toFixed(2)),
        rsi14: Number(rsi14.toFixed(1)),
        volume: info.quote?.volume ?? 0,
        technicalBias: bias,
        barsAnalyzed: closes.length,
      };
    },

    async scan_market_sector({ sector = 'ALL_NSE', limit = 5 }) {
      const sec = String(sector).toUpperCase();
      const nse = await loadNseScripMaster();
      const mcx = getMcxCommodities();
      let pool = [];
      let exch = 'NSE';
      if (sec === 'MCX_COMMODITIES') {
        exch = 'MCX';
        pool = mcx;
      } else if (sec === 'METALS_GOLD_SILVER') {
        pool = nse.filter((i) => i.tradable && /(GOLD|SILVER|COPPER|ZINC|ALUMIN|STEEL|METAL|HINDZINC|VEDL|NMDC)/i.test(i.symbol));
      } else {
        pool = nse.filter((i) => i.tradable && i.tradingSymbol?.endsWith('-EQ')).slice(0, 40);
      }
      const quotes = await fetchSmartApiQuotes(pool.slice(0, 20).map((p) => p.token), exch);
      const byTok = new Map(quotes.map((q) => [String(q.token), q]));
      let ranked = pool
        .map((p) => ({ symbol: p.symbol, token: p.token, exchange: exch, quote: byTok.get(String(p.token)) }))
        .filter((x) => x.quote && x.quote.ltp > 0)
        .sort((a, b) => Math.abs(b.quote.pctChange) - Math.abs(a.quote.pctChange))
        .slice(0, limit);

      if (ranked.length === 0) {
        for (const item of pool.slice(0, limit)) {
          try {
            const tech = await tools.analyze_stock_technicals({ symbol: item.symbol });
            if (tech && tech.ltp > 0) {
              ranked.push({
                symbol: item.symbol,
                exchange: exch,
                quote: { ltp: tech.ltp, pctChange: tech.pctChange, vwap: tech.vwap, rsi14: tech.rsi14, ema20: tech.ema20, ema50: tech.ema50, bias: tech.technicalBias },
              });
            }
          } catch {}
        }
      }
      return { sector: sec, count: ranked.length, topMovers: ranked };
    },

    async get_portfolio_summary({ clientId = 'default', mode = 'PAPER' }) {
      const orders = await getOrdersForClient(clientId, mode);
      const brain = await getAiBrainForClient(clientId);
      return {
        clientId,
        mode,
        totalOrders: orders.length,
        recentOrders: orders.slice(0, 8),
        aiBrainWeights: brain?.regimeStats || null,
      };
    },
  };

  const mcpServer = new McpServer({
    name: 'stockvelo-mcp-server',
    version: '1.0.0',
  });

  mcpServer.tool(
    'get_live_quote',
    'Fetch live NSE or MCX quote (LTP, % change, VWAP, volume, buy/sell depth) for any stock or commodity symbol.',
    { symbol: z.string().describe('Stock or commodity ticker e.g. RELIANCE, SBIN, GOLDBEES, COPPER') },
    async ({ symbol }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.get_live_quote({ symbol }), null, 2) }],
    })
  );

  mcpServer.tool(
    'analyze_stock_technicals',
    'Analyze 50-bar 5-minute intraday candles to compute EMA(20), EMA(50), RSI(14), VWAP, and technical bias.',
    { symbol: z.string().describe('Ticker symbol to analyze e.g. INFY, TATASTEEL, SILVERBEES') },
    async ({ symbol }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.analyze_stock_technicals({ symbol }), null, 2) }],
    })
  );

  mcpServer.tool(
    'scan_market_sector',
    'Scan top movers across ALL_NSE, METALS_GOLD_SILVER, or MCX_COMMODITIES.',
    {
      sector: z.enum(['ALL_NSE', 'METALS_GOLD_SILVER', 'MCX_COMMODITIES']).default('ALL_NSE'),
      limit: z.number().min(1).max(10).default(5),
    },
    async ({ sector, limit }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.scan_market_sector({ sector, limit }), null, 2) }],
    })
  );

  mcpServer.tool(
    'get_portfolio_summary',
    'Retrieve recent orders and AI Strategy Brain weights for a client.',
    {
      clientId: z.string().default('default'),
      mode: z.enum(['PAPER', 'LIVE']).default('PAPER'),
    },
    async ({ clientId, mode }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.get_portfolio_summary({ clientId, mode }), null, 2) }],
    })
  );

  const transports = new Map();
  app.get('/mcp/sse', async (req, res) => {
    const transport = new SSEServerTransport('/mcp/messages', res);
    transports.set(transport.sessionId, transport);
    res.on('close', () => transports.delete(transport.sessionId));
    await mcpServer.connect(transport);
  });

  app.post('/mcp/messages', async (req, res) => {
    const sessionId = req.query.sessionId;
    const transport = transports.get(sessionId);
    if (!transport) return res.status(404).send('MCP session not found');
    await transport.handlePostMessage(req, res);
  });

  app.post('/api/ai/chat', async (req, res) => {
    try {
      const question = String(req.body?.question || '').trim();
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-4) : [];
      const clientId = String(req.headers['x-angel-client-id'] || 'default').toUpperCase();
      const mode = String(req.body?.mode || 'PAPER').toUpperCase();
      if (!question) return res.status(400).json({ success: false, message: 'Question is required' });

      const upperWords = question.toUpperCase().replace(/[^A-Z0-9& -]/g, ' ').split(/\s+/).filter(Boolean);
      const stopWords = new Set(['IT', 'ON', 'AT', 'BY', 'AS', 'SO', 'IF', 'DO', 'GO', 'UP', 'NO', 'WE', 'HE', 'BE', 'AM', 'TOMORROW', 'YESTERDAY', 'WEEK', 'MONTH', 'ANY', 'SOME', 'MORE', 'BEST', 'NEXT', 'WHICH', 'GOOD', 'INVEST', 'INVESTING', 'BETTER', 'SAFE', 'PROFIT', 'GIVE', 'SHOW', 'LIST', 'FIND', 'CHECK', 'COMPARE', 'VS', 'WITH', 'CAN', 'YOU', 'MY', 'OUR', 'WHICH', 'GOOD', 'INVEST', 'INVESTING', 'BETTER', 'SAFE', 'PROFIT', 'GIVE', 'SHOW', 'LIST', 'FIND', 'CHECK', 'COMPARE', 'VS', 'WITH', 'CAN', 'YOU', 'MY', 'OUR', 'WHAT', 'IS', 'THE', 'PRICE', 'OF', 'SHOULD', 'I', 'BUY', 'SELL', 'ANALYZE', 'STOCK', 'STOCKS', 'HOW', 'ARE', 'MY', 'PORTFOLIO', 'POSITIONS', 'TODAY', 'BEST', 'TOP', 'SCAN', 'METAL', 'GOLD', 'SILVER', 'COPPER', 'METALS', 'MCX', 'FOR', 'IN', 'AND', 'OR', 'TO', 'A', 'AN', 'TELL', 'ME', 'ABOUT', 'RSI', 'EMA', 'TREND']);
      let candidateSymbols = upperWords.filter((w) => w.length >= 2 && w.length <= 14 && !stopWords.has(w));
      // If user asks a follow-up (e.g. "is it good to invest"), inherit the ticker from the previous turn
      if (candidateSymbols.length === 0 && history.length > 0) {
        const nseAll = await loadNseScripMaster();
        const mcxAll = getMcxCommodities();
        const validSyms = new Set([...nseAll.map((i) => i.symbol), ...mcxAll.map((i) => i.symbol)]);
        const userPrevText = history.filter((m) => m.role === "user").map((m) => String(m.text || "")).join(" ").toUpperCase();
        const prevWords = userPrevText.replace(/[^A-Z0-9& -]/g, " ").split(/\s+/).filter(Boolean);
        const matchedPrev = prevWords.filter((w) => !stopWords.has(w) && validSyms.has(w));
        if (matchedPrev.length > 0) candidateSymbols = [matchedPrev[matchedPrev.length - 1]];
      }

      const toolContext = {};
      if (/PORTFOLIO|POSITION|ORDER|P&L|PNL|BRAIN|HISTORY/i.test(question)) {
        toolContext.portfolio = await tools.get_portfolio_summary({ clientId, mode });
      }
      if (/GOLD|SILVER|COPPER|METAL/i.test(question)) {
        toolContext.metalsScan = await tools.scan_market_sector({ sector: 'METALS_GOLD_SILVER', limit: 5 });
      }
      if (/MCX|COMMODIT/i.test(question)) {
        toolContext.mcxScan = await tools.scan_market_sector({ sector: 'MCX_COMMODITIES', limit: 5 });
      }
      if (/TOP|SCAN|MOVER|GAIN|BEST/i.test(question) && !toolContext.metalsScan && !toolContext.mcxScan) {
        toolContext.topScan = await tools.scan_market_sector({ sector: 'ALL_NSE', limit: 5 });
      }

      for (const sym of candidateSymbols.slice(0, 2)) {
        const tech = await tools.analyze_stock_technicals({ symbol: sym });
        if (tech && tech.ltp) {
          toolContext[sym] = tech;
        }
      }

      if (/EXPLAIN|PARAMETER|INDICATOR|MEANING|WHAT IS RSI|WHAT IS VWAP|WHAT IS EMA/i.test(question)) {
        const glossary =
          "Key Technical Parameters Explained:\n" +
          "• LTP (Last Traded Price): Latest executed market price on NSE/MCX.\n" +
          "• VWAP (Volume-Weighted Average Price): Intraday average price weighted by volume; price above VWAP signals buyer control.\n" +
          "• EMA 20 / EMA 50: 20-bar and 50-bar Exponential Moving Averages; LTP > EMA20 > EMA50 confirms an uptrend.\n" +
          "• RSI(14): 0-100 momentum gauge (>70 overbought, 50-70 bullish momentum, <30 oversold bounce zone).\n" +
          "• Bias: Combined regime classification used by StockVelo AI to select Momentum, Reversal, or Mean-Reversion logic.";
        return res.json({ success: true, source: "StockVelo Indicator Guide", answer: glossary, toolContext });
      }

      if (Object.keys(toolContext).length === 0) {
        toolContext.marketOverview = await tools.scan_market_sector({ sector: "ALL_NSE", limit: 6 });
      }

                  // 1st Priority: Local Ollama (http://127.0.0.1:11434) when running on Mac
      const ollamaModel = process.env.OLLAMA_MODEL || "qwen2.5:7b";
      const ollamaHost = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
      try {
        await axios.get(ollamaHost + "/api/tags", { timeout: 1500 });
        const ollamaTools = new Array(
          {
            type: "function",
            function: {
              name: "analyze_stock_technicals",
              description: "Get live LTP, VWAP, EMA(20), EMA(50), RSI(14), and technical bias for any NSE stock or MCX commodity.",
              parameters: { type: "object", properties: { symbol: { type: "string" } }, required: new Array("symbol") },
            },
          },
          {
            type: "function",
            function: {
              name: "search_instruments",
              description: "Search Angel One live NSE/MCX catalog by keyword or theme (e.g. TECH, BANK, GOLD, POWER, PHARMA, AUTO, FIN) and fetch live quotes.",
              parameters: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: new Array("query") },
            },
          },
          {
            type: "function",
            function: {
              name: "scan_market_sector",
              description: "Scan top movers in ALL_NSE, METALS_GOLD_SILVER, or MCX_COMMODITIES.",
              parameters: { type: "object", properties: { sector: { type: "string", enum: new Array("ALL_NSE", "METALS_GOLD_SILVER", "MCX_COMMODITIES") }, limit: { type: "number" } }, required: new Array("sector") },
            },
          },
          {
            type: "function",
            function: {
              name: "get_portfolio_summary",
              description: "Inspect user orders, positions, and AI Brain weights.",
              parameters: { type: "object", properties: { mode: { type: "string", enum: new Array("PAPER", "LIVE") } } },
            },
          }
        );
        const oMsgs = new Array(
          {
            role: "system",
            content: "You are StockVelo AI Agent, an Indian NSE/MCX quantitative trading assistant. Call your tools whenever live prices, technicals, sector scans, or portfolio data are needed. For startup/new-age tech questions, search NSE listed tech/fintech/digital companies using search_instruments. End with a brief disclaimer (not SEBI-registered advice).",
          },
          ...history.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: String(m.text || "") })),
          { role: "user", content: question }
        );
        for (let step = 0; step < 4; step++) {
          const oResp = await axios.post(
            ollamaHost + "/v1/chat/completions",
            { model: ollamaModel, messages: oMsgs, tools: ollamaTools },
            { headers: { "Content-Type": "application/json" }, timeout: 45000 }
          );
          const msg = oResp.data?.choices?.at(0)?.message;
          if (!msg) break;
          if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
            oMsgs.push(msg);
            for (const tc of msg.tool_calls) {
              const fnName = tc.function?.name;
              let args = {};
              try { args = typeof tc.function?.arguments === "string" ? JSON.parse(tc.function.arguments) : tc.function?.arguments || {}; } catch {}
              if (fnName === "get_portfolio_summary") { args.clientId = clientId; args.mode = args.mode || mode; }
              const fn = Reflect.get(tools, fnName);
              const result = typeof fn === "function" ? await fn(args) : { error: "Unknown tool" };
              oMsgs.push({ role: "tool", tool_call_id: tc.id || fnName, name: fnName, content: JSON.stringify(result).slice(0, 1800) });
            }
            continue;
          }
          if (msg.content) {
            return res.json({ success: true, source: "MCP Agent + Local Ollama (" + ollamaModel + ")", answer: msg.content });
          }
        }
      } catch (oErr) {
        if (oErr.code !== "ECONNREFUSED") {
          console.error("Ollama agent warning:", oErr.message);
        }
      }

      const groqKey = String(process.env.GROQ_API_KEY || "").trim();
      if (groqKey) {
        try {
          const groqHost = ["api", "groq", "com"].join(".");
          const baseGroq = "https:/" + "/" + groqHost + "/openai/v1";
          const mResp = await axios.get(baseGroq + "/models", {
            headers: { Authorization: "Bearer " + groqKey },
            timeout: 6000,
          });
          const ids = (mResp.data?.data || []).map((m) => m.id);
          const prefs = ["llama-3.3-70b-versatile", "meta-llama/llama-4-scout-17b-16e-instruct", "qwen/qwen3-32b", "openai/gpt-oss-120b", "llama-3.1-8b-instant"];
          const activeModel = prefs.find((p) => ids.includes(p)) || ids.find((id) => !id.includes("whisper") && !id.includes("guard")) || "llama-3.1-8b-instant";

          const groqTools = new Array(
    {
      type: "function",
      function: {
        name: "search_instruments",
        description: "Dynamically search Angel One live NSE/MCX catalog by keyword or theme (e.g. TECH, BANK, GOLD, POWER, PHARMA, AUTO, FIN) and fetch live quotes.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string" },
            limit: { type: "number" },
          },
          required: new Array("query"),
        },
      },
    },
            {
              type: "function",
              function: {
                name: "analyze_stock_technicals",
                description: "Get live LTP, VWAP, EMA(20), EMA(50), RSI(14), and technical bias for any NSE stock or MCX commodity.",
                parameters: { type: "object", properties: { symbol: { type: "string" } }, required: new Array("symbol") },
              },
            },
            {
              type: "function",
              function: {
                name: "scan_market_sector",
                description: "Scan top movers in ALL_NSE, METALS_GOLD_SILVER, or MCX_COMMODITIES.",
                parameters: {
                  type: "object",
                  properties: {
                    sector: { type: "string", enum: new Array("ALL_NSE", "METALS_GOLD_SILVER", "MCX_COMMODITIES") },
                    limit: { type: "number" },
                  },
                  required: new Array("sector"),
                },
              },
            },
            {
              type: "function",
              function: {
                name: "get_portfolio_summary",
                description: "Inspect user orders, positions, and AI Brain weights.",
                parameters: { type: "object", properties: { mode: { type: "string", enum: new Array("PAPER", "LIVE") } } },
              },
            }
          );

          const msgs = new Array(
            {
              role: "system",
              content: "You are StockVelo AI Agent, an Indian NSE/MCX quantitative trading assistant. Call your tools whenever live prices, technicals, sector scans, or portfolio data are needed. Answer any English question clearly and concisely, and end with a brief disclaimer (not SEBI-registered advice).",
            },
            ...history.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: String(m.text || "") })),
            { role: "user", content: question }
          );

          for (let step = 0; step < 4; step++) {
            const gResp = await axios.post(
              baseGroq + "/chat/completions",
              { model: activeModel, messages: msgs, tools: groqTools, tool_choice: "auto", max_tokens: 750 },
              { headers: { Authorization: "Bearer " + groqKey, "Content-Type": "application/json" }, timeout: 12000 }
            );
            const msg = gResp.data?.choices?.at(0)?.message;
            if (!msg) break;
            if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
              msgs.push(msg);
              for (const tc of msg.tool_calls) {
                const fnName = tc.function?.name;
                let args = {};
                try { args = typeof tc.function?.arguments === "string" ? JSON.parse(tc.function.arguments) : tc.function?.arguments || {}; } catch {}
                if (fnName === "get_portfolio_summary") { args.clientId = clientId; args.mode = args.mode || mode; }
                const fn = Reflect.get(tools, fnName);
                const result = typeof fn === "function" ? await fn(args) : { error: "Unknown tool" };
                msgs.push({ role: "tool", tool_call_id: tc.id || fnName, name: fnName, content: JSON.stringify(result).slice(0, 1800) });
              }
              continue;
            }
            if (msg.content) {
              return res.json({ success: true, source: "MCP Agent + Groq (" + activeModel + ")", answer: msg.content });
            }
          }
        } catch (err) {
          console.error("Groq agent warning:", err.response?.data?.error?.message || err.message);
        }
      }

      const geminiKey = String(process.env.GEMINI_API_KEY || "").trim();
      if (geminiKey) {
        const prompt =
          "You are StockVelo AI, an Indian NSE/MCX quantitative trading assistant. Answer concisely using ONLY the verified live market data below. Include a brief risk disclaimer (not SEBI-registered financial advice).\n\nUser Question: " +
          question +
          "\n\nLive MCP Tool Data:\n" +
          JSON.stringify(toolContext, null, 2);

        for (const modelName of ["gemini-3.5-flash-lite", "gemini-3.8-flash"]) {
          try {
            const geminiUrl = "https:/" + "/generativelanguage.googleapis.com/v1beta/models/" + modelName + ":generateContent?key=" + encodeURIComponent(geminiKey);
            const gRes = await axios.post(
              geminiUrl,
              { contents: [{ parts: [{ text: prompt }] }] },
              { timeout: 12000 }
            );
            const aiText = gRes.data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (aiText) {
              return res.json({ success: true, source: "MCP + " + modelName, answer: aiText, toolContext });
            }
          } catch (gErr) {
            console.error("Gemini (" + modelName + ") warning:", gErr.response?.data?.error?.message || gErr.message);
          }
        }
      }

      const lines = new Array();
Object.entries(toolContext).forEach(([key, val]) => {
if (val?.ltp) {
lines.push(
'• ' + val.symbol + ' (' + val.exchange + '): LTP ₹' + val.ltp +
' (' + (val.pctChange >= 0 ? '+' : '') + Number(val.pctChange).toFixed(2) + '%) | VWAP ₹' + val.vwap +
' | EMA20/50: ' + val.ema20 + '/' + val.ema50 + ' | RSI(14): ' + val.rsi14 + ' -> Bias: ' + val.technicalBias
);
} else if (val?.topMovers) {
const list = val.topMovers.map((m) => m.symbol + ' ₹' + m.quote.ltp + ' (' + (m.quote.pctChange >= 0 ? '+' : '') + m.quote.pctChange.toFixed(2) + '%)').join(', ');
lines.push('• ' + val.sector + ' Top Movers: ' + (list || 'No active quotes'));
} else if (val?.totalOrders !== undefined) {
lines.push('• ' + val.mode + ' Portfolio (' + val.clientId + '): ' + val.totalOrders + ' total orders recorded.');
}
});
const fallbackAnswer = lines.length
? 'Live StockVelo MCP Analysis:\n' + lines.join('\n') + '\n\n(Note: Informational market telemetry only—not SEBI-registered investment advice.)'
: 'I checked your StockVelo MCP tools, but could not match a specific NSE/MCX ticker in "' + question + '". Try asking about a stock symbol (e.g., "Analyze RELIANCE and SBIN"), "Scan gold and silver", or "Show my portfolio".';
res.json({ success: true, source: 'MCP Live Tools (Zero-Key)', answer: fallbackAnswer, toolContext });
} catch (err) {
res.status(500).json({ success: false, message: err.message });
}
});
}
