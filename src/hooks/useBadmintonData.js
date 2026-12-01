import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { pairKey, pickNextMatch, repeatGroupReason } from '../utils/pairing'
import { useRevalidateOnResume } from './useRevalidateOnResume'

// หน่วงการ refetch จาก realtime เล็กน้อย — หนึ่งคำสั่งอย่างจบเกมหรือจับคู่แก้หลายแถวพร้อมกัน
// (players + matches + match_players) ถ้าไม่รวบจะยิง refetchAll ซ้อนกันหลายรอบทันที
const REALTIME_DEBOUNCE_MS = 180

// โหลดประวัติทีละชุด — รอบรีเฟรชปกติจะได้ไม่ดึงประวัติทั้งวันซ้ำทุกครั้งที่จบเกม
const HISTORY_PAGE_SIZE = 30

function mapHistoryRow(h) {
  const clock = (v) =>
    v ? new Date(v).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : ''

  // เวลาที่ใช้จริงของเกมนั้น คิดจากตอนกด "เริ่มเกม" ถึงตอนกด "จบเกม"
  // (ไม่ใช่ตั้งแต่จับคู่ลงคอร์ต — ช่วง pending ยังไม่ได้ตีกัน)
  const seconds =
    h.started_at && h.ended_at
      ? Math.max(0, (new Date(h.ended_at) - new Date(h.started_at)) / 1000)
      : null

  return {
    id: h.id,
    time: clock(h.ended_at),
    startTime: clock(h.started_at),
    durationSeconds: seconds,
    courtName: h.court_name,
    teamA: h.team_a_names ?? [],
    teamB: h.team_b_names ?? [],
  }
}

// map แถวจาก DB (snake_case) ให้เป็น shape เดิมที่ components ใช้อยู่ (camelCase)
function mapPlayer(row) {
  return {
    id: row.id,
    // ใช้กรองรายชื่อ master ที่ลงชื่อไปแล้ว ไม่ให้เลือกซ้ำ (null = แขกขาจร)
    memberId: row.member_id,
    name: row.name,
    skill: row.skill,
    status: row.status,
    gamesPlayed: row.games_played,
    paying: row.paying,
    queuedAt: row.queue_seq,
  }
}

function toMillis(value) {
  const ms = value ? Date.parse(value) : NaN
  return Number.isNaN(ms) ? null : ms
}

export function useBadmintonData(sessionId, queueMode = 'sequential', forceRest = true) {
  const [players, setPlayers] = useState([])
  const [courts, setCourts] = useState([])
  const [history, setHistory] = useState([])
  const [summary, setSummary] = useState(null)
  // Map: pairKey(a,b) -> { together, against } ใช้โดยโหมดคิว 'rotate'
  const [pairStats, setPairStats] = useState(() => new Map())
  const [loading, setLoading] = useState(true)
  // ข้อความ error ของคำสั่งล่าสุด (ส่วนใหญ่มาจาก RPC เป็นภาษาไทยอยู่แล้ว)
  const [actionError, setActionError] = useState('')
  // เลขลำดับคำขอ — กันคำตอบของรอบเก่าที่ช้ากว่ามาทับข้อมูลใหม่กว่า (รวมถึงตอนเปลี่ยนหน้า/unmount)
  const requestIdRef = useRef(0)
  // แยกตัวนับของประวัติต่างหาก เพื่อให้การกด "โหลดเพิ่ม" ไม่ไปยกเลิก refetchAll ของคอร์ต/ผู้เล่น
  const historyReqIdRef = useRef(0)
  // จำนวนแถวประวัติที่ผู้ใช้ขยายดูอยู่ตอนนี้ — คงไว้เวลารีเฟรชจะได้ไม่หดกลับไป 30
  const historyLimitRef = useRef(HISTORY_PAGE_SIZE)
  // ตัวจับเวลาหน่วง realtime — เก็บเป็น ref เพื่อให้การ refetch โดยตรงยกเลิกรอบที่รออยู่ได้
  const realtimeTimerRef = useRef(null)

  const refetchAll = useCallback(async () => {
    if (!sessionId) return

    clearTimeout(realtimeTimerRef.current)
    realtimeTimerRef.current = null
    const reqId = ++requestIdRef.current
    const histReqId = ++historyReqIdRef.current

    const [
      playersRes,
      courtsRes,
      activeMatchesRes,
      historyRes,
      statsRes,
      summaryRes,
      pairsRes,
    ] = await Promise.all([
      supabase.from('players').select('*').eq('session_id', sessionId).order('queue_seq'),
      supabase.from('courts').select('*').eq('session_id', sessionId).order('sort_order'),
      supabase
        .from('matches')
        .select('id, court_id, status, started_at, match_players(player_id, player_name, skill, team)')
        .eq('session_id', sessionId)
        .is('ended_at', null),
      supabase
        .from('v_match_history')
        .select('*')
        .eq('session_id', sessionId)
        .limit(historyLimitRef.current),
      supabase.from('v_session_player_stats').select('player_id, games, minutes, rested, last_ended_at').eq('session_id', sessionId),
      supabase.from('v_session_summary').select('*').eq('session_id', sessionId).single(),
      supabase.from('v_pair_history').select('*').eq('session_id', sessionId),
    ])

    // มีรอบใหม่กว่าเริ่มไปแล้วหรือออกจากหน้านี้ไปแล้ว — ทิ้งผลรอบเก่า
    if (reqId !== requestIdRef.current) return

    if (pairsRes.data) {
      setPairStats(
        new Map(
          pairsRes.data.map((r) => [
            pairKey(r.player_a, r.player_b),
            { together: r.together_count, against: r.against_count },
          ])
        )
      )
    }

    if (playersRes.data) {
      // เวลาที่เล่นจริงคิดจาก started_at/ended_at ของแมตช์ ผ่าน view
      // (games_played บน players ยังเป็นตัวหลักที่ใช้เรียงคิว)
      const statsById = new Map(
        (statsRes.data ?? []).map((s) => [s.player_id, s])
      )
      setPlayers(
        playersRes.data.map((row) => {
          const stats = statsById.get(row.id)
          return {
            ...mapPlayer(row),
            minutesPlayed: Math.round(Number(stats?.minutes ?? 0)),
            // พักครบหนึ่งเกมหรือยัง — pairing ใช้บังคับพักหลังเล่นจบ
            rested: stats?.rested ?? true,
            // เวลาจบเกมล่าสุด — คนที่จบเกมเดียวกันได้ค่าเดียวกันพอดี pairing ใช้แยก
            // "พักมานานเท่ากัน" ออกจาก "พักมานานกว่า" (ดู restFirst)
            // parse ไม่ได้ = null (pairing ถอยไปใช้ queuedAt) ไม่ใช่ NaN ที่ทำให้เทียบอะไรก็ false
            lastEndedAt: toMillis(stats?.last_ended_at),
          }
        })
      )
    }

    if (summaryRes.data) {
      setSummary({
        playerCount: summaryRes.data.player_count,
        courtCount: summaryRes.data.court_count,
        bookedHours: Number(summaryRes.data.booked_hours),
        finishedGames: summaryRes.data.finished_games,
        totalPlayMinutes: Math.round(Number(summaryRes.data.total_play_minutes)),
      })
    }

    if (courtsRes.data) {
      const matchByCourtId = new Map((activeMatchesRes.data ?? []).map((m) => [m.court_id, m]))
      const toCourtPlayer = (mp) => ({
        id: mp.player_id,
        name: mp.player_name,
        skill: mp.skill,
      })
      setCourts(
        courtsRes.data.map((c) => {
          const m = matchByCourtId.get(c.id)
          const base = { id: c.id, name: c.name, hours: c.hours ?? 0 }
          if (!m) return { ...base, match: null }
          const teamA = m.match_players
            .filter((mp) => mp.team === 'A')
            .map(toCourtPlayer)
          const teamB = m.match_players
            .filter((mp) => mp.team === 'B')
            .map(toCourtPlayer)
          return {
            ...base,
            match: {
              id: m.id,
              status: m.status,
              startedAt: m.started_at ? new Date(m.started_at).getTime() : null,
              teamA,
              teamB,
            },
          }
        })
      )
    }

    if (historyRes.data && histReqId === historyReqIdRef.current) {
      setHistory(historyRes.data.map(mapHistoryRow))
    }

    setLoading(false)
  }, [sessionId])

  useEffect(() => {
    historyLimitRef.current = HISTORY_PAGE_SIZE
    async function load() {
      await refetchAll()
    }
    load()
    return () => {
      requestIdRef.current += 1
      historyReqIdRef.current += 1
    }
  }, [refetchAll])

  // realtime: มีอะไรเปลี่ยนในตารางที่เกี่ยวข้อง -> รวบแล้วยิง refetch ทั้งชุดใหม่
  // (ง่ายและชัวร์ที่สุดสำหรับแอปขนาดนี้ ไม่ต้อง diff state เอง)
  useEffect(() => {
    if (!sessionId) return

    const scheduleRefetch = () => {
      clearTimeout(realtimeTimerRef.current)
      realtimeTimerRef.current = setTimeout(() => {
        realtimeTimerRef.current = null
        refetchAll()
      }, REALTIME_DEBOUNCE_MS)
    }

    // ถ้า websocket หลุดกลางคันแล้วต่อกลับได้เอง ให้ดึงข้อมูลตามเก็บ event ที่ตกหล่นไปด้วย
    let hasSubscribed = false

    const channel = supabase
      .channel(`session-${sessionId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'players', filter: `session_id=eq.${sessionId}` },
        scheduleRefetch
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'courts', filter: `session_id=eq.${sessionId}` },
        scheduleRefetch
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matches', filter: `session_id=eq.${sessionId}` },
        scheduleRefetch
      )
      // match_players ไม่มีคอลัมน์ session_id ตรงๆ เลยฟังทุกแถวแล้วปล่อยให้ refetchAll กรองเอง
      .on('postgres_changes', { event: '*', schema: 'public', table: 'match_players' }, scheduleRefetch)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          if (hasSubscribed) scheduleRefetch()
          else hasSubscribed = true
        }
      })

    return () => {
      clearTimeout(realtimeTimerRef.current)
      realtimeTimerRef.current = null
      supabase.removeChannel(channel)
    }
  }, [sessionId, refetchAll])

  // เปิดจอมือถือกลับมาหรือเน็ตติดใหม่ -> รีเฟรชกระดานทันที ไม่ต้องรอกดปุ่มรีเฟรชเอง
  useRevalidateOnResume(refetchAll, Boolean(sessionId))

  // ---------- actions ----------

  /**
   * ห่อทุกคำสั่งที่เขียน DB ไว้ที่เดียว เพื่อเก็บ error มาโชว์บนจอ
   *
   * RPC ฝั่ง DB raise ข้อความไทยที่อธิบายสาเหตุมาให้อยู่แล้ว
   * (เช่น "ต้องกดเริ่มวันเล่นก่อนถึงจะจัดคนลงคอร์ตได้") ถ้าปล่อยให้ลง
   * console อย่างเดียว ผู้ใช้จะเห็นแค่ "กดแล้วไม่มีอะไรเกิดขึ้น"
   */
  const run = useCallback(
    async (query) => {
      const { error } = await query
      if (error) {
        console.error(error)
        setActionError(error.message || 'ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง')
        return false
      }
      setActionError('')

      // โหลดใหม่เองหลังเขียนสำเร็จ ไม่รอ realtime
      //
      // realtime ที่ subscribe แบบมี filter (session_id=eq.…) ส่ง event ลบไม่ถึง
      // เพราะ payload ของ DELETE มีแค่คีย์หลัก ไม่มี session_id ให้ filter จับ
      // กดลบแล้วหน้าจอเลยนิ่งจนกว่าจะ F5
      //
      // และถึง realtime จะทำงานครบ การกระทำของตัวเองก็ควรเห็นผลทันที
      // ไม่ใช่รอ event เดินทางกลับมา — realtime มีไว้ให้ "เครื่องอื่น" รู้
      await refetchAll()
      return true
    },
    [refetchAll],
  )

  const clearActionError = useCallback(() => setActionError(''), [])

  // ขยายประวัติทีละ 30 เกมโดยดึงเฉพาะ v_match_history (ใช้ limit ตั้งแต่ต้นเพื่อไม่ให้มีแถวซ้ำเมื่อมีเกมจบใหม่ระหว่างดู)
  const loadMoreHistory = useCallback(async () => {
    if (!sessionId) return false
    const prevLimit = historyLimitRef.current
    const nextLimit = prevLimit + HISTORY_PAGE_SIZE
    historyLimitRef.current = nextLimit
    const histReqId = ++historyReqIdRef.current

    const { data, error } = await supabase
      .from('v_match_history')
      .select('*')
      .eq('session_id', sessionId)
      .limit(nextLimit)

    if (histReqId !== historyReqIdRef.current) return false

    if (error) {
      historyLimitRef.current = prevLimit
      console.error(error)
      setActionError(error.message || 'โหลดประวัติเพิ่มไม่สำเร็จ ลองใหม่อีกครั้ง')
      return false
    }

    setActionError('')
    if (data) setHistory(data.map(mapHistoryRow))
    return true
  }, [sessionId])

  // ผ่าน RPC เพราะต้องสร้าง/อัปเดตแถวใน members ไปพร้อมกันใน transaction เดียว
  // (รายชื่อสมาชิกจึงสะสมขึ้นมาเองโดยไม่ต้องมีหน้าจัดการแยก)
  // saveToMaster = false คือแขกขาจร: เล่นวันนี้วันเดียว ไม่ต้องไปโผล่ในรายชื่อ
  // (member_id เป็น null ได้ ประวัติเลยยังอยู่ครบแม้ไม่มีสมาชิกผูกไว้)
  // คืน true เมื่อเพิ่มสำเร็จ — ฟอร์มจะได้ล้างช่องชื่อเฉพาะตอนเพิ่มได้จริง
  const addPlayer = useCallback(
    async (name, skill, saveToMaster = true) => {
      if (!sessionId) return false
      return run(
        supabase.rpc('add_player', {
          p_session_id: sessionId,
          p_name: name,
          p_skill: skill,
          p_save_to_master: saveToMaster,
        }),
      )
    },
    [sessionId, run]
  )

  const removePlayer = useCallback(
    async (id) => {
      await run(supabase.from('players').delete().eq('id', id))
    },
    [run]
  )

  const togglePaying = useCallback(
    async (id) => {
      const player = players.find((p) => p.id === id)
      if (!player) return
      await run(supabase.from('players').update({ paying: !player.paying }).eq('id', id))
    },
    [players, run]
  )

  const toggleRest = useCallback(
    async (id) => {
      const player = players.find((p) => p.id === id)
      if (!player) return
      await run(
        player.status === 'resting'
          ? supabase.rpc('resume_player_queue', { p_player_id: id })
          : supabase.from('players').update({ status: 'resting' }).eq('id', id),
      )
    },
    [players, run]
  )

  /**
   * ส่งคนที่รอคิวอยู่ทั้งหมดไปพัก — ใช้ตอนเปิดวันเพื่อเช็กชื่อทีละคน
   *
   * วันที่สร้างก่อน migration 117 ผู้เล่นเริ่มที่ waiting ทั้งหมด ปุ่มนี้คือทาง
   * แก้ให้วันนั้น ๆ และยังใช้ได้เวลาพักยาวพร้อมกัน เช่นพักกินข้าว
   *
   * แตะเฉพาะ waiting — คนที่อยู่ในคอร์ต (playing) ต้องไม่ถูกดึงออกกลางเกม
   * ส่วน absent คือคนที่ไม่มา ไม่ควรกลับมาโผล่ในแถบพัก
   */
  const restAll = useCallback(async () => {
    if (!sessionId) return
    await run(
      supabase
        .from('players')
        .update({ status: 'resting' })
        .eq('session_id', sessionId)
        .eq('status', 'waiting'),
    )
  }, [sessionId, run])

  // เช็คชื่อหน้างาน: absent = ลงชื่อไว้แต่ไม่มา ไม่เข้าคิว และไม่ถูกนับเป็นตัวหารค่าใช้จ่าย
  const setAttendance = useCallback(
    async (playerId, present) => {
      await run(
        supabase.rpc('set_player_attendance', {
          p_player_id: playerId,
          p_present: present,
        }),
      )
    },
    [run]
  )

  const addCourt = useCallback(async () => {
    if (!sessionId) return
    await run(
      supabase.from('courts').insert({
        session_id: sessionId,
        name: `คอร์ต ${courts.length + 1}`,
        sort_order: courts.length,
      }),
    )
  }, [sessionId, courts.length, run])

  // ชั่วโมงที่จองของแต่ละคอร์ต — ใช้คิดค่าสนาม (ดู BillingPanel)
  const updateCourtHours = useCallback(
    async (courtId, hours) => {
      await run(supabase.from('courts').update({ hours }).eq('id', courtId))
    },
    [run]
  )

  const removeCourt = useCallback(async () => {
    const last = courts[courts.length - 1]
    if (!last) return
    await run(supabase.rpc('remove_court', { p_court_id: last.id }))
  }, [courts, run])

  // ผ่าน RPC เพราะต้องแก้ชื่อที่ snapshot ไว้ใน matches ของเกมที่ยังเล่นอยู่ด้วย
  const renameCourt = useCallback(
    async (courtId, name) => {
      const { error: err } = await supabase.rpc('rename_court', {
        p_court_id: courtId,
        p_name: name,
      })
      // โยนต่อ ไม่ใช่เก็บใส่ actionError เพราะ EditableName แสดง error เองในช่องกรอก
      if (err) throw new Error(err.message)
      await refetchAll()
    },
    [refetchAll],
  )

  // ตัวเลือกชุดเดียวกับที่ปุ่มจับคู่ใช้ — คำเตือนจะได้ตรงกับผลที่จะได้จริงตอนกด
  // freeCourts นับรวมคอร์ตที่กำลังจะจับ ให้ pairing รู้ว่าคนรอทั้งหมดจะได้ลงรอบนี้หรือเปล่า
  const pairingOptions = useMemo(
    () => ({
      mode: queueMode,
      pairStats,
      forceRest,
      freeCourts: courts.filter((c) => !c.match).length,
      busyCourts: courts.filter((c) => c.match).length,
    }),
    [queueMode, pairStats, forceRest, courts],
  )

  // กดจับคู่ตอนนี้จะได้ 4 คนที่เพิ่งเล่นด้วยกันมาทั้งกลุ่มไหม — 'rest' / 'wait' / null
  const repeatGroup = useMemo(() => {
    if (pairingOptions.freeCourts === 0) return null
    const waiting = players.filter((p) => p.status === 'waiting')
    return repeatGroupReason(waiting, pairingOptions)
  }, [players, pairingOptions])

  // 4 คนถัดไปที่จะได้ลงคอร์ต (ใช้กติกาเดียวกับ assignCourt เป๊ะ) — ถ้ามีไม่ถึง 4 แสดงคนที่รออยู่ตามลำดับคิว
  const nextUp = useMemo(() => {
    const waiting = players.filter((p) => p.status === 'waiting')
    if (waiting.length === 0) return []
    if (waiting.length < 4) {
      return [...waiting].sort((a, b) => a.gamesPlayed - b.gamesPlayed || a.queuedAt - b.queuedAt)
    }
    const preview = pickNextMatch(waiting, {
      ...pairingOptions,
      // แม้คอร์ตจะเต็มหมดก็ยังอยากรู้ว่าถ้าคอร์ตหนึ่งจบก่อน 4 คนไหนจะได้ลงถัดไป
      freeCourts: Math.max(1, pairingOptions.freeCourts),
    })
    return preview ? [...preview.teamA, ...preview.teamB] : []
  }, [players, pairingOptions])

  const assignCourt = useCallback(
    async (courtId) => {
      const waiting = players.filter((p) => p.status === 'waiting')
      const match = pickNextMatch(waiting, pairingOptions)
      if (!match) {
        setActionError('คนรอคิวไม่ครบ 4 คน')
        return
      }
      await run(
        supabase.rpc('assign_court', {
          p_court_id: courtId,
          p_team_a: match.teamA.map((p) => p.id),
          p_team_b: match.teamB.map((p) => p.id),
        }),
      )
    },
    [players, pairingOptions, run]
  )

  // pending -> playing (เริ่มจับเวลา)
  const startMatch = useCallback(
    (matchId) => run(supabase.rpc('start_match', { p_match_id: matchId })),
    [run],
  )

  // เอาคนที่ยังไม่พร้อมออกไปพัก แล้วดึงคนแรกในคิวมาแทน (ทำได้เฉพาะตอน pending)
  const substitutePlayer = useCallback(
    (matchId, playerId) =>
      run(supabase.rpc('substitute_player', { p_match_id: matchId, p_player_id: playerId })),
    [run],
  )

  // เติมที่ว่าง (จากการสลับตัวตอนคิวว่าง) ด้วยคนแรกในคิว
  const fillMatch = useCallback(
    (matchId) => run(supabase.rpc('fill_match', { p_match_id: matchId })),
    [run],
  )

  const cancelMatch = useCallback(
    (matchId) => run(supabase.rpc('cancel_match', { p_match_id: matchId })),
    [run],
  )

  const finishMatch = useCallback(
    (matchId) => run(supabase.rpc('finish_match', { p_match_id: matchId })),
    [run],
  )

  return {
    players,
    courts,
    history,
    summary,
    repeatGroup,
    nextUp,
    loading,
    actionError,
    clearActionError,
    // ดึงข้อมูลกระดานใหม่ทั้งชุด — ปุ่มรีเฟรชบนหน้าวันเล่นเรียกตัวนี้
    refresh: refetchAll,
    loadMoreHistory,
    addPlayer,
    removePlayer,
    togglePaying,
    toggleRest,
    restAll,
    setAttendance,
    addCourt,
    removeCourt,
    renameCourt,
    updateCourtHours,
    assignCourt,
    startMatch,
    substitutePlayer,
    fillMatch,
    cancelMatch,
    finishMatch,
  }
}
