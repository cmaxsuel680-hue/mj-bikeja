// MJ BikeJá — servidor standalone (Node.js puro, sem dependências)
// Entregas de bicicleta em Itamaraju-BA: lanche, caixa pequena e sacola.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const OWNER_PASSWORD = process.env.MJ_PASSWORD || 'mjbikeja123';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC_DIR = fs.existsSync(path.join(__dirname, 'public', 'index.html'))
  ? path.join(__dirname, 'public')
  : __dirname;
const MJ_WHATSAPP = '5573999233258';
const NTFY_TOPIC = (process.env.NTFY_TOPIC || '').trim();
const NTFY_TOKEN = (process.env.NTFY_TOKEN || '').trim();
const TELEGRAM_TOKEN = (process.env.TELEGRAM_TOKEN || '').trim();
const TELEGRAM_CHAT = (process.env.TELEGRAM_CHAT || '').trim();
function avisarMj(order) {
  const texto = `Novo pedido ${order.code}: ${order.itemType}. Sai de ${order.pickup}, vai para ${order.dropoff}.`;
  const topicos = new Set();
  if (NTFY_TOPIC) topicos.add(NTFY_TOPIC);
  db.partners.filter((p) => p.active && p.ntfyTopic).forEach((p) => {
    if (order.preferredDeliverer === 'mj') return;
    if (order.preferredDeliverer === 'parceiro' && order.requestedPartnerId !== p.id) return;
    topicos.add(p.ntfyTopic);
  });
  if (TELEGRAM_TOKEN && TELEGRAM_CHAT) ['8712816508','-1005384703767'].forEach((destino) => {
    fetch('https://api.telegram.org/bot' + TELEGRAM_TOKEN + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: destino, text: '🚲 MJ BikeJa - novo pedido!\n' + texto + '\nAbrir: https://mj-bikeja.onrender.com' }),
    }).then((r) => console.log('Aviso telegram:', r.status)).catch((e) => console.log('Erro telegram:', e.message));
  });
  topicos.forEach((topico) => {
    fetch('https://ntfy.sh/' + encodeURIComponent(topico), {
      method: 'POST',
      headers: { Title: 'MJ BikeJa - novo pedido!', Priority: 'urgent', Tags: 'bike', Click: 'https://mj-bikeja.onrender.com', ...(NTFY_TOKEN ? { Authorization: 'Bearer ' + NTFY_TOKEN } : {}) },
      body: texto,
    }).then((r) => console.log('Aviso ntfy:', r.status)).catch((e) => console.log('Erro aviso ntfy:', e.message));
  });
}

// ---------- banco de dados simples em arquivo JSON ----------
let db = { orders: [], partners: [], nextOrderId: 1, nextPartnerId: 1 };
try {
  if (fs.existsSync(DATA_FILE)) {
    const loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (loaded && Array.isArray(loaded.orders) && Array.isArray(loaded.partners)) db = loaded;
  }
} catch (e) {
  console.error('Não consegui ler o banco de dados, começando vazio:', e.message);
}
function save() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

// sessões do dono (em memória; ao reiniciar, ele entra de novo)
const ownerTokens = new Set();

// ---------- utilidades ----------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}
function clean(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max || 200);
}
function randomCode(chars, len) {
  let out = '';
  for (let i = 0; i < len; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}
function newTrackingCode() {
  let code;
  do { code = 'MJ-' + randomCode('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 8); }
  while (db.orders.some((o) => o.code === code));
  return code;
}
function newPartnerCode() {
  let code;
  do { code = randomCode('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 8); }
  while (db.partners.some((p) => p.secretCode === code));
  return code;
}
function parsePriceToCents(v) {
  const n = typeof v === 'number' ? v : parseFloat(String(v || '').replace(',', '.'));
  if (!isFinite(n) || n <= 0 || n > 10000) return null;
  return Math.round(n * 100);
}
function isOwner(req) {
  const auth = req.headers.authorization || '';
  return auth.startsWith('Bearer ') && ownerTokens.has(auth.slice(7));
}
function partnerFromReq(req) {
  const code = clean(req.headers['x-partner-code'], 32).toUpperCase();
  if (!code) return null;
  const p = db.partners.find((x) => x.secretCode === code);
  return p && p.active ? p : null;
}

// visões seguras (nunca vaza código de entrega nem código secreto)
function publicOrder(o) {
  return {
    id: o.id, code: o.code, itemType: o.itemType, pickup: o.pickup, dropoff: o.dropoff,
    note: o.note, status: o.status, priceCents: o.priceCents,
    delivererName: o.delivererName, preferredDeliverer: o.preferredDeliverer,
    preferredName: o.preferredName, createdAt: o.createdAt, updatedAt: o.updatedAt,
  };
}
function ownerOrder(o) {
  return {
    ...publicOrder(o),
    customerName: o.customerName, customerPhone: o.customerPhone,
    delivererType: o.delivererType, partnerId: o.partnerId,
    partnerShareCents: o.partnerShareCents, mjShareCents: o.mjShareCents,
    partnerPaid: o.partnerPaid,
  };
}
function partnerOrderView(o, partner) {
  const mine = o.partnerId === partner.id;
  const base = publicOrder(o);
  if (mine) { // só depois de aceitar ele vê nome e zap do cliente
    base.customerName = o.customerName;
    base.customerPhone = o.customerPhone;
    base.partnerShareCents = o.partnerShareCents;
    base.mjShareCents = o.mjShareCents;
    base.partnerPaid = o.partnerPaid;
  }
  return base;
}
function partnerTotals(partnerId) {
  const delivered = db.orders.filter((o) => o.partnerId === partnerId && o.status === 'entregue');
  const earned = delivered.reduce((s, o) => s + (o.partnerShareCents || 0), 0);
  const falta = delivered.filter((o) => !o.partnerPaid)
    .reduce((s, o) => s + (o.partnerShareCents || 0), 0);
  const margemMj = delivered.reduce((s, o) => s + (o.mjShareCents || 0), 0);
  return {
    entregas: delivered.length,
    ganhouCents: earned,
    jaRecebeuCents: earned - falta,
    faltaReceberCents: falta,
    margemMjCents: margemMj,
  };
}
function finishDelivery(order) {
  order.status = 'entregue';
  order.updatedAt = new Date().toISOString();
  if (order.delivererType === 'partner') {
    order.partnerShareCents = Math.round(order.priceCents * 0.8);
    order.mjShareCents = order.priceCents - order.partnerShareCents;
  } else {
    order.partnerShareCents = null;
    order.mjShareCents = order.priceCents;
  }
  save();
}
function touch(order) { order.updatedAt = new Date().toISOString(); save(); }

// ---------- rotas da API ----------
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;
  const body = method === 'POST' ? await readBody(req) : {};

  if (method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, app: 'MJ BikeJá', avisoConfigurado: Boolean(NTFY_TOPIC), tokenConfigurado: Boolean(NTFY_TOKEN), telegramConfigurado: Boolean(TELEGRAM_TOKEN && TELEGRAM_CHAT) });
  }
  if (method === 'GET' && url.pathname === '/api/deliverers') {
    return sendJson(res, 200, {
      partners: db.partners.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })),
    });
  }

  // cliente cria pedido (sem cadastro)
  if (method === 'POST' && url.pathname === '/api/orders') {
    const itemType = clean(body.itemType, 20);
    if (!['lanche', 'caixa', 'sacola'].includes(itemType)) {
      return sendJson(res, 400, { error: 'Escolha lanche, caixa pequena ou sacola.' });
    }
    const customerName = clean(body.customerName, 80);
    const customerPhone = clean(body.customerPhone, 20);
    const pickup = clean(body.pickup, 200);
    const dropoff = clean(body.dropoff, 200);
    if (customerName.length < 2) return sendJson(res, 400, { error: 'Escreva seu nome.' });
    if (customerPhone.replace(/\D/g, '').length < 8) return sendJson(res, 400, { error: 'Escreva seu zap.' });
    if (pickup.length < 3) return sendJson(res, 400, { error: 'Escreva de onde sai a entrega.' });
    if (dropoff.length < 3) return sendJson(res, 400, { error: 'Escreva para onde vai a entrega.' });

    let preferredDeliverer = clean(body.preferredDeliverer, 20) || 'qualquer';
    if (!['qualquer', 'mj', 'parceiro'].includes(preferredDeliverer)) preferredDeliverer = 'qualquer';
    let partnerId = null, preferredName = null;
    if (preferredDeliverer === 'parceiro') {
      const p = db.partners.find((x) => x.id === Number(body.partnerId) && x.active);
      if (!p) return sendJson(res, 400, { error: 'Esse entregador não está disponível agora. Escolha outro.' });
      partnerId = p.id; preferredName = p.name;
    }

    const order = {
      id: db.nextOrderId++,
      code: newTrackingCode(),
      deliveryCode: String(crypto.randomInt(1000, 10000)),
      itemType, pickup, dropoff,
      note: clean(body.note, 300),
      customerName, customerPhone,
      preferredDeliverer, preferredName,
      requestedPartnerId: partnerId,
      status: 'novo',
      priceCents: null,
      delivererType: null, partnerId: null, delivererName: null,
      partnerShareCents: null, mjShareCents: null, partnerPaid: false,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    db.orders.push(order); save(); avisarMj(order);
    const zapText = encodeURIComponent(
      `Oi MJ! Fiz um pedido no MJ BikeJá.\nPedido: ${order.code}\nItem: ${itemType}\nSai de: ${pickup}\nVai para: ${dropoff}\nNome: ${customerName}`);
    return sendJson(res, 201, {
      order: publicOrder(order),
      deliveryCode: order.deliveryCode,
      whatsappUrl: `https://wa.me/${MJ_WHATSAPP}?text=${zapText}`,
    });
  }

  // cliente acompanha pelo código
  if (parts[1] === 'orders' && parts[2] === 'track' && parts[3]) {
    const code = decodeURIComponent(parts[3]).toUpperCase();
    const order = db.orders.find((o) => o.code === code);
    if (!order) return sendJson(res, 404, { error: 'Pedido não encontrado. Confira o código.' });
    if (method === 'GET') return sendJson(res, 200, { order: publicOrder(order) });
    if (method === 'POST' && parts[4] === 'cancel') {
      if (order.status !== 'novo') return sendJson(res, 400, { error: 'Esse pedido já foi aceito, não dá para cancelar aqui. Chama no zap.' });
      order.status = 'cancelado'; touch(order);
      return sendJson(res, 200, { order: publicOrder(order) });
    }
  }

  // ----- dono (MJ) -----
  if (method === 'POST' && url.pathname === '/api/owner/login') {
    if (clean(body.password, 100) !== OWNER_PASSWORD) {
      return sendJson(res, 401, { error: 'Senha errada.' });
    }
    const token = crypto.randomBytes(24).toString('hex');
    ownerTokens.add(token);
    return sendJson(res, 200, { token });
  }
  if (parts[1] === 'owner') {
    if (!isOwner(req)) return sendJson(res, 401, { error: 'Entre com a senha do MJ.' });

    if (method === 'GET' && url.pathname === '/api/owner/orders') {
      const orders = [...db.orders].sort((a, b) => b.id - a.id).map(ownerOrder);
      const hoje = new Date().toISOString().slice(0, 10);
      const ganhoHoje = db.orders
        .filter((o) => o.status === 'entregue' && o.updatedAt.slice(0, 10) === hoje)
        .reduce((s, o) => s + (o.mjShareCents || 0), 0);
      return sendJson(res, 200, { orders, ganhoHojeMjCents: ganhoHoje });
    }
    if (method === 'GET' && url.pathname === '/api/owner/partners') {
      return sendJson(res, 200, {
        partners: db.partners.map((p) => ({
          id: p.id, name: p.name, phone: p.phone, active: p.active, ntfyTopic: p.ntfyTopic || null, totals: partnerTotals(p.id),
        })),
      });
    }
    if (method === 'POST' && url.pathname === '/api/owner/partners') {
      const name = clean(body.name, 80);
      const phone = clean(body.phone, 20);
      if (name.length < 2) return sendJson(res, 400, { error: 'Escreva o nome do parceiro.' });
      if (phone.replace(/\D/g, '').length < 8) return sendJson(res, 400, { error: 'Escreva o zap do parceiro.' });
      const partner = {
        id: db.nextPartnerId++, name, phone, active: true,
        secretCode: newPartnerCode(), ntfyTopic: 'mjbikeja-parceiro-' + crypto.randomBytes(6).toString('hex'), createdAt: new Date().toISOString(),
      };
      db.partners.push(partner); save();
      return sendJson(res, 201, { partner: { id: partner.id, name, phone, active: true, secretCode: partner.secretCode, ntfyTopic: partner.ntfyTopic } });
    }
    if (parts[2] === 'partners' && parts[3]) {
      const partner = db.partners.find((p) => p.id === Number(parts[3]));
      if (!partner) return sendJson(res, 404, { error: 'Parceiro não encontrado.' });
      if (method === 'POST' && parts[4] === 'active') {
        partner.active = body.active !== false; save();
        return sendJson(res, 200, { partner: { id: partner.id, name: partner.name, active: partner.active } });
      }
      if (method === 'POST' && parts[4] === 'reset-code') {
        partner.secretCode = newPartnerCode(); save();
        return sendJson(res, 200, { partner: { id: partner.id, name: partner.name, secretCode: partner.secretCode } });
      }
      if (method === 'POST' && parts[4] === 'mark-paid') {
        db.orders.forEach((o) => {
          if (o.partnerId === partner.id && o.status === 'entregue') o.partnerPaid = true;
        });
        save();
        return sendJson(res, 200, { totals: partnerTotals(partner.id) });
      }
    }
    if (parts[2] === 'orders' && parts[3]) {
      const order = db.orders.find((o) => o.id === Number(parts[3]));
      if (!order) return sendJson(res, 404, { error: 'Pedido não encontrado.' });
      const action = parts[4];
      if (method === 'POST' && action === 'accept') {
        const cents = parsePriceToCents(body.price);
        if (!cents) return sendJson(res, 400, { error: 'Coloque o preço final da entrega.' });
        if (!['novo', 'aceito'].includes(order.status)) return sendJson(res, 400, { error: 'Esse pedido não está esperando aceite.' });
        order.priceCents = cents;
        order.delivererType = 'mj'; order.partnerId = null; order.delivererName = 'MJ';
        order.status = 'aceito'; touch(order);
        return sendJson(res, 200, { order: ownerOrder(order) });
      }
      if (method === 'POST' && action === 'picked') {
        if (order.delivererType !== 'mj' || order.status !== 'aceito') return sendJson(res, 400, { error: 'Aceite o pedido antes de marcar que pegou.' });
        order.status = 'a_caminho'; touch(order);
        return sendJson(res, 200, { order: ownerOrder(order) });
      }
      if (method === 'POST' && action === 'confirm-delivery') {
        if (order.delivererType !== 'mj' || !['aceito', 'a_caminho'].includes(order.status)) {
          return sendJson(res, 400, { error: 'Esse pedido não está com o MJ para entregar.' });
        }
        if (clean(body.code, 10) !== order.deliveryCode) {
          return sendJson(res, 400, { error: 'Código errado. Não entrega sem o código certo!' });
        }
        finishDelivery(order);
        return sendJson(res, 200, { order: ownerOrder(order) });
      }
      if (method === 'POST' && action === 'returning') {
        if (!['aceito', 'a_caminho'].includes(order.status)) return sendJson(res, 400, { error: 'Esse pedido não dá para devolver agora.' });
        order.status = 'devolvendo'; touch(order);
        return sendJson(res, 200, { order: ownerOrder(order) });
      }
      if (method === 'POST' && action === 'returned') {
        if (order.status !== 'devolvendo') return sendJson(res, 400, { error: 'Marque primeiro que está voltando com o pedido.' });
        order.status = 'devolvido'; touch(order);
        return sendJson(res, 200, { order: ownerOrder(order) });
      }
      if (method === 'POST' && action === 'cancel') {
        if (['entregue', 'devolvido', 'cancelado'].includes(order.status)) return sendJson(res, 400, { error: 'Esse pedido já acabou.' });
        order.status = 'cancelado'; touch(order);
        return sendJson(res, 200, { order: ownerOrder(order) });
      }
    }
    return sendJson(res, 404, { error: 'Não achei isso.' });
  }

  // ----- parceiro -----
  if (parts[1] === 'partner') {
    const partner = partnerFromReq(req);
    if (!partner) return sendJson(res, 401, { error: 'Código errado ou parceiro pausado. Confira o código que o MJ te mandou.' });

    if (method === 'GET' && url.pathname === '/api/partner/panel') {
      const open = db.orders.filter((o) => o.status === 'novo' && (
        o.preferredDeliverer === 'qualquer' ||
        (o.preferredDeliverer === 'parceiro' && o.requestedPartnerId === partner.id)
      )).sort((a, b) => b.id - a.id).map((o) => partnerOrderView(o, partner));
      const mine = db.orders.filter((o) => o.partnerId === partner.id)
        .sort((a, b) => b.id - a.id).map((o) => partnerOrderView(o, partner));
      return sendJson(res, 200, {
        partner: { id: partner.id, name: partner.name },
        openOrders: open, myOrders: mine, totals: partnerTotals(partner.id),
      });
    }
    if (parts[2] === 'orders' && parts[3]) {
      const order = db.orders.find((o) => o.id === Number(parts[3]));
      if (!order) return sendJson(res, 404, { error: 'Pedido não encontrado.' });
      const action = parts[4];
      if (method === 'POST' && action === 'accept') {
        const cents = parsePriceToCents(body.price);
        if (!cents) return sendJson(res, 400, { error: 'Coloque o preço final da entrega.' });
        const canTake = order.status === 'novo' && (
          order.preferredDeliverer === 'qualquer' ||
          (order.preferredDeliverer === 'parceiro' && order.requestedPartnerId === partner.id));
        if (!canTake) return sendJson(res, 400, { error: 'Esse pedido já foi pego ou não é para você.' });
        order.priceCents = cents;
        order.delivererType = 'partner'; order.partnerId = partner.id; order.delivererName = partner.name;
        order.status = 'aceito'; touch(order);
        return sendJson(res, 200, { order: partnerOrderView(order, partner) });
      }
      if (order.partnerId !== partner.id) {
        return sendJson(res, 403, { error: 'Esse pedido não está com você.' });
      }
      if (method === 'POST' && action === 'picked') {
        if (order.status !== 'aceito') return sendJson(res, 400, { error: 'Aceite o pedido antes de marcar que pegou.' });
        order.status = 'a_caminho'; touch(order);
        return sendJson(res, 200, { order: partnerOrderView(order, partner) });
      }
      if (method === 'POST' && action === 'confirm-delivery') {
        if (!['aceito', 'a_caminho'].includes(order.status)) return sendJson(res, 400, { error: 'Esse pedido não está para entregar agora.' });
        if (clean(body.code, 10) !== order.deliveryCode) {
          return sendJson(res, 400, { error: 'Código errado. Não entrega sem o código certo! Sem código, volta com o pedido.' });
        }
        finishDelivery(order);
        return sendJson(res, 200, { order: partnerOrderView(order, partner), totals: partnerTotals(partner.id) });
      }
      if (method === 'POST' && action === 'returning') {
        if (!['aceito', 'a_caminho'].includes(order.status)) return sendJson(res, 400, { error: 'Esse pedido não dá para devolver agora.' });
        order.status = 'devolvendo'; touch(order);
        return sendJson(res, 200, { order: partnerOrderView(order, partner) });
      }
      if (method === 'POST' && action === 'returned') {
        if (order.status !== 'devolvendo') return sendJson(res, 400, { error: 'Marque primeiro que está voltando com o pedido.' });
        order.status = 'devolvido'; touch(order);
        return sendJson(res, 200, { order: partnerOrderView(order, partner) });
      }
      if (method === 'POST' && action === 'pass') {
        if (order.status !== 'aceito') return sendJson(res, 400, { error: 'Só dá para passar adiante antes de pegar o pedido.' });
        order.status = 'novo'; order.priceCents = null;
        order.delivererType = null; order.partnerId = null; order.delivererName = null;
        order.preferredDeliverer = 'qualquer'; order.requestedPartnerId = null; order.preferredName = null;
        touch(order);
        return sendJson(res, 200, { ok: true });
      }
    }
    return sendJson(res, 404, { error: 'Não achei isso.' });
  }

  return sendJson(res, 404, { error: 'Não achei isso.' });
}

// ---------- arquivos da tela ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
function serveStatic(req, res, url) {
  let file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  file = path.normalize(file);
  if (file.startsWith('..')) { res.writeHead(403); return res.end('Não pode.'); }
  const full = path.join(PUBLIC_DIR, file);
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Página não encontrada.'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch((e) => {
      console.error(e);
      sendJson(res, 500, { error: 'Deu um problema aqui. Tenta de novo.' });
    });
  } else {
    serveStatic(req, res, url);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`MJ BikeJá no ar na porta ${PORT}`);
  if (!process.env.MJ_PASSWORD) {
    console.log('AVISO: usando a senha padrão do painel do MJ. Troque com a variável MJ_PASSWORD.');
  }
});
