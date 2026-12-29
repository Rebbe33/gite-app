// Logique pure de la gestion du linge (aucune dépendance → facile à tester)

// Les 5 étapes du cycle d'une pièce de linge
export const ETATS = [
  { id: 'place',  label: 'En place (sur les lits)', court: 'Lits',     icon: '🛏️' },
  { id: 'gite',   label: 'Réserve au gîte',         court: 'Gîte',     icon: '🏠' },
  { id: 'sale',   label: 'Sale (à laver)',          court: 'Sale',     icon: '🧺' },
  { id: 'lave',   label: 'Lavé (à sécher)',         court: 'Lavé',     icon: '🫧' },
  { id: 'propre', label: 'Propre chez moi',         court: 'Chez moi', icon: '✅' },
]

export const MODES = [
  { id: 'lit',      label: 'Par lit (selon les couchages)' },
  { id: 'personne', label: 'Par personne' },
  { id: 'resa',     label: 'Par réservation' },
  { id: 'aucun',    label: 'Manuel (alèses…)' },
]

export const ZERO = { place: 0, gite: 0, sale: 0, lave: 0, propre: 0 }

export const DEFAULT_TYPES = [
  { nom: 'Drap housse simple',       mode: 'lit',      qte: 1 },
  { nom: 'Drap housse double',       mode: 'lit',      qte: 1 },
  { nom: 'Housse de couette simple', mode: 'lit',      qte: 1 },
  { nom: 'Housse de couette double', mode: 'lit',      qte: 1 },
  { nom: "Taie d'oreiller",   mode: 'lit',      qte: 1 },
  { nom: 'Grande serviette',  mode: 'personne', qte: 1 },
  { nom: 'Petite serviette',  mode: 'personne', qte: 1 },
  { nom: 'Tapis de bain',     mode: 'resa',     qte: 1 },
  { nom: 'Torchon',           mode: 'resa',     qte: 2 },
  { nom: 'Alèse',             mode: 'aucun',    qte: 1 },
]

// Date du jour en heure locale, format 'YYYY-MM-DD'
export function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function totalEtats(s) {
  return ETATS.reduce((sum, e) => sum + ((s && s[e.id]) || 0), 0)
}

function cmp(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

// Choisit les couchages à utiliser pour N personnes :
// 1) le moins de places perdues, 2) le moins de lits, 3) l'ordre des couchages
export function repartirCouchages(nbPers, couchages) {
  const nb = Math.max(1, Number(nbPers) || 1)
  const used = {}
  couchages.forEach(c => { used[c.id] = 0 })
  const units = []
  couchages.forEach((c, ci) => {
    for (let i = 0; i < (Number(c.quantite) || 1); i++) units.push({ id: c.id, cap: Number(c.capacite) || 1, ci })
  })
  if (!units.length) return { used, personnesSansLit: nb }
  const totalCap = units.reduce((s, u) => s + u.cap, 0)
  if (nb >= totalCap) {
    units.forEach(u => { used[u.id]++ })
    return { used, personnesSansLit: nb - totalCap }
  }
  const n = Math.min(units.length, 16)
  let best = null
  for (let mask = 1; mask < (1 << n); mask++) {
    let cap = 0, count = 0, ord = 0
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) { cap += units[i].cap; count++; ord += units[i].ci }
    }
    if (cap < nb) continue
    const score = [cap - nb, count, ord]
    if (!best || cmp(score, best.score) < 0) best = { mask, score }
  }
  if (best) for (let i = 0; i < n; i++) if (best.mask & (1 << i)) used[units[i].id]++
  return { used, personnesSansLit: 0 }
}

// Besoin en linge d'une réservation : { besoin: {type_id: n}, used: {couchage_id: n}, personnesSansLit }
export function calculerBesoin(resa, types, couchages, override) {
  const nbPers = Math.max(1, Number(resa?.nb_personnes) || 1)
  const auto = repartirCouchages(nbPers, couchages)
  const used = { ...auto.used, ...(override?.couchages || {}) }
  const besoin = {}
  types.forEach(t => { besoin[t.id] = 0 })
  couchages.forEach(c => {
    const n = Number(used[c.id]) || 0
    Object.entries(c.kit || {}).forEach(([tid, q]) => {
      const t = types.find(x => x.id === tid)
      if (t && t.mode === 'lit') besoin[tid] += n * (Number(q) || 0)
    })
  })
  types.forEach(t => {
    if (t.mode === 'personne') besoin[t.id] += nbPers * (Number(t.qte) || 1)
    if (t.mode === 'resa')     besoin[t.id] += Number(t.qte) || 1
  })
  Object.entries(override?.extras || {}).forEach(([tid, q]) => {
    if (tid in besoin) besoin[tid] += Number(q) || 0
  })
  const ajusteAMain = Object.keys(override?.couchages || {}).length > 0
  return { besoin, used, personnesSansLit: ajusteAMain ? 0 : auto.personnesSansLit }
}

// Où trouver chaque pièce nécessaire : au gîte, à apporter, à sécher, à laver, ou manquante
// placePret = le linge "en place" a déjà été préparé pour CETTE réservation
export function planifier(besoin, stockMap, placePret) {
  const plan = {}
  Object.entries(besoin).forEach(([tid, need]) => {
    if (need <= 0) return
    const s = { ...ZERO, ...(stockMap[tid] || {}) }
    const surPlace = s.gite + (placePret ? s.place : 0)
    const aLaver = s.sale + (placePret ? 0 : s.place)
    let reste = Math.max(0, need - surPlace)
    const apporter = Math.min(s.propre, reste); reste -= apporter
    const secher = Math.min(s.lave, reste);     reste -= secher
    const laver = Math.min(aLaver, reste);      reste -= laver
    plan[tid] = { need, surPlace: Math.min(surPlace, need), apporter, secher, laver, manque: reste }
  })
  return plan
}

export function resumePlan(plan) {
  const r = { apporter: 0, secher: 0, laver: 0, manque: 0 }
  Object.values(plan).forEach(p => {
    r.apporter += p.apporter; r.secher += p.secher; r.laver += p.laver; r.manque += p.manque
  })
  r.niveau = r.manque > 0 ? 'manque' : (r.secher + r.laver > 0 ? 'preparer' : (r.apporter > 0 ? 'apporter' : 'ok'))
  return r
}

// Taille d'un type de linge d'après son nom : 'simple', 'double' ou null (convient à tous les lits)
export function tailleType(nom) {
  if (/simple|1 ?pers|90/i.test(nom)) return 'simple'
  if (/double|2 ?pers|140|160/i.test(nom)) return 'double'
  return null
}

// Kit proposé pour un nouveau couchage : 1 de chaque type "par lit" adapté à sa taille, et autant de taies que de personnes
export function defaultKit(types, capacite) {
  const kit = {}
  const taille = Number(capacite) >= 2 ? 'double' : 'simple'
  types.filter(t => t.mode === 'lit').forEach(t => {
    const tt = tailleType(t.nom)
    if (tt && tt !== taille) return
    kit[t.id] = /taie|oreiller/i.test(t.nom) ? (Number(capacite) || 1) : 1
  })
  return kit
}

// Un couchage sans aucun linge défini ne génère aucun besoin en draps
export function kitVide(couchage, types) {
  return !types.some(t => t.mode === 'lit' && Number(couchage.kit?.[t.id]) > 0)
}
