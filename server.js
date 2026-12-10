// Обработчик заявок со страницы paninskiy-lab.ru/marco-rossa/ (10.12.2026).
// Принимает заявку (имя, телефон, комментарий, выбранный дизайн) и отправляет письмо на почту лаборатории.
// Работает в Timeweb Cloud App Platform (Москва). Данные не хранятся и не пишутся в журнал — только уходят письмом.
// Настройки — переменные окружения в панели Timeweb (пароли в код не кладём):
//   MAIL_TO        — куда присылать заявки (levsha453@mail.ru)
//   SMTP_HOST      — smtp.mail.ru
//   SMTP_PORT      — 465
//   SMTP_USER      — ящик, с которого уходит письмо
//   SMTP_PASS      — пароль для внешних приложений этого ящика (вводит владелец ящика)
//   ALLOW_ORIGINS  — с каких сайтов можно отправлять (через запятую), по умолчанию https://paninskiy-lab.ru
const http = require('http');
const nodemailer = require('nodemailer');

const PORT = +process.env.PORT || 3000;
const ORIGINS = (process.env.ALLOW_ORIGINS || 'https://paninskiy-lab.ru,https://www.paninskiy-lab.ru').split(',').map(s => s.trim());
const TEST = process.env.MAIL_TEST === '1';   // проверка без настоящей отправки: письмо собирается, но никуда не уходит
const configured = () => TEST || (process.env.SMTP_USER && process.env.SMTP_PASS && process.env.MAIL_TO);
const transport = () => TEST ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.mail.ru', port: +(process.env.SMTP_PORT || 465), secure: +(process.env.SMTP_PORT || 465) === 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});

// не больше 5 заявок за 10 минут с одного адреса — защита от спама
const hits = new Map();
function limited(ip){
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < 600000);
  arr.push(now); hits.set(ip, arr); return arr.length > 5;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < 600000)) hits.delete(k); }, 600000).unref();

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B-\u001F]/g, '').trim().slice(0, max);
const TOPICS = { order: 'заказ аппарата', price: 'стоимость' };

function send(res, code, obj, origin){
  const h = { 'Content-Type': 'application/json; charset=utf-8' };
  if (origin) Object.assign(h, { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' });
  res.writeHead(code, h); res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  const origin = ORIGINS.includes(req.headers.origin) ? req.headers.origin : null;
  if (req.method === 'OPTIONS'){
    res.writeHead(204, origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' } : {});
    return res.end();
  }
  if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) return send(res, 200, { ok: true, configured: !!configured() });
  if (req.method !== 'POST' || req.url !== '/lead') return send(res, 404, { ok: false });
  if (!origin) return send(res, 403, { ok: false, error: 'origin' });

  let body = '';
  req.on('data', c => { body += c; if (body.length > 20000) req.destroy(); });
  req.on('end', async () => {
    let d; try { d = JSON.parse(body); } catch(e){ return send(res, 400, { ok: false, error: 'json' }, origin); }
    if (d.website) return send(res, 200, { ok: true }, origin);              // ловушка для ботов: поле невидимо для людей
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (limited(ip)) return send(res, 429, { ok: false, error: 'rate' }, origin);
    const name = clean(d.name, 100), phone = clean(d.phone, 40), comment = clean(d.comment, 2000), design = clean(d.design, 1000);
    const topic = TOPICS[d.topic] || TOPICS.order;
    if (!name || phone.replace(/\D/g, '').length < 5) return send(res, 400, { ok: false, error: 'fields' }, origin);
    if (d.consent !== true) return send(res, 400, { ok: false, error: 'consent' }, origin);
    if (!configured()) return send(res, 503, { ok: false, error: 'not_configured' }, origin);
    const text = [`Тема: ${topic}`, `Имя: ${name}`, `Телефон: ${phone}`, comment && `Комментарий: ${comment}`,
      design ? `\nВыбранный дизайн:\n${design}` : 'Дизайн: не выбран', '\nСогласие на обработку персональных данных: дано',
      `Отправлено со страницы ${origin}/marco-rossa/`].filter(Boolean).join('\n');
    try {
      await transport().sendMail({ from: `"Заявки PANINSKIY" <${process.env.SMTP_USER || 'test@example.com'}>`, to: process.env.MAIL_TO || 'test@example.com',
        subject: `Заявка с сайта: ${topic} (Марко Росса)`, text });
      console.log(new Date().toISOString(), 'заявка отправлена');                 // без имени и телефона
      send(res, 200, { ok: true }, origin);
    } catch(e){
      console.error(new Date().toISOString(), 'ошибка отправки письма:', e.code || e.message);
      send(res, 502, { ok: false, error: 'mail' }, origin);
    }
  });
}).listen(PORT, () => console.log('paninskiy-forms на порту', PORT));
