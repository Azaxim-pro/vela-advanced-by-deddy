// Compact order book ladder for the Terminal Trading workspace.
// REST-polls Binance depth; pauses while the tab is hidden and on unmount.
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { MarketType } from '../types/market';
import { fetchOrderBookDepth, type DepthSnapshot } from '../services/binanceDepth';

interface OrderBookPanelProps {
  symbol: string;
  market: MarketType;
  pricePrecision: number;
  pollMs?: number;
  rowsPerSide?: number;
}

interface LadderState {
  snapshot: DepthSnapshot | null;
  status: 'loading' | 'live' | 'stale' | 'error';
  message: string | null;
}

const LADDER_ROWS = 9;

function fmtPrice(value: number, precision: number): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision });
}

function fmtQty(value: number): string {
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (value >= 1) return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '.000');
  return value.toFixed(4);
}

export const OrderBookPanel: React.FC<OrderBookPanelProps> = ({
  symbol,
  market,
  pricePrecision,
  pollMs = 1600,
  rowsPerSide = LADDER_ROWS,
}) => {
  const [state, setState] = useState<LadderState>({ snapshot: null, status: 'loading', message: null });
  const pollAbortRef = useRef<AbortController | null>(null);
  const disposedRef = useRef(false);
  const marketKey = `${symbol}|${market}`;

  useEffect(() => {
    disposedRef.current = false;
    setState({ snapshot: null, status: 'loading', message: null });

    const poll = async () => {
      if (disposedRef.current || document.hidden) return;
      pollAbortRef.current?.abort();
      const controller = new AbortController();
      pollAbortRef.current = controller;
      try {
        const snapshot = await fetchOrderBookDepth(symbol, market, 20, controller.signal);
        if (disposedRef.current || controller.signal.aborted) return;
        setState({ snapshot, status: 'live', message: null });
      } catch (err) {
        if (disposedRef.current || controller.signal.aborted) return;
        const reason = err instanceof Error && err.name === 'AbortError'
          ? null
          : err instanceof Error
            ? err.message
            : 'DEPTH_UNAVAILABLE';
        setState((prev) => ({
          snapshot: prev.snapshot,
          status: prev.snapshot ? 'stale' : 'error',
          message: reason,
        }));
      }
    };

    void poll();
    const timer = window.setInterval(poll, pollMs);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      disposedRef.current = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
    };
  }, [marketKey, pollMs, symbol, market]);

  const snapshot = state.snapshot;
  const bestBid = snapshot?.bids[0]?.price ?? 0;
  const bestAsk = snapshot?.asks[0]?.price ?? 0;
  const mid = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : 0;
  const spreadPct = mid > 0 ? ((bestAsk - bestBid) / mid) * 100 : 0;

  const maxQty = snapshot
    ? Math.max(
        ...snapshot.bids.slice(0, rowsPerSide).map((l) => l.qty),
        ...snapshot.asks.slice(0, rowsPerSide).map((l) => l.qty)
      )
    : 0;

  const renderRows = (levels: DepthSnapshot['bids'], side: 'bid' | 'ask', reverse: boolean) => {
    const rows = reverse ? levels.slice(0, rowsPerSide).slice().reverse() : levels.slice(0, rowsPerSide);
    return rows.map((level) => (
      <div key={`${side}-${level.price}`} className={`pm-ob-row is-${side}`}>
        <span
          className="pm-ob-bar"
          style={{ width: `${maxQty > 0 ? Math.min(100, (level.qty / maxQty) * 100) : 0}%` }}
        />
        <span className={`pm-ob-price is-${side}`}>{fmtPrice(level.price, pricePrecision)}</span>
        <span className="pm-ob-qty">{fmtQty(level.qty)}</span>
        <span className="pm-ob-total">{fmtQty(level.qty * level.price)}</span>
      </div>
    ));
  };

  return (
    <section className="pm-orderbook" aria-label="Order book">
      <header className="pm-orderbook-head">
        <strong>Order Book</strong>
        <span className="pm-orderbook-spread">
          {state.status === 'live' || state.status === 'stale'
            ? `Spread ${spreadPct.toFixed(3)}%`
            : '–'}
        </span>
      </header>
      {!snapshot ? (
        <div className="pm-ob-status">
          {state.status === 'loading' ? (
            <span className="inline-flex items-center gap-2 text-stone-400">
              <RefreshCw size={13} className="animate-spin text-[#EAB354]" /> Memuat order book...
            </span>
          ) : (
            <span className="inline-flex flex-col items-center gap-1.5 text-stone-300">
              <AlertTriangle size={15} className="text-[#EAB354]" />
              <span>Order book tidak tersedia{state.message ? ` (${state.message})` : ''}</span>
              <span className="text-[10px] text-stone-500">Data likuiditas realtime – akan menyambung otomatis.</span>
            </span>
          )}
        </div>
      ) : (
        <div className="pm-orderbook-ladder">
          <div className="pm-ob-headrow">
            <span>Harga (USDT)</span>
            <span className="text-right">Qty</span>
            <span className="text-right">Total</span>
          </div>
          {renderRows(snapshot.asks, 'ask', true)}
          <div className="pm-orderbook-spread pm-ob-mid">
            <span className="pm-ob-mid-label">Mid / Spread</span>
            <span className="text-[#F2F0EB] font-mono tabular-nums">{fmtPrice(mid, pricePrecision)}</span>
            <span className="pm-orderbook-spread font-mono tabular-nums">{spreadPct.toFixed(3)}%</span>
          </div>
          {renderRows(snapshot.bids, 'bid', false)}
        </div>
      )}
    </section>
  );
};
