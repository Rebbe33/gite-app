import { useState } from 'react'
import { Plus, Pencil, Trash2, X, Check, ArrowUp, ArrowDown, AlertCircle, ChevronDown, ChevronUp } from 'lucide-react'
import { useLinge } from '../hooks/useLinge'
import { ETATS, MODES, ZERO, localToday, repartirCouchages, resumePlan, defaultKit, kitVide } from '../lib/linge'

const etatById = Object.fromEntries(ETATS.map(e => [e.id, e]))
const modeLabel = Object.fromEntries(MODES.map(m => [m.id, m.label]))

function fmtD(str) {
  if (!str) return '?'
  const [, m, d] = str.slice(0, 10).split('-')
  return `${d}/${m}`
}
function joursAvant(str) {
  return Math.round((new Date(str.slice(0, 10)) - new Date(localToday())) / 86400000)
}

// ── Petits composants ──────────────────────────────────────────
function Stepper({ value, onChange, min = 0, max = 999 }) {
  const clamp = n => Math.max(min, Math.min(max, Number.isFinite(n) ? n : min))
  return (
    <div className="linge-stepper">
      <button type="button" onClick={() => onChange(clamp(value - 1))} disabled={value <= min}>−</button>
      <input type="number" inputMode="numeric" min={min} max={max} value={value}
        onFocus={e => e.target.select()}
        onChange={e => onChange(clamp(parseInt(e.target.value, 10)))} />
      <button type="button" onClick={() => onChange(clamp(value + 1))} disabled={value >= max}>+</button>
    </div>
  )
}

function Modal({ titre, onClose, children, actions }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxHeight: '88dvh', overflowY: 'auto' }}>
        <div className="modal-header">
          <h2 className="modal-title">{titre}</h2>
          <button className="icon-btn" onClick={onClose}><X size={18} /></button>
        </div>
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  )
}

function Section({ titre, sous, children }) {
  return (
    <div className="linge-section">
      <div className="linge-section-title">{titre}</div>
      {sous && <div className="linge-section-sub">{sous}</div>}
      {children}
    </div>
  )
}

function Ligne({ nom, info, children }) {
  return (
    <div className="linge-line">
      <div className="linge-line-name">{nom}{info && <small>{info}</small>}</div>
      {children}
    </div>
  )
}

// ── Déplacer du linge d'une étape à l'autre ────────────────────
function MoveModal({ linge, initial, onClose }) {
  const { types, stockMap, applyMoves } = linge
  const [de, setDe] = useState(initial.de)
  const [vers, setVers] = useState(initial.vers)
  const [qtes, setQtes] = useState({})
  const [saving, setSaving] = useState(false)

  const dispo = t => (stockMap[t.id] || ZERO)[de] || 0
  const lignes = types.filter(t => dispo(t) > 0)
  const q = t => Math.min(qtes[t.id] || 0, dispo(t))
  const total = lignes.reduce((s, t) => s + q(t), 0)

  const valider = async () => {
    setSaving(true)
    await applyMoves(lignes.map(t => ({ type_id: t.id, de, vers, quantite: q(t) })), 'Déplacement')
    onClose()
  }

  return (
    <Modal titre="Déplacer du linge" onClose={onClose}
      actions={<>
        <button className="btn-gray" onClick={onClose}>Annuler</button>
        <button className="btn-primary" onClick={valider} disabled={saving || total === 0 || de === vers}>
          <Check size={14} /> Déplacer {total > 0 ? `(${total})` : ''}
        </button>
      </>}>
      <div className="linge-move-selects">
        <select value={de} onChange={e => { setDe(e.target.value); setQtes({}) }}>
          {ETATS.map(e => <option key={e.id} value={e.id}>{e.icon} {e.label}</option>)}
        </select>
        <span>→</span>
        <select value={vers} onChange={e => setVers(e.target.value)}>
          {ETATS.map(e => <option key={e.id} value={e.id}>{e.icon} {e.label}</option>)}
        </select>
      </div>
      {lignes.length === 0 ? (
        <p className="empty-text">Rien dans « {etatById[de].label} » pour le moment.</p>
      ) : (
        <>
          <button className="linge-link" onClick={() => setQtes(Object.fromEntries(lignes.map(t => [t.id, dispo(t)])))}>
            Tout sélectionner
          </button>
          {lignes.map(t => (
            <Ligne key={t.id} nom={t.nom} info={`${dispo(t)} dispo`}>
              <Stepper value={q(t)} max={dispo(t)} onChange={v => setQtes(s => ({ ...s, [t.id]: v }))} />
            </Ligne>
          ))}
        </>
      )}
    </Modal>
  )
}

// ── Ordre du « parcours » du linge, et action suggérée à chaque étape ──
const FLUX = [
  { id: 'sale',   titre: 'Linge sale',          sous: 'à laver',            vers: 'lave',   action: '🫧 Lancer le lavage' },
  { id: 'lave',   titre: 'Lavé',                sous: 'à sécher',           vers: 'propre', action: '✅ Séchage terminé' },
  { id: 'propre', titre: 'Propre chez moi',     sous: 'plié et rangé',      vers: 'gite',   action: '🏠 Apporter au gîte' },
  { id: 'gite',   titre: 'Réserve au gîte',     sous: 'en attente',         vers: 'place',  action: '🛏️ Mettre sur les lits' },
  { id: 'place',  titre: 'Sur les lits',        sous: 'en place au gîte',   vers: 'sale',   action: '🧺 Récupéré sale' },
]
const fluxById = Object.fromEntries(FLUX.map(f => [f.id, f]))

// ── Une étape : voir le détail des pièces et les faire avancer en 1 geste ──
function EtatModal({ linge, etat, onClose }) {
  const { types, stockMap, applyMoves } = linge
  const f = fluxById[etat]
  const dispo = t => (stockMap[t.id] || ZERO)[etat] || 0
  const lignes = types.filter(t => dispo(t) > 0)
  const [vers, setVers] = useState(f.vers)
  const [qtes, setQtes] = useState(() => Object.fromEntries(lignes.map(t => [t.id, dispo(t)])))
  const [saving, setSaving] = useState(false)
  const q = t => Math.min(qtes[t.id] ?? 0, dispo(t))
  const total = lignes.reduce((s, t) => s + q(t), 0)
  const label = vers === f.vers ? f.action : `Déplacer vers « ${fluxById[vers].titre} »`

  const valider = async () => {
    setSaving(true)
    await applyMoves(lignes.map(t => ({ type_id: t.id, de: etat, vers, quantite: q(t) })), 'Déplacement')
    onClose()
  }

  return (
    <Modal titre={`${etatById[etat].icon} ${f.titre}`} onClose={onClose}
      actions={<>
        <button className="btn-gray" onClick={onClose}>Annuler</button>
        <button className="btn-primary linge-big-btn" onClick={valider} disabled={saving || total === 0}>
          {label}{total > 0 ? ` · ${total}` : ''}
        </button>
      </>}>
      <div className="linge-big">
        <p className="linge-hint" style={{ marginTop: 0 }}>
          {total} pièce{total > 1 ? 's' : ''} sélectionnée{total > 1 ? 's' : ''}. Baisse les quantités si tu ne déplaces qu'une partie.
        </p>
        {lignes.map(t => (
          <Ligne key={t.id} nom={t.nom} info={`${dispo(t)} ici`}>
            <Stepper value={q(t)} max={dispo(t)} onChange={v => setQtes(s => ({ ...s, [t.id]: v }))} />
          </Ligne>
        ))}
        <div className="linge-dest">
          <span>Autre destination :</span>
          <div className="linge-dest-chips">
            {FLUX.filter(x => x.id !== etat && x.id !== f.vers).map(x => (
              <button key={x.id} type="button" className={`linge-dest-chip ${vers === x.id ? 'on' : ''}`}
                onClick={() => setVers(vers === x.id ? f.vers : x.id)}>
                {etatById[x.id].icon} {x.titre}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ── Inventaire rapide : saisir le stock de tous les types d'un coup ──
function InventaireModal({ linge, onClose }) {
  const { types, stockMap, setTypeCounts } = linge
  const lire = (e) => Object.fromEntries(types.map(t => [t.id, (stockMap[t.id] || ZERO)[e] || 0]))
  const [etat, setEtat] = useState('propre')
  const [qtes, setQtes] = useState(() => lire('propre'))
  const [saving, setSaving] = useState(false)
  const changer = (e) => { setEtat(e); setQtes(lire(e)) }
  const valider = async () => {
    setSaving(true)
    for (const t of types) {
      const cur = { ...ZERO, ...(stockMap[t.id] || {}) }
      if (cur[etat] !== (qtes[t.id] || 0)) await setTypeCounts(t.id, { ...cur, [etat]: qtes[t.id] || 0 })
    }
    onClose()
  }
  return (
    <Modal titre="Inventaire rapide" onClose={onClose}
      actions={<>
        <button className="btn-gray" onClick={onClose}>Annuler</button>
        <button className="btn-primary" onClick={valider} disabled={saving}><Check size={14} /> Enregistrer</button>
      </>}>
      <p className="linge-hint">Choisis où se trouve le linge, puis indique combien de pièces de chaque type. Tu peux recommencer pour une autre étape.</p>
      <select value={etat} onChange={e => changer(e.target.value)} style={{ width: '100%', marginBottom: 6 }}>
        {ETATS.map(e => <option key={e.id} value={e.id}>{e.icon} {e.label}</option>)}
      </select>
      {types.map(t => (
        <Ligne key={t.id} nom={t.nom}>
          <Stepper value={qtes[t.id] || 0} onChange={v => setQtes(q => ({ ...q, [t.id]: v }))} />
        </Ligne>
      ))}
    </Modal>
  )
}

// ── Corriger / ajouter du stock pour un type ───────────────────
function StockEditModal({ linge, type, onClose }) {
  const { stockMap, setTypeCounts } = linge
  const [counts, setCounts] = useState({ ...ZERO, ...(stockMap[type.id] || {}) })
  const [saving, setSaving] = useState(false)
  const total = ETATS.reduce((s, e) => s + counts[e.id], 0)
  const valider = async () => { setSaving(true); await setTypeCounts(type.id, counts); onClose() }
  return (
    <Modal titre={type.nom} onClose={onClose}
      actions={<>
        <button className="btn-gray" onClick={onClose}>Annuler</button>
        <button className="btn-primary" onClick={valider} disabled={saving}><Check size={14} /> Enregistrer</button>
      </>}>
      <p className="linge-hint">
        Modifie le nombre de pièces à chaque étape : monte le chiffre pour ajouter du linge neuf, baisse-le pour en retirer.
      </p>
      {ETATS.map(e => (
        <Ligne key={e.id} nom={`${e.icon} ${e.label}`}>
          <Stepper value={counts[e.id]} onChange={v => setCounts(c => ({ ...c, [e.id]: v }))} />
        </Ligne>
      ))}
      <div className="linge-total">Total : {total}</div>
    </Modal>
  )
}

// ── Passage au gîte (récupérer le sale, mettre en place, apporter) ──
// Attend que les données soient chargées pour initialiser correctement les quantités
export function PassageLingeModal(props) {
  if (props.linge.loading) return null
  return <PassageLingeInner {...props} />
}

function PassageLingeInner({ linge, onClose, skipLabel = 'Annuler' }) {
  const { types, stockMap, prochaine, besoinProchaine, prep, applyPassage } = linge
  const s = t => ({ ...ZERO, ...(stockMap[t.id] || {}) })
  const garderPlace = !!(prep && prochaine && prep.reservation_id === prochaine.id)

  const [recup, setRecup] = useState(() =>
    Object.fromEntries(types.map(t => [t.id, garderPlace ? 0 : s(t).place])))
  const [mettre, setMettre] = useState(() =>
    Object.fromEntries(types.map(t => {
      const need = besoinProchaine?.besoin[t.id] || 0
      const deja = garderPlace ? s(t).place : 0
      return [t.id, Math.min(Math.max(0, need - deja), s(t).gite + s(t).propre)]
    })))
  const [reserve, setReserve] = useState({})
  const [saving, setSaving] = useState(false)

  const apport = t => Math.max(0, (mettre[t.id] || 0) - s(t).gite)
  const reserveMax = t => Math.max(0, s(t).propre - apport(t))
  const reserveEff = t => Math.min(reserve[t.id] || 0, reserveMax(t))

  const typesPlace = types.filter(t => s(t).place > 0)
  const typesMettre = types.filter(t => (besoinProchaine?.besoin[t.id] || 0) > 0)
  const typesReserve = types.filter(t => s(t).propre > 0)

  const valider = async () => {
    setSaving(true)
    const moves = []
    types.forEach(t => moves.push({ type_id: t.id, de: 'place', vers: 'sale', quantite: Math.min(recup[t.id] || 0, s(t).place) }))
    types.forEach(t => {
      moves.push({ type_id: t.id, de: 'propre', vers: 'gite', quantite: apport(t) + reserveEff(t) })
      moves.push({ type_id: t.id, de: 'gite', vers: 'place', quantite: mettre[t.id] || 0 })
    })
    await applyPassage(moves, prochaine?.id || null)
    onClose()
  }

  return (
    <Modal titre="Passage au gîte — linge" onClose={onClose}
      actions={<>
        <button className="btn-gray" onClick={onClose}>{skipLabel}</button>
        <button className="btn-primary" onClick={valider} disabled={saving}><Check size={14} /> Valider</button>
      </>}>
      {types.length === 0 && <p className="empty-text">Configure d'abord les types de linge.</p>}

      {typesPlace.length > 0 && (
        <Section titre="🧺 Linge sale récupéré" sous="Ce qui était sur les lits et que tu ramènes à laver">
          {typesPlace.map(t => (
            <Ligne key={t.id} nom={t.nom} info={`${s(t).place} sur les lits`}>
              <Stepper value={Math.min(recup[t.id] || 0, s(t).place)} max={s(t).place}
                onChange={v => setRecup(r => ({ ...r, [t.id]: v }))} />
            </Ligne>
          ))}
        </Section>
      )}

      {prochaine ? (
        <Section titre={`🛏️ À mettre en place pour le ${fmtD(prochaine.date_arrivee)}`}
          sous={`${prochaine.nb_personnes || '?'} pers.${garderPlace ? ' · une partie est déjà en place' : ''}`}>
          {typesMettre.map(t => (
            <Ligne key={t.id} nom={t.nom}
              info={`il faut ${besoinProchaine.besoin[t.id]}${apport(t) > 0 ? ` · dont ${apport(t)} de chez toi` : ''}`}>
              <Stepper value={mettre[t.id] || 0} max={s(t).gite + s(t).propre}
                onChange={v => setMettre(m => ({ ...m, [t.id]: v }))} />
            </Ligne>
          ))}
        </Section>
      ) : (
        <p className="linge-hint">Aucune réservation à venir : rien à mettre en place.</p>
      )}

      {typesReserve.length > 0 && (
        <Section titre="🏠 Apporté en réserve" sous="Linge propre que tu laisses au gîte pour plus tard">
          {typesReserve.map(t => (
            <Ligne key={t.id} nom={t.nom} info={`${reserveMax(t)} dispo chez toi`}>
              <Stepper value={reserveEff(t)} max={reserveMax(t)}
                onChange={v => setReserve(r => ({ ...r, [t.id]: v }))} />
            </Ligne>
          ))}
        </Section>
      )}
    </Modal>
  )
}

// ── Ajuster le linge d'une réservation ─────────────────────────
function ResaModal({ linge, resa, onClose }) {
  const { couchages, types, overridesMap, saveOverride, deleteOverride } = linge
  const auto = repartirCouchages(resa.nb_personnes, couchages)
  const ov = overridesMap[resa.id]
  const [used, setUsed] = useState({ ...auto.used, ...(ov?.couchages || {}) })
  const [extras, setExtras] = useState(ov?.extras || {})
  const manuels = types.filter(t => t.mode === 'aucun')
  const enregistrer = async () => {
    const diff = {}
    couchages.forEach(c => { if ((used[c.id] || 0) !== (auto.used[c.id] || 0)) diff[c.id] = used[c.id] || 0 })
    const extrasUtiles = Object.fromEntries(Object.entries(extras).filter(([, q]) => q > 0))
    if (!Object.keys(diff).length && !Object.keys(extrasUtiles).length) await deleteOverride(resa.id)
    else await saveOverride(resa.id, { couchages: diff, extras: extrasUtiles })
    onClose()
  }
  const reinit = async () => { await deleteOverride(resa.id); onClose() }
  return (
    <Modal titre={`Linge du ${fmtD(resa.date_arrivee)} au ${fmtD(resa.date_depart)}`} onClose={onClose}
      actions={<>
        {ov && <button className="btn-gray" onClick={reinit}>Remettre en auto</button>}
        <button className="btn-primary" onClick={enregistrer}><Check size={14} /> Enregistrer</button>
      </>}>
      <p className="linge-hint">
        {resa.nb_personnes || '?'} personne(s) — choisis les lits réellement utilisés.
      </p>
      {couchages.map(c => (
        <Ligne key={c.id} nom={c.nom} info={`${c.capacite} pers. · ${c.quantite} dispo`}>
          <Stepper value={used[c.id] || 0} max={c.quantite} onChange={v => setUsed(u => ({ ...u, [c.id]: v }))} />
        </Ligne>
      ))}
      {manuels.length > 0 && (
        <Section titre="En plus pour cette résa">
          {manuels.map(t => (
            <Ligne key={t.id} nom={t.nom}>
              <Stepper value={extras[t.id] || 0} onChange={v => setExtras(x => ({ ...x, [t.id]: v }))} />
            </Ligne>
          ))}
        </Section>
      )}
    </Modal>
  )
}

// ── Réglages : types et couchages ──────────────────────────────
function TypeModal({ linge, type, onClose }) {
  const [nom, setNom] = useState(type?.nom || '')
  const [mode, setMode] = useState(type?.mode || 'lit')
  const [qte, setQte] = useState(type?.qte || 1)
  const enregistrer = async () => {
    if (!nom.trim()) return
    const data = { nom: nom.trim(), mode, qte }
    if (type) await linge.updateType(type.id, data); else await linge.addType(data)
    onClose()
  }
  return (
    <Modal titre={type ? 'Modifier le type' : 'Nouveau type de linge'} onClose={onClose}
      actions={<>
        <button className="btn-gray" onClick={onClose}>Annuler</button>
        <button className="btn-primary" onClick={enregistrer} disabled={!nom.trim()}><Check size={14} /> Enregistrer</button>
      </>}>
      <div className="form-grid">
        <div className="form-field full">
          <label>Nom</label>
          <input value={nom} onChange={e => setNom(e.target.value)} placeholder="Drap housse" autoFocus />
        </div>
        <div className="form-field full">
          <label>Comment est-il compté ?</label>
          <select value={mode} onChange={e => setMode(e.target.value)}>
            {MODES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </div>
        {(mode === 'personne' || mode === 'resa') && (
          <div className="form-field full">
            <label>{mode === 'personne' ? 'Quantité par personne' : 'Quantité par réservation'}</label>
            <Stepper value={qte} min={1} max={20} onChange={setQte} />
          </div>
        )}
      </div>
    </Modal>
  )
}

function CouchageModal({ linge, couchage, onClose }) {
  const litTypes = linge.types.filter(t => t.mode === 'lit')
  const [nom, setNom] = useState(couchage?.nom || '')
  const [capacite, setCapacite] = useState(couchage?.capacite || 2)
  const [quantite, setQuantite] = useState(couchage?.quantite || 1)
  const [kit, setKit] = useState(() =>
    couchage && !kitVide(couchage, linge.types) ? couchage.kit : defaultKit(linge.types, couchage?.capacite || 2))
  const enregistrer = async () => {
    if (!nom.trim()) return
    const data = { nom: nom.trim(), capacite, quantite, kit }
    if (couchage) await linge.updateCouchage(couchage.id, data); else await linge.addCouchage(data)
    onClose()
  }
  return (
    <Modal titre={couchage ? 'Modifier le couchage' : 'Nouveau couchage'} onClose={onClose}
      actions={<>
        <button className="btn-gray" onClick={onClose}>Annuler</button>
        <button className="btn-primary" onClick={enregistrer} disabled={!nom.trim()}><Check size={14} /> Enregistrer</button>
      </>}>
      <div className="form-grid">
        <div className="form-field full">
          <label>Nom</label>
          <input value={nom} onChange={e => setNom(e.target.value)} placeholder="Lit double, canapé-lit..." autoFocus />
        </div>
      </div>
      <Ligne nom="Personnes par lit"><Stepper value={capacite} min={1} max={6} onChange={setCapacite} /></Ligne>
      <Ligne nom="Nombre de lits de ce type"><Stepper value={quantite} min={1} max={10} onChange={setQuantite} /></Ligne>
      <Section titre="Linge pour un lit" sous="Ce qu'il faut pour faire UN de ces lits (sans ça, les draps ne sont pas comptés)">
        {litTypes.length === 0 && <p className="linge-hint">Aucun type compté « par lit » pour l'instant.</p>}
        {litTypes.map(t => (
          <Ligne key={t.id} nom={t.nom}>
            <Stepper value={Number(kit[t.id]) || 0} max={10} onChange={v => setKit(k => ({ ...k, [t.id]: v }))} />
          </Ligne>
        ))}
      </Section>
    </Modal>
  )
}

// ── Onglet Aperçu ──────────────────────────────────────────────
function PlanRows({ linge, plan, neutre }) {
  const { types } = linge
  return types.filter(t => plan[t.id]).map(t => {
    const p = plan[t.id]
    const ok = p.apporter + p.secher + p.laver + p.manque === 0
    return (
      <div key={t.id} className="linge-plan-row">
        <div className="linge-plan-name"><b>{p.need}×</b> {t.nom}</div>
        <div className="linge-chips">
          {ok && <span className="linge-chip ok">✅ prêt</span>}
          {!ok && p.surPlace > 0 && <span className="linge-chip muted">🏠 {p.surPlace} sur place</span>}
          {p.apporter > 0 && <span className="linge-chip amber">🚗 apporter {p.apporter}</span>}
          {p.secher > 0 && <span className="linge-chip amber">🫧 sécher {p.secher}</span>}
          {p.laver > 0 && <span className="linge-chip amber">🧺 laver {p.laver}</span>}
          {p.manque > 0 && <span className={`linge-chip ${neutre ? 'muted' : 'red'}`}>{neutre ? `à prévoir : ${p.manque}` : `⚠️ manque ${p.manque}`}</span>}
        </div>
      </div>
    )
  })
}

function litsLabel(linge, used) {
  const l = linge.couchages.filter(c => (used[c.id] || 0) > 0).map(c => `${used[c.id]} × ${c.nom}`)
  return l.length ? l.join(' · ') : 'aucun couchage défini'
}

const STATUT_TXT = {
  ok:       n => '✅ Tout est prêt pour cette réservation',
  apporter: n => `🚗 ${n.apporter} pièce(s) à ramener au gîte`,
  preparer: n => `🫧 ${n.secher + n.laver} pièce(s) à laver ou sécher avant`,
  manque:   n => `⚠️ Il manque ${n.manque} pièce(s) : pas assez de linge au total`,
}

function Apercu({ linge, setModal, setTab }) {
  const { types, couchages, overridesMap, stockMap, prochaine, prochaines, besoinProchaine, planProchaine, besoinPour, totalType } = linge

  const parEtat = Object.fromEntries(ETATS.map(e => [e.id, types.reduce((s, t) => s + ((stockMap[t.id] || ZERO)[e.id] || 0), 0)]))
  const resume = planProchaine ? resumePlan(planProchaine) : null
  const stockVide = types.every(t => totalType(t.id) === 0)
  const sansKit = couchages.filter(c => kitVide(c, types))
  const ov = prochaine ? overridesMap[prochaine.id] : null
  const ajuste = !!ov && (Object.keys(ov.couchages || {}).length > 0 || Object.keys(ov.extras || {}).length > 0)
  const suivantes = prochaines.slice(1, 4)

  return (
    <>
      {sansKit.length > 0 && (
        <div className="card">
          <div className="linge-warn" style={{ fontSize: 13, fontWeight: 600 }}>
            <AlertCircle size={14} /> Pas de linge défini pour : {sansKit.map(c => c.nom).join(', ')}
          </div>
          <p className="linge-hint">
            Tant que ce n'est pas fait, les draps housses, housses de couette et taies ne sont pas comptés dans le besoin.
            Dans « Réglages », touche le crayon du couchage et indique le linge pour un lit.
          </p>
          <button className="btn-outline-sm" onClick={() => setTab('reglages')}>Ouvrir les réglages</button>
        </div>
      )}

      {stockVide && (
        <div className="card">
          <div className="card-title" style={{ marginBottom: 4 }}>Ton stock est vide</div>
          <p className="linge-hint">Renseigne le linge que tu as pour que l'appli puisse dire ce qui manque.</p>
          <button className="btn-primary-sm" onClick={() => setModal({ kind: 'inventaire' })}>Saisir mon stock</button>
        </div>
      )}

      <div className="card">
        <div className="card-header"><span className="card-title">Où est mon linge ?</span></div>
        <p className="linge-hint" style={{ marginTop: 0 }}>Touche une étape pour voir les pièces et les faire avancer.</p>
        <div className="linge-etats">
          {FLUX.map(f => {
            const detail = types
              .map(t => ({ t, n: (stockMap[t.id] || ZERO)[f.id] || 0 }))
              .filter(x => x.n > 0)
            const n = parEtat[f.id]
            return (
              <button key={f.id} type="button" className={`linge-etat ${n === 0 ? 'vide' : ''} ${f.id}`}
                onClick={() => n > 0 && setModal({ kind: 'etat', etat: f.id })} disabled={n === 0}>
                <div className="linge-etat-top">
                  <span className="linge-etat-icon">{etatById[f.id].icon}</span>
                  <span className="linge-etat-titre">{f.titre} <small>{f.sous}</small></span>
                  <span className="linge-etat-n">{n}</span>
                </div>
                {detail.length > 0 && (
                  <div className="linge-etat-detail">
                    {detail.map(x => `${x.n} ${x.t.nom.toLowerCase()}`).join(' · ')}
                  </div>
                )}
                {n > 0 && f.id !== 'place' && <div className="linge-etat-cta">{f.action} ›</div>}
              </button>
            )
          })}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Prochaine réservation</span>
          {prochaine && (
            <button className="btn-primary-sm" onClick={() => setModal({ kind: 'passage' })}>Passage au gîte</button>
          )}
        </div>
        {!prochaine && <p className="empty-text">Aucune réservation à venir dans le planning.</p>}
        {prochaine && besoinProchaine && (
          <>
            <div className="linge-resa-head">
              <div>
                <b>Du {fmtD(prochaine.date_arrivee)} au {fmtD(prochaine.date_depart)}</b>
                {' · '}{prochaine.nb_personnes || '?'} pers.
                {prochaine.nom_locataire ? ` · ${prochaine.nom_locataire}` : ''}
              </div>
              <div className="linge-resa-sub">
                {(() => { const j = joursAvant(prochaine.date_arrivee); return j <= 0 ? "Arrivée aujourd'hui" : j === 1 ? 'Arrivée demain' : `Arrivée dans ${j} jours` })()}
                {' · '}{litsLabel(linge, besoinProchaine.used)}
                {ajuste && <span className="linge-chip muted">ajusté à la main</span>}
                <button className="icon-btn-xs" onClick={() => setModal({ kind: 'resa', resa: prochaine })} title="Ajuster les lits"><Pencil size={12} /></button>
              </div>
              {besoinProchaine.personnesSansLit > 0 && (
                <div className="linge-warn"><AlertCircle size={12} /> {besoinProchaine.personnesSansLit} personne(s) sans couchage défini</div>
              )}
            </div>
            {stockVide
              ? <div className="linge-statut preparer">ℹ️ Voilà ce qu'il faudra. Saisis ton stock pour voir ce qu'il manque.</div>
              : <div className={`linge-statut ${resume.niveau}`}>{STATUT_TXT[resume.niveau](resume)}</div>}
            <PlanRows linge={linge} plan={planProchaine} neutre={stockVide} />
          </>
        )}
      </div>

      {suivantes.length > 0 && (
        <div className="card">
          <div className="card-header"><span className="card-title">Ensuite</span></div>
          {suivantes.map(r => {
            const b = besoinPour(r)
            const manques = types
              .filter(t => b.besoin[t.id] > totalType(t.id))
              .map(t => `${b.besoin[t.id] - totalType(t.id)} ${t.nom.toLowerCase()}`)
            return (
              <div key={r.id} className="linge-next">
                <div>
                  <b>{fmtD(r.date_arrivee)} → {fmtD(r.date_depart)}</b> · {r.nb_personnes || '?'} pers.
                  <div className="linge-resa-sub">{litsLabel(linge, b.used)}</div>
                  {stockVide ? null : manques.length > 0
                    ? <div className="linge-warn"><AlertCircle size={12} /> Pas assez de linge au total : {manques.join(', ')}</div>
                    : <div className="linge-ok-txt">✅ Stock total suffisant</div>}
                </div>
                <button className="icon-btn-xs" onClick={() => setModal({ kind: 'resa', resa: r })}><Pencil size={12} /></button>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}

// ── Onglet Stock ───────────────────────────────────────────────
function Stock({ linge, setModal }) {
  const { types, stockMap, mouvements, totalType } = linge
  const [histo, setHisto] = useState(false)
  const colTotal = e => types.reduce((s, t) => s + ((stockMap[t.id] || ZERO)[e] || 0), 0)

  const libelle = m => {
    if (!m.de && m.vers) return `ajout → ${etatById[m.vers]?.icon || ''} ${etatById[m.vers]?.court || m.vers}`
    if (m.de && !m.vers) return `retrait ← ${etatById[m.de]?.icon || ''} ${etatById[m.de]?.court || m.de}`
    return `${etatById[m.de]?.icon || ''} ${etatById[m.de]?.court || m.de} → ${etatById[m.vers]?.icon || ''} ${etatById[m.vers]?.court || m.vers}`
  }

  return (
    <>
      <div className="card">
        <div className="card-header">
          <span className="card-title">Stock</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn-outline-sm" onClick={() => setModal({ kind: 'inventaire' })}>Inventaire</button>
            <button className="btn-outline-sm" onClick={() => setModal({ kind: 'move', de: 'sale', vers: 'lave' })}>Déplacer</button>
          </div>
        </div>
        {types.length === 0 && <p className="empty-text">Aucun type de linge. Va dans « Réglages ».</p>}
        {types.length > 0 && (
          <div className="linge-table">
            <div className="linge-row linge-head">
              <div className="linge-name" />
              {ETATS.map(e => <div key={e.id} className="linge-cell" title={e.label}>{e.icon}</div>)}
            </div>
            {types.map(t => (
              <button key={t.id} className="linge-row" onClick={() => setModal({ kind: 'stock', type: t })}>
                <div className="linge-name">{t.nom}<small>total {totalType(t.id)}</small></div>
                {ETATS.map(e => {
                  const v = (stockMap[t.id] || ZERO)[e.id] || 0
                  return <div key={e.id} className={`linge-cell ${v === 0 ? 'zero' : ''}`}>{v}</div>
                })}
              </button>
            ))}
            <div className="linge-row linge-foot">
              <div className="linge-name">Total</div>
              {ETATS.map(e => <div key={e.id} className="linge-cell">{colTotal(e.id)}</div>)}
            </div>
          </div>
        )}
        <div className="linge-legend">
          {ETATS.map(e => <span key={e.id}>{e.icon} {e.label}</span>)}
        </div>
        <p className="linge-hint" style={{ marginTop: 8 }}>Touche une ligne pour ajouter ou retirer des pièces.</p>
      </div>

      <div className="card">
        <div className="card-header" style={{ cursor: 'pointer' }} onClick={() => setHisto(h => !h)}>
          <span className="card-title">Historique ({mouvements.length})</span>
          {histo ? <ChevronUp size={15} color="#9c9890" /> : <ChevronDown size={15} color="#9c9890" />}
        </div>
        {histo && (mouvements.length === 0
          ? <p className="empty-text">Rien pour l'instant.</p>
          : mouvements.map(m => (
            <div key={m.id} className="linge-histo">
              <div><b>{m.quantite}×</b> {m.type_nom || '?'} <span className="linge-histo-de">{libelle(m)}</span></div>
              <div className="linge-histo-date">
                {new Date(m.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
                {m.note ? ` · ${m.note}` : ''}
              </div>
            </div>
          )))}
      </div>
    </>
  )
}

// ── Onglet Réglages ────────────────────────────────────────────
function Reglages({ linge, setModal }) {
  const { types, couchages, deleteType, deleteCouchage, moveCouchage, splitSimpleDouble } = linge
  const aScinder = types.some(t => t.mode === 'lit' && /^(drap housse|housse de couette)$/i.test(t.nom.trim()))
  return (
    <>
      {aScinder && (
        <div className="card">
          <div className="card-title" style={{ marginBottom: 4 }}>Draps simples et doubles</div>
          <p className="linge-hint">
            Sépare « Drap housse » et « Housse de couette » en version simple et double. Les lits d'une personne
            passent en « simple », les autres restent en « double ». Si tu as déjà saisi du stock, il reste sur « double » : corrige-le ensuite dans l'onglet Stock.
          </p>
          <button className="btn-primary-sm" onClick={() => window.confirm('Séparer les draps simples et doubles ?') && splitSimpleDouble()}>
            Distinguer simple / double
          </button>
        </div>
      )}
      <div className="card">
        <div className="card-header">
          <span className="card-title">Types de linge</span>
          <button className="btn-primary-sm" onClick={() => setModal({ kind: 'type', type: null })}><Plus size={13} /> Ajouter</button>
        </div>
        {types.map(t => (
          <div key={t.id} className="session-item">
            <div className="session-left">
              <div className="session-meta" style={{ fontWeight: 500 }}>{t.nom}</div>
              <div className="linge-resa-sub">
                {modeLabel[t.mode]}{(t.mode === 'personne' || t.mode === 'resa') ? ` · ×${t.qte}` : ''}
              </div>
            </div>
            <button className="icon-btn-xs" onClick={() => setModal({ kind: 'type', type: t })}><Pencil size={12} /></button>
            <button className="icon-btn-xs danger"
              onClick={() => window.confirm(`Supprimer « ${t.nom} » et son stock ?`) && deleteType(t.id)}><Trash2 size={12} /></button>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Couchages</span>
          <button className="btn-primary-sm" onClick={() => setModal({ kind: 'couchage', couchage: null })}><Plus size={13} /> Ajouter</button>
        </div>
        <p className="linge-hint">
          Pour chaque réservation, l'appli choisit les lits en limitant les places perdues
          (1 personne → lit simple, 2 → lit double…). Tu peux corriger résa par résa.
        </p>
        {couchages.length === 0 && <p className="empty-text">Aucun couchage défini.</p>}
        {couchages.map((c, i) => {
          const resume = types.filter(t => Number(c.kit?.[t.id]) > 0).map(t => `${c.kit[t.id]} ${t.nom.toLowerCase()}`).join(', ')
          return (
            <div key={c.id} className="session-item">
              <div className="session-left">
                <div className="session-meta" style={{ fontWeight: 500 }}>
                  {c.quantite > 1 ? `${c.quantite} × ` : ''}{c.nom} <span className="linge-resa-sub">({c.capacite} pers.)</span>
                </div>
                {resume
                  ? <div className="linge-resa-sub">{resume}</div>
                  : <div className="linge-warn">⚠️ Aucun linge défini : touche le crayon</div>}
              </div>
              <button className="icon-btn-xs" onClick={() => moveCouchage(c.id, -1)} disabled={i === 0}><ArrowUp size={12} /></button>
              <button className="icon-btn-xs" onClick={() => moveCouchage(c.id, 1)} disabled={i === couchages.length - 1}><ArrowDown size={12} /></button>
              <button className="icon-btn-xs" onClick={() => setModal({ kind: 'couchage', couchage: c })}><Pencil size={12} /></button>
              <button className="icon-btn-xs danger"
                onClick={() => window.confirm(`Supprimer « ${c.nom} » ?`) && deleteCouchage(c.id)}><Trash2 size={12} /></button>
            </div>
          )
        })}
      </div>
    </>
  )
}

// ── Page ───────────────────────────────────────────────────────
export default function Linge({ giteId, giteName }) {
  const linge = useLinge(giteId)
  const { loading, error, types, seedDefaults } = linge
  const [tab, setTab] = useState('apercu')
  const [modal, setModal] = useState(null)
  const close = () => setModal(null)

  if (loading) return <div className="loading">Chargement...</div>

  if (error) return (
    <div className="card">
      <div className="linge-warn" style={{ fontSize: 13 }}><AlertCircle size={14} /> Impossible de charger le linge</div>
      <p className="linge-hint">{error}</p>
      <p className="linge-hint">As-tu bien exécuté <b>migration_linge.sql</b> dans Supabase (SQL Editor) ?</p>
    </div>
  )

  return (
    <div>
      <div className="view-toggle" style={{ marginBottom: '0.85rem', width: 'fit-content' }}>
        <button className={`toggle-btn ${tab === 'apercu' ? 'active' : ''}`} onClick={() => setTab('apercu')}>Aperçu</button>
        <button className={`toggle-btn ${tab === 'stock' ? 'active' : ''}`} onClick={() => setTab('stock')}>Stock</button>
        <button className={`toggle-btn ${tab === 'reglages' ? 'active' : ''}`} onClick={() => setTab('reglages')}>Réglages</button>
      </div>

      {types.length === 0 && tab !== 'reglages' ? (
        <div className="card">
          <div className="card-title" style={{ marginBottom: 6 }}>Linge de {giteName || 'ce gîte'}</div>
          <p className="linge-hint">
            Pour démarrer, je peux créer la configuration de départ : draps housses, housses de couette, taies,
            grandes et petites serviettes, tapis de bain, torchons, alèses, plus un lit double et un lit simple.
            Tu pourras tout modifier dans « Réglages ».
          </p>
          <button className="btn-primary" onClick={seedDefaults}><Check size={14} /> Créer la configuration de départ</button>
        </div>
      ) : (
        <>
          {tab === 'apercu' && <Apercu linge={linge} setModal={setModal} setTab={setTab} />}
          {tab === 'stock' && <Stock linge={linge} setModal={setModal} />}
          {tab === 'reglages' && <Reglages linge={linge} setModal={setModal} />}
        </>
      )}

      {modal?.kind === 'etat' && <EtatModal linge={linge} etat={modal.etat} onClose={close} />}
      {modal?.kind === 'move' && <MoveModal linge={linge} initial={modal} onClose={close} />}
      {modal?.kind === 'inventaire' && <InventaireModal linge={linge} onClose={close} />}
      {modal?.kind === 'stock' && <StockEditModal linge={linge} type={modal.type} onClose={close} />}
      {modal?.kind === 'passage' && <PassageLingeModal linge={linge} onClose={close} />}
      {modal?.kind === 'resa' && <ResaModal linge={linge} resa={modal.resa} onClose={close} />}
      {modal?.kind === 'type' && <TypeModal linge={linge} type={modal.type} onClose={close} />}
      {modal?.kind === 'couchage' && <CouchageModal linge={linge} couchage={modal.couchage} onClose={close} />}
    </div>
  )
}
