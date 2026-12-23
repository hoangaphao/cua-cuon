'use strict';
const $ = (id) => document.getElementById(id);
const enc = new TextEncoder(), dec = new TextDecoder();
const UUID = {
  dv: '6e7c0001-8a3b-4c3e-9d2a-c0a1c0a1c0a1',
  thuThach: '6e7c0002-8a3b-4c3e-9d2a-c0a1c0a1c0a1',
  lenh: '6e7c0003-8a3b-4c3e-9d2a-c0a1c0a1c0a1',
  kq: '6e7c0004-8a3b-4c3e-9d2a-c0a1c0a1c0a1',
  wifi: '6e7c0005-8a3b-4c3e-9d2a-c0a1c0a1c0a1',   // mạch 3.8+: WiFi đang nối + danh sách quét (mã hoá)
};
const KHOA_SAU_MS = 30000;            // rời app quá 30 giây thì khoá lại
const TEN_LENH = { len: 'LÊN', xuong: 'XUỐNG', dung: 'DỪNG' };

let ghep = JSON.parse(localStorage.getItem('cc.ghep') || 'null');
let pinPhien = null;                  // PIN đã gõ trong phiên này (chỉ nằm trong bộ nhớ)
// 22/12 Phước: chỉ hỏi mã lúc mở app, bấm nút KHÔNG hỏi PIN nữa. Chủ nhà mở khoá đúng PIN (= PIN cửa) thì lưu
// khoá ký lệnh HMAC(bí mật, 'pin|'+PIN) trên máy (cc.kp, không lưu PIN). Mạch báo sai PIN (đã đổi PIN) thì quên khoá.
const coKhoaPin = () => !!(pinPhien || localStorage.getItem('cc.kp'));
async function layKhoaPin() { return pinPhien ? hmac(tuHex(ghep.s), 'pin|' + pinPhien) : tuHex(localStorage.getItem('cc.kp')); }
function nhoKhoaPin(pin) { if (pin && ghep && !laPhu()) hmac(tuHex(ghep.s), 'pin|' + pin).then((k) => localStorage.setItem('cc.kp', hex(k))); }
function quenKhoaPin() { pinPhien = null; localStorage.removeItem('cc.kp'); }
let mqtt = null, trangThai = null, henNoiLai = null, dangTaoMqtt = false;
const bt = { dev: null, thuThach: null, lenh: null, kq: null, wifi: null };
const choKetQua = new Map();
let anLuc = 0, dangKhoa = true;

// ---------- tiện ích ----------
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const tuHex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));
const ngauNhien = (n) => crypto.getRandomValues(new Uint8Array(n));
async function hmac(khoa, tin) {
  const k = await crypto.subtle.importKey('raw', khoa, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(tin)));
}
const dauKiem = async (pin) => hex(await hmac(tuHex(ghep.s), 'kiem|' + pin)).slice(0, 16);
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const tuB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (buf) => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tuB64url = (s) => tuB64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
// Máy chủ nhà giữ bí mật gốc của mạch (ghep.s). Máy phụ (do chủ nhà thêm bằng mã QR) chỉ có
// khoá riêng của nó (ghep.ku) + khoá đọc trạng thái (ghep.e) — chủ nhà xoá là máy đó hết mở được.
const laPhu = () => !!(ghep && ghep.la === 'phu');
const pinMay = async (pin) => hex(await hmac(tuHex(ghep.ku), 'maypin|' + pin)).slice(0, 16);
const rung = (ms) => navigator.vibrate && navigator.vibrate(ms);

function hienMan(id) { for (const m of ['manGhep', 'manKhoa', 'manChinh']) $(m).classList.toggle('an', m !== id); }
let henToast;
function toast(chu, loi) {
  const t = $('toast'); t.textContent = chu; t.classList.toggle('loi', !!loi); t.classList.add('hien');
  clearTimeout(henToast); henToast = setTimeout(() => t.classList.remove('hien'), loi ? 4200 : 2400);
}
function luuGhep() { localStorage.setItem('cc.ghep', JSON.stringify(ghep)); }

// ---------- GHÉP ----------
// Mã máy phụ CC2: [2][id][mã máy 6][khoá máy 32][khoá đọc 32][kênh 10][máy chủ MQTT nếu khác mặc định]
function docMaPhu(s) {
  try {
    const b = tuB64url(s);
    if (b.length < 82 || b[0] !== 2 || b[1] < 1 || b[1] > 8) return null;
    const d = hex(b.slice(2, 8));
    return { la: 'phu', id: b[1], d, ku: hex(b.slice(8, 40)), e: hex(b.slice(40, 72)), t: hex(b.slice(72, 82)),
      h: b.length > 82 ? dec.decode(b.slice(82)) : 'broker.emqx.io', w: 8084, b: 'CuaCuon-' + d.slice(-4).toUpperCase(), ma: 'CC2.' + s };
  } catch (e) { return null; }
}
function docMa(t) {
  t = (t || '').replace(/\s+/g, '');
  const i2 = t.indexOf('CC2.'); if (i2 >= 0) return docMaPhu(t.slice(i2 + 4).match(/^[A-Za-z0-9_-]*/)[0]);
  const i = t.indexOf('CC1.'); if (i < 0) return null;            // nhận cả link ghép lẫn mã trần
  try {
    const j = JSON.parse(dec.decode(tuB64(decodeURIComponent(t.slice(i + 4)))));
    return /^[0-9a-f]{12}$/.test(j.d) && /^[0-9a-f]{64}$/.test(j.s) ? j : null;
  } catch (e) { return null; }
}
function ghepBang(t) {
  const j = docMa(t);
  if (!j) { $('baoGhep').textContent = 'Mã ghép không đúng — chép lại toàn bộ mã.'; return false; }
  ghep = j; luuGhep(); $('oMaGhep').value = ''; batDau(); return true;
}
$('nutGhep').onclick = () => ghepBang($('oMaGhep').value);
// Dán mã hợp lệ vào ô là tự ghép luôn — không cần tìm nút Ghép (bàn phím hay che mất)
$('oMaGhep').addEventListener('input', () => { if (docMa($('oMaGhep').value)) ghepBang($('oMaGhep').value); });
$('nutDan').onclick = async () => {
  try { ghepBang(await navigator.clipboard.readText()); }
  catch (e) { $('baoGhep').textContent = 'Máy không cho đọc bộ nhớ tạm — dùng “Hoặc dán mã bằng tay”.'; }
};
const laIos = /iPhone|iPad|iPod/.test(navigator.userAgent);
const laApp = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function maGhepHienTai() { return laPhu() ? ghep.ma : 'CC1.' + btoa(String.fromCharCode(...enc.encode(JSON.stringify(ghep)))); }

// ---------- KHOÁ / PIN ----------
let pinNhap = '', cheDoPin = 'mo', traPin = null, saiLienTiep = 0, khoaPinDen = 0;
const coSinhHoc = () => !!localStorage.getItem('cc.sinhhoc');

function veBanPhim() {
  const phim = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'trai', '0', 'xoa'];
  $('banPhim').innerHTML = '';
  for (const p of phim) {
    const b = document.createElement('button'); b.className = 'phim';
    if (p === 'xoa') { b.classList.add('chuc'); b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 5H9l-6 7 6 7h12z"/><path d="M17 9l-6 6M11 9l6 6"/></svg>'; b.onclick = () => { pinNhap = pinNhap.slice(0, -1); veCham(); }; }
    else if (p === 'trai') {
      if (cheDoPin === 'dat') {
        if (pinDat1) b.classList.add('trong');
        else { b.classList.add('chuc', 'chu-nho'); b.textContent = 'Tiếp'; b.onclick = tiepDatPin; }
      } else if (cheDoPin === 'xa') { b.classList.add('chuc'); b.textContent = 'Huỷ'; b.onclick = () => xongPin(null); }
      else if (coSinhHoc()) { b.classList.add('chuc'); b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 11v4M8.5 7.5A5 5 0 0117 11v2M7 11a5 5 0 01.4-2M7 14v-1M17 16a10 10 0 01-1 3M12 3a8 8 0 018 8v1M4 13v-2a8 8 0 012-5.3M10 21a12 12 0 002-6"/></svg>'; b.onclick = thuSinhHoc; }
      else b.classList.add('trong');
    } else { b.textContent = p; b.onclick = () => goPhim(p); }
    $('banPhim').appendChild(b);
  }
}
function veCham() {
  const n = Math.max(4, pinNhap.length);
  $('chamPin').innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < pinNhap.length ? 'day' : ''}"></i>`).join('');
}
async function goPhim(d) {
  if (Date.now() < khoaPinDen) { $('baoKhoa').textContent = 'Sai nhiều lần — đợi ' + Math.ceil((khoaPinDen - Date.now()) / 1000) + ' giây'; return; }
  if (pinNhap.length >= 8) return;
  rung(10); pinNhap += d; veCham(); $('baoKhoa').textContent = '';
  clearTimeout(henDung);
  if (cheDoPin === 'dat') {          // đang đặt PIN cho máy này: lần 2 gõ đủ độ dài thì so
    if (pinDat1 && pinNhap.length === pinDat1.length) {
      if (pinNhap === pinDat1) xongDatPin(pinNhap);
      else {
        rung([40, 60, 40]); $('chamPin').classList.remove('lac'); void $('chamPin').offsetWidth; $('chamPin').classList.add('lac');
        pinDat1 = null; batDatPin('Hai lần không giống nhau — đặt lại');
      }
    }
    return;
  }
  if (pinNhap.length < 4) return;
  const dangGo = pinNhap;
  const dich = laPhu() ? ghep.pm : ghep.k;
  // Không có dấu kiểm (hiếm): nhận PIN khi ngừng gõ, mạch sẽ tự kiểm khi gửi lệnh từ xa
  if (!dich) { henDung = setTimeout(() => pinNhap === dangGo && xongPin(dangGo), 1500); return; }
  if ((laPhu() ? await pinMay(dangGo) : await dauKiem(dangGo)) === dich) { if (pinNhap === dangGo) { saiLienTiep = 0; xongPin(dangGo); } return; }
  if (dangGo.length === 8) return saiPin();
  // PIN dài 4–8 số: chỉ báo sai khi đã gõ đủ 8 số hoặc ngừng gõ 1,5 giây
  henDung = setTimeout(() => pinNhap === dangGo && saiPin(), 1500);
}
let henDung;
function saiPin() {
  rung([40, 60, 40]);
  $('chamPin').classList.remove('lac'); void $('chamPin').offsetWidth; $('chamPin').classList.add('lac');
  pinNhap = ''; veCham();
  if (++saiLienTiep >= 5) { khoaPinDen = Date.now() + 30000; saiLienTiep = 0; $('baoKhoa').textContent = 'Sai 5 lần — khoá 30 giây'; }
  else $('baoKhoa').textContent = 'Sai mã PIN';
}
function xongPin(pin) {
  pinNhap = ''; veCham();
  if (cheDoPin === 'xa') { hienMan('manChinh'); const f = traPin; traPin = null; if (pin) { pinPhien = pin; nhoKhoaPin(pin); } f && f(pin); return; }
  moKhoa(pin);
}
function hienKhoa(cheDo, tieuDe, phu) {
  cheDoPin = cheDo; pinNhap = ''; $('baoKhoa').textContent = '';
  $('tieuDeKhoa').textContent = tieuDe || (cheDo === 'xa' ? 'Nhập PIN để mở từ xa' : (laPhu() ? 'Nhập mã PIN của máy này' : 'Nhập mã PIN'));
  $('phuKhoa').textContent = phu || (cheDo === 'xa' ? 'Lệnh đang đi qua Internet' : (coSinhHoc() ? 'hoặc dùng vân tay / khuôn mặt' : 'để mở khoá app'));
  veBanPhim(); veCham(); hienMan('manKhoa');
}
function hoiPinTuXa(tieuDe, phu) { return new Promise((ok) => { traPin = ok; hienKhoa('xa', tieuDe, phu); }); }

// Máy phụ mới vào: tự đặt PIN riêng cho máy này (chỉ lưu dấu kiểm trên máy, không gửi đi đâu)
let pinDat1 = null;
function batDatPin(bao) {
  hienKhoa('dat', pinDat1 ? 'Nhập lại mã PIN' : 'Đặt mã PIN cho máy này',
    pinDat1 ? 'gõ lại đúng mã vừa đặt' : 'Gõ 4–8 số rồi bấm “Tiếp”. Mỗi lần mở app sẽ hỏi mã này.');
  if (bao) $('baoKhoa').textContent = bao;
}
function tiepDatPin() {
  if (pinNhap.length < 4) { $('baoKhoa').textContent = 'Ít nhất 4 số'; return; }
  pinDat1 = pinNhap; batDatPin();
}
async function xongDatPin(pin) {
  ghep.pm = await pinMay(pin); luuGhep(); pinDat1 = null;
  toast('Đã đặt mã PIN cho máy này');
  moKhoa(pin);
}

function khoa() {
  dangKhoa = true; pinPhien = null;
  if (traPin) { const f = traPin; traPin = null; f(null); }
  if (laPhu() && !ghep.pm) { pinDat1 = null; batDatPin(); return; }
  hienKhoa('mo');
  if (coSinhHoc()) setTimeout(thuSinhHoc, 250);
}
function moKhoa(pin) {
  dangKhoa = false; if (pin) { pinPhien = pin; nhoKhoaPin(pin); }
  hienMan('manChinh'); ve();
  ketNoiMqtt();
  if (pin && !coSinhHoc() && !localStorage.getItem('cc.dahoi') && window.PublicKeyCredential) {
    localStorage.setItem('cc.dahoi', '1');
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then((co) => {
      if (co && confirm('Bật mở khoá bằng vân tay / khuôn mặt cho lần sau?')) dangKySinhHoc();
    });
  }
}

// ---------- VÂN TAY / KHUÔN MẶT (WebAuthn, kiểm ngay trên máy) ----------
async function dangKySinhHoc() {
  try {
    const c = await navigator.credentials.create({ publicKey: {
      challenge: ngauNhien(32), rp: { name: 'Cửa cuốn' },
      user: { id: ngauNhien(16), name: 'cua-cuon', displayName: ghep.n || 'Cửa cuốn' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000,
    } });
    localStorage.setItem('cc.sinhhoc', b64(c.rawId));
    toast('Đã bật mở khoá bằng vân tay / khuôn mặt'); veCaiDat();
  } catch (e) { toast('Không bật được: ' + (e.name === 'NotAllowedError' ? 'đã huỷ' : e.message), true); }
}
async function thuSinhHoc() {
  if (!dangKhoa || cheDoPin !== 'mo') return;
  try {
    await navigator.credentials.get({ publicKey: {
      challenge: ngauNhien(32), userVerification: 'required', timeout: 60000,
      allowCredentials: [{ type: 'public-key', id: tuB64(localStorage.getItem('cc.sinhhoc')) }],
    } });
    moKhoa(null);
  } catch (e) { $('baoKhoa').textContent = 'Dùng mã PIN để mở'; }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { anLuc = Date.now(); return; }
  if (ghep && !dangKhoa && Date.now() - anLuc > KHOA_SAU_MS) khoa();
  if (ghep && !dangKhoa && (!mqtt || !mqtt.daNoi)) ketNoiMqtt();
});

// ---------- INTERNET (MQTT) ----------
// Tên kênh và khoá giải mã đều suy ra từ bí mật của mạch (giống hệt bên mạch)
async function chuDeGoc() { return 'cc/' + (laPhu() ? ghep.t : hex(await hmac(tuHex(ghep.s), 'chude')).slice(0, 20)); }
const khoaDoc = async () => (laPhu() ? tuHex(ghep.e) : await hmac(tuHex(ghep.s), 'mahoa'));
async function giaiMa(b64tin) {
  const goi = tuB64(b64tin);
  const k = await crypto.subtle.importKey('raw', await khoaDoc(), 'AES-GCM', false, ['decrypt']);
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: goi.slice(0, 12) }, k, goi.slice(12)));
}
async function ketNoiMqtt() {
  if (!ghep.h) { ve(); return; }
  if (mqtt && (mqtt.daNoi || (mqtt.ws && mqtt.ws.readyState === 0))) return;
  if (dangTaoMqtt) return;
  dangTaoMqtt = true; clearTimeout(henNoiLai);
  const g = await chuDeGoc();
  dangTaoMqtt = false;
  const m = mqtt = new MqttMini('wss://' + ghep.h + ':' + (ghep.w || 8084) + '/mqtt', { clientId: 'app-' + hex(ngauNhien(6)), username: ghep.u, password: ghep.p });
  // Máy chủ công cộng không giữ tin cũ: mở lên thì hỏi mạch '?', mạch trả trạng thái ngay
  mqtt.onConnect = () => { mqtt.subscribe(g + '/t'); mqtt.subscribe(g + '/k'); setTimeout(() => m.daNoi && m.publish(g + '/l', '?'), 300); ve(); };
  mqtt.onMessage = async (chuDe, tin) => {
    let j; try { j = JSON.parse(await giaiMa(tin)); } catch (e) { return; }   // tin giả/không giải được: bỏ qua
    if (chuDe === g + '/t') {
      trangThai = j; trangThai.nhanLuc = Date.now();
      if (!laPhu() && j.pk && j.pk !== ghep.k) { ghep.k = j.pk; luuGhep(); }
      if (j.ten && j.ten !== ghep.n) { ghep.n = j.ten; luuGhep(); }
      if (j.lc) ghiLenh(j.lc, j.t);
      ve();
      if (!$('tamCaiDat').classList.contains('an')) veCaiDat();
    } else if (chuDe === g + '/k') { const f = choKetQua.get(j.n); f && f(j); }
  };
  mqtt.onClose = () => { ve(); if (m === mqtt && !document.hidden && !dangKhoa) henNoiLai = setTimeout(ketNoiMqtt, 3000); };
  mqtt.connect(); ve();
}

// ---------- BLUETOOTH ----------
async function ketNoiBT() {
  if (!navigator.bluetooth) {
    toast(`Máy này không dùng được Bluetooth trên web. Khi mất mạng: vào WiFi ${ghep.b} (mật khẩu 12345678) rồi mở 192.168.4.1`, true);
    return;
  }
  try {
    if (navigator.bluetooth.getAvailability && !(await navigator.bluetooth.getAvailability())) {
      toast('Trình duyệt không dùng được Bluetooth: bật Bluetooth + Vị trí (GPS), và cho trình duyệt quyền “Thiết bị lân cận” trong Cài đặt → Ứng dụng.', true);
      return;
    }
    $('chuBT').textContent = 'Đang tìm…';
    // Trình duyệt Internet của Samsung có Bluetooth web nhưng không hiện bảng chọn máy: treo mãi ở "Đang tìm…"
    const henTreo = setTimeout(() => {
      $('chuBT').textContent = 'Bluetooth';
      toast('Trình duyệt này không hiện bảng chọn Bluetooth. Dùng app mở bằng Chrome: chủ nhà vào Cài đặt → Thêm điện thoại → “Chép link”, dán link vào Chrome.', true);
    }, 15000);
    // Tìm theo mã dịch vụ (không theo tên): tên Bluetooth của mạch đổi được, không lộ là cửa cuốn
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [UUID.dv] }, { name: ghep.b }, { namePrefix: 'CuaCuon' }], optionalServices: [UUID.dv] })
      .finally(() => clearTimeout(henTreo));
    dev.addEventListener('gattserverdisconnected', () => { bt.lenh = null; ve(); });
    const sv = await dev.gatt.connect();
    const dv = await sv.getPrimaryService(UUID.dv);
    bt.dev = dev;
    bt.thuThach = await dv.getCharacteristic(UUID.thuThach);
    bt.kq = await dv.getCharacteristic(UUID.kq);
    bt.lenh = await dv.getCharacteristic(UUID.lenh);
    try { bt.wifi = await dv.getCharacteristic(UUID.wifi); } catch (e) { bt.wifi = null; }   // mạch cũ không có
    toast('Đã nối Bluetooth với ' + dev.name);
  } catch (e) {
    $('chuBT').textContent = 'Bluetooth';
    if (/cancel/i.test(e.message)) { /* tự bấm huỷ */ }
    else toast('Không nối được Bluetooth (' + e.message + '). Kiểm tra: bật Bluetooth + Vị trí (GPS), và cho trình duyệt quyền “Thiết bị lân cận”. Đứng gần cửa.', true);
  }
  ve();
  return quaBT();
}

// ---------- CÀI ĐẶT QUA BLUETOOTH (chỉ chủ nhà, mạch 3.8+) ----------
// Mật khẩu WiFi / tên mới mã hoá bằng khoá "quantri" như lệnh thêm máy; lệnh ký bằng khoá gốc + thử thách.
async function maHoaQT(chu) {
  const iv = ngauNhien(12);
  const k = await crypto.subtle.importKey('raw', await hmac(tuHex(ghep.s), 'quantri'), 'AES-GCM', false, ['encrypt']);
  const ma = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(chu)));
  const goi = new Uint8Array(12 + ma.length); goi.set(iv); goi.set(ma, 12);
  return b64(goi);
}
async function guiCaiDatBT(loai, duLieu) {
  const thuThach = dec.decode(await bt.thuThach.readValue());
  const nonce = hex(ngauNhien(6));
  const ky = hex(await hmac(tuHex(ghep.s), `v1|${ghep.d}|B|${loai}|${duLieu}|${thuThach}|${nonce}`));
  await bt.lenh.writeValueWithResponse(enc.encode(`B|${loai}|${duLieu}|${thuThach}|${nonce}|${ky}`));
  const j = JSON.parse(dec.decode(await bt.kq.readValue()));
  return j.n === nonce ? j : { ok: false, loi: 'Trả lời lạ, thử lại' };
}
async function docWifiBT() {
  if (!bt.wifi) return null;
  try { return JSON.parse(await giaiMa(dec.decode(await bt.wifi.readValue()))); } catch (e) { return null; }
}
const ngu = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function canBTChuNha() {
  if (laPhu()) { toast('Chỉ điện thoại chủ nhà làm được việc này', true); return false; }
  if (!navigator.bluetooth) { toast('Cần Chrome trên Android (có Bluetooth). Đứng gần cửa.', true); return false; }
  if (!quaBT() && !(await ketNoiBT())) return false;
  if (!bt.wifi) { toast('Mạch đang chạy bản cũ, chưa đổi WiFi qua Bluetooth được', true); return false; }
  return true;
}
function veWifi(j) {
  $('wfDangNoi').textContent = j && j.w ? `Cửa đang nối: ${j.w}${j.r ? ' (' + j.r + ' dBm)' : ''}` : 'Cửa đang KHÔNG nối WiFi nào';
  const ds = j && Array.isArray(j.ds) ? j.ds : [];
  const chon = $('wfChon').value;
  $('wfChon').innerHTML = '<option value="">— chọn mạng —</option>' +
    ds.map(([t, r]) => `<option value="${chuHtml(t)}">${chuHtml(t)} · ${r >= -60 ? 'mạnh' : r >= -75 ? 'vừa' : 'yếu'} (${r})</option>`).join('');
  if (chon) $('wfChon').value = chon;
}
async function quetWifiBT() {
  $('wfBao').textContent = 'Cửa đang quét WiFi… (khoảng 5 giây)';
  const kq = await guiCaiDatBT('quet', '-');
  if (!kq.ok) { $('wfBao').textContent = kq.loi; return; }
  await ngu(5000);
  const j = await docWifiBT(); veWifi(j);
  $('wfBao').textContent = j && j.ds && j.ds.length ? 'Chọn mạng rồi gõ mật khẩu. Chỉ chọn WiFi 2.4GHz (tên có “5G” là không được).' : 'Không thấy mạng nào — bấm Quét lại';
}
$('cdDoiWifi').onclick = async () => {
  $('tamCaiDat').classList.add('an');
  if (!(await canBTChuNha())) return;
  $('wfMk').value = ''; $('wfTay').value = '';
  veWifi(await docWifiBT());
  $('tamWifi').classList.remove('an');
  try { await quetWifiBT(); } catch (e) { $('wfBao').textContent = 'Lỗi Bluetooth: ' + e.message; }
};
$('wfQuet').onclick = () => quetWifiBT().catch((e) => ($('wfBao').textContent = 'Lỗi Bluetooth: ' + e.message));
$('wfDong').onclick = () => $('tamWifi').classList.add('an');
$('wfLuu').onclick = async () => {
  const ten = $('wfTay').value.trim() || $('wfChon').value, mk = $('wfMk').value;
  if (!ten) { $('wfBao').textContent = 'Chưa chọn mạng WiFi'; return; }
  if (mk && mk.length < 8) { $('wfBao').textContent = 'Mật khẩu WiFi phải từ 8 ký tự'; return; }
  try {
    if (!quaBT() && !(await ketNoiBT())) return;
    $('wfBao').textContent = 'Đang gửi…';
    const kq = await guiCaiDatBT('wifi', await maHoaQT(ten + '\n' + mk));
    if (!kq.ok) { $('wfBao').textContent = kq.loi; return; }
    for (let i = 0; i < 12; i++) {           // chờ tối đa ~36 giây
      $('wfBao').textContent = `Cửa đang nối “${ten}”… ${(i + 1) * 3} giây`;
      await ngu(3000);
      const j = await docWifiBT();
      if (j && j.w === ten && j.ip) { veWifi(j); $('wfBao').textContent = `✓ Đã nối “${ten}”. Điều khiển từ xa sẽ có lại sau ít giây.`; rung(15); return; }
    }
    $('wfBao').textContent = `Chưa nối được “${ten}” — kiểm tra mật khẩu, và phải là WiFi 2.4GHz. Cửa sẽ tự quay về mạng cũ sau khoảng 2–3 phút.`;
  } catch (e) { $('wfBao').textContent = 'Mất Bluetooth (' + e.message + ') — đứng gần cửa, thử lại'; }
};
$('cdTenBT').onclick = async () => {
  $('tamCaiDat').classList.add('an');
  if (!(await canBTChuNha())) return;
  const j = await docWifiBT();
  let ten = prompt('Tên Bluetooth mới của cửa (người khác dò Bluetooth sẽ thấy tên này):', (j && j.bt) || '');
  if (ten === null) return;
  ten = ten.replace(/["\\|\n]/g, '').trim();
  if (!ten || enc.encode(ten).length > 24) { toast('Tên 1–24 ký tự (tiếng Việt có dấu tính 2–3 ký tự/chữ)', true); return; }
  try {
    const kq = await guiCaiDatBT('btten', await maHoaQT(ten));
    toast(kq.ok ? `✓ Đã đổi thành “${ten}”. Cửa khởi động lại ~10 giây, rồi bấm Bluetooth để nối lại.` : kq.loi, !kq.ok);
  } catch (e) { toast('Lỗi Bluetooth: ' + e.message, true); }
};

// ---------- GỬI LỆNH ----------
function choKQ(nonce, ms) {
  return new Promise((ok) => {
    const h = setTimeout(() => { choKetQua.delete(nonce); ok({ ok: false, loi: 'Cửa không trả lời — kiểm tra mạng' }); }, ms);
    choKetQua.set(nonce, (j) => { clearTimeout(h); choKetQua.delete(nonce); ok(j); });
  });
}
async function guiQuaBT(l, nonce) {
  const thuThach = dec.decode(await bt.thuThach.readValue());
  if (laPhu()) {
    const ky = hex(await hmac(tuHex(ghep.ku), `v1|${ghep.d}|${l}|${thuThach}|${nonce}|bt|u${ghep.id}`));
    await bt.lenh.writeValueWithResponse(enc.encode(`${ghep.id}|${l}|${thuThach}|${nonce}|${ky}`));
  } else {
    const ky = hex(await hmac(tuHex(ghep.s), `v1|${ghep.d}|${l}|${thuThach}|${nonce}|bt`));
    await bt.lenh.writeValueWithResponse(enc.encode(`${l}|${thuThach}|${nonce}|${ky}`));
  }
  const j = JSON.parse(dec.decode(await bt.kq.readValue()));
  return j.n === nonce ? j : { ok: false, loi: 'Trả lời lạ, bấm lại' };
}
async function guiQuaMang(l, nonce) {
  const giay = Math.floor(Date.now() / 1000);
  let tin;
  if (laPhu()) {   // máy phụ: ký bằng khoá riêng của máy, không cần PIN cửa
    const ky = hex(await hmac(tuHex(ghep.ku), `v1|${ghep.d}|${l}|${giay}|${nonce}|net|u${ghep.id}`));
    tin = `${ghep.id}|${giay}|${nonce}|${ky}`;
  } else {
    const khoaPin = await layKhoaPin();
    const ky = hex(await hmac(khoaPin, `v1|${ghep.d}|${l}|${giay}|${nonce}|net`));
    tin = `${giay}|${nonce}|${ky}`;
  }
  const cho = choKQ(nonce, 7000);
  mqtt.publish((await chuDeGoc()) + '/l', tin);   // không ghi tên lệnh
  return cho;
}
// Lệnh quản trị của chủ nhà (thêm / xoá máy, cập nhật mạch): ký bằng khoá gốc + PIN cửa
async function guiQuanTri(loai, duLieu) {
  if (!quaMang()) return { ok: false, loi: 'Cửa phải đang trực tuyến (Internet) mới làm được việc này' };
  if (!coKhoaPin() && !(await hoiPinTuXa('Nhập PIN cửa', 'Chỉ chủ nhà làm được việc này'))) return null;
  const giay = Math.floor(Date.now() / 1000), nonce = hex(ngauNhien(6));
  const khoaPin = await layKhoaPin();
  const ky = hex(await hmac(khoaPin, `v1|${ghep.d}|A|${loai}|${duLieu}|${giay}|${nonce}`));
  const cho = choKQ(nonce, 8000);
  mqtt.publish((await chuDeGoc()) + '/l', `A|${loai}|${duLieu}|${giay}|${nonce}|${ky}`);
  const kq = await cho;
  if (!kq.ok && /PIN/.test(kq.loi || '')) quenKhoaPin();
  return kq;
}
const quaBT = () => !!(bt.lenh && bt.dev && bt.dev.gatt.connected);
// Mạch tự báo mỗi 60 giây; quá 150 giây không nghe gì thì coi như cửa mất mạng
const cuaSong = () => !!(trangThai && trangThai.on && Date.now() - (trangThai.nhanLuc || 0) < 150000);
const quaMang = () => !!(mqtt && mqtt.daNoi && cuaSong());

async function gui(l, nut) {
  if (nut.disabled) return;
  rung(25);
  const nonce = hex(ngauNhien(6));
  let kq;
  nut.classList.add('dang');
  try {
    if (quaBT()) kq = await guiQuaBT(l, nonce);
    else if (quaMang()) {
      if (!laPhu() && !coKhoaPin()) { nut.classList.remove('dang'); if (!(await hoiPinTuXa())) return; nut.classList.add('dang'); }
      kq = await guiQuaMang(l, nonce);
      if (!laPhu() && !kq.ok && /PIN/.test(kq.loi || '')) quenKhoaPin();
    } else kq = { ok: false, loi: loiKhongToi() };
  } catch (e) { kq = { ok: false, loi: 'Lỗi gửi lệnh: ' + e.message }; }
  nut.classList.remove('dang');
  if (kq.ok) { toast('✓ ' + kq.lenh); datCua(kq.lenh); trangThai = Object.assign({}, trangThai, { lc: kq.lenh, t: Math.floor(Date.now() / 1000) }); ve(); rung(15); }
  else { toast(kq.loi, true); rung([40, 60, 40]); }
}
document.querySelectorAll('.nut').forEach((n) => n.addEventListener('click', () => gui(n.dataset.l, n)));

function loiKhongToi() {
  if (!navigator.onLine) return navigator.bluetooth ? 'Không có mạng — bấm “Bluetooth” để nối khi đứng gần' : `Không có mạng — vào WiFi ${ghep.b} rồi mở 192.168.4.1`;
  if (mqtt && mqtt.daNoi && trangThai && !cuaSong()) return 'Bộ điều khiển đang mất mạng' + (navigator.bluetooth ? ' — ở gần thì bấm “Bluetooth”' : ` — ở gần thì vào WiFi ${ghep.b}`);
  return 'Đang kết nối, thử lại sau giây lát';
}

// ---------- VẼ ----------
// 23/12 Phước: một chu trình cửa = 50 giây. Bấm LÊN/XUỐNG thì hình cửa chạy dần trong 50 giây (lá màu xanh),
// nút ngược chiều khoá tới khi bấm DỪNG hoặc hết 50 giây. Tính theo GIỜ BẤM do mạch báo (trangThai.t), nên
// thoát app vào lại giữa chừng vẫn thấy cửa đang chạy đúng chỗ; lưu cc.ht để mở app lên là đúng ngay.
// (var + function: ve() có thể chạy lúc khởi động, trước khi tới dòng này)
var CHU_TRINH = 50000, MO_HET = 0.18;   // chiều cao lá cửa: 1 = đóng hết, 0.18 = mở hết
var hanhTrinh = docHanhTrinh();          // {lc, luc (ms), tu (vị trí lúc bấm)}
function docHanhTrinh() { try { return JSON.parse(localStorage.getItem('cc.ht')); } catch (e) { return null; } }
function loaiLenh(lc) { return /^LÊN/.test(lc || '') ? 'LÊN' : /^XUỐNG/.test(lc || '') ? 'XUỐNG' : /^DỪNG/.test(lc || '') ? 'DỪNG' : ''; }
function viTri(h, luc) {
  if (h === undefined) h = docHanhTrinh();
  if (!h) return 1;
  const di = (Math.max(0, luc - h.luc) / 50000) * (1 - 0.18);
  if (h.lc === 'LÊN') return Math.max(0.18, h.tu - di);
  if (h.lc === 'XUỐNG') return Math.min(1, h.tu + di);
  return h.tu;
}
function conLai(luc) {
  if (hanhTrinh === undefined) hanhTrinh = docHanhTrinh();
  return hanhTrinh && hanhTrinh.lc !== 'DỪNG' ? Math.max(0, 50000 - (luc - hanhTrinh.luc)) : 0;
}
function ghiLenh(lc, lucGiay) {
  if (hanhTrinh === undefined) hanhTrinh = docHanhTrinh();
  const l = loaiLenh(lc); if (!l) return;
  const luc = lucGiay > 1e9 ? lucGiay * 1000 : Date.now();
  if (hanhTrinh && hanhTrinh.lc === l && Math.abs(hanhTrinh.luc - luc) < 4000) return;   // cùng một lần bấm (app báo + mạch báo lại)
  if (hanhTrinh && luc < hanhTrinh.luc - 4000) return;                                     // tin cũ hơn cái đang có
  const tu = hanhTrinh ? viTri(hanhTrinh, luc) : l === 'XUỐNG' ? 0.18 : 1;
  hanhTrinh = { lc: l, luc, tu };
  localStorage.setItem('cc.ht', JSON.stringify(hanhTrinh));
}
function datCua(lc, lucGiay) { ghiLenh(lc, lucGiay); veCua(); }
function veCua() {
  if (!ghep) return;
  const bay = Date.now(), con = conLai(bay), chay = con > 0;
  $('laCua').style.height = (viTri(hanhTrinh, bay) * 100).toFixed(2) + '%';
  $('cuaHinh').classList.toggle('chay', chay);
  const l = chay ? hanhTrinh.lc : '';
  document.querySelector('.nut.xuong').disabled = l === 'LÊN';
  document.querySelector('.nut.len').disabled = l === 'XUỐNG';
  const t = trangThai;
  $('lenhCuoi').textContent = chay ? `Cửa đang ${l === 'LÊN' ? 'lên' : 'xuống'} · còn ${Math.ceil(con / 1000)} giây`
    : t && t.lc && t.lc !== 'chưa có' ? `Lệnh cuối: ${t.lc}${t.t > 1e9 ? ' · ' + truoc(t.t) : ''}` : 'Chưa có lệnh nào';
}
setInterval(veCua, 500);
function truoc(giay) {
  const s = Math.floor(Date.now() / 1000) - giay;
  if (s < 60) return 'vừa xong'; if (s < 3600) return Math.floor(s / 60) + ' phút trước';
  if (s < 86400) return Math.floor(s / 3600) + ' giờ trước'; return Math.floor(s / 86400) + ' ngày trước';
}
function datVien(id, lop, chu) { const v = $(id); v.className = 'vien ' + lop; v.querySelector('span:last-child').textContent = chu; }
function ve() {
  if (!ghep) return;
  $('tenCua').textContent = ghep.n || 'Cửa cuốn';
  const t = trangThai;
  if (!ghep.h) datVien('vienMang', 'loi', 'Chưa cài điều khiển từ xa');
  else if (!navigator.onLine) datVien('vienMang', 'loi', 'Điện thoại không có mạng');
  else if (!mqtt || !mqtt.daNoi) datVien('vienMang', 'cho', mqtt && mqtt.loi ? mqtt.loi : 'Đang kết nối…');
  else if (!t) datVien('vienMang', 'cho', 'Đang hỏi cửa…');
  else if (cuaSong()) datVien('vienMang', 'tot', 'Internet · cửa trực tuyến');
  else datVien('vienMang', 'loi', 'Cửa đang mất mạng');

  $('vienBT').hidden = !navigator.bluetooth;
  if (quaBT()) datVien('vienBT', 'tot', 'Bluetooth đã nối');
  else datVien('vienBT', '', 'Bluetooth');

  const coDuong = quaBT() || quaMang();
  $('goiY').textContent = coDuong ? (quaBT() ? 'Đang điều khiển qua Bluetooth' : (coKhoaPin() || laPhu() ? 'Điều khiển qua Internet' : 'Điều khiển qua Internet — sẽ hỏi PIN')) : loiKhongToi();
  // 22/12 Phước: lệnh cuối là LÊN thì khoá XUỐNG (và ngược lại) tới khi bấm DỪNG; 23/12 thêm: hoặc hết 50 giây.
  veCua();
  if (laPhu() && t && Array.isArray(t.us) && cuaSong() && !t.us.some((u) => u.i === ghep.id)) $('goiY').textContent = 'Máy này đã bị chủ nhà gỡ quyền';
}
setInterval(() => { ve(); if (mqtt && mqtt.daNoi && !cuaSong() && ghep) chuDeGoc().then((g) => mqtt.publish(g + '/l', '?')); }, 20000);
window.addEventListener('online', () => { ve(); ketNoiMqtt(); });
window.addEventListener('offline', ve);
$('vienBT').onclick = ketNoiBT;
$('vienMang').onclick = () => { if (mqtt) { mqtt.end(); mqtt = null; } ketNoiMqtt(); };

// ---------- CÀI ĐẶT ----------
const chuHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let banMoi = null;   // fw/ban.json trên trang app: bản chương trình mạch mới nhất
function veCaiDat() {
  const t = trangThai;
  $('ttSinhHoc').textContent = coSinhHoc() ? 'Bật' : 'Tắt';
  $('cdThemMay').hidden = laPhu();
  $('cdDoiWifi').hidden = laPhu(); $('cdTenBT').hidden = laPhu();
  $('khoiNguoi').hidden = laPhu();
  if (!laPhu()) {
    const ds = t && Array.isArray(t.us) ? t.us : null;
    $('dsNguoi').innerHTML = !ds ? '<p class="mo nho-chu">Chưa đọc được danh sách (cửa phải trực tuyến' + (t && t.v ? ', mạch bản ' + chuHtml(t.v) + ' cần cập nhật' : '') + ').</p>'
      : '<div class="dong-nguoi"><span>📱 Máy này (chủ nhà)</span></div>' +
        ds.map((u) => `<div class="dong-nguoi"><span>📱 ${chuHtml(u.n)}</span><button class="nut-xoa" data-i="${u.i}" data-n="${chuHtml(u.n)}">Xoá</button></div>`).join('');
    $('dsNguoi').querySelectorAll('.nut-xoa').forEach((b) => (b.onclick = () => xoaNguoi(+b.dataset.i, b.dataset.n)));
    $('cdCapNhat').hidden = !(banMoi && t && t.v && t.v !== banMoi.v);
    if (banMoi) $('chuCapNhat').textContent = `Cập nhật mạch lên bản ${banMoi.v}`;
  }
  $('cdThongTin').textContent = `${ghep.n || 'Cửa cuốn'} · ${laPhu() ? 'máy phụ số ' + ghep.id : 'máy chủ nhà'} · mạch ${ghep.d}` +
    (t && t.v ? ' bản ' + t.v : '') + (t && t.nk && !laPhu() ? ' · lần cập nhật trước: ' + t.nk : '');
}
async function xoaNguoi(i, n) {
  if (!confirm(`Xoá “${n}”? Máy đó sẽ không mở cửa được nữa.`)) return;
  $('tamCaiDat').classList.add('an');
  const kq = await guiQuanTri('xoa', String(i));
  if (kq) toast(kq.ok ? '✓ ' + kq.lenh : kq.loi, !kq.ok);
}
async function docBanMoi() {
  try { banMoi = await (await fetch('fw/ban.json', { cache: 'no-store' })).json(); } catch (e) { banMoi = null; }
}
$('cdCapNhat').onclick = async () => {
  if (!banMoi || !confirm(`Cập nhật mạch lên bản ${banMoi.v}? Cửa sẽ khởi động lại, mất khoảng 1 phút.`)) return;
  $('tamCaiDat').classList.add('an');
  const url = new URL('fw/' + banMoi.file, location.href).href;
  const kq = await guiQuanTri('nap', banMoi.sha + ',' + url);
  if (kq) toast(kq.ok ? kq.lenh : kq.loi, !kq.ok);
};
$('nutCaiDat').onclick = () => {
  veCaiDat(); $('tamCaiDat').classList.remove('an');
  if (!laPhu()) { docBanMoi().then(veCaiDat); if (mqtt && mqtt.daNoi) chuDeGoc().then((g) => mqtt.publish(g + '/l', '?')); }
};
$('dongCaiDat').onclick = () => $('tamCaiDat').classList.add('an');
$('tamCaiDat').onclick = (e) => { if (e.target.id === 'tamCaiDat') $('tamCaiDat').classList.add('an'); };
$('cdSinhHoc').onclick = () => {
  if (coSinhHoc()) { localStorage.removeItem('cc.sinhhoc'); veCaiDat(); toast('Đã tắt — mở app bằng PIN'); }
  else if (!window.PublicKeyCredential) toast('Máy này không hỗ trợ', true);
  else dangKySinhHoc();
};
// ---------- THÊM ĐIỆN THOẠI (mã QR) ----------
// Chủ nhà: tạo khoá riêng cho máy mới, báo mạch (lệnh quản trị có ký PIN), rồi hiện mã QR.
// Máy mới quét là vào ngay, tự đặt PIN riêng. Mỗi mã QR là một chỗ — không dùng thì Xoá.
let henAnQR, linkQR = '';
$('cdThemMay').onclick = async () => {
  $('tamCaiDat').classList.add('an');
  if (!quaMang()) { toast('Cửa phải đang trực tuyến (Internet) mới thêm máy được', true); return; }
  const ds = trangThai && trangThai.us;
  if (!Array.isArray(ds)) { toast('Mạch đang chạy bản cũ — cần cập nhật mạch trước', true); return; }
  let id = 1; while (ds.some((u) => u.i === id)) id++;
  if (id > 8) { toast('Đã đủ 8 máy — xoá bớt máy cũ trước', true); return; }
  let ten = prompt('Đặt tên cho máy mới (ví dụ: Vợ, Con trai):', 'Máy ' + (id + 1));
  if (ten === null) return;
  ten = ten.replace(/[|"\\<>]/g, '').trim().slice(0, 16) || 'Máy ' + (id + 1);
  const ku = ngauNhien(32);
  const iv = ngauNhien(12);
  const kqt = await crypto.subtle.importKey('raw', await hmac(tuHex(ghep.s), 'quantri'), 'AES-GCM', false, ['encrypt']);
  const ma = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kqt, enc.encode(`${id}|${ten}|${hex(ku)}`)));
  const goi = new Uint8Array(12 + ma.length); goi.set(iv); goi.set(ma, 12);
  const kq = await guiQuanTri('them', b64(goi));
  if (!kq) return;
  if (!kq.ok) { toast(kq.loi, true); return; }
  // Mã CC2 gọn để mã QR dễ quét
  const host = ghep.h && ghep.h !== 'broker.emqx.io' ? enc.encode(ghep.h) : new Uint8Array(0);
  const b = new Uint8Array(82 + host.length);
  b[0] = 2; b[1] = id; b.set(tuHex(ghep.d), 2); b.set(ku, 8);
  b.set(await hmac(tuHex(ghep.s), 'mahoa'), 40);
  b.set(tuHex((await chuDeGoc()).slice(3)), 72); b.set(host, 82);
  linkQR = location.origin + location.pathname + '#g=CC2.' + b64url(b);
  const qr = qrcode(0, 'M'); qr.addData(linkQR); qr.make();
  $('hinhQR').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $('tieuDeQR').textContent = `Cho “${ten}” quét mã này`;
  $('tamQR').classList.remove('an');
  clearTimeout(henAnQR); henAnQR = setTimeout(() => $('dongQR').click(), 300000);
};
$('dongQR').onclick = () => { $('tamQR').classList.add('an'); $('hinhQR').innerHTML = ''; linkQR = ''; };
$('nutChepLink').onclick = async () => {
  try { await navigator.clipboard.writeText(linkQR); toast('Đã chép link — gửi riêng cho người nhà'); }
  catch (e) { toast('Không chép được', true); }
};
$('cdBT').onclick = () => { $('tamCaiDat').classList.add('an'); ketNoiBT(); };
$('cdKhoa').onclick = () => { $('tamCaiDat').classList.add('an'); khoa(); };
$('cdHuy').onclick = () => {
  if (!confirm('Huỷ ghép? Muốn dùng lại phải dán mã ghép mới.')) return;
  ['cc.ghep', 'cc.sinhhoc', 'cc.dahoi', 'cc.kp'].forEach((k) => localStorage.removeItem(k));
  location.reload();
};

// ---------- KHỞI ĐỘNG ----------
function batDau() {
  // Mở từ link / mã QR ghép: tự ghép rồi xoá mã khỏi thanh địa chỉ
  if (location.hash.startsWith('#g=')) {
    const j = docMa(location.hash.slice(3));
    history.replaceState(null, '', location.pathname);
    if (j) {
      ghep = j; luuGhep();
      if (laIos && !laApp) {   // iPhone: app ở màn hình chính có bộ nhớ riêng, không chung với Safari
        hienMan('manGhep');
        $('goiYIos').innerHTML = '✓ Đã nhận mã ghép.<br>1. Bấm <b>Chép mã cho app</b> bên dưới.<br>2. Bấm <b>Chia sẻ → Thêm vào MH chính</b>.<br>3. Mở app, bấm <b>Dán mã đã chép</b>.' +
          '<br><button class="chinh" id="nutChepIos">Chép mã cho app</button>';
        $('nutChepIos').onclick = async () => {
          try { await navigator.clipboard.writeText(maGhepHienTai()); toast('Đã chép — giờ thêm vào màn hình chính'); }
          catch (e) { toast('Không chép được', true); }
        };
        return;
      }
    }
  }
  if (!ghep) {
    $('goiYIos').textContent = laIos ? 'iPhone: đã quét mã QR bằng Safari và bấm “Chép mã cho app” thì giờ bấm “Dán mã đã chép”.' : '';
    hienMan('manGhep'); return;
  }
  khoa();
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
batDau();
