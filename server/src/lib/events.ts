/** SSE hub untuk dashboard real-time (FR-DSH-01). */
type Client = { id: number; controller: ReadableStreamDefaultController<Uint8Array>; channels: Set<string> };

let nextId = 1;
const clients = new Map<number, Client>();
const encoder = new TextEncoder();

export function subscribe(controller: ReadableStreamDefaultController<Uint8Array>, channels: string[]): () => void {
  const id = nextId++;
  const client: Client = { id, controller, channels: new Set(channels) };
  clients.set(id, client);
  return () => clients.delete(id);
}

export function publish(event: string, data: unknown, channels: string[] = ["all"]) {
  const payload = encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  for (const client of clients.values()) {
    const relevant = channels.some((c) => client.channels.has(c) || client.channels.has("all"));
    if (!relevant) continue;
    try { client.controller.enqueue(payload); } catch { clients.delete(client.id); }
  }
}

export function clientCount(): number {
  return clients.size;
}
