// Mi Cancha — widget de monitoreo (Scriptable, iPhone). Tamaños: mediano y grande.
// 1) Cambia API y KEY. 2) Añade un widget de Scriptable en la pantalla de inicio y elige este script.
const API = "https://TU-DOMINIO/api/v1/widget/stats";
const KEY = "PEGA_AQUI_TU_WIDGET_API_KEY";

const BG = new Color("#0b1f17"), FG = Color.white();
const MUTED = new Color("#8fb3a3"), GREEN = new Color("#4ade80"), AMBER = new Color("#fbbf24");

async function load() {
  const req = new Request(API);
  req.headers = { "x-widget-key": KEY };
  req.timeoutInterval = 15;
  return await req.loadJSON();
}

function delta(n, label) {
  return n > 0 ? `+${n} ${label}` : `0 ${label}`;
}

function text(stack, s, size, color, bold) {
  const t = stack.addText(String(s));
  t.font = bold ? Font.boldRoundedSystemFont(size) : Font.mediumSystemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

function metric(parent, title, c) {
  const s = parent.addStack();
  s.layoutVertically();
  text(s, title, 11, MUTED, false);
  text(s, c.total, 34, FG, true);
  text(s, delta(c.today, "hoy"), 12, c.today > 0 ? GREEN : MUTED, true);
  text(s, delta(c.week, "7 días"), 11, c.week > 0 ? GREEN : MUTED, false);
  return s;
}

// Barras de los últimos días para una serie.
function chart(parent, values, color, w, h) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const max = Math.max(1, ...values);
  const gap = 3, bw = (w - gap * (values.length - 1)) / values.length;
  values.forEach((v, i) => {
    const bh = Math.max(2, (v / max) * h);
    ctx.setFillColor(v > 0 ? color : new Color("#ffffff", 0.15));
    ctx.fillRect(new Rect(i * (bw + gap), h - bh, bw, bh));
  });
  const img = parent.addImage(ctx.getImage());
  img.imageSize = new Size(w, h);
}

function header(w, d) {
  const h = w.addStack();
  h.centerAlignContent();
  text(h, "⚽ Mi Cancha", 13, FG, true);
  h.addSpacer();
  const t = new Date(d.generatedAt);
  text(h, t.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" }), 10, MUTED, false);
}

function build(d, family) {
  const w = new ListWidget();
  w.backgroundColor = BG;
  w.setPadding(14, 16, 14, 16);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  header(w, d);
  w.addSpacer(8);

  const row = w.addStack();
  metric(row, "USUARIOS", d.users);
  row.addSpacer();
  metric(row, "NEGOCIOS", d.businesses);
  row.addSpacer();
  const plans = row.addStack();
  plans.layoutVertically();
  text(plans, "PLANES", 11, MUTED, false);
  text(plans, `${d.businesses.paid} pago`, 15, FG, true);
  text(plans, `${d.businesses.trial} prueba`, 15, FG, true);
  text(plans, `${d.reservationsToday} reservas hoy`, 11, MUTED, false);

  if (family === "large") {
    w.addSpacer(12);
    const days = d.series;
    text(w, "Altas · últimos 14 días", 11, MUTED, false);
    w.addSpacer(4);
    const charts = w.addStack();
    const cw = 150, ch = 50;
    const a = charts.addStack(); a.layoutVertically();
    chart(a, days.map((x) => x.users), GREEN, cw, ch);
    text(a, "usuarios", 10, MUTED, false);
    charts.addSpacer();
    const b = charts.addStack(); b.layoutVertically();
    chart(b, days.map((x) => x.businesses), AMBER, cw, ch);
    text(b, "negocios", 10, MUTED, false);

    w.addSpacer(12);
    const exp = d.businesses;
    text(w, exp.expiringSoon > 0 ? `⚠️ Vencen en 3 días (${exp.expiringSoon})` : "✅ Nada vence en 3 días",
      13, exp.expiringSoon > 0 ? AMBER : GREEN, true);
    exp.expiringNames.forEach((n) => text(w, `• ${n}`, 12, FG, false));
    w.addSpacer(10);
    if (d.lastBusiness) {
      text(w, "Último negocio", 11, MUTED, false);
      const lb = d.lastBusiness;
      text(w, `${lb.name}${lb.city ? " · " + lb.city : ""}`, 14, FG, true);
      text(w, new Date(lb.createdAt).toLocaleDateString("es-CO", { day: "numeric", month: "short" }), 11, MUTED, false);
    }
    text(w, `Jugadores ${d.users.players} · Dueños ${d.users.owners}`, 11, MUTED, false);
  }
  return w;
}

let widget;
try {
  const d = await load();
  widget = build(d, config.widgetFamily === "large" ? "large" : "medium");
} catch (e) {
  widget = new ListWidget();
  widget.backgroundColor = BG;
  text(widget, "Mi Cancha", 14, FG, true);
  text(widget, "Sin conexión o clave inválida", 12, AMBER, false);
}
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentLarge();
Script.complete();
