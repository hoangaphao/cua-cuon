// MQTT 3.1.1 tối giản qua WebSocket (chỉ QoS 0/1 nhận, QoS 0 gửi) — đủ cho app cửa cuốn.
(function (g) {
  const enc = new TextEncoder(), dec = new TextDecoder();

  function chuoi(s) { const b = enc.encode(s); const o = new Uint8Array(b.length + 2); o[0] = b.length >> 8; o[1] = b.length & 255; o.set(b, 2); return o; }
  function noi(...ds) { const n = ds.reduce((a, d) => a + d.length, 0); const o = new Uint8Array(n); let p = 0; for (const d of ds) { o.set(d, p); p += d.length; } return o; }
  function doDai(n) { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; o.push(b); } while (n > 0); return new Uint8Array(o); }
  function goi(dau, than) { return noi(new Uint8Array([dau]), doDai(than.length), than); }

  class MqttMini {
    constructor(url, { clientId, username, password, keepalive = 30 }) {
      Object.assign(this, { url, clientId, username, password, keepalive });
      this.dangNghe = {}; this.idGoi = 1; this.dem = new Uint8Array(0); this.daNoi = false;
      this.onConnect = () => {}; this.onClose = () => {}; this.onMessage = () => {};
    }
    connect() {
      const ws = this.ws = new WebSocket(this.url, ['mqtt']);
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        let co = 0x02; const tai = [chuoi(this.clientId)];
        if (this.username) { co |= 0x80; tai.push(chuoi(this.username)); }
        if (this.password) { co |= 0x40; tai.push(chuoi(this.password)); }
        const bien = noi(chuoi('MQTT'), new Uint8Array([4, co, this.keepalive >> 8, this.keepalive & 255]));
        ws.send(goi(0x10, noi(bien, ...tai)));
      };
      ws.onmessage = (e) => { this.dem = noi(this.dem, new Uint8Array(e.data)); this._doc(); };
      ws.onclose = () => { const co = this.daNoi; this.daNoi = false; clearInterval(this.tim); this.onClose(co); };
      ws.onerror = () => {};
    }
    _doc() {
      for (;;) {
        const d = this.dem; if (d.length < 2) return;
        let n = 0, nhan = 1, i = 1, b;
        do { if (i >= d.length) return; b = d[i++]; n += (b & 127) * nhan; nhan *= 128; } while (b & 128);
        if (d.length < i + n) return;
        const loai = d[0] >> 4, co = d[0] & 15, than = d.subarray(i, i + n);
        this.dem = d.slice(i + n);
        if (loai === 2) { // CONNACK
          if (than[1] === 0) {
            this.daNoi = true;
            this.tim = setInterval(() => this.ws.readyState === 1 && this.ws.send(new Uint8Array([0xC0, 0])), this.keepalive * 800);
            this.onConnect();
          } else { this.loi = 'Máy chủ từ chối đăng nhập (mã ' + than[1] + ')'; this.ws.close(); }
        } else if (loai === 3) { // PUBLISH
          const qos = (co >> 1) & 3; const dt = (than[0] << 8) | than[1];
          const chuDe = dec.decode(than.subarray(2, 2 + dt)); let p = 2 + dt;
          if (qos > 0) { const id = than.subarray(p, p + 2); p += 2; this.ws.send(noi(new Uint8Array([0x40, 2]), id)); }
          this.onMessage(chuDe, dec.decode(than.subarray(p)));
        }
      }
    }
    subscribe(chuDe) {
      const id = this.idGoi++ & 0xffff;
      this.ws.send(goi(0x82, noi(new Uint8Array([id >> 8, id & 255]), chuoi(chuDe), new Uint8Array([0]))));
    }
    publish(chuDe, tin) { this.ws.send(goi(0x30, noi(chuoi(chuDe), enc.encode(tin)))); }
    end() { try { this.ws.send(new Uint8Array([0xE0, 0])); this.ws.close(); } catch (e) {} }
  }
  g.MqttMini = MqttMini;
})(typeof window !== 'undefined' ? window : globalThis);
