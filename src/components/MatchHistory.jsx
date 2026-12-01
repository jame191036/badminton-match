import { mmss } from '../utils/date'
import AsyncButton from './AsyncButton'

// นาที:วินาที แบบเดียวกับนาฬิกาที่เดินอยู่บนคอร์ต
// เกมแบดส่วนใหญ่ 10-25 นาที การบอกเป็นวินาทีด้วยจึงยังอ่านง่าย

/**
 * history โหลดเริ่มต้น 30 เกมล่าสุดและกดโหลดเพิ่มได้ (ดู useBadmintonData)
 * ยอดรวมจึงเอามาจาก summary ของทั้งวัน ไม่ใช่นับจากลิสต์อย่างเดียว
 */
export default function MatchHistory({ history, summary, onLoadMore }) {
  if (history.length === 0) {
    return <p className="empty-state small">ยังไม่มีประวัติการแข่งขัน</p>
  }

  const games = Math.max(summary?.finishedGames ?? 0, history.length)
  const remaining = Math.max(0, games - history.length)
  const totalMinutes = summary?.totalPlayMinutes ?? 0
  const avgSeconds = games > 0 && totalMinutes > 0 ? (totalMinutes * 60) / games : null

  return (
    <>
      {avgSeconds != null && (
        <p className="history-summary mono">
          {/* ไม่ต่อคำว่า "นาที" ท้าย mm:ss เพราะ "14:32 นาที" อ่านแล้วเข้าใจว่า
              14 นาที 32 อะไรไม่รู้ — เวลารวมเป็นนาทีเต็มจึงต่อหน่วยได้ */}
          {games} เกม · เฉลี่ยเกมละ {mmss(avgSeconds)} (นาที:วินาที) · รวม{' '}
          {totalMinutes} นาที
        </p>
      )}
      {remaining > 0 && (
        <p className="panel-hint">
          แสดง {history.length} จาก {games} เกมล่าสุด
        </p>
      )}

      <div className="history-item history-head" aria-hidden="true">
        <span className="history-pos">#</span>
        <span className="history-time">เวลา</span>
        <span className="history-court">คอร์ต</span>
        <span className="history-teams">ผู้เล่น</span>
        <span className="history-duration">ใช้เวลา</span>
      </div>

      <ul className="history-list">
        {history.map((h, i) => (
          <li key={h.id} className="history-item">
            {/* เลขเกมจริงของวัน ไม่ใช่ตำแหน่งแถว — ลิสต์เรียงใหม่สุดขึ้นก่อน
                ถ้านับ 1..N จากบนจะอ่านเหมือนเป็นเกมแรก ๆ ของวันทั้งที่เป็นเกมท้าย */}
            <span className="history-pos mono">{games - i}</span>
            <span className="history-time mono">
              {h.startTime && `${h.startTime}–`}
              {h.time}
            </span>
            <span className="history-court">{h.courtName}</span>
            <span className="history-teams">
              {h.teamA.join(' + ')} <span className="vs-inline">vs</span> {h.teamB.join(' + ')}
            </span>
            {h.durationSeconds != null && (
              <span className="history-duration mono" title="เวลาที่ใช้เล่นเกมนี้">
                {mmss(h.durationSeconds)}
              </span>
            )}
          </li>
        ))}
      </ul>

      {remaining > 0 && onLoadMore && (
        <div className="history-more">
          <AsyncButton className="btn-ghost" busyLabel="กำลังโหลด..." onClick={onLoadMore}>
            โหลดเพิ่ม (เหลืออีก {remaining} เกม)
          </AsyncButton>
        </div>
      )}
    </>
  )
}
