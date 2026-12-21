'use strict';
const $ = (id) => document.getElementById(id);
const enc = new TextEncoder(), dec = new TextDecoder();
const UUID = {
  dv: '6e7c0001-8a3b-4c3e-9d2a-c0a1c0a1c0a1',
  thuThach: '6e7c0002-8a3b-4c3e-9d2a-c0a1c0a1c0a1',
  lenh: '6e7c0003-8a3b-4c3e-9d2a-c0a1c0a1c0a1',
  kq: '6e7c0004-8a3b-4c3e-9d2a-c0a1c0a1c0a1',
};
const KHOA_SAU_MS = 30000;            // rời app quá 30 giây thì khoá lại
const TEN_LENH = { len: 'LÊN', xuong: 'XUỐNG', dung: 'DỪNG' };

let ghep = JSON.parse(localStorage.getItem('cc.ghep') || 'null');
let pinPhien = null;                  // PIN đã gõ trong phiên này (chỉ nằm trong bộ nhớ)
let mqtt = null, trangThai = null, henNoiLai = null, dangTaoMqtt = false;
const bt = { dev: null, thuThach: null, lenh: null, kq: null };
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
const rung = (ms) => navigator.vibrate && navigator.vibrate(ms);

function hienMan(id) { for (const m of ['manGhep', 'manKhoa', 'manChinh']) $(m).classList.toggle('an', m !== id); }
let henToast;
function toast(chu, loi) {
  const t = $('toast'); t.textContent = chu; t.classList.toggle('loi', !!loi); t.classList.add('hien');
  clearTimeout(henToast); henToast = setTimeout(() => t.classList.remove('hien'), loi ? 4200 : 2400);
}
function luuGhep() { localStorage.setItem('cc.ghep', JSON.stringify(ghep)); }

// ---------- GHÉP ----------
function docMa(t) {
  t = (t || '').replace(/\s+/g, '');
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
$('nutDan').onclick = async () => {
  try { ghepBang(await navigator.clipboard.readText()); }
  catch (e) { $('baoGhep').textContent = 'Máy không cho đọc bộ nhớ tạm — dùng “Hoặc dán mã bằng tay”.'; }
};
const laIos = /iPhone|iPad|iPod/.test(navigator.userAgent);
const laApp = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function maGhepHienTai() { return 'CC1.' + btoa(String.fromCharCode(...enc.encode(JSON.stringify(ghep)))); }
function linkGhep() { return location.origin + location.pathname + '#g=' + encodeURIComponent(maGhepHienTai()); }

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
      if (cheDoPin === 'xa') { b.classList.add('chuc'); b.textContent = 'Huỷ'; b.onclick = () => xongPin(null); }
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
  if (pinNhap.length < 4) return;
  const dangGo = pinNhap;
  // Không có dấu kiểm (hiếm): nhận PIN khi ngừng gõ, mạch sẽ tự kiểm khi gửi lệnh từ xa
  if (!ghep.k) { henDung = setTimeout(() => pinNhap === dangGo && xongPin(dangGo), 1500); return; }
  if ((await dauKiem(dangGo)) === ghep.k) { if (pinNhap === dangGo) { saiLienTiep = 0; xongPin(dangGo); } return; }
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
  if (cheDoPin === 'xa') { hienMan('manChinh'); const f = traPin; traPin = null; if (pin) pinPhien = pin; f && f(pin); return; }
  moKhoa(pin);
}
function hienKhoa(cheDo, tieuDe, phu) {
  cheDoPin = cheDo; pinNhap = ''; $('baoKhoa').textContent = '';
  $('tieuDeKhoa').textContent = tieuDe || (cheDo === 'xa' ? 'Nhập PIN để mở từ xa' : 'Nhập mã PIN');
  $('phuKhoa').textContent = phu || (cheDo === 'xa' ? 'Lệnh đang đi qua Internet' : (coSinhHoc() ? 'hoặc dùng vân tay / khuôn mặt' : 'để mở khoá app'));
  veBanPhim(); veCham(); hienMan('manKhoa');
}
function hoiPinTuXa(tieuDe, phu) { return new Promise((ok) => { traPin = ok; hienKhoa('xa', tieuDe, phu); }); }

function khoa() {
  dangKhoa = true; pinPhien = null;
  if (traPin) { const f = traPin; traPin = null; f(null); }
  hienKhoa('mo');
  if (coSinhHoc()) setTimeout(thuSinhHoc, 250);
}
function moKhoa(pin) {
  dangKhoa = false; if (pin) pinPhien = pin;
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
async function chuDeGoc() { return 'cc/' + hex(await hmac(tuHex(ghep.s), 'chude')).slice(0, 20); }
async function giaiMa(b64tin) {
  const goi = tuB64(b64tin);
  const k = await crypto.subtle.importKey('raw', await hmac(tuHex(ghep.s), 'mahoa'), 'AES-GCM', false, ['decrypt']);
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
      if (j.pk && j.pk !== ghep.k) { ghep.k = j.pk; luuGhep(); }
      if (j.ten && j.ten !== ghep.n) { ghep.n = j.ten; luuGhep(); }
      if (!daVeCua && j.lc) { datCua(j.lc); daVeCua = true; }
      ve();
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
    $('chuBT').textContent = 'Đang tìm…';
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ name: ghep.b }, { namePrefix: 'CuaCuon' }], optionalServices: [UUID.dv] });
    dev.addEventListener('gattserverdisconnected', () => { bt.lenh = null; ve(); });
    const sv = await dev.gatt.connect();
    const dv = await sv.getPrimaryService(UUID.dv);
    bt.dev = dev;
    bt.thuThach = await dv.getCharacteristic(UUID.thuThach);
    bt.kq = await dv.getCharacteristic(UUID.kq);
    bt.lenh = await dv.getCharacteristic(UUID.lenh);
    toast('Đã nối Bluetooth với ' + dev.name);
  } catch (e) { if (e.name !== 'NotFoundError') toast('Không nối được Bluetooth: ' + e.message, true); }
  ve();
}

// ---------- GỬI LỆNH ----------
function choKQ(nonce, ms) {
  return new Promise((ok) => {
    const h = setTimeout(() => { choKetQua.delete(nonce); ok({ ok: false, loi: 'Cửa không trả lời — kiểm tra mạng' }); }, ms);
    choKetQua.set(nonce, (j) => { clearTimeout(h); choKetQua.delete(nonce); ok(j); });
  });
}
async function guiQuaBT(l, nonce) {
  const thuThach = dec.decode(await bt.thuThach.readValue());
  const ky = hex(await hmac(tuHex(ghep.s), `v1|${ghep.d}|${l}|${thuThach}|${nonce}|bt`));
  await bt.lenh.writeValueWithResponse(enc.encode(`${l}|${thuThach}|${nonce}|${ky}`));
  const j = JSON.parse(dec.decode(await bt.kq.readValue()));
  return j.n === nonce ? j : { ok: false, loi: 'Trả lời lạ, bấm lại' };
}
async function guiQuaMang(l, nonce) {
  const giay = Math.floor(Date.now() / 1000);
  const khoaPin = await hmac(tuHex(ghep.s), 'pin|' + pinPhien);
  const ky = hex(await hmac(khoaPin, `v1|${ghep.d}|${l}|${giay}|${nonce}|net`));
  const cho = choKQ(nonce, 7000);
  mqtt.publish((await chuDeGoc()) + '/l', `${giay}|${nonce}|${ky}`);   // không ghi tên lệnh
  return cho;
}
const quaBT = () => !!(bt.lenh && bt.dev && bt.dev.gatt.connected);
// Mạch tự báo mỗi 60 giây; quá 150 giây không nghe gì thì coi như cửa mất mạng
const cuaSong = () => !!(trangThai && trangThai.on && Date.now() - (trangThai.nhanLuc || 0) < 150000);
const quaMang = () => !!(mqtt && mqtt.daNoi && cuaSong());

async function gui(l, nut) {
  rung(25);
  const nonce = hex(ngauNhien(6));
  let kq;
  nut.classList.add('dang');
  try {
    if (quaBT()) kq = await guiQuaBT(l, nonce);
    else if (quaMang()) {
      if (!pinPhien) { nut.classList.remove('dang'); if (!(await hoiPinTuXa())) return; nut.classList.add('dang'); }
      kq = await guiQuaMang(l, nonce);
      if (!kq.ok && /PIN/.test(kq.loi || '')) pinPhien = null;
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
let daVeCua = false;
function datCua(lc) {
  const c = $('cuaHinh'), la = $('laCua');
  if (/LÊN/.test(lc)) { la.style.height = ''; c.className = 'cua-hinh len'; }
  else if (/XUỐNG/.test(lc)) { la.style.height = ''; c.className = 'cua-hinh xuong'; }
  else { la.style.height = getComputedStyle(la).height; c.className = 'cua-hinh'; }
}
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
  $('lenhCuoi').textContent = t && t.lc && t.lc !== 'chưa có' ? `Lệnh cuối: ${t.lc}${t.t > 1e9 ? ' · ' + truoc(t.t) : ''}` : 'Chưa có lệnh nào';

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
  $('goiY').textContent = coDuong ? (quaBT() ? 'Đang điều khiển qua Bluetooth' : (pinPhien ? 'Điều khiển qua Internet' : 'Điều khiển qua Internet — sẽ hỏi PIN')) : loiKhongToi();
}
setInterval(() => { ve(); if (mqtt && mqtt.daNoi && !cuaSong() && ghep) chuDeGoc().then((g) => mqtt.publish(g + '/l', '?')); }, 20000);
window.addEventListener('online', () => { ve(); ketNoiMqtt(); });
window.addEventListener('offline', ve);
$('vienBT').onclick = ketNoiBT;
$('vienMang').onclick = () => { if (mqtt) { mqtt.end(); mqtt = null; } ketNoiMqtt(); };

// ---------- CÀI ĐẶT ----------
function veCaiDat() {
  $('ttSinhHoc').textContent = coSinhHoc() ? 'Bật' : 'Tắt';
  $('cdThongTin').textContent = `${ghep.n || 'Cửa cuốn'} · mã máy ${ghep.d} · Bluetooth ${ghep.b} · máy chủ ${ghep.h || 'chưa cài'}`;
}
$('nutCaiDat').onclick = () => { veCaiDat(); $('tamCaiDat').classList.remove('an'); };
$('dongCaiDat').onclick = () => $('tamCaiDat').classList.add('an');
$('tamCaiDat').onclick = (e) => { if (e.target.id === 'tamCaiDat') $('tamCaiDat').classList.add('an'); };
$('cdSinhHoc').onclick = () => {
  if (coSinhHoc()) { localStorage.removeItem('cc.sinhhoc'); veCaiDat(); toast('Đã tắt — mở app bằng PIN'); }
  else if (!window.PublicKeyCredential) toast('Máy này không hỗ trợ', true);
  else dangKySinhHoc();
};
// ---------- THÊM ĐIỆN THOẠI (mã QR) ----------
let henAnQR;
$('cdThemMay').onclick = async () => {
  $('tamCaiDat').classList.add('an');
  if (!(await hoiPinTuXa('Nhập PIN để thêm máy', 'Chỉ chủ nhà mới hiện được mã ghép'))) return;
  const qr = qrcode(0, 'M'); qr.addData(linkGhep()); qr.make();
  $('hinhQR').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $('tamQR').classList.remove('an');
  clearTimeout(henAnQR); henAnQR = setTimeout(() => $('dongQR').click(), 120000);
};
$('dongQR').onclick = () => { $('tamQR').classList.add('an'); $('hinhQR').innerHTML = ''; };
$('nutChepLink').onclick = async () => {
  try { await navigator.clipboard.writeText(linkGhep()); toast('Đã chép link ghép — gửi riêng cho người nhà'); }
  catch (e) { toast('Không chép được', true); }
};
$('cdBT').onclick = () => { $('tamCaiDat').classList.add('an'); ketNoiBT(); };
$('cdKhoa').onclick = () => { $('tamCaiDat').classList.add('an'); khoa(); };
$('cdHuy').onclick = () => {
  if (!confirm('Huỷ ghép? Muốn dùng lại phải dán mã ghép mới.')) return;
  ['cc.ghep', 'cc.sinhhoc', 'cc.dahoi'].forEach((k) => localStorage.removeItem(k));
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
