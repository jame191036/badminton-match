import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { RefreshCw, X } from 'lucide-react'
import { usePlayDay } from '../hooks/usePlayDay'
import { useBadmintonData } from '../hooks/useBadmintonData'
import PlayerForm from '../components/PlayerForm'
import AddPlayersPicker from '../components/AddPlayersPicker'
import PlayerQueue from '../components/PlayerQueue'
import CourtBoard from '../components/CourtBoard'
import MatchHistory from '../components/MatchHistory'
import SessionStats from '../components/SessionStats'
import BillingPanel from '../components/BillingPanel'
import DayReport from '../components/DayReport'
import ExportReport from '../components/ExportReport'
import { buildDayReport } from '../utils/report'
import { computeBilling, formatBaht, isPayer, splitShares } from '../utils/billing'
import { SkeletonCourts, SkeletonHead, SkeletonQueue } from '../components/Skeleton'
import { useConfirm } from '../hooks/useConfirm'
import AsyncButton from '../components/AsyncButton'
import NameText from '../components/NameText'
import { clock, formatMinutes, hoursBetween, thaiDate } from '../utils/date'

// count คืน null = ไม่ต้องโชว์ตัวเลขบนแท็บ
// แท็บผู้เล่นโชว์ "จำนวนคนที่รอคิว" ไม่ใช่จำนวนคนทั้งหมด เพราะตอนอยู่แท็บคอร์ต
// สิ่งที่อยากรู้คือยังมีคนพอจับคู่ลงคอร์ตอีกไหม
const DAY_TABS = [
  { id: 'board', label: 'คอร์ต', count: (c) => (c.playing > 0 ? c.playing : null) },
  { id: 'players', label: 'ผู้เล่น', count: (c) => (c.waiting > 0 ? c.waiting : null) },
  { id: 'billing', label: 'หารเงิน', count: () => null },
  { id: 'stats', label: 'สถิติ', count: () => null },
  { id: 'history', label: 'ประวัติ', count: (c) => (c.games > 0 ? c.games : null) },
]

const STATUS_LABEL = {
  planned: 'จองไว้ ยังไม่เริ่ม',
  playing: 'กำลังเล่น',
  done: 'จบแล้ว',
  cancelled: 'ยกเลิกแล้ว',
}

const formatThaiDate = (v) =>
  thaiDate(v, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

/** 3 → "3 ชม." / 2.5 → "2 ชม. 30 นาที" */
const formatHoursLabel = (hours) => formatMinutes(Math.round(hours * 60))

export default function PlayDayPage() {
  const { clubId, sessionId } = useParams()
  const confirm = useConfirm()
  const {
    day,
    canEdit,
    ownerId,
    clubInfo,
    billing,
    loading: dayLoading,
    error: dayError,
    saveError,
    clearSaveError,
    updateBilling,
    updateQueueMode,
    updateForceRest,
    updateSplitMode,
    startDay,
    closeDay,
    refetch: refetchDay,
  } = usePlayDay(sessionId)

  const isLive = day?.status === 'playing'
  const {
    players,
    courts,
    history,
    summary,
    repeatGroup,
    nextUp,
    loading: boardLoading,
    actionError,
    clearActionError,
    refresh: refreshBoard,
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
  } = useBadmintonData(sessionId, day?.queueMode ?? 'sequential', day?.forceRest ?? true)

  const [headError, setHeadError] = useState('')
  const [tab, setTab] = useState('board')
  const waitingCount = players.filter((p) => p.status === 'waiting').length
  const resting = players.filter((p) => p.status === 'resting')
  const shuttleCount = Math.max(0, Math.floor(Number(billing.shuttleCount) || 0))

  const isClosed = day?.status === 'done'
  // แก้อะไรไม่ได้แล้วถ้าวันจบไปแล้ว ต่อให้เป็นเจ้าของก็ตาม
  const viewOnly = !canEdit || isClosed

  /**
   * วันที่จบแล้วเปิดดูย้อนหลังได้ แต่ตัดสองแท็บออก:
   *   คอร์ต   — เกมจบหมดแล้ว เหลือแต่คอร์ตว่างกับปุ่มที่กดไม่ได้
   *   หารเงิน — BillingPanel คำนวณสดจากราคาปัจจุบัน ซึ่งอาจไม่ตรงกับยอดที่
   *             freeze ไว้ ยอดจริงแสดงอยู่ในกล่อง "ยอดที่ล็อกไว้" ด้านบนแล้ว
   */
  const tabs = isClosed ? DAY_TABS.filter((t) => t.id !== 'board' && t.id !== 'billing') : DAY_TABS

  // ยอดสดสูตรเดียวกับแท็บหารเงิน — ใช้ในรายงาน PDF/รูปของวันที่ยังไม่จบ
  const splitMode = day?.splitMode ?? 'equal'
  const live = computeBilling({ players, courts, billing, splitMode })
  // วันที่จบแล้ว + หารตามเกม: ยอดรายคนคิดจากยอดรวมที่ล็อกไว้ (ผู้เล่นของวันที่จบแล้วถูกล็อกด้วย)
  const frozenShares =
    isClosed && splitMode === 'games' ? splitShares({ players, total: day.finals.totalFee, splitMode }) : null

  // เลือกแท็บที่ยังมีอยู่จริง — ค่าตั้งต้น 'board' ใช้กับวันที่จบแล้วไม่ได้
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0].id

  const counts = {
    present: players.filter((p) => p.status !== 'absent').length,
    // วันที่จบแล้วไม่มีใคร "รอคิว" หรือ "กำลังเล่น" อีก สถานะที่ค้างอยู่บนแถว
    // ผู้เล่นเป็นแค่ภาพตอนกดจบวัน เอามาขึ้นบนแท็บจะอ่านเหมือนยังเล่นค้างอยู่
    waiting: isClosed ? 0 : waitingCount,
    // คอร์ตที่มีเกมอยู่ — บอกบนแท็บว่ายังมีเกมค้างต้องกลับไปจบ
    playing: isClosed ? 0 : courts.filter((c) => c.match).length,
    // ใช้ยอดจาก view ไม่ใช่ history.length เพราะ history ดึงมาแค่ 30 แถวล่าสุด
    // ตัวเลขบนแท็บจะได้ไม่ค้างที่ 30 ทั้งที่เล่นไปมากกว่านั้น
    games: summary?.finishedGames ?? 0,
  }

  async function run(fn) {
    setHeadError('')
    try {
      await fn()
    } catch (err) {
      setHeadError(err.message)
    }
  }

  if (dayLoading) {
    return (
      <>
        <section className="panel">
          <SkeletonHead />
        </section>
        <div className="net-divider" />
        <section className="panel">
          <SkeletonQueue />
        </section>
        <div className="net-divider" />
        <section className="panel">
          <SkeletonCourts />
        </section>
      </>
    )
  }
  if (dayError) return <p className="auth-error">{dayError}</p>
  if (!day) {
    return (
      <section className="panel">
        <h2>ไม่พบวันเล่นนี้</h2>
        <Link to="/" className="btn-ghost">
          กลับไปรายการก๊วน
        </Link>
      </section>
    )
  }

  // เช็คแยกทีละช่อง — กรอกค่าสนามแล้วแต่ลืมราคาลูกก็ยังต้องเตือน
  // ('' = กรอกครบ, ไม่ใช่ค่าว่างที่แปลว่า "ไม่มีอะไรขาด" อย่างเดียว)
  const priceMissing = [
    !Number(billing.hourlyRate) && 'ค่าสนาม',
    !Number(billing.shuttlePrice) && 'ราคาลูก',
  ]
    .filter(Boolean)
    .join('และ')

  const timeRange = [clock(day.startTime), clock(day.endTime)].filter(Boolean).join('–')
  const plannedHours = hoursBetween(clock(day.startTime), clock(day.endTime))

  // ข้อมูลรายงานชุดเดียว ใช้ทั้งปุ่มบันทึกรูปและตัวที่ print ออกมาเป็น PDF
  const report = buildDayReport({
    day,
    players,
    summary,
    billing: live,
    clubName: clubInfo?.name,
  })

  return (
    <>
      <section className="panel">
        <Link to={`/club/${clubId}`} className="back-link">
          กลับไปหน้าก๊วน
        </Link>

        <div className="page-head">
          <div>
            <h2>{formatThaiDate(day.playDate)}</h2>
            <p className="panel-lead">
              {[day.venueName, day.shuttleBrandName].filter(Boolean).join(' · ') || 'ยังไม่ระบุสนาม'}
              {' · '}
              <span className={`badge badge-${day.status}`}>{STATUS_LABEL[day.status]}</span>
            </p>

            {/* เวลาที่นัด กับชั่วโมงที่จองรวมทุกคอร์ต เป็นคนละตัวเลข
                (จอง 2 คอร์ตช่วง 19:00–22:00 = นัด 3 ชม. แต่จ่ายค่าสนาม 6 ชม.) */}
            <p className="day-meta mono">
              {timeRange ? (
                <>
                  {timeRange}
                  {plannedHours != null && ` · ${formatHoursLabel(plannedHours)}`}
                </>
              ) : (
                'ยังไม่ระบุเวลา'
              )}
              {summary?.bookedHours > 0 && (
                <span className="day-meta-sub">
                  จอง {summary.courtCount} คอร์ต รวม {formatHoursLabel(summary.bookedHours)}
                </span>
              )}
            </p>
          </div>

          <div className="page-head-actions">
            {!canEdit && <span className="badge badge-shared">ดูได้อย่างเดียว</span>}

            {/* realtime ทำงานอยู่แล้ว แต่เน็ตสนามแบดหลุดบ่อย พอ subscription
                ตาย เครื่องจะค้างอยู่ที่ข้อมูลเก่าเงียบ ๆ ปุ่มนี้คือทางออกที่
                ไม่ต้องรีโหลดทั้งหน้า (ซึ่งจะเสียตำแหน่งแท็บที่เปิดอยู่ด้วย) */}
            <AsyncButton
              className="btn-ghost btn-refresh"
              title="โหลดข้อมูลใหม่"
              onClick={async () => {
                refetchDay()
                await refreshBoard()
              }}
            >
              <RefreshCw size={16} aria-hidden="true" />
              <span className="btn-refresh-label">รีเฟรช</span>
            </AsyncButton>

            {canEdit && day.status === 'planned' && (
              <Link to={`/club/${clubId}/day/${sessionId}/edit`} className="btn-ghost btn-link">
                แก้ไข
              </Link>
            )}
            {canEdit && day.status === 'planned' && (
              <AsyncButton
                className="btn-primary"
                busyLabel="กำลังเริ่ม..."
                onClick={() => run(startDay)}
              >
                เริ่มวันเล่น
              </AsyncButton>
            )}
            {/* ปุ่มรอง ไม่ใช่ปุ่มหลัก — กดวันละครั้งและย้อนไม่ได้ ไม่ควรเด่นกว่า
                เริ่มเกม/จบเกมที่กดทั้งวัน (บนมือถือเดิมเป็นปุ่มส้มเต็มความกว้าง) */}
            {canEdit && day.status === 'playing' && (
              <AsyncButton
                className="btn-ghost"
                busyLabel="กำลังปิดยอด..."
                onClick={async () => {
                  const ok = await confirm({
                    title: 'จบการเล่นประจำวัน?',
                    message: priceMissing
                      ? `ยังไม่ได้กรอก${priceMissing} — จบแล้วยอดจะถูกล็อกไว้แบบนี้ แก้ทีหลังไม่ได้`
                      : 'ยอดเงินและสถิติของวันนี้จะถูกล็อกไว้ถาวร แก้ทีหลังไม่ได้',
                    confirmLabel: 'จบวันเล่น',
                    cancelLabel: 'ยังไม่จบ',
                    danger: Boolean(priceMissing),
                  })
                  if (ok) await run(closeDay)
                }}
              >
                จบการเล่นประจำวัน
              </AsyncButton>
            )}
          </div>
        </div>

        {/* error ของปุ่มบนแถบหัว (เริ่มวัน/จบวัน) */}
        {headError && <p className="auth-error">{headError}</p>}

        {/* error ของคำสั่งในกระดาน (จัดคอร์ต เพิ่มคน สลับตัว ฯลฯ)
            ลอยค้างไว้จนกว่าจะกดปิด เพราะบางอันเกิดตอนเลื่อนอยู่ล่างจอ */}
        {(actionError || saveError) && (
          <div className="toast-error" role="alert">
            <span>{actionError || saveError}</span>
            <button
              type="button"
              className="btn-icon"
              aria-label="ปิด"
              onClick={() => {
                clearActionError()
                clearSaveError()
              }}
            >
              <X aria-hidden="true" />
            </button>
          </div>
        )}

        {day.status === 'done' && (
          <div className="frozen-summary">
            <h3 className="section-head">ยอดที่ล็อกไว้</h3>
            <ul className="frozen-grid mono">
              <li>
                <span>ยอดรวม</span>
                <strong>{day.finals.totalFee.toLocaleString('th-TH')} บาท</strong>
              </li>
              {frozenShares ? (
                <li>
                  <span>เกมละ (ต่อคน)</span>
                  <strong>{formatBaht(frozenShares.perGame)} บาท</strong>
                </li>
              ) : (
                <li>
                  <span>คนละ</span>
                  <strong>{day.finals.perPerson.toLocaleString('th-TH')} บาท</strong>
                </li>
              )}
              {/* ตัวหารไม่เท่ากับจำนวนผู้เล่นเสมอไป (มีคนไม่ร่วมจ่ายได้)
                  ถ้าไม่บอก 9 คน × 130 จะไม่เท่ายอดรวมแล้วดูเหมือนคิดผิด */}
              <li>
                <span>หารกัน</span>
                <strong>{day.finals.payerCount} คน</strong>
              </li>
              <li>
                <span>ผู้เล่น</span>
                <strong>{day.finals.playerCount} คน</strong>
              </li>
              <li>
                <span>เกมที่เล่น</span>
                <strong>{day.finals.gameCount} เกม</strong>
              </li>
            </ul>
            {/* หารตามเกม: แต่ละคนจ่ายไม่เท่ากัน และแท็บหารเงินถูกซ่อนในวันที่จบแล้ว
                รายคนจึงต้องอยู่ตรงนี้ ไม่งั้นไม่มีที่ไหนบอกว่าใครต้องจ่ายเท่าไร */}
            {frozenShares && (
              <ul className="frozen-shares">
                {players
                  .filter(isPayer)
                  .sort((a, b) => b.gamesPlayed - a.gamesPlayed)
                  .map((p) => (
                    <li key={p.id}>
                      <span>{p.name}</span>
                      <span className="mono">
                        {p.gamesPlayed} เกม · {formatBaht(frozenShares.shares.get(p.id) ?? 0)} บาท
                      </span>
                    </li>
                  ))}
              </ul>
            )}
            <p className="panel-hint">
              ยอดของวันที่จบแล้วถูกแช่ไว้ ไม่เปลี่ยนตามราคาสนามที่แก้ทีหลัง
              {frozenShares && ' · หารตามจำนวนเกมที่แต่ละคนเล่น'}
            </p>
          </div>
        )}
      </section>

      {day.status === 'cancelled' && (
        <section className="panel">
          <p className="empty-text">วันเล่นนี้ถูกยกเลิกไปแล้ว</p>
        </section>
      )}

      {day.status !== 'cancelled' && (
        <>
          {/* แท็บติดขอบบนตอนเลื่อน — หน้ายาว ถ้าต้องเลื่อนกลับขึ้นมาสลับจะน่ารำคาญ */}
          <div className="tab-bar" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                className={`tab-btn${activeTab === t.id ? ' is-active' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                {t.count(counts) != null && (
                  <span className="tab-count mono">{t.count(counts)}</span>
                )}
              </button>
            ))}
          </div>

          {activeTab === 'board' && (
            <section className="panel">
              <h2>คอร์ต</h2>
              {!isLive && (
                <p className="panel-hint">
                  กดปุ่ม &ldquo;เริ่มวันเล่น&rdquo; ด้านบนก่อน ถึงจะจัดคนลงคอร์ตได้
                </p>
              )}

              {/* คนที่ติดพักอยู่ ต้องเห็นจากหน้าคอร์ตด้วย ไม่ใช่เฉพาะแท็บผู้เล่น
                  เพราะการสลับตัวจะดันคนออกมาพักโดยอัตโนมัติ ถ้าไม่มีอะไรเตือน
                  เขาจะค้างอยู่ตรงนั้นทั้งวันโดยไม่มีใครสังเกต */}
              {canEdit && waitingCount > 0 && (
                <div className="checkin-bar">
                  <AsyncButton onClick={restAll} busyLabel="กำลังพัก...">
                    พักทุกคน ({waitingCount})
                  </AsyncButton>
                  <span className="checkin-hint">
                    ส่งทุกคนไปพักเพื่อเช็กชื่อ แล้วกดชื่อคนที่มาถึงให้เข้าคิว
                  </span>
                </div>
              )}

              {resting.length > 0 && (
                <div className="resting-strip">
                  <span className="resting-strip-label">พักอยู่ {resting.length} คน</span>
                  {resting.map((p) => (
                    <AsyncButton
                      key={p.id}
                      className="resting-chip"
                      disabled={!canEdit}
                      title={canEdit ? `ให้ ${p.name} เข้าคิว` : undefined}
                      onClick={() => toggleRest(p.id)}
                    >
                      {p.name}
                      {canEdit && <span aria-hidden="true">↩</span>}
                    </AsyncButton>
                  ))}
                  {canEdit && <span className="resting-strip-hint">กดชื่อคนที่มาแล้วเพื่อเข้าคิว</span>}
                </div>
              )}

              {/* เห็น 4 คนถัดไปบนหน้าคอร์ตเลย เรียกเตรียมตัวได้โดยไม่ต้องสลับไปแท็บผู้เล่น */}
              {nextUp.length > 0 && (
                <div className="next-queue-strip">
                  <span className="next-queue-label">
                    {waitingCount >= 4 ? 'คิวถัดไป' : `รอคิวอยู่ ${waitingCount} คน`}
                  </span>
                  {nextUp.map((p) => (
                    <span key={p.id} className="next-queue-chip">
                      <NameText name={p.name} />
                      <span className="next-queue-games mono">{p.gamesPlayed}ก.</span>
                    </span>
                  ))}
                  {waitingCount > nextUp.length && (
                    <button
                      type="button"
                      className="next-queue-more"
                      onClick={() => setTab('players')}
                    >
                      +อีก {waitingCount - nextUp.length} คน
                    </button>
                  )}
                </div>
              )}

              {boardLoading ? (
                <SkeletonCourts />
              ) : (
                <CourtBoard
                  courts={courts}
                  readOnly={!canEdit}
                  live={isLive}
                  waitingCount={waitingCount}
                  repeatGroup={repeatGroup}
                  queueMode={day.queueMode}
                  onChangeQueueMode={updateQueueMode}
                  forceRest={day.forceRest}
                  onChangeForceRest={updateForceRest}
                  shuttleCount={shuttleCount}
                  onChangeShuttleCount={(next) =>
                    updateBilling({ ...billing, shuttleCount: next > 0 ? String(next) : '' })
                  }
                  onAddCourt={addCourt}
                  onRemoveCourt={removeCourt}
                  onRenameCourt={renameCourt}
                  onAssign={assignCourt}
                  onStart={startMatch}
                  onSubstitute={substitutePlayer}
                  onFill={fillMatch}
                  onCancel={cancelMatch}
                  onFinish={finishMatch}
                />
              )}
            </section>
          )}

          {activeTab === 'players' && (
            <section className="panel">
              <h2>ผู้เล่น ({counts.present} คน)</h2>
              {!viewOnly && (
                <>
                  <PlayerForm onAdd={addPlayer} />
                  <AddPlayersPicker ownerId={ownerId} players={players} onAdd={addPlayer} />
                </>
              )}
              {boardLoading ? (
                <SkeletonQueue />
              ) : (
                <PlayerQueue
                  players={players}
                  readOnly={viewOnly}
                  closed={isClosed}
                  onToggleRest={toggleRest}
                  onRemove={removePlayer}
                  onSetAttendance={setAttendance}
                />
              )}
            </section>
          )}

          {activeTab === 'billing' && (
            <section className="panel">
              <h2>หารค่าใช้จ่าย</h2>
              <BillingPanel
                players={players}
                courts={courts}
                readOnly={!canEdit}
                billing={billing}
                splitMode={splitMode}
                onChangeBilling={updateBilling}
                onChangeSplitMode={updateSplitMode}
                onTogglePaying={togglePaying}
                onChangeCourtHours={updateCourtHours}
              />
            </section>
          )}

          {activeTab === 'stats' && (
            <section className="panel">
              {/* "วันนี้" ใช้ไม่ได้กับวันที่จบไปแล้ว มันเป็นวันอื่นในอดีต */}
              <h2>{isClosed ? 'สถิติของวันเล่นนี้' : 'สถิติวันนี้'}</h2>
              <ExportReport report={report} />
              <SessionStats players={players} summary={summary} />
            </section>
          )}

          {activeTab === 'history' && (
            <section className="panel">
              <h2>ประวัติการแข่งขัน</h2>
              <MatchHistory history={history} summary={summary} onLoadMore={loadMoreHistory} />
            </section>
          )}
        </>
      )}

      {/* ซ่อนบนจอ โผล่เฉพาะตอน print — อยู่นอกแท็บเพื่อให้สั่งพิมพ์จากแท็บไหนก็ได้ */}
      <DayReport report={report} />
    </>
  )
}
