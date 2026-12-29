import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { useReservations } from './useReservations'
import {
  ETATS, ZERO, DEFAULT_TYPES, localToday,
  calculerBesoin, planifier, totalEtats, defaultKit,
} from '../lib/linge'

export function useLinge(giteId) {
  const { reservations = [] } = useReservations(giteId) || {}

  const [types, setTypes]           = useState([])
  const [couchages, setCouchages]   = useState([])
  const [stock, setStock]           = useState([])
  const [overrides, setOverrides]   = useState([])
  const [mouvements, setMouvements] = useState([])
  const [prep, setPrep]             = useState(null)
  const [loading, setLoading]       = useState(true)
  const [error, setError]           = useState(null)

  const fetchAll = useCallback(async () => {
    if (!giteId) return
    try {
      const [t, c, s, o, m, p] = await Promise.all([
        supabase.from('gite_linge_types').select('*').eq('gite_id', giteId).order('ordre').order('created_at'),
        supabase.from('gite_linge_couchages').select('*').eq('gite_id', giteId).order('ordre').order('created_at'),
        supabase.from('gite_linge_stock').select('*').eq('gite_id', giteId),
        supabase.from('gite_linge_overrides').select('*').eq('gite_id', giteId),
        supabase.from('gite_linge_mouvements').select('*').eq('gite_id', giteId).order('created_at', { ascending: false }).limit(40),
        supabase.from('gite_linge_prep').select('*').eq('gite_id', giteId).maybeSingle(),
      ])
      const firstErr = [t, c, s, o, m, p].find(r => r.error)?.error
      setError(firstErr ? firstErr.message : null)
      setTypes(t.data || [])
      setCouchages(c.data || [])
      setStock(s.data || [])
      setOverrides(o.data || [])
      setMouvements(m.data || [])
      setPrep(p.data || null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [giteId])

  // Ref + nom de channel unique par instance (évite les conflits Realtime)
  const fetchRef = useRef(fetchAll)
  useEffect(() => { fetchRef.current = fetchAll }, [fetchAll])
  const channelName = useRef(`linge-${Math.random().toString(36).slice(2)}`)

  useEffect(() => {
    setLoading(true)
    fetchAll()
    const sub = supabase.channel(channelName.current)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'gite_linge_types' },      () => fetchRef.current())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'gite_linge_couchages' }, () => fetchRef.current())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'gite_linge_stock' },     () => fetchRef.current())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'gite_linge_overrides' }, () => fetchRef.current())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'gite_linge_prep' },      () => fetchRef.current())
      .subscribe()
    return () => supabase.removeChannel(sub)
  }, [giteId])

  // ── Données calculées ──────────────────────────────────────────
  const stockMap = useMemo(() => {
    const m = {}
    types.forEach(t => { m[t.id] = { ...ZERO } })
    stock.forEach(r => { if (m[r.type_id]) m[r.type_id][r.etat] = r.quantite })
    return m
  }, [types, stock])

  const overridesMap = useMemo(
    () => Object.fromEntries(overrides.map(o => [o.reservation_id, o])),
    [overrides]
  )

  const today = localToday()
  const prochaines = useMemo(
    () => reservations
      .filter(r => r.statut !== 'annule' && r.date_arrivee >= today)
      .sort((a, b) => (a.date_arrivee < b.date_arrivee ? -1 : 1)),
    [reservations, today]
  )

  const besoinPour = useCallback(
    (resa) => calculerBesoin(resa, types, couchages, overridesMap[resa.id]),
    [types, couchages, overridesMap]
  )
  const planPour = useCallback(
    (resa) => planifier(besoinPour(resa).besoin, stockMap, !!prep && prep.reservation_id === resa.id),
    [besoinPour, stockMap, prep]
  )

  const prochaine = prochaines[0] || null
  const besoinProchaine = prochaine && types.length ? besoinPour(prochaine) : null
  const planProchaine = prochaine && types.length ? planPour(prochaine) : null
  const aApporter = planProchaine
    ? types.filter(t => planProchaine[t.id]?.apporter > 0).map(t => ({ nom: t.nom, qte: planProchaine[t.id].apporter }))
    : []

  const totalType = (typeId) => totalEtats(stockMap[typeId])

  // ── Actions ────────────────────────────────────────────────────
  const safe = (fn) => async (...args) => {
    try { return await fn(...args) }
    catch (e) { console.error(e); window.alert('Erreur : ' + (e.message || e)) }
  }
  const check = ({ error }) => { if (error) throw error }

  // Crée les types de linge et deux couchages de départ
  const seedDefaults = safe(async () => {
    const { data: tdata, error } = await supabase.from('gite_linge_types')
      .insert(DEFAULT_TYPES.map((t, i) => ({ ...t, gite_id: giteId, ordre: i }))).select()
    if (error) throw error
    check(await supabase.from('gite_linge_couchages').insert([
      { gite_id: giteId, nom: 'Lit double', capacite: 2, quantite: 1, kit: defaultKit(tdata, 2), ordre: 0 },
      { gite_id: giteId, nom: 'Lit simple', capacite: 1, quantite: 1, kit: defaultKit(tdata, 1), ordre: 1 },
    ]))
    await fetchAll()
  })

  // Sépare « Drap housse » et « Housse de couette » en simple / double et adapte le linge de chaque couchage
  const splitSimpleDouble = safe(async () => {
    const aScinder = types.filter(t => t.mode === 'lit' && /^(drap housse|housse de couette)$/i.test(t.nom.trim()))
    if (!aScinder.length) return
    const kits = Object.fromEntries(couchages.map(c => [c.id, { ...(c.kit || {}) }]))
    for (const t of aScinder) {
      check(await supabase.from('gite_linge_types').update({ nom: `${t.nom.trim()} double` }).eq('id', t.id))
      const { data: rows, error } = await supabase.from('gite_linge_types')
        .insert({ gite_id: giteId, nom: `${t.nom.trim()} simple`, mode: 'lit', qte: 1, ordre: types.length + 1 }).select()
      if (error) throw error
      const data = rows[0]
      couchages.forEach(c => {
        const q = Number(kits[c.id][t.id]) || 0
        if (q > 0 && Number(c.capacite) < 2) { kits[c.id][data.id] = q; delete kits[c.id][t.id] }
      })
    }
    for (const c of couchages) {
      check(await supabase.from('gite_linge_couchages').update({ kit: kits[c.id] }).eq('id', c.id))
    }
    await fetchAll()
  })

  const addType = safe(async ({ nom, mode, qte }) => {
    check(await supabase.from('gite_linge_types').insert({ gite_id: giteId, nom, mode, qte, ordre: types.length }))
    await fetchAll()
  })
  const updateType = safe(async (id, patch) => {
    check(await supabase.from('gite_linge_types').update(patch).eq('id', id))
    await fetchAll()
  })
  const deleteType = safe(async (id) => {
    check(await supabase.from('gite_linge_types').delete().eq('id', id))
    await fetchAll()
  })

  // Les lits ajustés à la main n'ont plus de sens quand les couchages changent
  const resetAjustements = async () => {
    await supabase.from('gite_linge_overrides').update({ couchages: {} }).eq('gite_id', giteId)
  }
  const addCouchage = safe(async (c) => {
    check(await supabase.from('gite_linge_couchages').insert({ ...c, gite_id: giteId, ordre: couchages.length }))
    await resetAjustements()
    await fetchAll()
  })
  const updateCouchage = safe(async (id, patch) => {
    const avant = couchages.find(c => c.id === id)
    check(await supabase.from('gite_linge_couchages').update(patch).eq('id', id))
    if (!avant || avant.capacite !== patch.capacite || avant.quantite !== patch.quantite) await resetAjustements()
    await fetchAll()
  })
  const deleteCouchage = safe(async (id) => {
    check(await supabase.from('gite_linge_couchages').delete().eq('id', id))
    await resetAjustements()
    await fetchAll()
  })
  const moveCouchage = safe(async (id, dir) => {
    const arr = [...couchages]
    const i = arr.findIndex(c => c.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= arr.length) return
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
    await Promise.all(arr.map((c, idx) => supabase.from('gite_linge_couchages').update({ ordre: idx }).eq('id', c.id)))
    await fetchAll()
  })

  // Applique une liste de mouvements { type_id, de, vers, quantite }
  // de = null → ajout de stock ; vers = null → retrait de stock
  const runMoves = async (moves, note = '') => {
    const todo = moves.filter(m => m.quantite > 0)
    if (!todo.length) return
    const { data: fresh, error } = await supabase.from('gite_linge_stock').select('*').eq('gite_id', giteId)
    if (error) throw error
    const map = {}
    ;(fresh || []).forEach(r => { map[`${r.type_id}|${r.etat}`] = r.quantite })
    const touched = new Set()
    const log = []
    for (const m of todo) {
      let q = m.quantite
      if (m.de) {
        const k = `${m.type_id}|${m.de}`
        q = Math.min(q, map[k] || 0)
        if (q <= 0) continue
        map[k] = (map[k] || 0) - q
        touched.add(k)
      }
      if (m.vers) {
        const k = `${m.type_id}|${m.vers}`
        map[k] = (map[k] || 0) + q
        touched.add(k)
      }
      log.push({
        gite_id: giteId, type_id: m.type_id,
        type_nom: types.find(t => t.id === m.type_id)?.nom || null,
        de: m.de || null, vers: m.vers || null, quantite: q, note: note || null,
      })
    }
    const rows = [...touched].map(k => {
      const [type_id, etat] = k.split('|')
      return { gite_id: giteId, type_id, etat, quantite: map[k] }
    })
    if (rows.length) check(await supabase.from('gite_linge_stock').upsert(rows, { onConflict: 'type_id,etat' }))
    if (log.length) check(await supabase.from('gite_linge_mouvements').insert(log))
  }

  const applyMoves = safe(async (moves, note) => {
    await runMoves(moves, note)
    await fetchAll()
  })

  // Corrige directement les 5 compteurs d'un type (ajout / retrait de stock)
  const setTypeCounts = safe(async (typeId, counts) => {
    const { data: fresh, error } = await supabase.from('gite_linge_stock').select('*').eq('gite_id', giteId).eq('type_id', typeId)
    if (error) throw error
    const current = { ...ZERO }
    ;(fresh || []).forEach(r => { current[r.etat] = r.quantite })
    const moves = []
    ETATS.forEach(e => {
      const diff = (counts[e.id] || 0) - current[e.id]
      if (diff > 0) moves.push({ type_id: typeId, de: null, vers: e.id, quantite: diff })
      if (diff < 0) moves.push({ type_id: typeId, de: e.id, vers: null, quantite: -diff })
    })
    await runMoves(moves, 'Ajustement du stock')
    await fetchAll()
  })

  // Passage au gîte : mouvements + mémorisation de la résa pour laquelle le linge est en place
  const applyPassage = safe(async (moves, reservationId) => {
    await runMoves(moves, 'Passage au gîte')
    if (reservationId) {
      check(await supabase.from('gite_linge_prep').upsert({
        gite_id: giteId, reservation_id: reservationId, mis_en_place_le: new Date().toISOString(),
      }, { onConflict: 'gite_id' }))
    } else {
      check(await supabase.from('gite_linge_prep').delete().eq('gite_id', giteId))
    }
    await fetchAll()
  })

  const saveOverride = safe(async (reservationId, { couchages: cs, extras }) => {
    check(await supabase.from('gite_linge_overrides').upsert(
      { gite_id: giteId, reservation_id: reservationId, couchages: cs, extras },
      { onConflict: 'reservation_id' }
    ))
    await fetchAll()
  })
  const deleteOverride = safe(async (reservationId) => {
    check(await supabase.from('gite_linge_overrides').delete().eq('reservation_id', reservationId))
    await fetchAll()
  })

  return {
    loading, error,
    types, couchages, stockMap, mouvements, prep, overridesMap,
    prochaines, prochaine, besoinProchaine, planProchaine, aApporter,
    besoinPour, planPour, totalType,
    seedDefaults, splitSimpleDouble, addType, updateType, deleteType,
    addCouchage, updateCouchage, deleteCouchage, moveCouchage,
    applyMoves, setTypeCounts, applyPassage, saveOverride, deleteOverride,
    refresh: fetchAll,
  }
}
