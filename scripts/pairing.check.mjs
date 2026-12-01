import assert from 'node:assert'
import { pickNextMatch, pairKey, repeatGroupReason } from '../src/utils/pairing.js'
import { computeBilling, splitShares } from '../src/utils/billing.js'
import { buildDayReport, reportColumns, reportCopyText } from '../src/utils/report.js'
import { mmss } from '../src/utils/date.js'
const P = (id, skill, g = 0) => ({ id, skill, gamesPlayed: g, queuedAt: id })
const sum = (t) => t.reduce((s, p) => s + p.skill, 0)
// sequential: balanced split of first 4 (3+1 vs 2+2 -> gap 0)
let m = pickNextMatch([P(1, 3), P(2, 2), P(3, 2), P(4, 1), P(5, 3, 5)])
assert.equal(Math.abs(sum(m.teamA) - sum(m.teamB)), 0)
assert.deepEqual([...m.teamA, ...m.teamB].map((p) => p.id).sort(), [1, 2, 3, 4])
assert.equal(pickNextMatch([P(1, 1), P(2, 1), P(3, 1)]), null)
// rotate: avoid repeat partner 1&2
const stats = new Map([[pairKey(1, 2), { together: 3, against: 0 }]])
m = pickNextMatch([P(1, 2), P(2, 2), P(3, 2), P(4, 2)], { mode: 'rotate', pairStats: stats })
assert.ok(!m.teamA.some((p) => p.id === 1) || !m.teamA.some((p) => p.id === 2))
// rest rule: just-played players wait while >= 4 rested are available
const ids = (m) => [...m.teamA, ...m.teamB].map((p) => p.id).sort((x, y) => x - y)
const fresh = [P(1, 2, 3), P(2, 2, 3), P(3, 2, 3), P(4, 2, 3)]
const tired = [5, 6, 7, 8].map((i) => ({ ...P(i, 2, 1), rested: false }))
assert.deepEqual(ids(pickNextMatch([...tired, ...fresh])), [1, 2, 3, 4])
assert.deepEqual(ids(pickNextMatch([...tired, ...fresh], { mode: 'rotate', pairStats: stats })), [1, 2, 3, 4])
// fewer than 4 rested: take all rested, fill from tired — must not crash when the rested one has more games
m = pickNextMatch([{ ...P(9, 2, 6) }, ...tired], { mode: 'rotate', pairStats: stats })
assert.ok(ids(m).includes(9) && ids(m).length === 4)
// forceRest: false — the same input that answers with the rested four now goes to
// the four with fewer games instead. This contrast is the whole point of the switch,
// and it is independent of the mode, so assert it for both.
for (const mode of ['sequential', 'rotate']) {
  const opts = { mode, pairStats: stats }
  assert.deepEqual(ids(pickNextMatch([...tired, ...fresh], opts)), [1, 2, 3, 4])
  assert.deepEqual(ids(pickNextMatch([...tired, ...fresh], { ...opts, forceRest: false })), [5, 6, 7, 8])
}
// the switch is also honoured before any pair history exists (first game of the day)
assert.deepEqual(ids(pickNextMatch([...tired, ...fresh], { forceRest: false })), [5, 6, 7, 8])
// rotate still avoids repeat partners with the rest rule off: 1&2 played together 3 times
m = pickNextMatch([P(1, 2), P(2, 2), P(3, 2), P(4, 2)], {
  mode: 'rotate',
  pairStats: stats,
  forceRest: false,
})
assert.ok(!m.teamA.some((p) => p.id === 1) || !m.teamA.some((p) => p.id === 2))

// rest rule, filling from the four who just finished the SAME game: they rested exactly
// as long as each other, so queue order between them is meaningless (finish_match hands
// out queue_seq in table-row order, the same order every time). Breaking that tie by
// queuedAt sent the same two people straight back on every game — simulated 10 players
// on 2 courts: 11 games vs 6, and those two shared every court. Fewer games must win the
// tie instead (1,2 have 6 games, 3,4 have 5 — queue order alone would take 1,2).
const R1 = { ...P(21, 2, 5) }
const R2 = { ...P(22, 2, 5) }
const sameGame = (id, g) => ({ ...P(id, 2, g), queuedAt: 10 + id, rested: false, lastEndedAt: 100 })
const justDone = [sameGame(1, 6), sameGame(2, 6), sameGame(3, 5), sameGame(4, 5)]
for (const mode of ['sequential', 'rotate']) {
  assert.deepEqual(ids(pickNextMatch([R1, R2, ...justDone], { mode, pairStats: stats })), [3, 4, 21, 22])
}
// ...and with games equal, rotate picks from the tie by pair freshness: 1 and 2 have
// already partnered both rested players, so 3 and 4 go even though they queue later
const evenDone = [1, 2, 3, 4].map((i) => sameGame(i, 5))
const stale = new Map([1, 2].flatMap((i) => [21, 22].map((r) => [pairKey(i, r), { together: 2, against: 1 }])))
assert.deepEqual(ids(pickNextMatch([R1, R2, ...evenDone], { mode: 'rotate', pairStats: stale })), [3, 4, 21, 22])
// the tie never overrides "longest resting": 5 came off earlier, so 5 goes despite 9 games
const earlier = { ...P(5, 2, 9), rested: false, lastEndedAt: 50 }
m = pickNextMatch([R1, R2, earlier, ...evenDone], { mode: 'rotate', pairStats: stale })
assert.ok([5, 21, 22].every((id) => ids(m).includes(id)))

// everyone waiting fits on the free courts (8 players, both courts free): rest and games
// cannot change who plays, only who plays with whom — so the two foursomes must mix.
// With one free court the rest rule still sends the longer-rested group as a block.
const groupX = [1, 2, 3, 4].map((i) => ({ ...P(i, 2, 3), rested: false, lastEndedAt: 100 }))
const groupY = [5, 6, 7, 8].map((i) => ({ ...P(i, 2, 2), rested: false, lastEndedAt: 200 }))
const within = new Map(
  [[1, 2, 3, 4], [5, 6, 7, 8]].flatMap((g) =>
    g.flatMap((a, i) => g.slice(i + 1).map((b) => [pairKey(a, b), { together: 2, against: 4 }])),
  ),
)
const eight = [...groupX, ...groupY]
assert.deepEqual(ids(pickNextMatch(eight, { mode: 'rotate', pairStats: within })), [1, 2, 3, 4])
const mixed = ids(pickNextMatch(eight, { mode: 'rotate', pairStats: within, freeCourts: 2 }))
assert.equal(mixed.filter((id) => id <= 4).length, 2)

// repeat-group warning: say WHY the four who just played together are coming back, and
// only when something can be done about it — a warning on every pick would be ignored
const warn = (players, opts) => repeatGroupReason(players, { mode: 'rotate', pairStats: within, ...opts })
// 12 players on 2 courts: the rest rule narrows eight waiting down to one whole foursome
assert.equal(warn(eight, { busyCourts: 1 }), 'rest')
// rest off, the same foursome may still come (fewer games) but the rest rule is not why
assert.equal(warn(eight, { busyCourts: 1, forceRest: false }), null)
// both courts free: everyone plays now, the pick mixes, nothing to warn about
assert.equal(warn(eight, { freeCourts: 2 }), null)
// 8 players, other court still playing: only the four who just finished are free
assert.equal(warn(groupY, { busyCourts: 1 }), 'wait')
assert.equal(warn(groupY, { busyCourts: 1, mode: 'variety' }), 'wait')
assert.equal(warn(groupY, { busyCourts: 0 }), null) // nothing to wait for
// not the same group: four whose last games were different matches
assert.equal(warn([groupX[0], groupX[1], groupY[0], groupY[1]], { busyCourts: 1 }), null)
// sequential repeats groups by design; the first game of the day has no group to repeat
assert.equal(warn(groupY, { busyCourts: 1, mode: 'sequential' }), null)
assert.equal(warn([1, 2, 3, 4].map((i) => P(i, 2)), { busyCourts: 1 }), null)

// billing: absent and non-paying excluded from the divisor, resting still pays
const who = [{ id: 'w', status: 'waiting' }, { id: 'r', status: 'resting' }, { id: 'a', status: 'absent' }, { id: 'x', status: 'playing', paying: false }]
const bill = computeBilling({ players: who, courts: [{ hours: 2 }, { hours: '1.5' }], billing: { hourlyRate: '200', shuttlePrice: '80', shuttleCount: '3' } })
assert.deepEqual([bill.total, bill.payerCount, bill.perPerson, bill.splitMode], [940, 2, 470, 'equal'])
assert.deepEqual([...bill.shares], [['w', 470], ['r', 470]])

// split by games: the whole total in proportion to games played (= price per game x own games).
// 1,110 over 20 player-games (5 games x 4) -> 55.5 a game: 6 games pay 333, 2 games pay 111.
// Someone who came but never played pays 0; absent and non-paying stay out of the divisor.
const day = [
  { id: 'nont', status: 'waiting', gamesPlayed: 6 },
  { id: 'em', status: 'waiting', gamesPlayed: 6 },
  { id: 'dream', status: 'resting', gamesPlayed: 6 },
  { id: 'fah', status: 'waiting', gamesPlayed: 2 },
  { id: 'late', status: 'waiting', gamesPlayed: 0 },
  { id: 'gone', status: 'absent', gamesPlayed: 0 },
  { id: 'guest', status: 'waiting', gamesPlayed: 4, paying: false },
]
const byGames = splitShares({ players: day, total: 1110, splitMode: 'games' })
assert.deepEqual([byGames.payerGames, byGames.perGame, byGames.perPerson], [20, 55.5, null])
assert.deepEqual([byGames.shares.get('nont'), byGames.shares.get('fah'), byGames.shares.get('late')], [333, 111, 0])
assert.ok(!byGames.shares.has('gone') && !byGames.shares.has('guest'))
assert.equal([...byGames.shares.values()].reduce((a, b) => a + b, 0), 1110) // nothing lost or invented
// the same people split equally: 5 payers, 222 each, games don't matter
const equal = splitShares({ players: day, total: 1110, splitMode: 'equal' })
assert.deepEqual([equal.payerCount, equal.perPerson, equal.shares.get('late')], [5, 222, 222])
// no game finished yet: everybody 0 — not a division by zero
const none = splitShares({ players: day.map((p) => ({ ...p, gamesPlayed: 0 })), total: 1110, splitMode: 'games' })
assert.deepEqual([none.perGame, Math.max(...none.shares.values())], [0, 0])
// computeBilling passes the mode through to the same split
assert.equal(computeBilling({ players: day, courts: [{ hours: 2 }], billing: { hourlyRate: '300', shuttlePrice: '85', shuttleCount: '6' }, splitMode: 'games' }).shares.get('nont'), 333)

// variety: partner freshness wins outright, so the pair that has played together
// must be split even when that means reaching past the head of the queue
const vStats = new Map([
  [pairKey(1, 2), { together: 5, against: 0 }],
  [pairKey(3, 4), { together: 5, against: 0 }],
])
m = pickNextMatch([P(1, 2), P(2, 2), P(3, 2), P(4, 2)], { mode: 'variety', pairStats: vStats })
const together = (x, y) => [m.teamA, m.teamB].some((t) => t.some((p) => p.id === x) && t.some((p) => p.id === y))
assert.ok(!together(1, 2) && !together(3, 4))
// the force-rest switch must not change anything in this mode
const varietyIds = (fr) =>
  ids(pickNextMatch([...tired, ...fresh], { mode: 'variety', pairStats: stats, forceRest: fr }))
assert.deepEqual(varietyIds(true), varietyIds(false))

// variety must still not starve anyone: a player who has partnered everyone costs a
// repeat penalty every time, so without a hard cap the weighted score skips them
// forever (a simulated 8-player, 20-game day left them on 0). The cap is a forced
// inclusion, NOT a pool filter — filtering stops binding once only one player is
// behind, because the pool then falls under four and has to be widened again.
const starved = [
  { ...P(1, 2, 0) },
  ...[2, 3, 4, 5, 6, 7, 8].map((i) => P(i, 2, 9)),
]
const far = new Map([2, 3, 4, 5, 6, 7, 8].map((i) => [pairKey(1, i), { together: 4, against: 4 }]))
assert.ok(ids(pickNextMatch(starved, { mode: 'variety', pairStats: far })).includes(1))

// report: a closed day must read the frozen totals, an open day the live ones —
// the PDF and the PNG share this one model, so a slip here shows up in both
const REP = {
  players: [
    { id: 'ae', name: 'Ae', status: 'waiting', gamesPlayed: 5, minutesPlayed: 60 },
    { id: 'bee', name: 'Bee', status: 'waiting', gamesPlayed: 2, minutesPlayed: 20 },
    { id: 'cee', name: 'Cee', status: 'absent', gamesPlayed: 0, minutesPlayed: 0 },
  ],
  summary: { finishedGames: 7, totalPlayMinutes: 80 },
  billing: { total: 999, splitMode: 'equal', perPerson: 499.5, payerCount: 2, shares: new Map([['ae', 499.5], ['bee', 499.5]]) },
  clubName: 'ก๊วนทดสอบ',
}
const openDay = { playDate: '2026-09-26', status: 'playing', startTime: '19:00:00', endTime: '21:00:00', venueName: 'สนาม A', finals: {} }
const frozen = { totalFee: 500, perPerson: 250, payerCount: 2 }

let rep = buildDayReport({ ...REP, day: openDay })
assert.equal(rep.tiles[2].value, '999 บาท') // ยังไม่จบ = ยอดสด
assert.deepEqual(rep.rows.map((r) => r.name), ['Ae', 'Bee']) // absent ไม่อยู่ในรายงาน
assert.deepEqual(rep.rows.map((r) => r.pos), [1, 2])
assert.ok(rep.notes.some((n) => n.includes('ไม่มา')) && rep.notes.some((n) => n.includes('ยังไม่จบ')))

rep = buildDayReport({ ...REP, day: { ...openDay, status: 'done', finals: frozen } })
assert.equal(rep.tiles[2].value, '500 บาท') // จบแล้ว = ยอดที่ freeze ไว้
assert.equal(rep.tiles[3].value, '250 บาท')
assert.ok(!rep.notes.some((n) => n.includes('ยังไม่จบ')))
// ทุกคอลัมน์ต้องมีค่าในทุกแถว ไม่งั้น PDF กับรูปจะมีช่องว่างโผล่
assert.ok(reportColumns(rep).every((c) => rep.rows.every((r) => r[c.key] !== undefined)))
assert.ok(!reportColumns(rep).some((c) => c.key === 'amount')) // หารเท่ากัน: ช่อง "คนละ" บอกแล้ว ไม่ต้องมีคอลัมน์ยอด

// หารตามเกม + จบวันแล้ว: ยอดรายคนคิดจากยอดรวมที่ล็อกไว้ (500) ไม่ใช่ยอดสด (999)
// Ae 5 เกม Bee 2 เกม = 7 ส่วน → เกมละ 71.43 · ต้องมีคอลัมน์ยอดรายคน และช่องสุดท้ายเป็น "เกมละ"
rep = buildDayReport({ ...REP, day: { ...openDay, status: 'done', splitMode: 'games', finals: frozen } })
assert.equal(rep.splitMode, 'games')
assert.deepEqual([rep.tiles[3].label, rep.tiles[3].value], ['เกมละ ต่อคน', '71.43 บาท'])
assert.deepEqual(rep.rows.map((r) => r.amount), ['357.14', '142.86'])
assert.ok(reportColumns(rep).some((c) => c.key === 'amount'))
assert.ok(reportColumns(rep).every((c) => rep.rows.every((r) => r[c.key] !== undefined)))
assert.ok(rep.notes.some((n) => n.includes('หารตามจำนวนเกม')))
// ข้อความสรุปสำหรับก๊อปเข้า LINE: โหมดตามเกมต้องมีรายชื่อพร้อมยอดรายคน และโหมดเท่ากันต้องมียอดต่อคน
const copyByGames = reportCopyText(rep)
assert.ok(copyByGames.includes('สรุปก๊วนทดสอบ') && copyByGames.includes('357.14 บาท') && copyByGames.includes('142.86 บาท'))
const copyEqual = reportCopyText(buildDayReport({ ...REP, day: { ...openDay, status: 'done', finals: frozen } }))
assert.ok(copyEqual.includes('คนละ: 250 บาท') && copyEqual.includes('1. Ae — 5 เกม'))

// court clock: a game left running past an hour must read as hours, not "264:50"
assert.equal(mmss(13), '00:13')
assert.equal(mmss(59 * 60 + 59), '59:59')
assert.equal(mmss(3600), '1:00:00')
assert.equal(mmss(264 * 60 + 50), '4:24:50')
assert.equal(mmss(null), null)

console.log('pairing ok')
