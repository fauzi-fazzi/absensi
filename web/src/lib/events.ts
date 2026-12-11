/** Hook SSE untuk pembaruan real-time (FR-DSH-01). */
import { useEffect, useRef } from "react";
import { authStore, refreshAccessToken } from "./api";

export function useEvents(handler: (event: string, data: any) => void, deps: any[] = [], enabled = true) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let closed = false;
    (async () => {
      while (!closed) {
        try {
          const res = await fetch("/api/events", {
            headers: authStore.access ? { authorization: `Bearer ${authStore.access}` } : {},
            signal: controller.signal,
          });
          if (res.status === 401) {
            const ok = await refreshAccessToken();
            if (ok) continue; // ulang dengan access token baru
            // Refresh gagal karena jaringan: token masih ada, coba lagi nanti.
            if (authStore.refresh) {
              await new Promise((r) => setTimeout(r, 5000));
              continue;
            }
            break; // sesi dibersihkan AuthProvider
          }
          if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`);
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (!closed) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const chunks = buffer.split("\n\n");
            buffer = chunks.pop() ?? "";
            for (const chunk of chunks) {
              const eventLine = chunk.split("\n").find((l) => l.startsWith("event: "));
              const dataLine = chunk.split("\n").find((l) => l.startsWith("data: "));
              if (!eventLine || !dataLine) continue;
              const event = eventLine.slice(7).trim();
              try { handlerRef.current(event, JSON.parse(dataLine.slice(6))); } catch { /* abaikan */ }
            }
          }
        } catch {
          if (closed || controller.signal.aborted) break;
        }
        await new Promise((r) => setTimeout(r, 5000));
      }
    })();
    return () => { closed = true; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled]);
}
