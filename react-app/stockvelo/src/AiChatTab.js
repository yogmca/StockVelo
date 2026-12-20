import React, { useState } from 'react';

const h = React.createElement;

export default function AiChatTab({ apiBase, tradingMode, angelClientId }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      source: 'StockVelo MCP Server',
      text: 'Ask me about any NSE stock or MCX commodity (e.g., "Analyze RELIANCE and TATASTEEL", "Scan gold and silver", "Scan MCX commodities", or "Show my portfolio").',
    },
  ]);

  const sendQuestion = async (promptText) => {
    const q = String(promptText || question).trim();
    if (!q || loading) return;
    setMessages((prev) => [...prev, { role: 'user', text: q }].slice(-16));
    setQuestion('');
    setLoading(true);
    try {
      const res = await fetch(apiBase + '/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(angelClientId ? { 'x-angel-client-id': angelClientId } : {}),
        },
        body: JSON.stringify({ question: q, mode: tradingMode, history: messages.slice(-4) }),
      });
      const data = await res.json();
      setMessages((prev) =>
        [
          ...prev,
          {
            role: 'assistant',
            source: data.source || 'MCP Live Tools',
            text: data.answer || data.message || 'No response received.',
          },
        ].slice(-16)
      );
    } catch (err) {
      setMessages((prev) =>
        [...prev, { role: 'assistant', source: 'Error', text: 'Backend unreachable: ' + err.message }].slice(-16)
      );
    } finally {
      setLoading(false);
    }
  };

  const quickChips = [
    'Analyze RELIANCE and SBIN',
    'Scan gold and silver',
    'Scan MCX commodities',
    'Show my portfolio',
  ];

  const quickPrompts = [
    { label: 'Next-Day Intraday & IPO Watch', text: 'Build a strict, factual next-day NSE intraday watchlist (9:15 AM IST) using ONLY verified data returned by your MCP tools. EXCLUDE all red/negative stocks (% change < 0). List only stocks trading GREEN (% change > 0) with strong volume/turnover, and include any real announcements from /api/ai/nse-disclosures. NEVER call existing listed stocks IPOs—if no brand-new IPO listing is present in tool data, state None. List ONLY exact symbol, LTP, % change, and volume returned by your tools—do NOT calculate stop-loss or target numbers and NEVER invent tickers like HDFC.' },
    { label: '14-Day Delivery Picks', text: 'Scan top liquid NSE stocks across Banking, IT, Pharma, Auto, and Capital Goods for a 14-day (2-week) delivery holding period. EXCLUDE any stock with negative % change (red day) or falling 5-day trend. Filter strictly for positive % change (> +0.5%), delivery volume > 50%, strong FII/DII institutional holding, LTP > EMA20 > EMA50, and RSI(14) between 50 and 66. For each pick, give an Entry Zone, a -2.0% to -2.5% Stop-Loss, and a +4% to +7% 14-day Target.' },
    { label: 'High FII/DII Accumulation', text: 'Find top liquid NSE stocks trading in the GREEN (% change > +0.3%, EXCLUDE all red/negative stocks) with rising volume and bullish EMA20 > EMA50 alignment for medium-term delivery. Call get_delivery_percentage and get_institutional_holding on the top green candidates.' },
    { label: 'Oversold Quality Rebounds', text: 'Scan quality large-cap NSE stocks with RSI(14) between 30 and 45, high delivery percentage, and institutional support for swing bounce setups.' },
    { label: 'NSE Filings & SDD', text: 'Check latest official NSE corporate announcements (order wins, earnings, approvals) and System-Driven Disclosures (SDD/PIT promoter buying) from /api/ai/nse-disclosures and highlight any green NSE stocks with strong delivery potential.' },
    { label: 'Sector Momentum Leaders', text: 'Which NSE sectors and top 5 stocks are trading in the GREEN (% change > +0.5%), outperforming NIFTY with strong ADX (>25) and institutional turnover? Exclude all negative/red stocks.' }
  ];
  return h('div', { style: { background: '#fff', border: '1px solid #ddd', borderRadius: 6, padding: 14 } },
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
      h('h3', { style: { margin: 0 } }, 'StockVelo AI Market Assistant (MCP Powered)'),
      h('small', { style: { color: '#0f766e', fontWeight: 600 } }, 'Live SmartAPI + 50-Bar Technicals')
    ),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 } },
      quickChips.map((chip) =>
        h('button', {
          key: chip,
          type: 'button',
          onClick: () => sendQuestion(chip),
          style: { fontSize: 12, padding: '4px 10px', borderRadius: 14, border: '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer' },
        }, chip)
      )
    ),
    h('div', {
      style: { maxHeight: 340, overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: 6, padding: 10, background: '#f9fafb', marginBottom: 10 },
    },
      messages.map((m, idx) =>
        h('div', {
          key: idx,
          style: {
            marginBottom: 10,
            padding: 10,
            borderRadius: 6,
            background: m.role === 'user' ? '#dbeafe' : '#ffffff',
            border: '1px solid ' + (m.role === 'user' ? '#93c5fd' : '#e5e7eb'),
            whiteSpace: 'pre-wrap',
            fontSize: 13,
          },
        },
          h('div', { style: { fontSize: 11, fontWeight: 700, color: m.role === 'user' ? '#1e40af' : '#0f766e', marginBottom: 4 } },
            m.role === 'user' ? 'You' : 'StockVelo AI (' + (m.source || 'MCP') + ')'
          ),
          m.text
        )
      )
    ),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 } }, quickPrompts.map((qp) => h('button', { key: qp.label, type: 'button', onClick: () => setQuestion(qp.text), style: { padding: '4px 10px', fontSize: 11, fontWeight: 600, borderRadius: 14, border: '1px solid #cbd5e1', background: '#f1f5f9', color: '#0f172a', cursor: 'pointer' } }, qp.label))),
      h('form', {
      onSubmit: (e) => { e.preventDefault(); sendQuestion(); },
      style: { display: 'flex', gap: 8 },
    },
      h('input', {
        value: question,
        onChange: (e) => setQuestion(e.target.value),
        placeholder: 'Ask about any NSE stock, Gold/Silver/Copper, RSI/EMA, or your portfolio...',
        style: { flex: 1, padding: 9, borderRadius: 4, border: '1px solid #cbd5e1', fontSize: 13 },
      }),
      h('button', {
        type: 'submit',
        disabled: loading,
        style: { background: '#0f766e', color: '#fff', border: 'none', padding: '9px 16px', borderRadius: 4, fontWeight: 700, cursor: 'pointer' },
      }, loading ? 'Analyzing...' : 'Ask AI')
    )
  );
}
