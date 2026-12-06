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
