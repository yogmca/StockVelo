import React, { useState } from 'react';
const h = React.createElement;

export default function SearchAutocomplete({
  searchQuery, setSearchQuery, searchResults, setSearchResults,
  searching, showDropdown, setShowDropdown, addSearchedInstrument,
  instrumentByToken, tab, placeholder,
}) {
  const [highlightIndex, setHighlightIndex] = useState(0);

  return h('div', { style: { position: 'relative', marginBottom: 14 } },
    h('div', { style: { display: 'flex', gap: 8 } },
      h('input', {
        type: 'text',
        value: searchQuery,
        onFocus: () => searchResults.length > 0 && setShowDropdown(true),
        onBlur: () => setTimeout(() => setShowDropdown(false), 180),
        onChange: (e) => { setSearchQuery(e.target.value); setHighlightIndex(0); },
        onKeyDown: (e) => {
          if (!showDropdown || !searchResults.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightIndex((i) => (i + 1) % searchResults.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightIndex((i) => (i - 1 + searchResults.length) % searchResults.length); }
          else if (e.key === 'Enter') { e.preventDefault(); addSearchedInstrument(searchResults[highlightIndex]); }
          else if (e.key === 'Escape') { setShowDropdown(false); }
        },
        placeholder,
        style: { width: '100%', padding: 9, borderRadius: 6, border: '1px solid #bbb', boxSizing: 'border-box' },
      }),
      searchQuery && h('button', {
        type: 'button',
        onClick: () => { setSearchQuery(''); setSearchResults(new Array()); setShowDropdown(false); },
      }, 'Clear')
    ),
    searching && h('small', { style: { color: '#666' } }, 'Searching NSE catalog...'),
    showDropdown && searchResults.length > 0 && h('div', {
      style: { position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 30, background: '#fff', border: '1px solid #ccc', borderRadius: 6, maxHeight: 250, overflowY: 'auto', boxShadow: '0 6px 16px rgba(0,0,0,0.12)' },
    },
      searchResults.map((item, idx) =>
        h('div', {
          key: item.token,
          onMouseEnter: () => setHighlightIndex(idx),
          onMouseDown: () => addSearchedInstrument(item),
          style: { padding: '9px 12px', borderBottom: '1px solid #eee', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', background: idx === highlightIndex ? '#eef6ff' : '#fff' },
        },
          h('span', null, h('strong', null, item.symbol), ' (' + item.tradingSymbol + ') — ' + item.name),
          h('span', { style: { color: '#0f766e', fontWeight: 600, fontSize: 12 } },
            tab === 'trade' ? 'Select (' + item.token + ')' : instrumentByToken.has(item.token) ? 'In List' : '+ Add (' + item.token + ')'
          )
        )
      )
    )
  );
}
