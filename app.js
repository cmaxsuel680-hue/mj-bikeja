'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reais = (cents) => cents == null ? 'a combinar'
  : 'R$ ' + (cents / 100).toFixed(2).replace('.', ',');
const ITEM = { lanche: '🍔 Lanche', caixa: '📦 Caixa pequena', sacola: '🛍️ Sacola' };
const STATUS = {
  novo: '⏳ Esperando o entregador aceitar',
  aceito: '✅ Entregador aceitou! Já vai buscar',
  a_caminho: '🚲 Pegou e está a caminho!',
  entregue: '🎉 Entregue! Obrigado pela confiança!',
  devolvendo: '↩️ Voltando para quem pediu (sem o código não entrega)',
  devolvido: '↩️ Devolvido para quem pediu',
  cancelado: '❌ Pedido cancelado',
};

async function api(path, opts) {
  const res = await fetch(path, {
    method: (opts && opts.method) || 'GET',
    headers: { 'Content-Type': 'application/json', ...((opts && opts.headers) || {}) },
    body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Deu um problema. Tenta de novo.');
  return data;
}

// abas
document.querySelectorAll('#tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
  };
});

// ---------- pedir ----------
let itemEscolhido = 'lanche';
document.querySelectorAll('#items button').forEach((b) => {
  b.onclick = () => {
    itemEscolhido = b.dataset.item;
    document.querySelectorAll('#items button').forEach((x) => x.classList.toggle('selected', x === b));
  };
});
async function carregarEntregadores() {
  try {
    const { partners } = await api('/api/deliverers');
    const sel = $('#c-entregador');
    partners.forEach((p) => {
      const op = document.createElement('option');
      op.value = 'parceiro:' + p.id;
      op.textContent = 'Entregar com ' + p.name;
      sel.appendChild(op);
    });
  } catch { /* sem parceiros ainda, tudo bem */ }
}
carregarEntregadores();

$('#btn-pedir').onclick = async () => {
  const erro = $('#erro-pedir'); erro.textContent = '';
  const escolha = $('#c-entregador').value;
  const body = {
    itemType: itemEscolhido,
    customerName: $('#c-nome').value,
    customerPhone: $('#c-zap').value,
    pickup: $('#c-sai').value,
    dropoff: $('#c-vai').value,
    note: $('#c-recado').value,
    preferredDeliverer: escolha.startsWith('parceiro:') ? 'parceiro' : escolha,
    partnerId: escolha.startsWith('parceiro:') ? Number(escolha.split(':')[1]) : null,
  };
  try {
    const { order, deliveryCode, whatsappUrl } = await api('/api/orders', { method: 'POST', body });
    const box = $('#pedido-feito');
    box.classList.remove('hidden');
    box.innerHTML = `
      <h2>✅ Pedido feito!</h2>
      <p>Código do seu pedido: <strong>${esc(order.code)}</strong><br>
      <small>Guarda esse código para acompanhar na aba “Acompanhar”.</small></p>
      <p><strong>Importante:</strong> manda esse código de 4 números para a pessoa que vai receber.
      O entregador só entrega se ela falar o código certo.</p>
      <div class="codigo-grande">${esc(deliveryCode)}</div>
      <a class="zap" href="${esc(whatsappUrl)}" target="_blank" rel="noopener">Avisar o MJ no zap 📲</a>`;
    box.scrollIntoView({ behavior: 'smooth' });
  } catch (e) { erro.textContent = e.message; }
};

// ---------- acompanhar ----------
function passos(status) {
  const ordem = ['novo', 'aceito', 'a_caminho', 'entregue'];
  const rotulos = ['Pedido feito', 'Aceito', 'A caminho', 'Entregue'];
  const atual = ordem.indexOf(status);
  if (atual < 0) return '';
  return '<div class="passos">' + rotulos.map((r, i) =>
    `<span class="${i <= atual ? 'feito' : ''}">${r}</span>`).join('') + '</div>';
}
function mapaPedido(o) {
  const sai = encodeURIComponent(o.pickup + ', Itamaraju, BA');
  const vai = encodeURIComponent(o.dropoff + ', Itamaraju, BA');
  return `<iframe title="Mapa do caminho em Itamaraju" loading="lazy" style="width:100%;height:220px;border:0;border-radius:12px;margin-top:8px" src="https://maps.google.com/maps?saddr=${sai}&daddr=${vai}&output=embed"></iframe>
  <a class="zap" href="https://www.google.com/maps/dir/?api=1&origin=${sai}&destination=${vai}&travelmode=bicycling" target="_blank" rel="noopener">Ver caminho no mapa 🗺️</a>`;
}
function cartaoPedido(o, extra) {
  return `<div class="pedido">
    <span class="selo">${esc(o.code)}</span>
    <p class="status">${esc(STATUS[o.status] || o.status)}</p>
    ${passos(o.status)}
    <p>${esc(ITEM[o.itemType] || o.itemType)}<br>
    Sai de: <strong>${esc(o.pickup)}</strong><br>
    Vai para: <strong>${esc(o.dropoff)}</strong>
    ${o.note ? '<br>Recado: ' + esc(o.note) : ''}
    <br>Preço: <strong>${reais(o.priceCents)}</strong>
    ${o.delivererName ? '<br>Entregador: <strong>' + esc(o.delivererName) + '</strong>' : ''}
    ${extra || ''}</p>
    ${mapaPedido(o)}
  </div>`;
}
let acompanharTimer = null;
async function acompanhar() {
  const codigo = $('#a-codigo').value.trim().toUpperCase();
  const erro = $('#erro-acompanhar'); erro.textContent = '';
  if (!codigo) { erro.textContent = 'Digite o código do pedido.'; return; }
  try {
    const { order } = await api('/api/orders/track/' + encodeURIComponent(codigo));
    $('#acompanhar-resultado').innerHTML = cartaoPedido(order) +
      (order.status === 'entregue'
        ? '<p><strong>✅ Seu pedido foi entregue.</strong> Precisando de outra entrega, é só pedir de novo!</p>' : '');
    clearTimeout(acompanharTimer);
    if (!['entregue', 'devolvido', 'cancelado'].includes(order.status)) {
      acompanharTimer = setTimeout(acompanhar, 15000); // atualiza sozinho
    }
  } catch (e) { erro.textContent = e.message; }
}
$('#btn-acompanhar').onclick = acompanhar;

// ---------- parceiro ----------
let parceiroCodigo = '';
const parceiroHeaders = () => ({ 'x-partner-code': parceiroCodigo });
async function parceiroAcaoInterno(id, acao, body) {
  await api(`/api/partner/orders/${id}/${acao}`, { method: 'POST', headers: parceiroHeaders(), body: body || {} });
  carregarParceiroInterno();
}
function botoesParceiro(o) {
  if (o.status === 'novo') return `
    <label>Preço final da entrega (R$)
      <input id="preco-p-${o.id}" inputmode="decimal" placeholder="Ex.: 10">
    </label>
    <button class="acao" onclick="parceiroAceitar(${o.id})">Aceitar essa entrega ✅</button>`;
  if (o.status === 'aceito') return `
    <button class="acao" onclick="parceiroAcao(${o.id},'picked')">Peguei, tô indo! 🚲</button>
    ${blocoEntregar('p', o.id)}
    <button class="acao cinza" onclick="parceiroAcao(${o.id},'pass')">Passar para outro entregador</button>
    <button class="acao vermelho" onclick="parceiroAcao(${o.id},'returning')">A pessoa não tem o código — voltar</button>`;
  if (o.status === 'a_caminho') return `
    ${blocoEntregar('p', o.id)}
    <button class="acao vermelho" onclick="parceiroAcao(${o.id},'returning')">A pessoa não tem o código — voltar</button>`;
  if (o.status === 'devolvendo') return `
    <button class="acao amarelo" onclick="parceiroAcao(${o.id},'returned')">Já devolvi para quem pediu</button>`;
  return '';
}
function blocoEntregar(prefixo, id) {
  return `<label>Código de 4 números que a pessoa falou
      <input id="codigo-${prefixo}-${id}" inputmode="numeric" maxlength="4" placeholder="Ex.: 1234">
    </label>
    <button class="acao amarelo" onclick="confirmarEntrega('${prefixo}',${id})">Entregar com o código 🎉</button>`;
}
window.parceiroAceitar = (id) =>
  parceiroAcaoInterno(id, 'accept', { price: document.getElementById('preco-p-' + id).value })
    .catch((e) => alert(e.message));
window.parceiroAcao = (id, acao) => parceiroAcaoInterno(id, acao).catch((e) => alert(e.message));
window.confirmarEntrega = async (prefixo, id) => {
  const code = document.getElementById(`codigo-${prefixo}-${id}`).value.trim();
  try {
    if (prefixo === 'p') await parceiroAcaoInterno(id, 'confirm-delivery', { code });
    else { await donoAcaoInterno(id, 'confirm-delivery', { code }); }
  } catch (e) { alert(e.message); }
};
async function carregarParceiroInterno() {
  const data = await api('/api/partner/panel', { headers: parceiroHeaders() });
  $('#parceiro-login').classList.add('hidden');
  const painel = $('#parceiro-painel');
  painel.classList.remove('hidden');
  const t = data.totals;
  painel.innerHTML = `
    <div class="card">
      <h2>Olá, ${esc(data.partner.name)}! 🚲</h2>
      <p>Entregas feitas: <strong>${t.entregas}</strong><br>
      Você já ganhou: <strong>${reais(t.ganhouCents)}</strong><br>
      Já recebeu: <strong>${reais(t.jaRecebeuCents)}</strong><br>
      Falta receber do MJ: <strong>${reais(t.faltaReceberCents)}</strong></p>
      <button class="acao cinza" onclick="carregarParceiro()"">Atualizar pedidos 🔄</button>
    </div>
    <div class="card"><h2>Pedidos esperando</h2>
      ${data.openOrders.length ? data.openOrders.map((o) => cartaoPedido(o) + botoesParceiro(o)).join('')
        : '<p>Nenhum pedido esperando agora.</p>'}
    </div>
    <div class="card"><h2>Meus pedidos</h2>
      ${data.myOrders.length ? data.myOrders.map((o) => cartaoPedido(o,
        (o.customerName ? '<br>Cliente: <strong>' + esc(o.customerName) + '</strong> · Zap: ' + esc(o.customerPhone) : '') +
        (o.partnerShareCents != null ? '<br>Seu ganho (80%): <strong>' + reais(o.partnerShareCents) + '</strong>' : '')
      ) + botoesParceiro(o)).join('') : '<p>Você ainda não pegou nenhum pedido.</p>'}
    </div>`;
}
window.carregarParceiro = () => carregarParceiroInterno().catch((e) => alert(e.message));
$('#btn-parceiro-entrar').onclick = async () => {
  parceiroCodigo = $('#p-codigo').value.trim().toUpperCase();
  $('#erro-parceiro').textContent = '';
  try { await carregarParceiroInterno(); }
  catch (e) { $('#erro-parceiro').textContent = e.message; }
};

// ---------- dono ----------
let donoToken = '';
const donoHeaders = () => ({ Authorization: 'Bearer ' + donoToken });
async function donoAcaoInterno(id, acao, body) {
  await api(`/api/owner/orders/${id}/${acao}`, { method: 'POST', headers: donoHeaders(), body: body || {} });
  carregarDonoInterno();
}
window.donoAcao = (id, acao) => donoAcaoInterno(id, acao).catch((e) => alert(e.message));
window.donoAceitar = (id) =>
  donoAcaoInterno(id, 'accept', { price: document.getElementById('preco-d-' + id).value })
    .catch((e) => alert(e.message));
function botoesDono(o) {
  let html = '';
  if (o.status === 'novo') html += `
    <label>Preço final da entrega (R$)
      <input id="preco-d-${o.id}" inputmode="decimal" placeholder="Ex.: 10">
    </label>
    <button class="acao" onclick="donoAceitar(${o.id})">Eu mesmo entrego — aceitar ✅</button>`;
  if (o.delivererType === 'mj' && o.status === 'aceito') html += `
    <button class="acao" onclick="donoAcao(${o.id},'picked')">Peguei, tô indo! 🚲</button>
    ${blocoEntregar('d', o.id)}
    <button class="acao vermelho" onclick="donoAcao(${o.id},'returning')">A pessoa não tem o código — voltar</button>`;
  if (o.delivererType === 'mj' && o.status === 'a_caminho') html += `
    ${blocoEntregar('d', o.id)}
    <button class="acao vermelho" onclick="donoAcao(${o.id},'returning')">A pessoa não tem o código — voltar</button>`;
  if (o.status === 'devolvendo') html += `
    <button class="acao amarelo" onclick="donoAcao(${o.id},'returned')">Já devolvi para quem pediu</button>`;
  if (!['entregue', 'devolvido', 'cancelado'].includes(o.status)) html += `
    <button class="acao cinza" onclick="if(confirm('Cancelar esse pedido?')) donoAcao(${o.id},'cancel')">Cancelar pedido</button>`;
  return html;
}
window.cadastrarParceiro = async () => {
  try {
    const { partner } = await api('/api/owner/partners', {
      method: 'POST', headers: donoHeaders(),
      body: { name: $('#np-nome').value, phone: $('#np-zap').value },
    });
    const texto = encodeURIComponent(
      `Oi ${partner.name}! Você vai entrar como parceiro de entrega no MJ BikeJá aqui em Itamaraju.\n` +
      `Abre o link do aplicativo, toca na aba Parceiro e entra com esse código: ${partner.secretCode}\n` +
      `De cada entrega, 80% é seu: numa entrega de R$ 10, você fica com R$ 8.\n` +
      `Só entrega com o código de 4 números que a pessoa que vai receber te falar. Sem o código, volta com o pedido.\n` +
      `Para receber aviso de pedido novo no celular: instala o aplicativo ntfy na Play Store, toca no + e coloca esse código de aviso: ${partner.ntfyTopic}`);
    const zap = partner.phone.replace(/\D/g, '');
    alert(`Parceiro ${partner.name} cadastrado!\nCódigo secreto dele: ${partner.secretCode}\nGuarda esse código para mandar para ele.`);
    window.open(`https://wa.me/55${zap}?text=${texto}`, '_blank');
    carregarDonoInterno();
  } catch (e) { alert(e.message); }
};
window.parceiroAtivo = async (id, active) => {
  try {
    await api(`/api/owner/partners/${id}/active`, { method: 'POST', headers: donoHeaders(), body: { active } });
    carregarDonoInterno();
  } catch (e) { alert(e.message); }
};
window.parceiroCodigoNovo = async (id, nome) => {
  if (!confirm('Gerar código novo para ' + nome + '? O código velho para de valer na hora.')) return;
  try {
    const { partner } = await api(`/api/owner/partners/${id}/reset-code`, { method: 'POST', headers: donoHeaders(), body: {} });
    alert(`Código novo de ${partner.name}: ${partner.secretCode}`);
  } catch (e) { alert(e.message); }
};
window.parceiroPagar = async (id, nome) => {
  if (!confirm('Você já pagou tudo que faltava para ' + nome + ' (dinheiro ou Pix)?')) return;
  try {
    await api(`/api/owner/partners/${id}/mark-paid`, { method: 'POST', headers: donoHeaders(), body: {} });
    carregarDonoInterno();
  } catch (e) { alert(e.message); }
};
async function carregarDonoInterno() {
  const [{ orders, ganhoHojeMjCents }, { partners }] = await Promise.all([
    api('/api/owner/orders', { headers: donoHeaders() }),
    api('/api/owner/partners', { headers: donoHeaders() }),
  ]);
  $('#dono-login').classList.add('hidden');
  const painel = $('#dono-painel');
  painel.classList.remove('hidden');
  painel.innerHTML = `
    <div class="card">
      <h2>Painel do MJ 🚲</h2>
      <p>Seu ganho de hoje: <strong>${reais(ganhoHojeMjCents)}</strong></p>
      <button class="acao cinza" onclick="carregarDono()"">Atualizar pedidos 🔄</button>
    </div>
    <div class="card"><h2>Pedidos</h2>
      ${orders.length ? orders.map((o) => cartaoPedido(o,
        '<br>Cliente: <strong>' + esc(o.customerName) + '</strong> · Zap: ' + esc(o.customerPhone) +
        (o.preferredDeliverer === 'parceiro' ? '<br>Cliente pediu o entregador: <strong>' + esc(o.preferredName) + '</strong>' : '') +
        (o.preferredDeliverer === 'mj' ? '<br>Cliente pediu: <strong>só o MJ</strong>' : '') +
        (o.mjShareCents != null ? '<br>Seu ganho: <strong>' + reais(o.mjShareCents) + '</strong>' : '') +
        (o.partnerShareCents != null ? '<br>Ganho do parceiro (80%): <strong>' + reais(o.partnerShareCents) + '</strong>' +
          (o.partnerPaid ? ' (já pago)' : ' (falta pagar)') : '')
      ) + botoesDono(o)).join('') : '<p>Nenhum pedido ainda. Divulga o link!</p>'}
    </div>
    <div class="card">
      <h2>Meus parceiros</h2>
      ${partners.length ? partners.map((p) => `
        <div class="pedido">
          <p><strong>${esc(p.name)}</strong> ${p.active ? '' : '<span class="selo">pausado</span>'}<br>
          Zap: ${esc(p.phone)}<br>
          Entregas: ${p.totals.entregas} · Ganhou: ${reais(p.totals.ganhouCents)} ·
          Já recebeu: ${reais(p.totals.jaRecebeuCents)} · <strong>Falta pagar: ${reais(p.totals.faltaReceberCents)}</strong><br>
          Sua margem (20%): <strong>${reais(p.totals.margemMjCents)}</strong>${p.ntfyTopic ? '<br>Código de aviso dele no ntfy: <strong>' + esc(p.ntfyTopic) + '</strong>' : ''}</p>
          ${p.totals.faltaReceberCents > 0
            ? `<button class="acao amarelo" onclick="parceiroPagar(${p.id},'${esc(p.name)}')">Já paguei ele 💸</button>` : ''}
          ${p.active
            ? `<button class="acao cinza" onclick="parceiroAtivo(${p.id},false)">Pausar parceiro</button>`
            : `<button class="acao" onclick="parceiroAtivo(${p.id},true)">Reativar parceiro</button>`}
          <button class="acao cinza" onclick="parceiroCodigoNovo(${p.id},'${esc(p.name)}')">Gerar código novo</button>
        </div>`).join('') : '<p>Nenhum parceiro cadastrado ainda.</p>'}
      <h3>Cadastrar parceiro novo</h3>
      <label>Nome do parceiro<input id="np-nome" placeholder="Ex.: Amanda"></label>
      <label>Zap do parceiro<input id="np-zap" inputmode="tel" placeholder="Ex.: 73 99999-9999"></label>
      <button class="big" onclick="cadastrarParceiro()">Cadastrar e mandar código no zap</button>
    </div>`;
}
window.carregarDono = () => carregarDonoInterno().catch((e) => alert(e.message));
$('#btn-dono-entrar').onclick = async () => {
  $('#erro-dono').textContent = '';
  try {
    const { token } = await api('/api/owner/login', {
      method: 'POST', body: { password: $('#d-senha').value },
    });
    donoToken = token;
    await carregarDonoInterno();
  } catch (e) { $('#erro-dono').textContent = e.message; }
};
