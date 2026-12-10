/* ==========================================================
   TOYLANDIA CARD - app.js
   Backend: Supabase (RLS attiva su `clienti` e `movimenti`).
   - Clienti anonimi  -> SOLO le RPC registra_cliente / get_mia_tessera
   - Staff in cassa   -> login Supabase Auth (email/password)
   Nessuna password o chiave segreta è presente in questo file.
   ========================================================== */

/* ---------- Configurazione Supabase (chiave PUBBLICA, ok nel frontend) ---------- */
const SUPABASE_URL = 'https://jiuzimrithttxowafgpk.supabase.co';
const SUPABASE_KEY = 'sb_publishable_a2k0heicqSB1ZB7v9X3RPg_bBJWqvd9';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

/* ==========================================================
   CATALOGO PREMI  (SEGNAPOSTO DI PROVA)
   >>> PER USARE I PREMI REALI MODIFICA SOLO QUESTA LISTA <<<
   Ogni premio: id univoco, nome, punti necessari, emoji.
   Il catalogo cliente e i tasti di riscatto in cassa si
   aggiornano da soli. Il nome del premio finisce nella
   descrizione del movimento, quindi tienilo chiaro.
   ========================================================== */
const PREMI = [
  { id: 'p1', nome: 'Premio Prova 1', punti: 100, emoji: '🎁' },
  { id: 'p2', nome: 'Premio Prova 2', punti: 250, emoji: '🧸' },
  { id: 'p3', nome: 'Premio Prova 3', punti: 500, emoji: '🚀' },
];

const LS_KEY = 'toylandia_codice_tessera';  // chiave localStorage
let tesseraCorrente = null;                  // {nome, codice_tessera, punti}
let clienteSel = null;                       // cliente selezionato in cassa

/* ---------- Utilità ---------- */
const $ = (id) => document.getElementById(id);

// Evita injection quando inseriamo testo dell'utente in innerHTML
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastTimer;
function toast(msg, tipo = '') {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast show ' + tipo;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), 3500);
}

// Disabilita un bottone mentre aspettiamo il server (evita doppi click)
async function conferma(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); }
  finally { if (btn) btn.disabled = false; }
}

/* ---------- Navigazione tra Cliente / Cassa ---------- */
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + tab.dataset.view));
  });
});

/* ==========================================================
   SEZIONE CLIENTE
   ========================================================== */

// Mostra o nasconde registrazione/tessera
function mostraTessera(t) {
  tesseraCorrente = t;
  $('cliente-auth').hidden = !!t;
  $('cliente-card').hidden = !t;
  if (!t) return;

  $('t-nome').textContent = t.nome;
  $('t-codice').textContent = t.codice_tessera;
  $('t-punti').textContent = t.punti;

  // QR code personale: contiene il codice tessera
  const qr = $('t-qr');
  qr.innerHTML = '';
  new QRCode(qr, { text: t.codice_tessera, width: 256, height: 256, colorDark: '#2B2650', colorLight: '#FFFFFF' });

  // Messaggio "prossimo premio" in fondo alla tessera
  const prossimo = PREMI.find((p) => p.punti > t.punti);
  $('t-prossimo').textContent = prossimo
    ? `🎯 Mancano ${prossimo.punti - t.punti} punti a "${prossimo.nome}"`
    : '🌟 Hai sbloccato tutti i premi!';

  disegnaPremiCliente(t.punti);
}

// Catalogo premi con evidenza di quelli sbloccati
function disegnaPremiCliente(punti) {
  $('lista-premi').innerHTML = PREMI.map((p) => {
    const ok = punti >= p.punti;
    const perc = Math.min(100, Math.round((punti / p.punti) * 100));
    return `<li class="premio ${ok ? 'sbloccato' : ''}">
      <span class="premio-icona">${p.emoji}</span>
      <div class="premio-info">
        <div class="premio-nome">${esc(p.nome)}</div>
        <div class="premio-stato">${ok ? '✅ Sbloccato! Chiedilo in cassa' : 'Ti mancano ' + (p.punti - punti) + ' punti'}</div>
        <div class="progress"><span style="width:${perc}%"></span></div>
      </div>
      <span class="premio-punti">${p.punti} pt</span>
    </li>`;
  }).join('');
}

// Legge la tessera dal database tramite RPC (restituisce solo nome, codice, punti)
async function caricaTessera(codice, silenzioso = false) {
  const { data, error } = await sb.rpc('get_mia_tessera', { p_codice: codice });
  const riga = Array.isArray(data) ? data[0] : data;
  if (error || !riga) {
    if (!silenzioso) toast('Tessera non trovata. Controlla il codice.', 'err');
    return false;
  }
  localStorage.setItem(LS_KEY, riga.codice_tessera);
  mostraTessera(riga);
  return true;
}

// Registrazione nuovo cliente
$('form-registrazione').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nome = $('reg-nome').value.trim();
  const tel = $('reg-telefono').value.trim();
  if (nome.length < 2) return toast('Inserisci nome e cognome.', 'err');
  if (tel.replace(/\D/g, '').length < 6) return toast('Inserisci un numero di telefono valido.', 'err');
  if (!$('reg-privacy').checked) return toast('Per registrarti devi accettare il consenso privacy.', 'err');

  await conferma(e.submitter, async () => {
    const { data, error } = await sb.rpc('registra_cliente', { p_nome: nome, p_telefono: tel });
    if (error) return toast('Registrazione non riuscita. Riprova.', 'err');
    // La RPC può restituire una stringa, un oggetto o un array: gestiamo tutti i casi
    const r = Array.isArray(data) ? data[0] : data;
    const codice = typeof r === 'string' ? r : r && r.codice_tessera;
    if (!codice) return toast('Registrazione non riuscita. Riprova.', 'err');
    await caricaTessera(codice);
    toast('Benvenuto in Toylandia! +10 punti 🎉', 'ok');
  });
});

// Recupero tessera esistente
$('form-recupero').addEventListener('submit', async (e) => {
  e.preventDefault();
  const codice = $('rec-codice').value.trim().toUpperCase();
  if (!codice.startsWith('TYL-')) return toast('Il codice deve iniziare con TYL-', 'err');
  await conferma(e.submitter, () => caricaTessera(codice));
});

$('btn-aggiorna').addEventListener('click', (e) =>
  conferma(e.currentTarget, async () => {
    if (await caricaTessera(tesseraCorrente.codice_tessera)) toast('Saldo aggiornato ✔', 'ok');
  }));

$('btn-esci').addEventListener('click', () => {
  if (!confirm('Vuoi uscire da questa tessera? Ti servirà il codice per riaprirla.')) return;
  localStorage.removeItem(LS_KEY);
  mostraTessera(null);
});

/* ==========================================================
   SEZIONE CASSA (solo staff autenticato)
   ========================================================== */

function aggiornaStatoCassa(sessione) {
  $('cassa-login').hidden = !!sessione;
  $('cassa-panel').hidden = !sessione;
  if (!sessione) { chiudiScanner(); clienteSel = null; $('cliente-sel').hidden = true; $('risultati').innerHTML = ''; }
}

// Login con email/password (Supabase Auth)
$('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  await conferma(e.submitter, async () => {
    const { error } = await sb.auth.signInWithPassword({
      email: $('login-email').value.trim(),
      password: $('login-password').value,
    });
    if (error) return toast('Email o password non corretti.', 'err');
    $('login-password').value = '';
    toast('Accesso effettuato ✔', 'ok');
  });
});

$('btn-logout').addEventListener('click', () => sb.auth.signOut());

// Reagisce a login/logout/scadenza sessione
sb.auth.onAuthStateChange((_evento, sessione) => aggiornaStatoCassa(sessione));

// Ricerca per nome, telefono o codice tessera
$('form-cerca').addEventListener('submit', async (e) => {
  e.preventDefault();
  // Rimuoviamo i caratteri che romperebbero il filtro PostgREST
  const q = $('cerca-q').value.replace(/[,()%*\\]/g, ' ').trim();
  if (q.length < 2) return toast('Scrivi almeno 2 caratteri.', 'err');

  await conferma(e.submitter, async () => {
    const { data, error } = await sb.from('clienti')
      .select('id, nome, telefono, codice_tessera, punti')
      .or(`nome.ilike.*${q}*,telefono.ilike.*${q}*,codice_tessera.ilike.*${q}*`)
      .order('nome').limit(20);
    if (error) return toast('Errore nella ricerca. Sei ancora connesso?', 'err');

    const ul = $('risultati');
    if (!data.length) { ul.innerHTML = '<li class="muted" style="margin-top:12px">Nessun cliente trovato.</li>'; return; }
    ul.innerHTML = data.map((c) => `<li><button type="button" data-id="${esc(c.id)}">
      <strong>${esc(c.nome)}</strong><span>${esc(c.telefono)} · ${esc(c.codice_tessera)} · ${c.punti} pt</span>
    </button></li>`).join('');
    ul._dati = data; // teniamo i risultati in memoria per la selezione
  });
});

$('risultati').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  const c = $('risultati')._dati.find((x) => String(x.id) === b.dataset.id);
  if (c) { clienteSel = c; disegnaClienteSel(); }
});

// Scheda del cliente selezionato: aggiunta punti + riscatto premi
function disegnaClienteSel() {
  const c = clienteSel;
  const box = $('cliente-sel');
  box.hidden = false;
  box.innerHTML = `
    <div class="cl-head">
      <div class="cl-avatar">${esc((c.nome || '?').trim().charAt(0).toUpperCase())}</div>
      <div>
        <div class="cl-nome">${esc(c.nome)}</div>
        <div class="muted small">${esc(c.telefono)} · ${esc(c.codice_tessera)}</div>
      </div>
    </div>
    <div class="cl-punti">${c.punti} pt</div>

    <div class="cassa-sezione">
      <h2>➕ Aggiungi punti</h2>
      <label for="importo">Importo speso (€)</label>
      <input id="importo" type="number" inputmode="decimal" min="1" step="0.01" placeholder="Es. 24,50">
      <div class="anteprima" id="anteprima"></div>
      <button id="btn-aggiungi" class="btn btn-success" type="button">Aggiungi punti</button>
    </div>

    <div class="cassa-sezione">
      <h2>🎁 Riscatta un premio</h2>
      ${PREMI.map((p) => `<button class="btn btn-secondary btn-premio" type="button" data-id="${p.id}" ${c.punti < p.punti ? 'disabled' : ''}>
        ${p.emoji} ${esc(p.nome)} — ${p.punti} pt</button>`).join('')}
    </div>`;

  // Anteprima: 1€ = 1 punto intero (arrotondato per difetto)
  $('importo').addEventListener('input', () => {
    const pt = puntiDaImporto($('importo').value);
    $('anteprima').textContent = pt > 0 ? `= ${pt} punti` : '';
  });
  $('btn-aggiungi').addEventListener('click', (e) => conferma(e.currentTarget, aggiungiPunti));
  box.querySelectorAll('.btn-premio').forEach((b) =>
    b.addEventListener('click', () => conferma(b, () => riscattaPremio(PREMI.find((p) => p.id === b.dataset.id)))));
}

const parseImporto = (v) => parseFloat(String(v).replace(',', '.'));
const puntiDaImporto = (v) => { const n = parseImporto(v); return Number.isFinite(n) ? Math.floor(n) : 0; };

/* Applica un movimento: aggiorna `clienti` e scrive su `movimenti`.
   Il saldo viene aggiornato solo se nel frattempo non è cambiato
   (.eq('punti', vecchio)), così due operazioni contemporanee
   non si sovrascrivono. Se la scrittura del movimento fallisce,
   il saldo viene ripristinato. */
async function applicaMovimento(delta, mov) {
  const c = clienteSel;
  const nuovo = c.punti + delta;
  if (nuovo < 0) throw new Error('Punti insufficienti.');

  const { data, error } = await sb.from('clienti')
    .update({ punti: nuovo }).eq('id', c.id).eq('punti', c.punti).select();
  if (error) throw new Error('Impossibile aggiornare i punti.');
  if (!data.length) { await ricaricaClienteSel(); throw new Error('Il saldo è cambiato: ricontrolla e riprova.'); }

  const { error: errMov } = await sb.from('movimenti').insert({
    cliente_id: c.id, tipo: mov.tipo, importo_euro: mov.importo_euro ?? null,
    punti_delta: delta, descrizione: mov.descrizione,
  });
  if (errMov) {
    await sb.from('clienti').update({ punti: c.punti }).eq('id', c.id).eq('punti', nuovo); // rollback
    throw new Error('Movimento non registrato: operazione annullata.');
  }
  clienteSel.punti = nuovo;
  disegnaClienteSel();
}

async function ricaricaClienteSel() {
  const { data } = await sb.from('clienti').select('id, nome, telefono, codice_tessera, punti').eq('id', clienteSel.id).single();
  if (data) { clienteSel = data; disegnaClienteSel(); }
}

async function aggiungiPunti() {
  const importo = parseImporto($('importo').value);
  const pt = puntiDaImporto($('importo').value);
  if (!(importo > 0) || pt < 1) return toast('Inserisci un importo di almeno 1 €.', 'err');
  try {
    await applicaMovimento(pt, { tipo: 'aggiunta', importo_euro: importo, descrizione: `Acquisto di ${importo.toFixed(2)} €` });
    toast(`+${pt} punti aggiunti ✔`, 'ok');
  } catch (err) { toast(err.message, 'err'); }
}

async function riscattaPremio(p) {
  if (!p) return;
  if (clienteSel.punti < p.punti) return toast('Punti insufficienti.', 'err');
  if (!confirm(`Riscattare "${p.nome}" per ${p.punti} punti?`)) return;
  try {
    await applicaMovimento(-p.punti, { tipo: 'riscatto', descrizione: `Riscatto premio: ${p.nome}` });
    toast(`Premio riscattato: -${p.punti} punti ✔`, 'ok');
  } catch (err) { toast(err.message, 'err'); }
}

/* ==========================================================
   SCANNER QR (fotocamera) - libreria html5-qrcode
   Serve HTTPS (o localhost) e il permesso alla fotocamera.
   Il QR della tessera contiene il codice TYL-...
   ========================================================== */
let scanner = null;
let scanInCorso = false;

async function apriScanner() {
  if (scanner) return;
  $('scanner-modal').hidden = false;
  scanner = new Html5Qrcode('qr-reader');
  try {
    await scanner.start(
      { facingMode: 'environment' },                 // fotocamera posteriore
      { fps: 10, qrbox: { width: 230, height: 230 } },
      onScanOk,
      () => {}                                       // errori di lettura per frame: ignorati
    );
  } catch (err) {
    await chiudiScanner();
    toast('Fotocamera non disponibile. Consenti l\'accesso e usa HTTPS.', 'err');
  }
}

async function chiudiScanner() {
  $('scanner-modal').hidden = true;
  const s = scanner;
  scanner = null;
  if (s) { try { await s.stop(); s.clear(); } catch (e) { /* già fermo */ } }
}

async function onScanOk(testo) {
  if (scanInCorso) return;                           // evita letture doppie
  scanInCorso = true;
  navigator.vibrate?.(80);
  const codice = String(testo).trim().toUpperCase();
  await chiudiScanner();
  try {
    if (!codice.startsWith('TYL-')) return toast('QR non valido: non è una tessera Toylandia.', 'err');
    const { data, error } = await sb.from('clienti')
      .select('id, nome, telefono, codice_tessera, punti')
      .eq('codice_tessera', codice).maybeSingle();
    if (error) return toast('Errore nella ricerca. Sei ancora connesso?', 'err');
    if (!data) return toast('Tessera non trovata.', 'err');
    $('risultati').innerHTML = '';
    clienteSel = data;
    disegnaClienteSel();
    $('cliente-sel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(`Tessera di ${data.nome} ✔`, 'ok');
  } finally { scanInCorso = false; }
}

$('btn-scan').addEventListener('click', apriScanner);
$('btn-chiudi-scanner').addEventListener('click', chiudiScanner);

/* ==========================================================
   AVVIO
   ========================================================== */
(async function init() {
  // 1) Tessera salvata sul telefono? Riapriamola subito.
  const salvato = localStorage.getItem(LS_KEY);
  if (salvato) {
    const ok = await caricaTessera(salvato, true);
    if (!ok) localStorage.removeItem(LS_KEY);
  }
  // 2) Sessione staff già attiva?
  const { data } = await sb.auth.getSession();
  aggiornaStatoCassa(data.session);
})();
