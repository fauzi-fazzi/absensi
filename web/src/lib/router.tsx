/** Router hash sederhana (tanpa dependensi) + navigasi. */
import React, { useEffect, useState, createContext, useContext } from "react";

export function currentPath(): string {
  const h = window.location.hash.replace(/^#/, "");
  return (h.split("?")[0]) || "/";
}

export function currentQuery(): URLSearchParams {
  const h = window.location.hash.replace(/^#/, "");
  const i = h.indexOf("?");
  return new URLSearchParams(i >= 0 ? h.slice(i + 1) : "");
}

export function navigate(path: string, replace = false) {
  if (replace) window.location.replace(`#${path}`);
  else window.location.hash = path;
}

export function useRoute(): { path: string; parts: string[]; query: URLSearchParams } {
  const [state, setState] = useState({ path: currentPath(), query: currentQuery() });
  useEffect(() => {
    const onChange = () => { setState({ path: currentPath(), query: currentQuery() }); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return { path: state.path, parts: state.path.split("/").filter(Boolean), query: state.query };
}

export function Link({ to, className, children, onClick, ...rest }: { to: string; className?: string; children: React.ReactNode; onClick?: () => void } & React.HTMLAttributes<HTMLAnchorElement>) {
  return (
    <a href={`#${to}`} className={className} onClick={() => onClick?.()} {...rest}>
      {children}
    </a>
  );
}

export function matchRoute(path: string, pattern: string): Record<string, string> | null {
  const p = path.split("/").filter(Boolean);
  const q = pattern.split("/").filter(Boolean);
  if (p.length !== q.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < q.length; i++) {
    if (q[i].startsWith(":")) params[q[i].slice(1)] = decodeURIComponent(p[i]);
    else if (q[i] !== p[i]) return null;
  }
  return params;
}

const ToastCtx = createContext<{ toast: (msg: string, type?: "info" | "success" | "error" | "warning") => void }>({ toast: () => {} });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string; type: string }[]>([]);
  const toast = (msg: string, type = "info") => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { id, msg, type }]);
    setTimeout(() => setItems((prev) => prev.filter((i) => i.id !== id)), 4200);
  };
  return (
    <ToastCtx.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm">
        {items.map((i) => (
          <div key={i.id} className={`fade-up rounded-lg px-4 py-2.5 text-sm text-white shadow-lg ${
            i.type === "success" ? "bg-emerald-600" : i.type === "error" ? "bg-red-600" : i.type === "warning" ? "bg-amber-600" : "bg-slate-800"
          }`}>{i.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
