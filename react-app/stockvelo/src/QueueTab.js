import React, { useMemo } from "react";
import { computeIndicators, evaluateStrategySignal, scoreTradeSetup } from "./strategyEngine";
const h = React.createElement;
const top5HoldMap = {};
export default function QueueTab({ marketSector, instruments, liveTicks, priceHistoryRef, openPositions, algoConfig, productType, strategyType, aiBrain }) {
  const niftyPct = Number((liveTicks["99926000"] || {}).pctChange || 0);
  const readyQueue = useMemo(() => {
    const openSet = new Set((openPositions || []).map((p) => String(p.token)));
    const selectedSet = new Set((algoConfig.selectedTokens || []).map((t) => String(t)));
    const canShort = Boolean(algoConfig.allowShortSell) && productType === "INTRADAY";
    const minNse = Number(algoConfig.minNseScore);
    const minMcx = Number(algoConfig.minMcxScore);
    const activeRegime = strategyType === "AI_AUTO_ADAPTIVE" ? "VWAP_PULLBACK" : strategyType;
    const ranked = (instruments || [])
      .filter((inst) => selectedSet.has(String(inst.token)))
      .filter((inst) => !openSet.has(String(inst.token)))
      .filter((inst) => !/(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX|INDIAVIX|BEES|IETF|ETF|LIQUID|BANKNIF|HDFCSILVER|SILVERBEES|GOLDBEES)/i.test(String(inst.symbol || "").toUpperCase()))
      .map((inst) => {
        const tick = liveTicks[inst.token] || {};
        const ltp = Number(tick.ltp || inst.fallbackPrice || 0);
        if (ltp <= 0) return null;
        const _hist = priceHistoryRef?.current?.[inst.token] || []; if (_hist.length < Number(algoConfig.minWarmupBars)) return null; const ind = computeIndicators(_hist, tick, ltp);
        const isMcx = String(inst.exchange || "").toUpperCase() === "MCX" || /^(GOLD|SILVER|CRUDEOIL|NATURALGAS|COPPER|ZINC|ALUMINIUM|LEAD)/i.test(String(inst.symbol || ""));
        const minReq = isMcx ? minMcx : minNse;
        const sig = evaluateStrategySignal({ strategyType: activeRegime, ind, tick: { ...tick, symbol: inst.symbol, exchange: inst.exchange }, pos: null, config: algoConfig, canShort });
        if (!sig || sig.isExit || (sig.action !== "BUY" && sig.action !== "SELL")) return null;
        const sc = scoreTradeSetup({ strategyType: activeRegime, productType, config: algoConfig, ind, tick: { ...tick, symbol: inst.symbol, exchange: inst.exchange }, pos: null, canShort, niftyPct, aiBrain });
        const side = sig.action === "SELL" ? "SHORT" : "LONG";
        const effectiveScore = sig.action === "SELL" ? sc.shortScore : sc.longScore;
        if (sc.isDailyTrendExhausted || effectiveScore < minReq) return null;
        if ((side === "LONG" && sc.shortScore > sc.longScore) || (side === "SHORT" && sc.longScore > sc.shortScore)) return null;
        return {
          token: inst.token, symbol: inst.symbol, exchange: isMcx ? "MCX" : (inst.exchange || "NSE"),
          ltp, pctChange: Number(tick.pctChange || 0), imbalance: Number(tick.buySellImbalance || 0), rsi: ind.rsi14,
          score: effectiveScore, longScore: sc.longScore, shortScore: sc.shortScore, preferredSide: side,
          signalReason: sig.reason, reasons: sc.reasons
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .slice(0, 25);
    const nowT = Date.now(), curTop = new Set(ranked.slice(0, 5).map((x) => String(x.token)));
    Object.keys(top5HoldMap).forEach((k) => { if (!curTop.has(k)) delete top5HoldMap[k]; });
    ranked.slice(0, 5).forEach((x) => { const k = String(x.token); if (!top5HoldMap[k]) top5HoldMap[k] = { since: nowT }; });
    return ranked.map((x) => { const hi = top5HoldMap[String(x.token)]; return { ...x, holdSec: hi ? Math.max(1, Math.round((nowT - hi.since) / 1000)) : 0 }; });
  }, [instruments, liveTicks, priceHistoryRef, openPositions, algoConfig, productType, strategyType, niftyPct, aiBrain]);
  const maxOpen = Number(algoConfig.maxOpenPositions);
  const slotsOpen = Math.max(0, maxOpen - (openPositions || []).length);
  const top5 = readyQueue.slice(0, 5);
  return h("div", null,
    h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, padding: 12, background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" } },
      h("div", null,
        h("h3", { style: { margin: 0, fontSize: 16, color: "#0f172a" } }, "Execution-Ready Queue (100% Qualified & In Active Watchlist)"),
        h("div", { style: { fontSize: 12, color: "#475569", marginTop: 2 } }, "Active Slots: ", h("strong", null, (openPositions || []).length + " / " + maxOpen), " · Free Slots: ", h("strong", { style: { color: slotsOpen > 0 ? "#0f766e" : "#b45309" } }, slotsOpen), " · Qualified Ready to Execute: ", h("strong", { style: { color: "#0f766e" } }, readyQueue.length))
      ),
      h("div", { style: { fontSize: 12, fontWeight: 600, padding: "4px 10px", borderRadius: 6, background: readyQueue.length > 0 && slotsOpen > 0 ? "#dcfce7" : "#fef3c7", color: readyQueue.length > 0 && slotsOpen > 0 ? "#166534" : "#92400e" } }, readyQueue.length > 0 ? (slotsOpen > 0 ? readyQueue.length + " READY TO ENTER" : readyQueue.length + " READY · SLOTS FULL") : "0 QUALIFIED IN ACTIVE WATCHLIST")
    ),
    readyQueue.length === 0 ? h("div", { style: { padding: 20, textAlign: "center", background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, color: "#475569", fontSize: 13 } },
      "No stocks in your active 20-token Auto Strategy watchlist currently meet BOTH a live entry trigger and your UI Min Score (", algoConfig.minNseScore, " NSE / ", algoConfig.minMcxScore, " MCX). If entries paused after ", algoConfig.maxConsecutiveLosses, " consecutive losses, click Stop -> Start Auto Strategy."
    ) : h("div", null,
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10, marginBottom: 16 } },
        top5.map((item, idx) => h("div", { key: item.token, style: { padding: 10, borderRadius: 8, border: "2px solid #0d9488", background: "#f0fdfa" } },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 } },
            h("strong", { style: { fontSize: 14, color: "#0f172a" } }, "#" + (idx + 1) + " " + item.symbol),
            h("span", { style: { fontSize: 11, fontWeight: 700, padding: "2px 6px", borderRadius: 4, background: item.preferredSide === "SHORT" ? "#fee2e2" : "#dcfce7", color: item.preferredSide === "SHORT" ? "#991b1b" : "#166534" } }, item.preferredSide + " · " + item.score + "/100")
          ),
          h("div", { style: { fontSize: 12, color: "#334155" } }, "LTP: ₹" + item.ltp.toFixed(2) + " (", h("span", { style: { color: item.pctChange >= 0 ? "#0f766e" : "#c62828", fontWeight: 600 } }, (item.pctChange >= 0 ? "+" : "") + item.pctChange.toFixed(2) + "%"), ")"),
          h("div", { style: { fontSize: 11, color: "#475569", marginTop: 3 } }, "L:" + item.longScore + " / S:" + item.shortScore + " · Book: " + (item.imbalance >= 0 ? "+" : "") + item.imbalance.toFixed(0) + "% · RSI: " + item.rsi.toFixed(0)),
          h("div", { style: { fontSize: 11, fontWeight: 600, color: "#0f766e", marginTop: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, "⚡ READY · Held " + item.holdSec + "s · " + item.reasons.slice(0, 2).join(" · "))
        ))
      ),
      h("div", { style: { overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: 8 } },
        h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: 12.5 } },
          h("thead", null, h("tr", { style: { background: "#f1f5f9", textAlign: "left", borderBottom: "1px solid #cbd5e1" } }, ["Rank", "Symbol", "Side", "Score (L / S)", "LTP", "% Chg", "Order Book", "RSI", "Signals", "Status"].map((col) => h("th", { key: col, style: { padding: "8px 10px", fontWeight: 600, color: "#334155" } }, col)))),
          h("tbody", null, readyQueue.map((item, idx) => h("tr", { key: item.token, style: { borderBottom: "1px solid #f1f5f9", background: "#f0fdfa" } },
            h("td", { style: { padding: "8px 10px", fontWeight: 700 } }, "#" + (idx + 1)),
            h("td", { style: { padding: "8px 10px", fontWeight: 700 } }, item.symbol, h("span", { style: { fontSize: 10, color: "#64748b", marginLeft: 4 } }, item.exchange)),
            h("td", { style: { padding: "8px 10px" } }, h("span", { style: { padding: "2px 6px", borderRadius: 4, fontWeight: 700, fontSize: 11, background: item.preferredSide === "SHORT" ? "#fee2e2" : "#dcfce7", color: item.preferredSide === "SHORT" ? "#991b1b" : "#166534" } }, item.preferredSide)),
            h("td", { style: { padding: "8px 10px", fontWeight: 700 } }, item.score + "/100 ", h("span", { style: { fontWeight: 400, color: "#64748b" } }, "(L:" + item.longScore + "/S:" + item.shortScore + ")")),
            h("td", { style: { padding: "8px 10px" } }, "₹" + item.ltp.toFixed(2)),
            h("td", { style: { padding: "8px 10px", color: item.pctChange >= 0 ? "#0f766e" : "#c62828", fontWeight: 600 } }, (item.pctChange >= 0 ? "+" : "") + item.pctChange.toFixed(2) + "%"),
            h("td", { style: { padding: "8px 10px", color: item.imbalance >= 0 ? "#0f766e" : "#c62828" } }, (item.imbalance >= 0 ? "+" : "") + item.imbalance.toFixed(0) + "%"),
            h("td", { style: { padding: "8px 10px" } }, item.rsi.toFixed(1)),
            h("td", { style: { padding: "8px 10px", color: "#475569" } }, item.signalReason + " | " + item.reasons.slice(0, 2).join(", ")),
            h("td", { style: { padding: "8px 10px", color: "#0f766e", fontWeight: 700 } }, slotsOpen > 0 ? "⚡ READY TO ENTER" : "⚡ READY · QUEUED")
          )))
        )
      )
    )
  );
}
