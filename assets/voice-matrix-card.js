/**
 * voice-matrix-card
 *
 * Matrix-Codewand fuer einen Assist-Satelliten: im Dialog drueckt ein Gesicht von
 * hinten gegen den Zeichenvorhang. Vier Zustaende (Idle / Listening / Thinking /
 * Speaking), gebaut nach Variante F des Design-Boards.
 *
 * Zielgeraet ist ein Xiaomi Redmi Pad SE (1920x1200, Snapdragon 680) hinter dem
 * Fully Kiosk Browser, das wochenlang ohne Neuladen durchlaeuft. Deshalb: plain
 * HTMLElement statt Lit, kein Build, keine Importe, DOM einmal bauen und danach
 * nur patchen — und im Bildpfad weder fillText noch shadowBlur (siehe unten).
 *
 * type: custom:voice-matrix-card
 *   entity: assist_satellite.mein_satellit   (Pflicht)
 *   show_clock: true              Uhr + Datum im Idle
 *   node_label: "Local node · offline"   Zeile oben links (nur Idle)
 *   show_transcript: true         Textzeile unter der Statuszeile
 *   transcript_entity: ~          Quelle fuer den erkannten Satz (Listening/Thinking)
 *   transcript_attribute: ~       optional: Attribut statt state
 *   response_entity: ~            Quelle fuer die Antwort (Speaking)
 *   response_attribute: ~
 *   chat_event: ~                 z.B. voice_satellite_chat: Frage/Antwort direkt aus dem
 *                                 Event (stt_text/tts_text, ungekuerzt) statt aus
 *                                 transcript_/response_entity. Braucht einen Admin-Benutzer,
 *                                 sonst Rueckfall auf die Entities.
 *   Der Text ist auf drei Zeilen begrenzt; laengere Texte laufen langsam nach oben.
 *   glow: 1.0                     0.3-1.8, entspricht glowIntensity im Design
 *   motion: ruhig                 ruhig | lebhaft  -> Zeitfaktor 1.0 | 1.55
 *   locale: de-DE                 Uhr- und Datumsformat
 *   render_scale: 0.67            Backing-Store-Aufloesung, CSS streckt auf 100 %
 *   fullscreen: false             haengt sich als Vollbild an document.body
 *   tap_action: none              none | wake | start_conversation
 *                                 wake = voice_satellite.wake (wie das Weckwort)
 *   state_override: ~             idle | listening | processing | responding
 *   max_fps: 30
 *   font_url: ~                   nur noetig, wenn die Schrift woanders liegt
 *
 * Die Schrift (voice-matrix-glyphs.woff2, Noto Sans JP auf 63 Zeichen subsettet) wird
 * zur Laufzeit gesucht, auf vollstaendige Deckung geprueft und erst danach in den
 * Glyphen-Atlas gerastert — eine halb gedeckte Schrift braennte Tofu-Kaesten dauerhaft
 * in die Textur.
 *
 * Zustandsabbildung: idle->F1, listening->F2, processing->F3, responding->F4.
 * Alles andere (unavailable, unknown, fehlende Entitaet, unbekannter State)
 * faellt auf F1 zurueck — die Karte zeigt nie eine Fehlermeldung, sie haengt an
 * einer Wand.
 */

const VERSION = "1.4.0";

/* Die 63 Zeichen, auf die voice-matrix-glyphs.woff2 subsettet ist (Noto Sans JP,
   auf Gewicht 600 instanziiert). Reihenfolge und Laenge muessen zur Schrift passen —
   glyph(i) im Design indiziert modulo 63.
   Achtung bei einem Schriftwechsel: die Halbbreiten-Katakana U+FF71-FF9D sind in
   vielen japanischen Schriften NICHT enthalten. Deshalb prueft ensureFont() die
   Deckung, bevor der Atlas gebacken wird. */
const GLYPHS =
  "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿ" +
  "ﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎ" +
  "ﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ" +
  "0123456789=*+<>|:;";
const NG = GLYPHS.length; // 63

const FONT_FAMILY = "MatrixGlyphs";
const FONT_STACK = '"MatrixGlyphs","Courier New",monospace';
const FONT_FILE = "voice-matrix-glyphs.woff2";

/* Palette aus dem Design. base = Grundfarbe, bright = die "heisse" Variante. */
const COL = {
  greenBase: "rgb(74,222,138)",
  greenBright: "rgb(205,255,222)",
  greenHalo: "rgba(74,222,138,0.85)",
  amberBase: "rgb(242,185,120)",
  amberBright: "rgb(255,229,192)",
  amberHalo: "rgba(242,185,120,0.85)",
};

/* Farbpaare fuer die Verlaeufe, in derselben Reihenfolge wie im Atlas: 0 gruen, 1 bernstein */
const PAIR = [
  { base: "74,222,138", bright: "205,255,222" },
  { base: "242,185,120", bright: "255,229,192" },
];

/* ============================ Variante B (tech) ============================
   Techno-Sphere aus Section 2a: geodaetischer Drahtgitter-Kern, Segmentringe,
   Partikelhuelle. Reine Vektorstriche — kein Glyphen-Atlas, keine Praegung, keine
   Schrift. Und kein Erscheinungsrhythmus: der Orb ist immer da, nur energy steuert.
   Alle Design-Masse beziehen sich auf ein 900x900-Canvas mit R = 148. */
const ORB_DESIGN = 900;
const ORB_R = 148;

/* Farbe je Zustand (Design Zeile 926). Wird beim Zustandswechsel komponentenweise
   ueberblendet — bei Vektorstrichen ist das einfach eine andere rgba-Zeichenkette,
   ganz ohne das Kachel-Mischen, das Variante F dafuer braucht. */
const TECH_COL = {
  idle: [92, 218, 212],
  listening: [92, 218, 212],
  thinking: [128, 186, 232],
  speaking: [240, 186, 132],
};

const TECH_STATUS = {
  listening: "Ich höre zu",
  thinking: "Verarbeite lokal",
  speaking: "Antwort",
};

/* Icosphere, zweimal unterteilt: 162 Punkte, 480 Kanten. Haengt an nichts —
   einmal je Seite gerechnet, nicht je Karte. */
let _geoCache = null;
function geoIco() {
  if (_geoCache) return _geoCache;
  const gr = (1 + Math.sqrt(5)) / 2;
  let vs = [[-1, gr, 0], [1, gr, 0], [-1, -gr, 0], [1, -gr, 0], [0, -1, gr], [0, 1, gr],
            [0, -1, -gr], [0, 1, -gr], [gr, 0, -1], [gr, 0, 1], [-gr, 0, -1], [-gr, 0, 1]];
  let fs = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4],
            [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8],
            [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const key = (a, b) => (a < b ? a + "_" + b : b + "_" + a);
  for (let it = 0; it < 2; it++) {
    const mid = {}, nf = [];
    const gm = (a, b) => {
      const k = key(a, b);
      if (mid[k] != null) return mid[k];
      const va = vs[a], vb = vs[b];
      vs.push([(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2, (va[2] + vb[2]) / 2]);
      mid[k] = vs.length - 1;
      return mid[k];
    };
    fs.forEach((f) => {
      const ab = gm(f[0], f[1]), bc = gm(f[1], f[2]), ca = gm(f[2], f[0]);
      nf.push([f[0], ab, ca], [f[1], bc, ab], [f[2], ca, bc], [ab, bc, ca]);
    });
    fs = nf;
  }
  vs = vs.map((v) => {
    const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  });
  const seen = {}, edges = [];
  fs.forEach((f) => [[f[0], f[1]], [f[1], f[2]], [f[2], f[0]]].forEach((e) => {
    const k = key(e[0], e[1]);
    if (!seen[k]) { seen[k] = 1; edges.push(e); }
  }));
  // flach in typisierte Felder: im Bildpfad wird 480x darauf zugegriffen
  const vx = new Float32Array(vs.length), vy = new Float32Array(vs.length), vz = new Float32Array(vs.length);
  vs.forEach((v, i) => { vx[i] = v[0]; vy[i] = v[1]; vz[i] = v[2]; });
  const ea = new Int16Array(edges.length), eb = new Int16Array(edges.length);
  edges.forEach((e, i) => { ea[i] = e[0]; eb[i] = e[1]; });
  _geoCache = { n: vs.length, vx: vx, vy: vy, vz: vz, ea: ea, eb: eb, ne: edges.length };
  return _geoCache;
}

function shellNoise(th, t, energy) {
  return 0.055 * Math.sin(3 * th + t * 0.42) + 0.042 * Math.sin(5 * th - t * 0.3) +
    0.028 * Math.sin(9 * th + t * 0.66) +
    energy * (0.05 * Math.sin(7 * th + t * 3.1) + 0.035 * Math.sin(13 * th - t * 2.3));
}

/* Zahl der Alpha-Klassen, in die Kanten, Partikel und Segmentboegen gebuendelt
   werden. Aus 480 + 300 + 122 Einzelaufrufen werden so gut 30. */
const QN = 8;
const QNE = 16; // Kanten feiner: ihre Deckung ist stark ungleich verteilt

/* Erscheinungsrhythmus je Zustand: [Periode, Rampe, Maximum] in Sekunden.
   Das Gesicht ist nicht dauerhaft da — es taucht auf, haelt, sinkt ab, dann Totzeit.
   Im Idle sind das 7.5 von 31 Sekunden; wer das nicht weiss, haelt es fuer kaputt. */
const PRES = {
  idle: [31, 7.5, 0.34],
  listening: [13.5, 10.5, 0.9],
  thinking: [9.5, 7.4, 0.66],
  speaking: [6.5, 5.4, 1.0],
};

function presence(t, mode) {
  const P = PRES[mode] || PRES.idle;
  const ph = (t % P[0]) / P[1];
  if (ph >= 1) return 0;
  const e = ph < 0.38 ? ph / 0.38 : ph < 0.62 ? 1 : 1 - (ph - 0.62) / 0.38;
  const s = Math.max(0, Math.min(1, e));
  return P[2] * s * s * (3 - 2 * s);
}

/* Tiefenfeld: 50x36 ueber u in [-1.4,1.4], v in [-1.25,1.35], ~14x/s neu gebacken.
   Die alte Loesung (144x160, auf 25 mouth-Stufen quantisiert und dauerhaft gehalten)
   traegt nicht mehr: seit der Kopfdrehung geht auch yaw stetig in das Feld ein, und
   ein Cache ueber zwei stetige Groessen waere kein Cache. Dafuer ist dieses Feld
   12.8x kleiner — unterm Strich billiger als vorher. */
const GX = 50, GY = 36;
const GU0 = -1.4, GDU = 2.8 / (GX - 1);
const GV0 = -1.25, GDV = 2.6 / (GY - 1);

/* Die beiden Bereichspruefungen des Designs (Zeilen 1437 und 1464). Sie stehen hier
   als Konstanten, weil _faceGrid sie ein zweites Mal braucht — ausgeschrieben waeren
   sie dupliziert, und eine einseitige Aenderung faellt niemandem auf. */
const DEPTH_U = 1.3, DEPTH_V0 = -1.4, DEPTH_V1 = 1.5;   // faceDepth
const SAMP_U = 1.5, SAMP_V0 = -1.7, SAMP_V1 = 1.8;      // faceSample
const YAW_SHIFT = 0.34, YAW_MIN_COS = 0.42;

/* Wort fuer Wort aus dem Design (Zeile 1436). Die 14 Gauss-Terme sind die Substanz
   der Variante und werden nicht angefasst; abweichend ist nur, dass die Hilfsfunktion
   G(a,b) ausgeschrieben ist statt je Aufruf eine Closure zu erzeugen, und dass die
   Bereichsgrenzen aus den Konstanten oben kommen.
   Im Bildpfad laeuft diese Fassung nicht — dort geht es ueber faceDepthRot. Sie
   bleibt als wortgetreues Pruefmass stehen, gegen das sich die zerlegte Fassung
   nachrechnen laesst (siehe README, "Tiefenfeld rhythmisch statt pro Zelle"). */
function faceDepth(u, v, mouth, tilt) {
  if (u < -DEPTH_U || u > DEPTH_U || v < DEPTH_V0 || v > DEPTH_V1) return 0;
  const a0 = tilt === undefined ? 0.2 : tilt;
  const ct = Math.cos(a0), st = Math.sin(a0);
  return faceDepthRot(u * ct + v * st, -u * st + v * ct, mouth);
}

/* Dieselbe Formel, aber mit bereits gedrehten Koordinaten. tilt tut in faceDepth
   nichts anderes als den Abtastpunkt zu drehen — beim Backen laesst sich das aus der
   Schleife heben und spart 1800 x cos/sin. Aufgerufen wird das nur intern; faceDepth
   bleibt als wortgetreue Fassung des Designs stehen und dient als Pruefmass. */
function faceDepthRot(x, y, mouth) {
  const exp = Math.exp;
  const head = 1 - (x * x * 1.35 + y * y * 0.85);
  let d = head > 0 ? Math.pow(head, 0.7) * 0.42 : 0;                    // Kopfmasse
  let a, b;
  a = (x + 0.14) * 1.9; b = (y + 0.66) * 3.0; d += exp(-a * a - b * b) * 0.50;   // Stirn
  a = (x - 0.02) * 2.6; b = (y + 0.30) * 4.4; d += exp(-a * a - b * b) * 0.42;   // Brauenwulst
  a = (x - 0.13) * 6.2; b = (y - 0.02) * 1.8; d += exp(-a * a - b * b) * 0.72;   // Nasenruecken
  a = (x - 0.17) * 6.6; b = (y - 0.17) * 5.6; d += exp(-a * a - b * b) * 0.50;   // Nasenspitze
  a = (x - 0.36) * 5.2; b = (y - 0.11) * 4.8; d += exp(-a * a - b * b) * 0.20;   // Nasenfluegel
  a = (x - 0.11) * 3.2; b = (y - 0.40) * 9.5; d += exp(-a * a - b * b) * (0.40 + mouth * 0.16); // Oberlippe
  a = (x - 0.09) * 3.0; b = (y - 0.53 - mouth * 0.05) * (9.5 - mouth * 3.5);
  d += exp(-a * a - b * b) * (0.46 + mouth * 0.28);                              // Unterlippe
  a = (x - 0.02) * 2.5; b = (y - 0.76) * 4.4; d += exp(-a * a - b * b) * 0.42;   // Kinn
  a = (x + 0.54) * 2.9; b = (y - 0.14) * 2.5; d += exp(-a * a - b * b) * 0.30;   // Wangenknochen
  a = (x - 0.46) * 3.4; b = (y - 0.54) * 3.0; d += exp(-a * a - b * b) * 0.24;   // Kieferlinie
  a = (x + 0.30) * 3.0; b = (y + 0.06) * 5.0; d += exp(-a * a - b * b) * 0.15;   // Wangenflaeche
  a = (x - 0.10) * 3.8; b = (y - 0.465 - mouth * 0.05) * 22.0;
  d -= 1.15 * exp(-a * a - b * b) * 0.50;                                        // Lippenspalt
  a = (x - 0.31) * 5.6; b = (y - 0.055) * 8.5; d -= 1.15 * exp(-a * a - b * b) * 0.34; // Nasenloch
  a = (x - 0.26) * 3.6; b = (y + 0.20) * 7.0; d -= 1.15 * exp(-a * a - b * b) * 0.50;  // Augenpartie
  a = (x + 0.22) * 3.2; b = (y + 0.22) * 6.5; d -= 1.15 * exp(-a * a - b * b) * 0.40;  // zweites Auge
  a = (x - 0.02) * 3.0; b = (y - 0.30) * 12.0; d -= 1.15 * exp(-a * a - b * b) * 0.22; // Philtrum-Kante
  d = (d - 0.06) / 1.19;
  return d < 0 ? 0 : d > 1 ? 1 : d;
}

/* Kopfdrehung ueber faceDepth (Design Zeile 1463): staucht u mit cos(yaw) und schiebt
   um sin(yaw)*0.34. Eigene Bereichspruefung davor, die von faceDepth greift danach.
   Wie faceDepth nur Pruefmass — im Bildpfad steht die zerlegte Fassung in _faceGrid. */
function faceSample(u, v, mouth, yaw, tilt) {
  if (u < -SAMP_U || u > SAMP_U || v < SAMP_V0 || v > SAMP_V1) return 0;
  const cyw = Math.cos(yaw);
  const uf = (u - Math.sin(yaw) * YAW_SHIFT) / Math.max(YAW_MIN_COS, cyw);
  if (uf < -DEPTH_U || uf > DEPTH_U) return 0;
  return faceDepth(uf, v, mouth, tilt);
}

/* ------------------------------------------------------------------ Schrift */

/* Die Karte laeuft in zwei Welten: in HA liegt die Schrift unter /local/, in der
   Vorschau daneben im selben Ordner. Statt zu raten wird die Liste der Kandidaten
   der Reihe nach ueber die FontFace-API probiert — der erste Treffer gewinnt.
   Ein @font-face im Stylesheet koennte das nicht, es kennt nur eine Quelle. */
function fontCandidates(explicit) {
  const out = [];
  if (explicit) out.push(explicit);
  // neben dem eigenen Skript (HA laedt die Ressource als Modul aus /local/)
  try {
    const s = document.currentScript && document.currentScript.src;
    const found = s
      ? s
      : Array.prototype.slice
          .call(document.querySelectorAll('script[src*="voice-matrix-card"]'))
          .map((e) => e.src)[0];
    if (found) out.push(new URL(FONT_FILE, found).href);
  } catch (e) { /* egal, es folgen weitere Kandidaten */ }
  out.push("/local/" + FONT_FILE);
  try { out.push(new URL(FONT_FILE, document.baseURI).href); } catch (e) { /* s.o. */ }
  return out.filter((u, i) => out.indexOf(u) === i);
}

/* Prueft, ob die geladene Familie wirklich alle 63 Zeichen mitbringt.
   document.fonts.check() allein reicht dafuer nicht: fehlt ein Zeichen, faellt der
   Browser auf eine Systemschrift zurueck, und die gilt als "geladen" — check() meldet
   dann gruen. Deshalb der Pixelvergleich: dieselbe Zeile einmal mit unserer Familie
   und einmal mit einem garantiert nicht existierenden Namen. Wo beide identisch sind,
   kam das Zeichen aus der Ersatzschrift und fehlt uns.
   (Genau dieser Fall ist einmal durchgerutscht: die erste woff2 hatte 19 der 63
   Zeichen, und die Vorschau meldete trotzdem gruen.) */
function fontCoversAll() {
  try {
    if (document.fonts && document.fonts.check &&
        !document.fonts.check('600 30px "' + FONT_FAMILY + '"', GLYPHS)) return false;
    const S = 22;
    const row = (fam) => {
      const cv = document.createElement("canvas");
      cv.width = S * NG;
      cv.height = S;
      const x = cv.getContext("2d", { willReadFrequently: true });
      if (!x) return null;
      x.font = '600 ' + Math.round(S * 0.8) + 'px "' + fam + '"';
      x.textAlign = "center";
      x.textBaseline = "middle";
      x.fillStyle = "#fff";
      for (let i = 0; i < NG; i++) x.fillText(GLYPHS[i], i * S + S / 2, S / 2);
      return x.getImageData(0, 0, cv.width, cv.height).data;
    };
    const a = row(FONT_FAMILY), b = row("__vm_kein_font__");
    if (!a || !b) return true; // kein Canvas -> nicht blockieren
    for (let i = 0; i < NG; i++) {
      let diff = false;
      for (let y = 0; y < S && !diff; y++) {
        const off = (y * S * NG + i * S) * 4;
        for (let px = 3; px < S * 4; px += 4) {
          if (a[off + px] !== b[off + px]) { diff = true; break; }
        }
      }
      if (!diff) return false;
    }
    return true;
  } catch (e) {
    return true; // im Zweifel weitermachen, statt die Karte schwarz zu lassen
  }
}

let _fontPromise = null;
let _fontUrl = null;
/* fuer die Vorschau: zeigt an, welcher Kandidat gewonnen hat */
window.voiceMatrixFontUrl = () => _fontUrl;

function ensureFont(explicit) {
  if (_fontPromise) return _fontPromise;
  const list = fontCandidates(explicit);
  if (!window.FontFace || !document.fonts) {
    _fontPromise = Promise.resolve(false);
    return _fontPromise;
  }
  const tryAt = (i) => {
    if (i >= list.length) return Promise.resolve(false);
    const face = new FontFace(FONT_FAMILY, 'url("' + list[i] + '")', {
      weight: "600",
      display: "block",
    });
    return face
      .load()
      .then((f) => {
        document.fonts.add(f);
        if (fontCoversAll()) {
          _fontUrl = list[i];
          return true;
        }
        // unvollstaendig ist schlimmer als gar nicht: die fehlenden Zeichen wuerden
        // als Tofu-Kaesten dauerhaft in die Atlas-Textur gebrannt
        try { document.fonts.delete(f); } catch (e) { /* egal */ }
        return tryAt(i + 1);
      })
      .catch(() => tryAt(i + 1));
  };
  _fontPromise = tryAt(0).catch(() => false);
  return _fontPromise;
}

/* Nach einem Fehlschlag darf es einen zweiten Versuch geben — sonst haengt eine
   Karte, die beim Start kurz kein Netz hatte, bis zum Neuladen schwarz. */
function resetFont() {
  _fontPromise = null;
  _fontUrl = null;
}

/* -------------------------------------------------------------- Glyphenatlas */

/* 63 Zeichen x 8 Varianten, einmal gerastert. Varianten-Index v:
     v = (farbe * 2 + hell) * 2 + leuchtend        farbe: 0 gruen, 1 bernstein
   Die Helligkeit kommt nicht aus dem Atlas, sondern zur Zeichenzeit aus
   globalAlpha — deshalb reichen 8 statt 8*Alphastufen Varianten, und die
   Abstufung bleibt stufenlos. Das Leuchten ist eingebacken (shadowBlur beim
   Backen ist erlaubt, im Bildpfad nicht). */
const ATLAS_MAX = 2000; // manche alten GPUs koennen nur 2048er Texturen

class GlyphAtlas {
  constructor(fontPx) {
    const total = NG * 8;
    /* Die Kachelbreite richtet sich nach dem Vorschub der Schrift (Katakana 0.5 em,
       Ziffern 0.58 em), nicht nach der Hoehe — 0.72 laesst der Ersatzschrift
       "Courier New" (0.6 em) noch Luft. Der Rand ist der eigentliche Kostentreiber:
       er traegt den eingebackenen Schein.
       Passt der Atlas trotzdem nicht in ATLAS_MAX x ATLAS_MAX, wird erst der Rand
       schmaler und danach die Rasterung feiner. Beides kostet Aussehen, aber eine
       Textur ueber der GPU-Grenze kostet das ganze Bild. */
    let f = Math.max(7, Math.round(fontPx));
    let padF = 0.62, cw = 0, ch = 0, perRow = 1, rows = 1;
    for (let guard = 0; guard < 40; guard++) {
      const pad = Math.ceil(f * padF);
      cw = Math.ceil(f * 0.72) + pad * 2;
      ch = Math.ceil(f * 1.15) + pad * 2;
      perRow = Math.max(1, Math.floor(ATLAS_MAX / cw));
      rows = Math.ceil(total / perRow);
      if (perRow * cw <= ATLAS_MAX && rows * ch <= ATLAS_MAX) break;
      if (padF > 0.34) padF -= 0.07;
      else if (f > 8) f = Math.max(8, Math.floor(f * 0.9));
      else break;
    }
    this.f = f;
    this.cw = cw;
    this.ch = ch;
    this.perRow = perRow;

    const cv = document.createElement("canvas");
    cv.width = perRow * cw;
    cv.height = rows * ch;
    const x = cv.getContext("2d");
    if (!x) throw new Error("voice-matrix-card: kein 2D-Kontext fuer den Atlas");
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.font = "600 " + f + 'px ' + FONT_STACK;

    this.sx = new Float32Array(total);
    this.sy = new Float32Array(total);

    for (let v = 0; v < 8; v++) {
      const warm = v >= 4;
      const bright = (v >> 1) & 1;
      const glow = v & 1;
      const fill = warm
        ? bright ? COL.amberBright : COL.amberBase
        : bright ? COL.greenBright : COL.greenBase;
      const halo = warm ? COL.amberHalo : COL.greenHalo;
      for (let i = 0; i < NG; i++) {
        const idx = v * NG + i;
        const px = (idx % this.perRow) * this.cw;
        const py = Math.floor(idx / this.perRow) * this.ch;
        this.sx[idx] = px;
        this.sy[idx] = py;
        const cx = px + this.cw / 2;
        const cy = py + this.ch / 2;
        x.fillStyle = fill;
        if (glow) {
          /* Schein OHNE Kern. Frueher enthielt diese Kachel das Zeichen gleich
             dreimal; das Ueberblenden flach->leuchtend liess damit den Kern
             mitwachsen (bei Deckung 0.3 um Faktor 2.2), die Zeichen wurden fetter
             statt nur umflorter — ausgerechnet an der Gesichtskante, ueber die
             Design v2 das Gesicht allein liest.
             Jetzt: Schein backen, dann den Kern per destination-out wieder
             herausstanzen. Im Bild kommt der Kern genau einmal aus der flachen
             Kachel dazu (siehe put). */
          x.shadowColor = halo;
          x.shadowBlur = f * padF * 0.74; // entspricht shadowBlur 12 bei 26px im Design
          x.fillText(GLYPHS[i], cx, cy);
          x.fillText(GLYPHS[i], cx, cy); // zweimal, sonst ist der Schein zu duenn
          x.shadowBlur = 0;
          x.globalCompositeOperation = "destination-out";
          x.fillText(GLYPHS[i], cx, cy);
          x.globalCompositeOperation = "source-over";
          x.fillStyle = fill;
        } else {
          x.fillText(GLYPHS[i], cx, cy);
        }
      }
    }
    this.cv = cv;
  }
}

/* ------------------------------------------------------------------- Styles */

const STYLES = `
:host { display: block; width: 100%; height: 100%; }
* { box-sizing: border-box; }

.card {
  position: relative;
  width: 100%; height: 100%;
  overflow: hidden;
  background: #020604;
  color: #d6ffe6;
  font-family: ${FONT_STACK};
  -webkit-tap-highlight-color: transparent;
  user-select: none;
  --vh: 12px;
  --k: 1;            /* wird aus der echten Kartenhoehe gesetzt, nicht aus dem Viewport */
  --fade: 600ms;
}
.card.tap { cursor: pointer; }

.layer { position: absolute; inset: 0; pointer-events: none; }

/* Gradienten lassen sich nicht animieren — deshalb vier Ebenen, die per opacity
   ueberblenden. Ebenen mit opacity:0 werden nicht gemalt, das kostet nichts. */
.bg, .vig { opacity: 0; transition: opacity var(--fade) linear; }
.bg.on, .vig.on { opacity: 1; }

.bg.s-idle      { background: radial-gradient(115% 100% at 50% 44%, #08170e 0%, #050e08 46%, #020604 100%); }
.bg.s-listening { background: radial-gradient(115% 100% at 50% 44%, #0c2517 0%, #06130b 46%, #020604 100%); }
.bg.s-thinking  { background: radial-gradient(115% 100% at 50% 44%, #0a2419 0%, #05120c 46%, #020605 100%); }
.bg.s-speaking  { background: radial-gradient(115% 100% at 50% 44%, #241c0f 0%, #130e07 46%, #060403 100%); }

.vig.s-idle      { background: radial-gradient(120% 95% at 50% 46%, transparent 40%, rgba(2,6,4,0.78) 100%); }
.vig.s-listening { background: radial-gradient(120% 95% at 50% 46%, transparent 42%, rgba(2,6,4,0.76) 100%); }
.vig.s-thinking  { background: radial-gradient(120% 95% at 50% 46%, transparent 42%, rgba(2,6,4,0.76) 100%); }
.vig.s-speaking  { background: radial-gradient(120% 95% at 50% 46%, transparent 42%, rgba(6,4,2,0.76) 100%); }

.scan { background: repeating-linear-gradient(to bottom, rgba(0,0,0,0.26) 0 2px, transparent 2px 7px); }

canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }

/* ---------- Idle: Uhr + Datum ---------- */
.idlebox {
  position: absolute; left: 0; right: 0;
  bottom: calc(9.6 * var(--vh));
  display: flex; flex-direction: column; align-items: center;
  opacity: 0; transition: opacity var(--fade) ease; pointer-events: none;
}
.idlebox.on { opacity: 1; }
.clock {
  font-size: clamp(48px, calc(9 * var(--vh)), 96px);
  letter-spacing: 0.16em; line-height: 1;
  color: #9dffc4;
  text-shadow: 0 0 28px rgba(74,222,138,0.5);
}
.date {
  margin-top: calc(2.2 * var(--vh));
  font-size: clamp(13px, calc(1.8 * var(--vh)), 19px);
  letter-spacing: 0.46em; text-transform: uppercase;
  color: rgba(120,200,150,0.55);
}

/* ---------- Dialog: Statuszeile + Transkript ---------- */
.talkbox {
  position: absolute; left: 0; right: 0;
  bottom: calc(8.9 * var(--vh));
  display: flex; flex-direction: column; align-items: center;
  gap: calc(2.6 * var(--vh));
  opacity: 0; transition: opacity var(--fade) ease; pointer-events: none;
}
.talkbox.on { opacity: 1; }
.status {
  display: flex; align-items: center; gap: calc(1.5 * var(--vh));
  font-size: clamp(15px, calc(2 * var(--vh)), 21px);
  letter-spacing: 0.34em; text-transform: uppercase;
  color: #7dffb0;
  transition: color var(--fade) linear;
}
.dot {
  width: clamp(6px, calc(0.83 * var(--vh)), 9px);
  height: clamp(6px, calc(0.83 * var(--vh)), 9px);
  background: currentColor;
  box-shadow: 0 0 16px currentColor;
  animation: om-pulse-dot 1.5s ease-in-out infinite;
}
.tr {
  max-width: 74%;
  text-align: center;
  font-size: clamp(20px, calc(3.7 * var(--vh)), 40px);
  line-height: 1.34;
  color: #c9ffdd;
  text-shadow: 0 0 22px rgba(74,222,138,0.38);
  text-wrap: pretty;
  transition: color var(--fade) linear;
  /* hoechstens drei Zeilen; lh, wo der Webview es kann, sonst ueber em */
  max-height: 4.05em;
  max-height: 3lh;
  overflow: hidden;
}
.trin { will-change: transform; }
/* weiche Kanten nur, solange gerollt wird */
.tr.scroll {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 0.3em, #000 calc(100% - 0.3em), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 0.3em, #000 calc(100% - 0.3em), transparent 100%);
}
.caret {
  display: none;
  width: 0.48em; height: 0.9em;
  margin-left: 0.25em;
  vertical-align: -0.15em;
  background: currentColor;
  animation: om-caret 1s steps(1) infinite;
}
.card[data-scene="listening"] .caret { display: inline-block; }

.card[data-scene="thinking"] .status { color: #4ade8a; }
.card[data-scene="thinking"] .dot { animation-duration: 0.8s; }
.card[data-scene="thinking"] .tr {
  font-size: clamp(17px, calc(2.9 * var(--vh)), 31px);
  color: rgba(140,210,168,0.62);
  text-shadow: none;
}
.card[data-scene="speaking"] .status { color: #f2b978; }
.card[data-scene="speaking"] .dot { animation-duration: 1.2s; }
.card[data-scene="speaking"] .tr {
  color: #ffdfb4;
  text-shadow: 0 0 22px rgba(242,185,120,0.32);
}

/* ---------- Kopfzeile ---------- */
.node {
  position: absolute;
  left: 3.1%; top: calc(4.8 * var(--vh));
  font-size: clamp(12px, calc(1.7 * var(--vh)), 18px);
  letter-spacing: 0.30em; text-transform: uppercase;
  color: rgba(120,200,150,0.42);
  opacity: 0; transition: opacity var(--fade) ease; pointer-events: none;
}
.node.on { opacity: 1; }

@keyframes om-pulse-dot { 0%,100% { opacity: 0.35 } 50% { opacity: 1 } }
@keyframes om-caret { 0%,45% { opacity: 1 } 55%,100% { opacity: 0 } }
@keyframes om-breathe { 0%,100% { transform: translate(-50%,-50%) scale(0.985); opacity: 0.72 } 50% { transform: translate(-50%,-50%) scale(1.03); opacity: 1 } }
@keyframes om-breathe-slow { 0%,100% { transform: translate(-50%,-50%) scale(0.97); opacity: 0.55 } 50% { transform: translate(-50%,-50%) scale(1.05); opacity: 0.9 } }

/* ==================== Variante B — Techno-Sphere ==================== */

/* Proportionalschrift statt der Courier-Anmutung von F (Section 2a: var(--font-body)) */
.card[data-style="tech"] {
  font-family: Inter, "Helvetica Neue", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: #e6ebf0;
  background: #04060a;
}

.card[data-style="tech"] .bg.s-idle      { background: radial-gradient(120% 100% at 50% 46%, #0c1a1e 0%, #070d11 46%, #04060a 100%); }
.card[data-style="tech"] .bg.s-listening { background: radial-gradient(120% 100% at 50% 46%, #0d2328 0%, #070f14 46%, #04070a 100%); }
.card[data-style="tech"] .bg.s-thinking  { background: radial-gradient(120% 100% at 50% 46%, #101a2c 0%, #080d16 46%, #04060a 100%); }
.card[data-style="tech"] .bg.s-speaking  { background: radial-gradient(120% 100% at 50% 46%, #241a15 0%, #0e0b0e 46%, #05060a 100%); }

/* Der weichgezeichnete Schein hinter dem Canvas. Vier Ebenen, ueberblendet wie die
   Hintergruende; die Animation der unsichtbaren wird angehalten, sonst laesst der
   Compositor drei geblurrte Grossflaechen umsonst atmen. */
.card[data-style="tech"] .glow {
  position: absolute;
  left: 50%; top: 46%;
  transform: translate(-50%,-50%);
  border-radius: 50%;
  pointer-events: none;
  opacity: 0;
  animation-play-state: paused;
  transition: opacity var(--fade) linear;
}
.card[data-style="tech"] .glow.on { animation-play-state: running; }
.card[data-style="tech"] .glow.s-idle {
  width: calc(1300 * var(--k)); height: calc(1300 * var(--k));
  background: radial-gradient(circle at 50% 50%, rgba(60,190,185,0.10) 0%, rgba(60,190,185,0.03) 34%, transparent 62%);
  filter: blur(30px);
  animation: om-breathe-slow 12s ease-in-out infinite;
}
.card[data-style="tech"] .glow.s-listening {
  width: calc(1400 * var(--k)); height: calc(1400 * var(--k));
  background: radial-gradient(circle at 50% 50%, rgba(70,220,215,0.16) 0%, rgba(70,220,215,0.04) 34%, transparent 62%);
  filter: blur(30px);
  animation: om-breathe 3.4s ease-in-out infinite;
}
.card[data-style="tech"] .glow.s-thinking {
  width: calc(1360 * var(--k)); height: calc(1360 * var(--k));
  background: radial-gradient(circle at 50% 50%, rgba(110,170,230,0.14) 0%, rgba(110,170,230,0.04) 34%, transparent 62%);
  filter: blur(32px);
  animation: om-breathe-slow 6s ease-in-out infinite;
}
.card[data-style="tech"] .glow.s-speaking {
  width: calc(1400 * var(--k)); height: calc(1400 * var(--k));
  background: radial-gradient(circle at 50% 50%, rgba(240,186,132,0.14) 0%, rgba(240,186,132,0.04) 34%, transparent 62%);
  filter: blur(32px);
  animation: om-breathe 2.6s ease-in-out infinite;
}

/* Der Orb sitzt mittig, nicht vollflaechig */
.card[data-style="tech"] canvas {
  /* inset ZUERST: es ist die Kurzform fuer top/right/bottom/left und wuerde
     left/top ueberschreiben, stuenden sie davor — der Orb landete in der Ecke. */
  inset: auto;
  left: 50%; top: 46%;
  width: calc(900 * var(--k));
  height: calc(900 * var(--k));
  transform: translate(-50%,-50%);
}

.card[data-style="tech"] .idlebox { bottom: calc(8.9 * var(--vh)); }
.card[data-style="tech"] .clock {
  font-size: clamp(48px, calc(9 * var(--vh)), 96px);
  font-weight: 200; letter-spacing: 0.06em;
  color: #dfe5ec; text-shadow: none;
}
.card[data-style="tech"] .date {
  margin-top: calc(2 * var(--vh));
  font-size: clamp(14px, calc(1.95 * var(--vh)), 21px);
  font-weight: 300; letter-spacing: 0.32em;
  color: rgba(150,163,178,0.85);
}
.card[data-style="tech"] .talkbox { bottom: calc(8.1 * var(--vh)); gap: calc(3.15 * var(--vh)); }
.card[data-style="tech"] .status {
  font-size: clamp(15px, calc(1.95 * var(--vh)), 21px);
  font-weight: 400; letter-spacing: 0.30em;
  color: #7fe6dd;
}
.card[data-style="tech"] .dot { border-radius: 50%; box-shadow: 0 0 14px currentColor; animation-duration: 1.6s; }
.card[data-style="tech"] .tr {
  max-width: 61.5%;
  font-size: clamp(20px, calc(3.5 * var(--vh)), 38px);
  font-weight: 300; line-height: 1.35;
  color: #c3cbd6; text-shadow: none;
}
.card[data-style="tech"] .caret { width: 3px; height: 0.95em; margin-left: 0.26em; }

.card[data-style="tech"][data-scene="thinking"] .status { color: #8fb6e6; }
.card[data-style="tech"][data-scene="thinking"] .dot { animation-duration: 0.9s; }
.card[data-style="tech"][data-scene="thinking"] .tr {
  font-size: clamp(17px, calc(2.95 * var(--vh)), 32px);
  color: rgba(126,140,157,0.95);
}
.card[data-style="tech"][data-scene="speaking"] .status { color: #e8b07c; }
.card[data-style="tech"][data-scene="speaking"] .dot { animation-duration: 1.2s; }
.card[data-style="tech"][data-scene="speaking"] .tr { color: #c3cbd6; }
`;

/* ---------------------------------------------------------------- Hilfslein */

const SCENES = ["idle", "listening", "thinking", "speaking"];
const STATE_MAP = {
  idle: "idle",
  listening: "listening",
  processing: "thinking",
  responding: "speaking",
};
const STATUS_TEXT = {
  listening: "Listening",
  thinking: "Decoding · local",
  speaking: "Response",
};
const THINK_LINE = '> light.livingroom.temp = 2200K · media.play("ambient")';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/* Text aus dem Chat-Event: Whisper liefert ein fuehrendes Leerzeichen, das
   Sprachmodell Leerzeilen und gelegentlich Markdown (**fett**, `code`). */
const cleanText = (v) =>
  String(v || "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
const num = (v, def) => {
  const n = Number(v);
  return isFinite(n) ? n : def;
};
/* Der Hash aus dem Design: sin-basiertes Pseudorauschen, damit jede Spalte und
   jede Zelle ihren festen Charakter behaelt. */
const hash = (n) => Math.abs((Math.sin(n) * 43758.5453) % 1);

/* ------------------------------------------------------------------- Karte */

class VoiceMatrixCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._config = null;
    this._built = false;
    this._portal = null;
    this._el = {};

    this._raf = null;
    this._clockTimer = null;
    this._ro = null;
    this._io = null;
    this._onVis = null;

    this._visible = true;
    this._t0 = 0;
    this._tPrev = 0;
    this._last = 0;
    this._rphase = 0;
    this._yawPh = 0;   // Drehphase des Drahtgitter-Kerns (Variante B)

    this._scene = "idle";
    this._applied = false;

    this._chatSub = null;     // Promise auf die Abmeldefunktion des Event-Abos
    this._chatOk = false;     // Abo steht -> Texte nur noch aus dem Event
    this._chatStt = "";
    this._chatTts = "";
    this._scrollKey = "";     // Szene + Text, fuer den die Laufschrift zuletzt lief
    this._scrollTimer = null;
    this._frozen = null;   // eingefrorene Mischwerte beim Szenenwechsel
    this._blendT = 1;

    this._atlas = null;
    this._atlasF = 0;
    this._emb = null;
    this._embK = 0;
    this._tear = null;
    this._fg = null;          // Tiefenfeld, ~14x/s neu gebacken
    this._presT0 = 0;         // Nullpunkt des Erscheinungsrhythmus
    this._lastPush = 0;
    this._pushFrom = 0;       // Ausgangswert der 600-ms-Mischung von push
    this._pushBlend = 1;
    this._reanchor = false;
    this._dh = -1;            // zuletzt gesetzte CSS-Hoehe, fuer --vh
    this._cols = null;

    this._cw = 0;
    this._ch = 0;
    this._k = 1;
    this._lost = false;
    this._fontRetry = null;
    this._tech = false;
    this._hex = null;         // Wabenraster, an die Canvas-Groesse gebunden
    this._ks = 1;             // Design-900 -> Backing-Store
    this._kd = -1;
    this._tp = null;          // Huellenpartikel
    this._qb = null;          // Buendelpuffer fuer die Alpha-Klassen
  }

  /* -------------------------------------------------------- HA-Schnittstelle */

  setConfig(config) {
    if (!config || !config.entity) {
      throw new Error(
        "voice-matrix-card: 'entity' fehlt (z. B. assist_satellite.mein_satellit)"
      );
    }
    const c = Object.assign(
      {
        style: "face",
        show_clock: true,
        node_label: "Local node · offline",
        show_transcript: true,
        glow: 1.0,
        motion: "ruhig",
        locale: "de-DE",
        render_scale: 0.67,
        fullscreen: false,
        tap_action: "none",
        max_fps: 30,
      },
      config
    );
    if (c.style !== "face" && c.style !== "tech") c.style = "face";
    this._tech = c.style === "tech";
    c.glow = clamp(num(c.glow, 1), 0.3, 1.8);
    c.render_scale = clamp(num(c.render_scale, 0.67), 0.25, 1);
    /* Schaerfe = render_scale x pixel_ratio. "auto" nimmt das Geraet, gedeckelt
       auf 2 — ohne das rechnet die Karte in CSS-Pixeln, und ein Android-Tablet
       mit devicePixelRatio 2 streckt den Puffer auf die doppelte Kantenlaenge. */
    if (c.pixel_ratio === undefined || c.pixel_ratio === null) c.pixel_ratio = "auto";
    if (c.pixel_ratio !== "auto") c.pixel_ratio = clamp(num(c.pixel_ratio, 1), 0.5, 3);
    c.max_fps = clamp(num(c.max_fps, 30), 5, 60);
    this._config = c;
    this._speed = c.motion === "lebhaft" ? 1.55 : 1;
    this._glow = c.glow;

    // alles neu aufbauen: Optionen aendern Layout und Portal
    this._teardown(true);
    this._applied = false;
    this._last = 0;
    if (this.isConnected) this._ensure();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    this._ensureChatSub();
    // wie in setConfig: ein nie eingehaengtes Element baut nichts auf
    if (this.isConnected) this._ensure();
    this._syncState();
  }

  getCardSize() {
    return 10;
  }

  /* Fuer die Vorschau und zum Nachsehen in der Konsole: der aktuelle Wert des
     Erscheinungsrhythmus (0 = keine Spur, 1 = ganz vorn). */
  get presenceValue() {
    return this._lastPush || 0;
  }

  /* Erscheinung sofort ausloesen. Ohne das wartet man beim Pruefen im Idle bis zu
     23 Sekunden, bis das Gesicht von selbst wiederkommt. */
  triggerPresence() {
    this._presT0 = ((this._now() - this._t0) / 1000) * (this._speed || 1);
    this._reanchor = false;
  }

  static getStubConfig(hass) {
    // ein leeres entity liesse setConfig sofort werfen — der Kartenwaehler zeigte
    // dann einen Fehler statt eines Editors
    let ent = "";
    if (hass && hass.states) {
      ent = Object.keys(hass.states).filter(
        (e) => e.indexOf("assist_satellite.") === 0
      )[0] || "";
    }
    return { entity: ent || "assist_satellite.assistent" };
  }

  connectedCallback() {
    if (!this._config) return;
    this._ensure();
    // HA haengt Karten beim View-Wechsel aus und wieder ein
    if (this._el.card) this._observe(this._el.card);
    if (this._portal && !this._portal.isConnected) document.body.appendChild(this._portal);
    this._start();
  }

  disconnectedCallback() {
    // nur abhaengen, nicht zerstoeren: beim View-Wechsel kommt die Karte gleich
    // wieder, und ein Neubacken des Atlas bei jedem Wisch waere teuer
    this._teardown(false);
    this._dropChatSub();
  }

  /* ------------------------------------------------------- Chat-Event-Abo */

  _ensureChatSub() {
    const ev = this._config && this._config.chat_event;
    if (!ev || this._chatSub || !this._hass || !this._hass.connection) return;
    this._chatSub = this._hass.connection
      .subscribeEvents((e) => {
        const d = (e && e.data) || {};
        if (d.entity_id && d.entity_id !== this._config.entity) return;
        if (typeof d.stt_text === "string") this._chatStt = d.stt_text;
        if (typeof d.tts_text === "string") this._chatTts = d.tts_text;
        if (this._built) this._paintText(this._scene);
      }, ev)
      .then((unsub) => {
        this._chatOk = true;
        return unsub;
      })
      .catch(() => {
        // kein Admin oder Event unbekannt: bei den Entities bleiben
        this._chatOk = false;
        return null;
      });
  }

  _dropChatSub() {
    const p = this._chatSub;
    this._chatSub = null;
    this._chatOk = false;
    if (p) p.then((unsub) => { if (unsub) try { unsub(); } catch (e) { /* schon weg */ } });
  }

  /* ------------------------------------------------------------ DOM-Aufbau */

  _ensure() {
    if (this._built) return;
    this._built = true;

    let root;
    if (this._config.fullscreen) {
      // wie in panel-overlay-card: hass-swipe-navigation animiert Views per
      // transform, und ein Vorfahre mit transform macht position:fixed wirkungslos
      this._portal = document.createElement("div");
      this._portal.setAttribute("data-voice-matrix-card", "");
      this._portal.style.cssText =
        "position:fixed;top:0;left:0;right:0;bottom:0;z-index:180;background:#020604";
      root = this._portal.attachShadow({ mode: "open" });
      document.body.appendChild(this._portal);
      // die Karte selbst belegt im Grid keinen Platz
      this.style.display = "none";
    } else {
      // zwingend zuruecknehmen: nach einem Wechsel von fullscreen:true auf false
      // waere die Karte sonst dauerhaft unsichtbar
      this.style.display = "";
      root = this.shadowRoot;
    }

    const style = document.createElement("style");
    style.textContent = STYLES;
    root.appendChild(style);

    const card = document.createElement("div");
    card.className = "card";
    card.setAttribute("data-scene", "idle");
    root.appendChild(card);

    const tech = this._tech;
    card.setAttribute("data-style", tech ? "tech" : "face");

    const html = [];
    SCENES.forEach((s) => html.push('<div class="layer bg s-' + s + '"></div>'));
    if (tech) {
      // der weichgezeichnete Schein liegt HINTER dem Canvas
      SCENES.forEach((s) => html.push('<div class="glow s-' + s + '"></div>'));
    }
    html.push("<canvas></canvas>");
    if (!tech) {
      // Vignette, Scanlines und die Kopfzeile gibt es nur in Variante F
      SCENES.forEach((s) => html.push('<div class="layer vig s-' + s + '"></div>'));
      html.push('<div class="layer scan"></div>');
      html.push('<div class="node"></div>');
    }
    html.push(
      '<div class="idlebox"><div class="clock"></div><div class="date"></div></div>'
    );
    html.push(
      '<div class="talkbox">' +
        '<div class="status"><span class="dot"></span><span class="stxt"></span></div>' +
        '<div class="tr"><div class="trin"><span class="trtxt"></span><span class="caret"></span></div></div>' +
        "</div>"
    );
    card.innerHTML = html.join("");

    this._el = {
      card: card,
      canvas: card.querySelector("canvas"),
      bgs: {},
      vigs: {},
      glows: {},
      node: card.querySelector(".node"),
      idlebox: card.querySelector(".idlebox"),
      clock: card.querySelector(".clock"),
      date: card.querySelector(".date"),
      talkbox: card.querySelector(".talkbox"),
      stxt: card.querySelector(".stxt"),
      tr: card.querySelector(".tr"),
      trin: card.querySelector(".trin"),
      trtxt: card.querySelector(".trtxt"),
    };
    SCENES.forEach((s) => {
      this._el.bgs[s] = card.querySelector(".bg.s-" + s);
      this._el.vigs[s] = card.querySelector(".vig.s-" + s);
      this._el.glows[s] = card.querySelector(".glow.s-" + s);
    });
    this._ctx = this._el.canvas.getContext("2d", { alpha: true });

    /* Bei wochenlangem Dauerbetrieb das groesste Restrisiko: verliert der
       Android-WebView den GPU-Kontext (Display-Schlaf, App-Wechsel, Speicherdruck),
       sind Haupt-Canvas, Atlas, Praegung und Riss-Puffer leer — die Schleife liefe
       weiter und maelte Schwarz auf Schwarz. */
    this._el.canvas.addEventListener("contextlost", (ev) => {
      ev.preventDefault();
      this._lost = true;
      this._atlas = null;
      this._emb = null;
      this._hex = null;
      this._tear = null;
      this._tearCtx = null;
    });
    this._el.canvas.addEventListener("contextrestored", () => {
      this._lost = false;
      this._resize(true);
    });

    if (this._el.node) this._el.node.textContent = this._config.node_label || "";
    if (this._config.tap_action === "start_conversation" || this._config.tap_action === "wake") {
      card.classList.add("tap");
      card.addEventListener("click", () => this._startConversation());
    }

    // Variante B braucht die woff2 nicht: reine Vektorstriche, kein Atlas, keine
    // Praegung. Also auch kein Laden und keine Deckungspruefung.
    if (tech) this._fontReady = true;
    else this._wantFont(); // Schrift zuerst, sonst backt der Atlas Tofu-Kaesten ein

    this._observe(card);
    this._resize();
    this._paintClock();
    this._syncState();
    this._start();
  }

  /* Laedt die Schrift und backt danach. Scheitert sie — kein Netz beim Start, Datei
     nicht am erwarteten Ort, unvollstaendige Deckung —, bleibt das Canvas leer und es
     gibt in 30 s einen neuen Versuch. Die Promise in ensureFont ist modulglobal
     gecacht, deshalb muss sie dafuer ausdruecklich verworfen werden. */
  _wantFont() {
    ensureFont(this._config.font_url).then((ok) => {
      if (!this._built) return;
      if (!ok) {
        resetFont();
        // erst nach 30 s, dann immer traeger bis 15 min — eine dauerhaft fehlende
        // Datei soll nicht wochenlang alle 30 s neu abgefragt werden
        this._fontWait = Math.min(900000, (this._fontWait || 15000) * 2);
        this._fontRetry = setTimeout(() => {
          this._fontRetry = null;
          if (this._built) this._wantFont();
        }, this._fontWait);
        return;
      }
      this._fontWait = 0;
      this._fontReady = true;
      this._atlas = null;
      this._emb = null;
      this._resize(true);
    });
  }

  _observe(card) {
    if (window.ResizeObserver && !this._ro) {
      this._ro = new ResizeObserver(() => this._resize());
      this._ro.observe(card);
    }
    if (window.IntersectionObserver && !this._io) {
      // ausserhalb des Bildes wird nicht gerechnet — HA laesst Views im DOM stehen
      this._io = new IntersectionObserver(
        (ents) => {
          this._visible = ents.some((e) => e.isIntersecting);
        },
        { threshold: 0.01 }
      );
      this._io.observe(card);
    }
    if (!this._onVis) {
      this._onVis = () => {
        // nach dem Aufwachen nicht die verpasste Zeit nachspielen
        if (!document.hidden) this._tPrev = (this._now() - this._t0) / 1000;
      };
      document.addEventListener("visibilitychange", this._onVis);
    }
  }

  _teardown(destroy) {
    clearTimeout(this._scrollTimer);
    this._scrollKey = "";   // nach dem Wiederaufbau neu ausrichten
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
    if (this._clockTimer) {
      clearInterval(this._clockTimer);
      this._clockTimer = null;
    }
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (this._io) { this._io.disconnect(); this._io = null; }
    if (this._onVis) {
      document.removeEventListener("visibilitychange", this._onVis);
      this._onVis = null;
    }
    if (this._fontRetry) {
      clearTimeout(this._fontRetry);
      this._fontRetry = null;
    }
    // Portal aushaengen, aber die Referenz behalten — connectedCallback haengt es
    // wieder ein. Nur beim Zerstoeren wird sie geloescht, sonst legte sich nach
    // fullscreen:true -> false der alte, tote Knoten wieder ueber ganz HA.
    if (this._portal && this._portal.parentNode) {
      this._portal.parentNode.removeChild(this._portal);
    }
    if (!destroy) return;

    this._portal = null;
    this._built = false;
    this._el = {};
    this._ctx = null;
    this.style.display = "";
    if (this.shadowRoot) this.shadowRoot.innerHTML = "";
    // alles Gebackene haengt an Groesse und Schrift und wird ohnehin neu erzeugt
    this._atlas = null;
    this._emb = null;
    this._hex = null;
    this._tear = null;
    this._tearCtx = null;
    this._fg = null;
    this._cw = 0;
    this._ch = 0;
    this._dh = -1;
  }

  _now() {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }

  _start() {
    // ein nie eingehaengtes Element behielte sonst seine Schleife
    if (this._raf || !this._built || !this.isConnected) return;
    const now = this._now();
    if (!this._t0) this._t0 = now;
    this._tPrev = (now - this._t0) / 1000;
    this._raf = requestAnimationFrame(this._loop);
    if (!this._clockTimer) {
      this._clockTimer = setInterval(() => this._paintClock(), 1000);
    }
  }

  /* -------------------------------------------------------------- Zustand */

  _sceneFromHass() {
    const c = this._config;
    if (c.state_override) return STATE_MAP[c.state_override] || "idle";
    if (!this._hass) return "idle";
    const st = this._hass.states[c.entity];
    if (!st) return "idle";
    return STATE_MAP[st.state] || "idle";
  }

  _entText(entKey, attrKey) {
    const c = this._config;
    const ent = c[entKey];
    if (!ent || !this._hass) return "";
    const st = this._hass.states[ent];
    if (!st) return "";
    const raw = c[attrKey] ? st.attributes[c[attrKey]] : st.state;
    if (raw === null || raw === undefined) return "";
    const s = String(raw).trim();
    if (!s || s === "unknown" || s === "unavailable" || s === "None") return "";
    return s;
  }

  _syncState() {
    if (!this._built) return;
    const s = this._sceneFromHass();
    if (s !== this._scene || !this._applied) {
      const first = !this._applied;
      this._applied = true;
      // Mischwerte einfrieren und von dort ueberblenden — sonst springt das
      // Gesicht bei jedem Wake Word ins Bild
      this._frozen = first ? null : (this._params ? Object.assign({}, this._params) : null);
      // neuer Durchlauf: alte Event-Texte duerfen nicht stehen bleiben
      if (s === "listening" && this._scene !== "listening") {
        this._chatStt = "";
        this._chatTts = "";
      }
      this._scene = s;
      this._blendT = first ? 1 : 0;
      // beim ersten Anwenden nicht verankern: der Rhythmus soll wie im Design bei
      // Phase 0 anfangen, damit nach dem Laden nicht bis zu 31 s nichts passiert
      this._reanchor = !first;
      this._el.card.setAttribute("data-scene", s);
      SCENES.forEach((n) => {
        const on = n === s;
        if (this._el.bgs[n]) this._el.bgs[n].classList.toggle("on", on);
        if (this._el.vigs[n]) this._el.vigs[n].classList.toggle("on", on);
        if (this._el.glows[n]) this._el.glows[n].classList.toggle("on", on);
      });
      const idle = s === "idle";
      this._el.idlebox.classList.toggle("on", idle && this._config.show_clock !== false);
      if (this._el.node) {
        this._el.node.classList.toggle("on", idle && !!this._config.node_label);
      }
      this._el.talkbox.classList.toggle("on", !idle);
    }
    this._paintText(s);
  }

  _paintText(s) {
    if (s === "idle") return;
    const tab = this._tech ? TECH_STATUS : STATUS_TEXT;
    this._el.stxt.textContent = tab[s] || "";
    let txt = "";
    if (this._config.show_transcript !== false) {
      // Mit stehendem Event-Abo nur noch dessen Texte: die Helfer tragen bis zum
      // Ende des Durchlaufs noch die vorige Frage und sind auf 255 Zeichen gekuerzt.
      const chat = this._chatOk;
      if (s === "speaking") {
        txt = chat ? cleanText(this._chatTts) : this._entText("response_entity", "response_attribute");
      } else {
        txt = chat ? cleanText(this._chatStt) : this._entText("transcript_entity", "transcript_attribute");
        if (s === "thinking") {
          // F zeigt ohne Quelle die Pseudocode-Zeile; B zitiert stattdessen den
          // verstandenen Satz (Section 2a) und laesst die Zeile sonst weg — eine
          // Monospace-Pseudocode-Zeile passte dort typografisch nicht.
          if (this._tech) txt = txt ? "\u201e" + txt + "\u201c" : "";
          else if (!txt) txt = THINK_LINE;
        }
      }
    }
    if (this._el.trtxt.textContent !== txt) this._el.trtxt.textContent = txt;
    // leerer Text: der Kasten samt Caret verschwindet, die Statuszeile bleibt.
    // set hass feuert in einer gewachsenen Instanz mehrmals pro Sekunde — also nur
    // schreiben, wenn sich wirklich etwas aendert.
    const disp = txt ? "" : "none";
    if (this._el.tr.style.display !== disp) this._el.tr.style.display = disp;
    this._runScroll(s, txt);
  }

  /* Laufschrift: der Kasten zeigt hoechstens drei Zeilen. Passt der Text nicht,
     wartet er kurz oben und rollt dann linear bis zum Ende — ungefaehr im Tempo
     der Sprachausgabe (Piper spricht gut 14 Zeichen pro Sekunde). Nur bei neuem
     Text oder neuer Szene neu starten, set hass feuert oefter. */
  _runScroll(s, txt) {
    const key = s + "\u0000" + txt;
    if (key === this._scrollKey) return;
    this._scrollKey = key;
    const tr = this._el.tr, inn = this._el.trin;
    if (!tr || !inn) return;
    clearTimeout(this._scrollTimer);
    inn.style.transition = "none";
    inn.style.transform = "translateY(0)";
    // erst nach dem Layout messen: die Szene aendert die Schriftgroesse
    requestAnimationFrame(() => {
      if (this._el.trin !== inn) return;
      const over = inn.scrollHeight - tr.clientHeight;
      const scroll = over > 2;
      tr.classList.toggle("scroll", scroll);
      if (!scroll) return;
      const speech = clamp(txt.length / 14, 4, 120);
      const hold = 1.5;
      const dur = Math.max(2, speech - 2 * hold);
      this._scrollTimer = setTimeout(() => {
        if (this._el.trin !== inn) return;
        inn.style.transition = "transform " + dur.toFixed(1) + "s linear";
        inn.style.transform = "translateY(" + -over + "px)";
      }, hold * 1000);
    });
  }

  _paintClock() {
    if (!this._built || this._config.show_clock === false) return;
    const loc = this._config.locale || "de-DE";
    const d = new Date();
    let time, date;
    try {
      time = d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
      date = d.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" });
    } catch (e) {
      time = d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
      date = d.toDateString();
    }
    if (this._el.clock.textContent !== time) this._el.clock.textContent = time;
    if (this._el.date.textContent !== date) this._el.date.textContent = date;
  }

  _startConversation() {
    if (!this._hass) return;
    /* "wake" loest den Satelliten aus, als waere das Weckwort gefallen
       (Voice-Satellite-Integration). start_conversation verlangt seit HA 2026.x
       ein start_message oder start_media_id und spricht erst eine Ansage. */
    const p =
      this._config.tap_action === "wake"
        ? this._hass.callService("voice_satellite", "wake", { entity_id: this._config.entity })
        : this._hass.callService("assist_satellite", "start_conversation", {
            entity_id: this._config.entity,
          });
    // der Satellit muss start_conversation nicht koennen; ein abgelehnter Aufruf
    // darf die Karte nicht mit einer unbehandelten Rejection belasten
    if (p && p.catch) p.catch(() => {});
  }

  /* --------------------------------------------------------------- Groesse */

  _resize(force) {
    if (!this._built) return;
    const card = this._el.card;
    if (!card) return;
    const dw = card.clientWidth || 1920;
    const dh = card.clientHeight || 1200;
    // vh-Ersatz: die Typo soll sich an der Karte orientieren, nicht am Viewport.
    // Nur bei echter Aenderung schreiben — der ResizeObserver feuert oefter, und
    // jedes setProperty invalidiert die Stile des ganzen Teilbaums.
    if (dh !== this._dh) {
      this._dh = dh;
      card.style.setProperty("--vh", dh / 100 + "px");
    }
    /* Anzeigemassstab, dieselbe Referenz wie bei F. Variante B haengt ihre festen
       Design-Masse (Orb 900, Schein 1300-1400) per calc() daran auf. */
    const kd = Math.min(dw / 1920, dh / 1080);
    if (kd !== this._kd) {
      this._kd = kd;
      card.style.setProperty("--k", kd + "px");
    }

    /* Bis v1.3.1 wurde devicePixelRatio ignoriert. Auf dem Redmi Pad (dpr 2) ergab
       das zusammen mit render_scale 0.67 einen Puffer von einem Drittel der
       Kantenlaenge — sichtbar unscharf. Jetzt zaehlt das Produkt aus beidem, und
       die Gesamtflaeche ist gedeckelt, damit der SD680 nicht einbricht. */
    const prCfg = this._config.pixel_ratio;
    const dpr = prCfg === "auto"
      ? Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1)
      : prCfg;
    let s = this._config.render_scale * dpr;
    // Deckel nur als Notbremse: 2.4 MP lassen 1920x1200 nativ zu. Wird es auf dem
    // Geraet zu langsam, ist render_scale der Regler — nicht dieser Deckel.
    const MAXPX = 2400000;
    const want = this._tech ? (ORB_DESIGN * kd) * (ORB_DESIGN * kd) : dw * dh;
    if (want * s * s > MAXPX) s = Math.sqrt(MAXPX / want);
    this._eff = s;
    this._diag = { dw: dw, dh: dh, dpr: dpr, rawDpr: (typeof window !== "undefined" && window.devicePixelRatio) || 1, eff: s };
    // B rechnet nur das mittige Orb-Quadrat, nicht die ganze Flaeche
    const w = this._tech
      ? Math.max(1, Math.round(ORB_DESIGN * kd * s))
      : Math.max(1, Math.round(dw * s));
    const h = this._tech ? w : Math.max(1, Math.round(dh * s));
    if (w === this._cw && h === this._ch && !force) return;
    const sized = w !== this._cw || h !== this._ch;
    this._cw = w;
    this._ch = h;
    if (sized) {
      this._el.canvas.width = w;
      this._el.canvas.height = h;
    }

    if (this._tech) {
      // ks bildet die Design-900 auf den Backing-Store ab
      this._ks = w / ORB_DESIGN;
      this._hex = this._bakeHex(w);
      return;
    }

    // Alles Metrische haengt an einer Referenz. min() statt W/1920, damit das
    // Gesicht auf 16:10 nicht zu gross und zu hoch sitzt.
    this._k = Math.min(w / 1920, h / 1080);
    this._emb = null;
    this._tear = null;
    this._buildCols();

    const fa = clamp(36 * this._k, 8, 72);
    if (this._fontReady && (!this._atlas || Math.abs(fa - this._atlasF) > 0.5)) {
      this._atlasF = fa;
      try {
        this._atlas = new GlyphAtlas(fa);
      } catch (e) {
        this._atlas = null;
      }
    }
    // beides hier, nicht im Bild
    this._emb = this._fontReady ? this._bakeEmboss() : null;
  }

  _buildCols() {
    const k = this._k;
    const cw = 30 * k; // Design v2: dichter, 57 -> 64 Spalten bei 1286 px
    const cols = Math.ceil(this._cw / cw);
    const seed = new Float32Array(cols);
    const sp0 = new Float32Array(cols);
    const len = new Int32Array(cols);
    for (let c = 0; c < cols; c++) {
      const s = hash(c * 91.7);
      seed[c] = s;
      sp0[c] = 2.0 + s * 5.0;
      len[c] = 9 + Math.floor(s * 18);
    }
    this._cols = { n: cols, cw: cw, rowH: 30 * k, seed: seed, sp0: sp0, len: len };
  }

  /* ------------------------------------------------------------ Tiefenfeld */

  /* Das Feld haengt an mouth, yaw und tilt — alle drei laufen stetig. Deshalb wird
     es nicht mehr gecacht, sondern rhythmisch neu gebacken: 14x/s, wie im Design.
     1800 Zellen, davon faellt ein Teil schon an der Bereichspruefung heraus.
     Der Puffer wird wiederverwendet, damit bei wochenlangem Lauf nicht 14x/s ein
     7-KB-Array durch den GC muss. */
  _faceGrid(t, mouth, yaw, tilt) {
    const q = Math.floor(t * 14);
    const old = this._fg;
    if (old && old.q === q) return old;
    const arr = (old && old.a) || new Float32Array(GX * GY);
    // Objekt und Puffer wiederverwenden — sonst 14 Wegwerf-Objekte pro Sekunde
    // alles Winkelabhaengige aus der Schleife heben — sonst gehen hier 7200 trig-
    // Aufrufe je Backvorgang drauf, und die sind teurer als die 14 Exponentialterme
    const cyw = Math.max(YAW_MIN_COS, Math.cos(yaw));
    const syw = Math.sin(yaw) * YAW_SHIFT;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    for (let j = 0; j < GY; j++) {
      const v = GV0 + j * GDV, row = j * GX;
      // die v-Haelfte beider Bereichspruefungen haengt nur an der Zeile
      if (v < SAMP_V0 || v > SAMP_V1 || v < DEPTH_V0 || v > DEPTH_V1) {
        arr.fill(0, row, row + GX);
        continue;
      }
      const vst = v * st, vct = v * ct;
      for (let i = 0; i < GX; i++) {
        const u = GU0 + i * GDU;
        let d = 0;
        if (u >= -SAMP_U && u <= SAMP_U) {
          const uf = (u - syw) / cyw;
          if (uf >= -DEPTH_U && uf <= DEPTH_U) {
            d = faceDepthRot(uf * ct + vst, -uf * st + vct, mouth);
          }
        }
        arr[row + i] = d;
      }
    }
    if (old) {
      old.q = q;
      return old;
    }
    this._fg = { q: q, a: arr };
    return this._fg;
  }

  _gridAt(G, u, v) {
    const fi = (u - GU0) / GDU, fj = (v - GV0) / GDV;
    if (fi < 0 || fj < 0 || fi > GX - 1.001 || fj > GY - 1.001) return 0;
    const i = fi | 0, j = fj | 0, tx = fi - i, ty = fj - j;
    const a = G.a, kk = j * GX + i;
    const s0 = a[kk] + (a[kk + 1] - a[kk]) * tx;
    const s1 = a[kk + GX] + (a[kk + GX + 1] - a[kk + GX]) * tx;
    return s0 + (s1 - s0) * ty;
  }

  /* Der Rhythmus haengt an der absoluten Zeit und hat je Zustand eine andere Periode.
     Liesse man ihn beim Zustandswechsel einfach weiterlaufen, traefe ein Wake Word in
     rund einem Fuenftel der Faelle in die Totzeit der Listening-Periode — das Gesicht
     bliebe weg, obwohl gerade jemand spricht. Deshalb wird die Phase beim Wechsel so
     neu gesetzt, dass presence() genau dort weitermacht, wo der alte Zustand aufgehoert
     hat: aufsteigend, wenn ein Dialog beginnt, absteigend auf dem Weg zurueck ins Idle.
     Damit springt nichts, und nichts wird verpasst. */
  _anchorPresence(t, mode, val) {
    const P = PRES[mode] || PRES.idle;
    // NaN waere absorbierend: _presT0 = NaN -> presence() = NaN -> live = false,
    // und das Gesicht kaeme bis zum Neuladen nie wieder
    if (!isFinite(val)) val = 0;
    const target = Math.max(0, Math.min(1, val / P[2]));
    // Smoothstep umkehren: x*x*(3-2x) = target
    let x = target;
    for (let i = 0; i < 6; i++) {
      const df = 6 * x * (1 - x);
      if (Math.abs(df) < 1e-6) break;
      x -= (x * x * (3 - 2 * x) - target) / df;
      if (x < 0) x = 0;
      else if (x > 1) x = 1;
    }
    const ph = mode === "idle" ? 0.62 + 0.38 * (1 - x) : 0.38 * x;
    this._presT0 = t - ph * P[1];
  }

  /* --------------------------------------------------------------- Praegung */

  /* ~1350 fillText — laeuft ausschliesslich aus _resize heraus, nie aus dem
     rAF-Callback. Im Bild waere das auf dem SD680 leicht ein 30-60-ms-Stillstand. */
  _bakeEmboss() {
    const W = this._cw, H = this._ch, k = this._k;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const x = c.getContext("2d");
    if (!x) return null;
    const step = 62 * k;
    x.font = "600 " + 44 * k + "px " + FONT_STACK;
    x.textAlign = "center";
    x.textBaseline = "middle";
    let i = 0;
    for (let gy = step / 2; gy < H; gy += step) {
      for (let gx = step / 2; gx < W; gx += step) {
        i++;
        const r = hash(i * 12.9898);
        if (r < 0.24) continue;
        const ch = GLYPHS[Math.floor(r * 997) % NG];
        const jx = gx + (r - 0.5) * 10 * k;
        const jy = gy + (((r * 7) % 1) - 0.5) * 8 * k;
        x.fillStyle = "rgba(255,255,255,0.16)";
        x.fillText(ch, jx - 1.2 * k, jy - 1.4 * k);
        x.fillStyle = "rgba(0,0,0,0.55)";
        x.fillText(ch, jx + 1.2 * k, jy + 1.4 * k);
        x.fillStyle = "rgba(255,255,255,0.05)";
        x.fillText(ch, jx, jy);
      }
    }
    return c;
  }

  /* ------------------------------------------------------------ Szenenwerte */

  _env(t, seed) {
    const s = Math.sin(t * 1.9 + seed) * 0.5 + 0.5;
    const b = Math.pow(Math.max(0, Math.sin(t * 0.62 + seed * 1.3)), 1.5);
    return 0.14 + (0.25 + 0.75 * s) * b;
  }

  /* Variante B hat eigene energy-Kurven (Design Zeile 930) und statt Mundstellung
     und Regenrate nur eine Farbe. Beides wird beim Wechsel gleich gemischt. */
  _sceneParamsTech(mode, t) {
    let energy;
    if (mode === "idle") energy = 0.16;
    else if (mode === "listening") energy = this._env(t, 0.4);
    else if (mode === "thinking") energy = 0.42 + 0.12 * Math.sin(t * 1.3);
    else energy = Math.pow(Math.max(0, Math.sin(t * 1.2 + Math.sin(t * 0.5) * 2)), 0.6) * 0.78 + 0.2;
    const c = TECH_COL[mode] || TECH_COL.idle;
    // rate treibt _rphase und damit den Umlauf der Segmentbaender: im Design
    // laufen sie bei thinking mit Faktor 3.4. spin treibt den Kern.
    return {
      energy: energy, mouth: 0, warm: 0,
      rate: mode === "thinking" ? 3.4 : 1,
      spin: mode === "thinking" ? 0.42 : 0.15,
      cr: c[0], cg: c[1], cb: c[2],
    };
  }

  /* Ohne push: das kommt seit v1.2 aus presence() und wird nicht mitgemischt,
     sondern beim Zustandswechsel neu verankert (siehe _anchorPresence). */
  _sceneParams(mode, t) {
    if (this._tech) return this._sceneParamsTech(mode, t);
    let energy, mouth, rate, warm = 0;
    if (mode === "idle") {
      energy = 0.18;
      mouth = 0.05;
      rate = 0.55;
    } else if (mode === "listening") {
      energy = this._env(t, 0.4);
      mouth = 0.12;
      rate = 0.9 + energy * 1.2;
    } else if (mode === "thinking") {
      energy = 0.36 + 0.12 * Math.sin(t * 1.5);
      mouth = 0.05;
      rate = 2.2;
    } else {
      energy =
        Math.pow(Math.max(0, Math.sin(t * 1.2 + Math.sin(t * 0.5) * 2)), 0.6) * 0.78 + 0.22;
      mouth = energy;
      rate = 0.9 + energy * 1.2;
      warm = 1;
    }
    return { energy: energy, mouth: mouth, rate: rate, warm: warm };
  }

  /* ------------------------------------------------------------- Bildschleife */

  _loop = () => {
    this._raf = requestAnimationFrame(this._loop);
    const now = this._now();
    if (document.hidden || !this._visible) return;
    const minDt = 1000 / this._config.max_fps - 1.5; // Toleranz, sonst faellt jedes 2. Bild aus
    if (this._last && now - this._last < minDt) return;
    this._last = now;

    const tRaw = (now - this._t0) / 1000;
    let dt = tRaw - this._tPrev;
    this._tPrev = tRaw;
    if (!(dt > 0) || dt > 0.5) dt = 1 / this._config.max_fps; // Sprung nach Pause abfangen
    const t = tRaw * this._speed;
    dt *= this._speed;

    if (this._blendT < 1) this._blendT = Math.min(1, this._blendT + dt / 0.6);

    // Szenenwerte mischen: eingefrorener Stand -> lebende Zielszene
    const cur = this._sceneParams(this._scene, t);
    let P = cur;
    if (this._blendT < 1 && this._frozen) {
      const a = this._blendT * this._blendT * (3 - 2 * this._blendT); // smoothstep
      const f = this._frozen;
      P = {
        energy: f.energy + (cur.energy - f.energy) * a,
        mouth: f.mouth + (cur.mouth - f.mouth) * a,
        rate: f.rate + (cur.rate - f.rate) * a,
        warm: f.warm + (cur.warm - f.warm) * a,
      };
      if (cur.spin !== undefined) {
        P.spin = (f.spin !== undefined ? f.spin : cur.spin)
          + (cur.spin - (f.spin !== undefined ? f.spin : cur.spin)) * a;
      }
      if (cur.cr !== undefined) {
        P.cr = f.cr + (cur.cr - f.cr) * a;
        P.cg = f.cg + (cur.cg - f.cg) * a;
        P.cb = f.cb + (cur.cb - f.cb) * a;
      }
    }
    this._params = P;
    this._rphase += dt * P.rate;
    if (this._tech) this._yawPh += dt * (P.spin !== undefined ? P.spin : 0.15);

    if (this._tech) {
      // B kennt keinen Erscheinungsrhythmus — der Orb ist immer da
      this._reanchor = false;
    } else if (this._reanchor) {
      this._reanchor = false;
      this._pushFrom = this._lastPush;
      this._pushBlend = 0;
      this._anchorPresence(t, this._scene, this._lastPush);
    }
    /* Die Verankerung setzt nur die Phase, damit ein Wake Word nicht in die Totzeit
       faellt. Wertstetig ist sie nicht: hat der neue Zustand ein kleineres Maximum
       als der alte, laesst sich der alte Wert dort gar nicht treffen (speaking 1.0 ->
       idle 0.34). Deshalb laeuft push wie energy und Farbe ueber dieselbe 600-ms-
       Mischung — sonst plumpst das Gesicht am Ende JEDES Gespraechs. */
    const raw = this._tech ? 0 : presence(Math.max(0, t - this._presT0), this._scene);
    if (this._tech) {
      P.push = 0;
    } else if (this._pushBlend < 1) {
      this._pushBlend = Math.min(1, this._pushBlend + dt / 0.6);
      const ap = this._pushBlend * this._pushBlend * (3 - 2 * this._pushBlend);
      P.push = this._pushFrom + (raw - this._pushFrom) * ap;
    } else {
      P.push = raw;
    }
    this._lastPush = P.push;

    const ctx = this._ctx;
    if (!ctx || !this._cw || this._lost) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this._cw, this._ch);
    if (this._tech) {
      if (!this._hex) return;
      this._drawTech(ctx, t, P);
      return;
    }
    // Schrift oder Praegung noch nicht da — lieber leer als Tofu
    if (!this._atlas || !this._emb) return;
    this._drawFace(ctx, t, P);
  };

  /* ------------------------------------------- Variante B: Techno-Sphere ---- */

  /* Wabenraster, einmal je Canvas-Groesse gebacken. Laeuft wie die Praegung von F
     ausschliesslich aus _resize heraus, nie aus dem Bild. */
  _bakeHex(S) {
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const x = c.getContext("2d");
    if (!x) return null;
    const ks = S / ORB_DESIGN;
    const r = 22 * ks, h = (Math.sqrt(3) / 2) * r, cx = S / 2, cy = S / 2;
    x.strokeStyle = "rgba(120,220,215,0.5)";
    x.lineWidth = Math.max(0.4, 0.6 * ks);
    for (let row = -12; row <= 12; row++) {
      for (let col = -14; col <= 14; col++) {
        const px = cx + col * r * 1.5;
        const py = cy + row * h * 2 + (col % 2 ? h : 0);
        const dx = px - cx, dy = py - cy;
        if (Math.sqrt(dx * dx + dy * dy) > S * 0.48) continue;
        x.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          const vx = px + Math.cos(a) * r * 0.94, vy = py + Math.sin(a) * r * 0.94;
          if (i) x.lineTo(vx, vy);
          else x.moveTo(vx, vy);
        }
        x.closePath();
        x.stroke();
      }
    }
    return c;
  }

  /* Puffer fuer die Alpha-Buendelung. Einmal belegt, danach nur noch gefuellt —
     im Bildpfad wird nichts angelegt. */
  _bundles() {
    if (this._qb) return this._qb;
    const mk = (per, cap, n) =>
      Array.from({ length: n || QN }, () => new Float32Array(per * cap));
    this._qb = {
      e: mk(4, 500, QNE), en: new Int32Array(QNE), // Kanten: x1,y1,x2,y2
      esum: new Float32Array(QNE),             // Summe der Deckungen je Klasse
      p: mk(3, 320), pn: new Int32Array(QN),   // Partikel: x,y,r
      psum: new Float32Array(QN),
      asum: new Float32Array(QN),
      a: mk(2, 64), an: new Int32Array(QN),    // Boegen: a0,a1
      tmp: new Float32Array(3 * 64),           // je Band: a0,a1,alpha
      px: new Float32Array(200),
      py: new Float32Array(200),
      pz: new Float32Array(200),
    };
    return this._qb;
  }

  _drawTech(ctx, t, P) {
    const S = this._cw, ks = this._ks, g = this._glow;
    const cx = S / 2, cy = S / 2, R = ORB_R * ks;
    const energy = P.energy;
    const mode = this._scene;
    const cs = (P.cr | 0) + "," + (P.cg | 0) + "," + (P.cb | 0);
    const pre = "rgba(" + cs + ",";
    const Q = this._bundles();

    // wie im Design: alles additiv, runde Enden (die Segmentboegen leben davon)
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";

    ctx.globalAlpha = (0.05 + 0.05 * energy) * g;
    ctx.drawImage(this._hex, 0, 0);
    ctx.globalAlpha = 1;

    if (!this._tp) {
      // 300 Huellenpartikel, flach abgelegt: o, j, z, s
      this._tp = new Float32Array(300 * 4);
      for (let i = 0; i < 300; i++) {
        const r1 = (Math.sin(i * 127.1) * 43758.5453) % 1;
        const r2 = (Math.sin(i * 311.7) * 24634.6345) % 1;
        this._tp[i * 4] = (i / 300) * 6.2832;
        this._tp[i * 4 + 1] = Math.abs(r1);
        this._tp[i * 4 + 2] = 0.5 + Math.abs(r2) * 1.5;
        this._tp[i * 4 + 3] = 0.004 + Math.abs(r2) * 0.012;
      }
    }

    const shellR = (th) => R * (2.28 + shellNoise(th, t, energy) * 2.6);

    /* ---------------- Huellenkontur ----------------
       Das Design legt hier shadowBlur 26 auf einen Pfad, dessen Huellrechteck fast
       das ganze Canvas fuellt — pro Bild ein eigener Weichzeichner-Durchgang ueber
       eine halbe Megapixel-Flaeche. Stattdessen dreimal derselbe Pfad mit
       abnehmender Deckung und zunehmender Breite: additiv ergibt das denselben
       weichen Saum, aber ohne Blur-Durchgang. Der Pfad wird einmal gebaut. */
    const shell = new Path2D();
    for (let i = 0; i <= 240; i++) {
      const th = (i / 240) * 6.2832;
      const rr = shellR(th);
      const x = cx + Math.cos(th) * rr, y = cy + Math.sin(th) * rr;
      if (i) shell.lineTo(x, y);
      else shell.moveTo(x, y);
    }
    shell.closePath();
    const aShell = (0.16 + 0.22 * energy) * g;
    ctx.strokeStyle = pre + (aShell * 0.12).toFixed(3) + ")";
    ctx.lineWidth = 9 * ks;
    ctx.stroke(shell);
    ctx.strokeStyle = pre + (aShell * 0.28).toFixed(3) + ")";
    ctx.lineWidth = 4 * ks;
    ctx.stroke(shell);
    ctx.strokeStyle = pre + aShell.toFixed(3) + ")";
    ctx.lineWidth = 1.1 * ks;
    ctx.stroke(shell);

    /* ---------------- Partikel, nach Deckung gebuendelt ----------------
       Statt 300 x (beginPath + arc + fill) ein Pfad je Deckungsklasse. Die Grenzen
       der Klassen kommen aus der Formel selbst, nicht aus [0,1] — sonst laegen bei
       kleiner energy alle 300 Partikel in derselben Klasse. */
    const f2 = (0.6 + 0.7 * energy) * g;
    const pLo = Math.min(0.9, 0.3 * f2), pHi = Math.min(0.9, 0.85 * f2);
    const pSpan = Math.max(1e-6, pHi - pLo);
    Q.pn.fill(0);
    const tp = this._tp;
    for (let i = 0; i < 300; i++) {
      const o = tp[i * 4], j = tp[i * 4 + 1], z = tp[i * 4 + 2], sp = tp[i * 4 + 3];
      const th = o + t * sp;
      const rr = shellR(th) + (j - 0.5) * R * (0.34 + 0.5 * energy) + Math.sin(t * 0.8 + i) * 2 * ks;
      const al = Math.min(0.9, (0.3 + 0.55 * (1 - j)) * f2);
      let q = (((al - pLo) / pSpan) * QN) | 0;
      if (q < 0) q = 0;
      else if (q >= QN) q = QN - 1;
      const b = Q.p[q], off = Q.pn[q] * 3;
      b[off] = cx + Math.cos(th) * rr;
      b[off + 1] = cy + Math.sin(th) * rr;
      b[off + 2] = z * 0.72 * ks;
      Q.pn[q]++;
    }
    for (let q = 0; q < QN; q++) {
      const n = Q.pn[q];
      if (!n) continue;
      const b = Q.p[q];
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = b[i * 3], y = b[i * 3 + 1], r = b[i * 3 + 2];
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, 6.2832);
      }
      ctx.fillStyle = pre + (pLo + ((q + 0.5) / QN) * pSpan).toFixed(3) + ")";
      ctx.fill();
    }

    /* ---------------- Segmentbaender, je Band nach Deckung gebuendelt ----------
       Die Umlaufphase kommt aus _rphase, nicht aus t * Faktor: der Faktor
       (thinking 3.4, sonst 1) wechselt beim Zustandswechsel, und mit t multipliziert
       spraengen die Ringe in dem Moment. Als aufsummierte Phase aendert sich nur
       die Geschwindigkeit — und die wird ueber rate mitgemischt. */
    const bands = [[1.32, 30, 15], [1.66, 40, 11], [1.96, 52, 7]];
    const phase = this._rphase;
    for (let k = 0; k < 3; k++) {
      const rb = R * bands[k][0], n = bands[k][1], w = bands[k][2] * ks;
      const dir = k % 2 ? -1 : 1;
      const tmp = Q.tmp;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * 6.2832 + dir * phase * (0.06 + k * 0.05);
        const a1 = a0 + (6.2832 / n) * 0.66;
        let lv;
        if (mode === "thinking") {
          lv = Math.pow(Math.max(0, Math.sin((i / n) * 6.2832 * 2 - t * 3.2 + k)), 6) * 0.9 + 0.12;
        } else if (mode === "listening") {
          lv = (Math.abs(Math.sin(i * 0.62 + t * 3.4 - k)) * 0.7 + 0.3) * energy;
        } else if (mode === "speaking") {
          lv = (Math.abs(Math.sin(i * 0.48 + t * 5.4 + k * 1.4)) * 0.6 + 0.35) * energy;
        } else {
          lv = 0.10 + 0.12 * Math.max(0, Math.sin(i * 0.9 - t * 0.5 + k));
        }
        const al = Math.min(0.85, (0.05 + 0.62 * lv) * g);
        tmp[i * 3] = a0;
        tmp[i * 3 + 1] = a1;
        tmp[i * 3 + 2] = al;
        if (al < lo) lo = al;
        if (al > hi) hi = al;
      }
      const span = Math.max(1e-6, hi - lo);
      Q.an.fill(0);
      Q.asum.fill(0);
      for (let i = 0; i < n; i++) {
        const al = tmp[i * 3 + 2];
        let q = (((al - lo) / span) * QN) | 0;
        if (q < 0) q = 0;
        else if (q >= QN) q = QN - 1;
        const b = Q.a[q], off = Q.an[q] * 2;
        b[off] = tmp[i * 3];
        b[off + 1] = tmp[i * 3 + 1];
        Q.an[q]++;
        Q.asum[q] += al;
      }
      ctx.lineWidth = w;
      for (let q = 0; q < QN; q++) {
        const m = Q.an[q];
        if (!m) continue;
        const b = Q.a[q];
        ctx.beginPath();
        for (let i = 0; i < m; i++) {
          const a0 = b[i * 2], a1 = b[i * 2 + 1];
          // exakt auf den Bogenanfang setzen: der implizite Verbinder wird dadurch
          // laengenlos und zeichnet nichts
          ctx.moveTo(cx + Math.cos(a0) * rb, cy + Math.sin(a0) * rb);
          ctx.arc(cx, cy, rb, a0, a1);
        }
        // Mittel der einsortierten Werte, nicht die Klassenmitte: bei thinking
        // liegen fast alle Segmente auf dem Sockel und wuerden 28 % zu hell.
        ctx.strokeStyle = pre + (Q.asum[q] / m).toFixed(3) + ")";
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(cx, cy, rb + w / 2 + 3 * ks, 0, 6.2832);
      ctx.strokeStyle = pre + (0.09 * g).toFixed(3) + ")";
      ctx.lineWidth = 0.7 * ks;
      ctx.stroke();
    }

    /* ---------------- Drahtgitter-Kern ---------------- */
    const core = geoIco();
    const pulse = 1 + (mode === "idle" ? 0.012 * Math.sin(t * 0.7) : 0.03 * energy * Math.sin(t * 4.2));
    const yaw = this._yawPh;
    const pit = 0.42 + Math.sin(t * 0.09) * 0.06;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), cpt = Math.cos(pit), spt = Math.sin(pit);
    const RP = R * pulse;
    const px = Q.px, py = Q.py, pz = Q.pz;
    for (let i = 0; i < core.n; i++) {
      const vx = core.vx[i], vy = core.vy[i], vz = core.vz[i];
      const x = vx * cyw + vz * syw, zr = -vx * syw + vz * cyw;
      const y = vy * cpt - zr * spt;
      px[i] = cx + x * RP;
      py[i] = cy + y * RP;
      pz[i] = vy * spt + zr * cpt;
    }

    const gr2 = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, 0, cx, cy, R);
    gr2.addColorStop(0, pre + (0.18 * g).toFixed(3) + ")");
    gr2.addColorStop(1, pre + "0)");
    ctx.beginPath();
    ctx.arc(cx, cy, RP, 0, 6.2832);
    ctx.fillStyle = gr2;
    ctx.fill();

    /* 480 Kanten waren im Design 480 x (beginPath + moveTo + lineTo + stroke).
       Hier ein Pfad je Deckungsklasse: aus 480 Aufrufen werden hoechstens QN. */
    const f3 = (0.7 + 0.6 * energy) * g;
    const eLo = Math.min(0.7, 0.05 * f3), eHi = Math.min(0.7, 0.44 * f3);
    const eSpan = Math.max(1e-6, eHi - eLo);
    Q.en.fill(0);
    Q.esum.fill(0);
    for (let i = 0; i < core.ne; i++) {
      const a = core.ea[i], b2 = core.eb[i];
      const z = (pz[a] + pz[b2]) / 2;
      const al = Math.min(0.7, (z > 0 ? 0.10 + 0.34 * z : 0.05 + 0.05 * (1 + z)) * f3);
      let q = (((al - eLo) / eSpan) * QNE) | 0;
      if (q < 0) q = 0;
      else if (q >= QNE) q = QNE - 1;
      const buf = Q.e[q], off = Q.en[q] * 4;
      buf[off] = px[a];
      buf[off + 1] = py[a];
      buf[off + 2] = px[b2];
      buf[off + 3] = py[b2];
      Q.en[q]++;
      Q.esum[q] += al;
    }
    ctx.lineWidth = 0.65 * ks;
    for (let q = 0; q < QNE; q++) {
      const n = Q.en[q];
      if (!n) continue;
      const buf = Q.e[q];
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        ctx.moveTo(buf[i * 4], buf[i * 4 + 1]);
        ctx.lineTo(buf[i * 4 + 2], buf[i * 4 + 3]);
      }
      ctx.strokeStyle = "rgba(216,248,246," + (Q.esum[q] / n).toFixed(3) + ")";
      ctx.stroke();
    }

    /* ---------------- Kernring ----------------
       Zweiter shadowBlur des Designs (22). Auch hier drei Striche statt Blur; der
       Schein traegt die Akzentfarbe (im Design die shadowColor), der Kern bleibt
       fast weiss. */
    const aRing = (0.5 + 0.35 * energy) * g;
    ctx.beginPath();
    ctx.arc(cx, cy, RP * 1.03, 0, 6.2832);
    ctx.strokeStyle = pre + (aRing * 0.14).toFixed(3) + ")";
    ctx.lineWidth = 11 * ks;
    ctx.stroke();
    ctx.strokeStyle = pre + (aRing * 0.30).toFixed(3) + ")";
    ctx.lineWidth = 5 * ks;
    ctx.stroke();
    ctx.strokeStyle = "rgba(228,252,250," + Math.min(0.95, aRing).toFixed(3) + ")";
    ctx.lineWidth = 1.5 * ks;
    ctx.stroke();

    ctx.lineCap = "butt";
    ctx.globalCompositeOperation = "source-over";
  }

  _drawFace(ctx, t, P) {
    const W = this._cw, H = this._ch, k = this._k, g = this._glow;
    const A = this._atlas;
    const energy = P.energy;
    const push = P.push;
    const m = P.warm; // 0 = gruen, 1 = bernstein
    const mouth = P.mouth;

    const breath = 0.5 + 0.5 * Math.sin(t * 0.62 + Math.sin(t * 0.21) * 1.4);

    // Kopfdrehung: im Listening und Speaking wendet es sich zu
    const wander = Math.sin(t * 0.088) * 0.44 + Math.sin(t * 0.031 + 1.1) * 0.2;
    const sc = this._scene;
    const turn = sc === "listening" ? Math.min(1, push * 1.35) : sc === "speaking" ? 0.88 : 0;
    const yaw = wander * (1 - turn) + (sc === "thinking" ? 0.26 * Math.sin(t * 0.19) : 0);
    const tilt = 0.2 + Math.sin(t * 0.13) * 0.06;

    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = (0.2 + 0.1 * energy) * g;
    ctx.drawImage(this._emb, 0, 0);

    /* Gesichtsmitte relativ zur echten Flaeche: 470/1080 = 0.4352 der Hoehe.
       Radien sind seit Design v2 konstant (kein Atem-Anteil mehr), die Drift klein. */
    const fcx = W / 2 + Math.sin(t * 0.071) * 24 * k;
    const fcy = 0.4352 * H + (Math.sin(t * 0.053 + 2.1) * 16 + breath * 8) * k;
    const frx = 410 * k, fry = 450 * k;
    const live = push > 0.02;
    const G = live ? this._faceGrid(t, mouth, yaw, tilt) : null;

    /* Der Koerper dahinter verschluckt Licht — kein Leuchtrelief.
       Bewusst in source-over: additiv waere ein fast schwarzer Verlauf wirkungslos,
       und genau das Verschlucken ist der Zweck. */
    if (live) {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      const shade = ctx.createRadialGradient(fcx, fcy, frx * 0.15, fcx, fcy, frx * 1.5);
      shade.addColorStop(0, "rgba(1,4,2," + (0.72 * push).toFixed(3) + ")");
      shade.addColorStop(0.62, "rgba(1,4,2," + (0.5 * push).toFixed(3) + ")");
      shade.addColorStop(1, "rgba(1,4,2,0)");
      ctx.beginPath();
      ctx.ellipse(fcx, fcy, frx * 1.5, fry * 1.45, 0, 0, 6.2832);
      ctx.fillStyle = shade;
      ctx.fill();
    }
    ctx.globalCompositeOperation = "lighter";

    const cwA = A.cw, chA = A.ch, img = A.cv, sxA = A.sx, syA = A.sy;
    let ga = -1;
    /* Der einzige Zeichenaufruf im Bildpfad. Zwei Gewichtungen:
       - m blendet Gruen gegen Bernstein
       - gw ersetzt das stufenlose shadowBlur des Designs. Die Leucht-Kachel enthaelt
         das scharfe Zeichen UND den Schein; flach enthaelt nur das Zeichen. Additiv
         gemischt bleibt der Kern also konstant und nur der Schein waechst mit gw —
         genau das, was shadowBlur = edge * 12 tut, aber ohne Weichzeichner im Bild. */
    const put = (gi, bright, gw, x, y, fs, a) => {
      if (a < 0.012) return;
      const sf = fs / A.f;
      const w = cwA * sf, h = chA * sf;
      const dx = x - w / 2, dy = y - h / 2;
      const vb = bright ? 2 : 0;
      for (let ci = 0; ci < 2; ci++) {
        const wc = ci === 0 ? 1 - m : m;
        if (wc < 0.015) continue;
        // Kern immer mit vollem a, Schein mit a*gw. Die Schein-Kachel enthaelt den
        // Kern nicht mehr, also waechst nur der Flor — das ist, was
        // shadowBlur = edge * 12 im Design tut.
        const ak = a * wc;
        if (ak >= 0.012) {
          if (ak !== ga) { ctx.globalAlpha = ak; ga = ak; }
          const i0 = (ci * 4 + vb) * NG + gi;
          ctx.drawImage(img, sxA[i0], syA[i0], cwA, chA, dx, dy, w, h);
        }
        const ah = ak * gw;
        if (ah >= 0.012) {
          if (ah !== ga) { ctx.globalAlpha = ah; ga = ah; }
          const i1 = (ci * 4 + vb + 1) * NG + gi;
          ctx.drawImage(img, sxA[i1], syA[i1], cwA, chA, dx, dy, w, h);
        }
      }
    };

    /* ---------------- Der Vorhang weicht aus ----------------
       Kein eigenes Gesichtsraster mehr: das Gesicht entsteht allein aus dem Regen.
       Die Zeichen werden entgegen dem Gradienten des Tiefenfelds geschoben, sacken
       zusaetzlich ab, und die Helligkeit kehrt sich um — Kopf-Glyphen werden ueber
       dem Gesicht dunkler, Schweif-Glyphen heller. Es liest als Relief im Strom. */
    const C = this._cols;
    const rowH = C.rowH;
    const rows = Math.ceil(H / rowH) + 1;
    const fsRain = 26 * k;
    for (let c = 0; c < C.n; c++) {
      const seed = C.seed[c];
      const len = C.len[c];
      const head = (this._rphase * C.sp0[c] + seed * rows) % (rows + len);
      const x0 = c * C.cw + C.cw / 2;
      const ucol = (x0 - fcx) / frx;
      for (let kk = 0; kk < len; kk++) {
        const r = head - kk;
        if (r < 0 || r > rows) continue;
        const y0 = r * rowH + 14 * k;
        const fade = 1 - kk / len;
        const lead = kk === 0;
        let x = x0, y = y0, d = 0, edge = 0;
        if (live) {
          const v0 = (y0 - fcy) / fry;
          d = this._gridAt(G, ucol, v0) * push;
          if (d > 0.008) {
            const e = 0.055;
            const gx = this._gridAt(G, ucol + e, v0) - this._gridAt(G, ucol - e, v0);
            const gy = this._gridAt(G, ucol, v0 + e) - this._gridAt(G, ucol, v0 - e);
            const hy = Math.sqrt(gx * gx + gy * gy); // hypot ist in manchen Engines langsam
            edge = Math.min(1, hy * 2.6) * push;
            const nl = hy || 1;
            x += (ucol * d * 26 - (gx / nl) * d * 20) * k;
            y += (v0 * d * 16 - (gy / nl) * d * 14 + d * d * 30) * k;
          }
        }
        const gi = ((Math.floor(c * 31 + r * 17 + t * (lead ? 8 : 1.1)) % NG) + NG) % NG;
        const a = (lead
          ? (0.30 + 0.28 * energy) * (1 - Math.min(0.45, d * 0.9)) + edge * 0.34
          : fade * fade * (0.085 + 0.11 * energy) * (1 + d * 1.5) + edge * 0.30) * g;
        const bright = lead || edge > 0.5;
        put(gi, bright, lead ? 1 : (edge > 1 ? 1 : edge),
            x, y, d > 0.04 ? fsRain * (1 + d * 0.34) : fsRain,
            Math.min(bright ? 0.9 : 0.85, a));
        // Verdichtung: Zwischenzeichen, wo der Strom gestaut wird
        if (d > 0.22 && kk > 0) {
          const gi2 = ((Math.floor(c * 17 + r * 41 + 7) % NG) + NG) % NG;
          put(gi2, false, 0, x + 2 * k, y - rowH * 0.5, fsRain, Math.min(0.5, d * 0.42 * g));
        }
      }
    }

    /* ---------------- Blick: nur auf dem Hoehepunkt einer Erscheinung ---------- */
    if (push > 0.55) {
      const hold = Math.min(1, (push - 0.55) / 0.35);
      const bph = (t * 0.09 + 0.13) % 1;
      const open = bph < 0.06 ? 0 : 1;
      const stare = hold * open * (0.35 + 0.3 * Math.sin(t * 1.7));
      if (stare > 0.02) {
        ctx.globalAlpha = 1;
        ga = -1;
        const ct2 = Math.cos(tilt), st2 = Math.sin(tilt);
        const cyw = Math.max(0.42, Math.cos(yaw));
        const syw = Math.sin(yaw);
        const eyes = [[0.27, -0.21], [-0.21, -0.23]];
        // zwei alpha-gewichtete Verlaeufe statt einer harten Farbumschaltung
        for (let ci = 0; ci < 2; ci++) {
          const w = ci === 0 ? 1 - m : m;
          if (w < 0.008) continue;
          const P2 = PAIR[ci];
          for (let i = 0; i < 2; i++) {
            const e = eyes[i];
            const ux = (e[0] * ct2 - e[1] * st2) * cyw + syw * 0.34;
            const vy = e[0] * st2 + e[1] * ct2;
            const ex = fcx + ux * frx, ey = fcy + vy * fry;
            const rr = (26 + stare * 20) * k;
            const eg = ctx.createRadialGradient(ex, ey, 0, ex, ey, rr);
            eg.addColorStop(0, "rgba(" + P2.bright + "," + (0.42 * stare * g * w).toFixed(3) + ")");
            eg.addColorStop(0.45, "rgba(" + P2.base + "," + (0.2 * stare * g * w).toFixed(3) + ")");
            eg.addColorStop(1, "rgba(" + P2.base + ",0)");
            ctx.beginPath();
            ctx.arc(ex, ey, rr, 0, 6.2832);
            ctx.fillStyle = eg;
            ctx.fill();
          }
        }
      }
    }

    if (live) {
      /* ---------------- Halo ---------------- */
      ctx.globalAlpha = 1;
      ga = -1;
      for (let ci = 0; ci < 2; ci++) {
        const w = ci === 0 ? 1 - m : m;
        if (w < 0.008) continue;
        const pre = PAIR[ci].base;
        const halo = ctx.createRadialGradient(fcx, fcy - 40 * k, frx * 0.2, fcx, fcy, frx * 1.8);
        halo.addColorStop(0, "rgba(" + pre + "," + ((0.07 + 0.08 * energy) * push * g * w).toFixed(3) + ")");
        halo.addColorStop(1, "rgba(" + pre + ",0)");
        ctx.beginPath();
        ctx.arc(fcx, fcy, frx * 1.8, 0, 6.2832);
        ctx.fillStyle = halo;
        ctx.fill();
      }

      /* ---------------- Bildriss ----------------
         Das Original blittet dafuer das ganze Bild in sich selbst zurueck. Hier
         wandert nur das ~24px-Band durch einen wiederverwendeten Zwischenpuffer. */
      const tear = hash(Math.floor(t * 2.2) * 91.7);
      if (tear > 0.9) {
        const band = Math.max(2, Math.round(24 * k));
        const ty = Math.round(fcy - fry + tear * fry * 1.6);
        if (ty > -band && ty < H) {
          if (!this._tear || this._tear.width !== W || this._tear.height !== band) {
            this._tear = document.createElement("canvas");
            this._tear.width = W;
            this._tear.height = band;
            this._tearCtx = this._tear.getContext("2d");
          }
          const tc = this._tearCtx;
          if (tc) {
            tc.clearRect(0, 0, W, band);
            tc.drawImage(this._el.canvas, 0, ty, W, band, 0, 0, W, band);
            const off = (tear - 0.9) * 240 * k * (tear > 0.95 ? -1 : 1);
            ctx.globalAlpha = 0.7;
            ga = -1;
            ctx.drawImage(this._tear, off, ty);
          }
        }
      }
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
}

customElements.define("voice-matrix-card", VoiceMatrixCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "voice-matrix-card",
  name: "Voice Matrix Card",
  description: "Assist-Satellit als Matrix-Codewand mit Gesicht (F) oder Techno-Sphere (B)",
  preview: false,
});

console.info(
  `%c VOICE-MATRIX-CARD %c ${VERSION} `,
  "color:#020604;background:#4ade8a;font-weight:700",
  "color:#4ade8a;background:#020604"
);
