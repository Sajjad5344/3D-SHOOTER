/* eslint-disable @typescript-eslint/no-explicit-any */
export type Msg = { t: string; from?: string; to?: string; [k: string]: any };

export class Net {
  ws: WebSocket;
  id = "";
  hostId = "";
  onMessage: (m: Msg) => void = () => {};
  onClose: () => void = () => {};

  private constructor(ws: WebSocket) {
    this.ws = ws;
  }

  get isHost() {
    return this.id === this.hostId;
  }

  static connect(address: string): Promise<Net> {
    return new Promise((resolve, reject) => {
      let url = address.trim().replace(/^https?:\/\//, "").replace(/^wss?:\/\//, "").replace(/\/.*$/, "");
      if (!url.includes(":")) url += ":3000";
      let ws: WebSocket;
      try {
        ws = new WebSocket(`ws://${url}/ws`);
      } catch (e) {
        reject(e);
        return;
      }
      const net = new Net(ws);
      const timer = setTimeout(() => { ws.close(); reject(new Error("timeout")); }, 5000);
      ws.onmessage = (ev) => {
        let m: Msg;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === "welcome") {
          clearTimeout(timer);
          net.id = m.id;
          net.hostId = m.hostId;
          resolve(net);
          return;
        }
        net.onMessage(m);
      };
      ws.onerror = () => { clearTimeout(timer); reject(new Error("connection failed")); };
      ws.onclose = () => { clearTimeout(timer); net.onClose(); };
    });
  }

  send(m: Msg) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  close() {
    this.onClose = () => {};
    this.onMessage = () => {};
    this.ws.close();
  }
}
