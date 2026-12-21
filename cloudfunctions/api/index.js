// 返回 { success, data } 或 { success: false, code, message }

const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

const COL_ROOMS = 'rooms'
const COL_MEMBERS = 'room_members'
const COL_LOGS = 'transfer_logs'
const COLLECTIONS = [COL_ROOMS, COL_MEMBERS, COL_LOGS]

const LIMIT = { score: 99999, nick: 12, roomName: 20 }
const MAX_EXPORT = 3000
const PAGE_MAX = 100

// 闲置 6 小时自动结束，不可修改
const IDLE_HOURS = 6
const HOUR_MS = 3600 * 1000

const COLLECTION_HINT =
  '数据库集合未创建：请到「云开发 → 数据库」新建 rooms、room_members、transfer_logs 三个集合，权限选「所有用户不可读写」'

/* ---------------- 基础工具 ---------------- */

function ok(data) {
  return { success: true, data: data || {} }
}

function bad(code, message) {
  return { success: false, code: code, message: message }
}

function errCode(err) {
  return Number((err && (err.errCode || err.code)) || 0)
}

function errText(err) {
  return String((err && (err.errMsg || err.message)) || '')
}

function isCollectionMissing(err) {
  const msg = errText(err)
  return (
    errCode(err) === -502005 ||
    msg.indexOf('collection not exist') > -1 ||
    msg.indexOf('DATABASE_COLLECTION_NOT_EXIST') > -1
  )
}

function isDuplicate(err) {
  const msg = errText(err)
  return msg.indexOf('duplicate key') > -1 || msg.indexOf('E11000') > -1 || msg.indexOf('Duplicated') > -1
}

function cleanText(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .slice(0, max)
}

function randomNick() {
  return '玩家' + String(Math.floor(1000 + Math.random() * 9000))
}

function toMs(value) {
  if (!value) return 0
  const d = value instanceof Date ? value : new Date(value)
  return isNaN(d.getTime()) ? 0 : d.getTime()
}

/* ---------------- 房间与成员 ---------------- */

async function loadRoom(roomId) {
  try {
    const res = await db.collection(COL_ROOMS).doc(roomId).get()
    return (res && res.data) || null
  } catch (err) {
    if (isCollectionMissing(err)) throw new Error('COLLECTION_MISSING')
    return null
  }
}

async function findRoomByNo(roomNo) {
  const res = await db.collection(COL_ROOMS).where({ roomNo: roomNo }).limit(1).get()
  return (res && res.data && res.data[0]) || null
}

async function loadMembers(roomId) {
  const res = await db
    .collection(COL_MEMBERS)
    .where({ roomId: roomId })
    .orderBy('joinTime', 'asc')
    .limit(PAGE_MAX)
    .get()
  return (res && res.data) || []
}

/** 按流水重算每人分数：接收 +，转出 −。历史脏数据以这里为准 */
async function tallyScores(roomId) {
  const map = {}
  let skip = 0
  for (let i = 0; i < 20; i++) {
    const res = await db
      .collection(COL_LOGS)
      .where({ roomId: roomId })
      .orderBy('createTime', 'asc')
      .skip(skip)
      .limit(PAGE_MAX)
      .get()
    const rows = (res && res.data) || []
    rows.forEach((row) => {
      const score = Number(row.score) || 0
      if (row.fromOpenid) map[row.fromOpenid] = (map[row.fromOpenid] || 0) - score
      if (row.toOpenid) map[row.toOpenid] = (map[row.toOpenid] || 0) + score
    })
    if (rows.length < PAGE_MAX) break
    skip += PAGE_MAX
  }
  return map
}

/** 用汇总值覆盖成员分数，并把不一致的写回数据库 */
async function syncScores(members, scoreMap) {
  const views = members.map(memberView)
  const fixes = []
  views.forEach((v) => {
    const right = scoreMap[v.openid] || 0
    if (v.currentScore !== right) {
      v.currentScore = right
      fixes.push(v.openid)
    }
  })
  if (fixes.length) {
    await Promise.all(
      members
        .filter((m) => fixes.indexOf(m.openid) >= 0)
        .map((m) =>
          db
            .collection(COL_MEMBERS)
            .doc(m._id)
            .update({ data: { currentScore: scoreMap[m.openid] || 0 } })
            .catch(() => {})
        )
    )
  }
  return views
}

async function findMember(roomId, openid) {
  const res = await db
    .collection(COL_MEMBERS)
    .where({ roomId: roomId, openid: openid })
    .limit(1)
    .get()
  return (res && res.data && res.data[0]) || null
}

/**
 * 闲置调度：以「最后一条记录时间」为基准，没有记录时以创建时间为基准，固定 6 小时。
 * 老房间即使是别的时长，也统一按 6 小时重算。
 */
function scheduleOf(room) {
  const lastActiveMs = toMs(room.lastActiveTime) || toMs(room.createTime) || Date.now()
  const expireMs = lastActiveMs + IDLE_HOURS * HOUR_MS
  return { hours: IDLE_HOURS, lastActiveMs: lastActiveMs, expireMs: expireMs }
}

/**
 * 惰性结算：不装定时器，任何人（含创建人、成员、导出页）读房间时顺手判断一次。
 * 到期就把 status 置 1，closeTime 取「到期那一刻」而不是「被发现的时刻」，
 * 这样导出的结束时间是准确的。
 */
async function settle(room) {
  if (!room || Number(room.status) === 1) {
    return { autoClosed: false, room: room, schedule: scheduleOf(room || {}) }
  }

  const schedule = scheduleOf(room)

  // 补齐调度字段，只在和库里不一致时写一次，避免每次读都产生写操作
  const needPatch =
    toMs(room.expireAt) !== schedule.expireMs ||
    Number(room.expireHours) !== schedule.hours ||
    !room.lastActiveTime

  if (Date.now() < schedule.expireMs) {
    if (needPatch) {
      const patch = {
        expireHours: schedule.hours,
        lastActiveTime: new Date(schedule.lastActiveMs),
        expireAt: new Date(schedule.expireMs)
      }
      try {
        await db.collection(COL_ROOMS).doc(room._id).update({ data: patch })
      } catch (err) {}
      Object.assign(room, patch)
    }
    return { autoClosed: false, room: room, schedule: schedule }
  }

  const patch = {
    status: 1,
    closeReason: 'auto',
    closeTime: new Date(schedule.expireMs),
    expireHours: schedule.hours,
    lastActiveTime: new Date(schedule.lastActiveMs),
    expireAt: new Date(schedule.expireMs)
  }
  try {
    await db.collection(COL_ROOMS).doc(room._id).update({ data: patch })
  } catch (err) {}
  Object.assign(room, patch)
  return { autoClosed: true, room: room, schedule: schedule }
}

function memberView(m) {
  return {
    _id: m._id,
    openid: m.openid,
    nickName: m.nickName || '成员',
    avatarUrl: m.avatarUrl || '',
    currentScore: Number(m.currentScore) || 0,
    joinTime: m.joinTime || null
  }
}

function roomView(room) {
  return {
    _id: room._id,
    roomNo: room.roomNo || '',
    roomName: room.roomName || '好友记分房',
    creatorOpenid: room.creatorOpenid || '',
    status: Number(room.status) || 0,
    closeReason: room.closeReason || '',
    createTime: room.createTime || null,
    closeTime: room.closeTime || null
  }
}

/* ---------------- 动作 ---------------- */

const actions = {}

/** 创建房间 */
actions.createRoom = async (event, openid) => {
  const nickName = cleanText(event.nickName, LIMIT.nick) || randomNick()

  const avatarUrl = String(event.avatarUrl || '').slice(0, 512)
  const roomName = cleanText(event.roomName, LIMIT.roomName) || '好友记分房'
  const now = new Date()

  // 集合缺失时先尝试自动建，建不了就给出照做的提示
  for (const name of [COL_ROOMS, COL_MEMBERS]) {
    try {
      await db.collection(name).count()
    } catch (err) {
      if (!isCollectionMissing(err)) {
        return bad('DB_ERROR', '数据库读取失败（' + errCode(err) + '），请检查云开发是否正常')
      }
      try {
        if (typeof db.createCollection === 'function') await db.createCollection(name)
        await db.collection(name).count()
      } catch (err2) {
        return bad('COLLECTION_MISSING', COLLECTION_HINT)
      }
    }
  }

  let roomId = ''
  let roomNo = ''

  for (let i = 0; i < 8; i++) {
    const candidate = String(Math.floor(100000 + Math.random() * 900000))

    const exist = await db.collection(COL_ROOMS).where({ roomNo: candidate }).count()
    if ((exist && exist.total) > 0) continue

    try {
      const added = await db.collection(COL_ROOMS).add({
        data: {
          roomNo: candidate,
          creatorOpenid: openid,
          roomName: roomName,
          status: 0,
          createTime: now,
          closeTime: null,
          closeReason: '',
          lastActiveTime: now,
          expireHours: IDLE_HOURS,
          expireAt: new Date(now.getTime() + IDLE_HOURS * HOUR_MS)
        }
      })
      roomId = added._id
      roomNo = candidate
      break
    } catch (err) {
      if (isDuplicate(err)) continue
      if (isCollectionMissing(err)) return bad('COLLECTION_MISSING', COLLECTION_HINT)
      return bad('ROOM_CREATE_FAILED', '房间创建失败（' + errCode(err) + '），请稍后重试')
    }
  }

  if (!roomId) return bad('ROOM_NO_BUSY', '房间号生成繁忙，请稍后重试')

  try {
    await db.collection(COL_MEMBERS).add({
      data: {
        roomId: roomId,
        openid: openid,
        nickName: nickName,
        avatarUrl: avatarUrl,
        currentScore: 0,
        joinTime: now
      }
    })
  } catch (err) {
    // 成员写入失败就回收房间，避免留下打不开的空房间
    try {
      await db.collection(COL_ROOMS).doc(roomId).remove()
    } catch (e) {}
    if (isCollectionMissing(err)) return bad('COLLECTION_MISSING', COLLECTION_HINT)
    return bad('MEMBER_CREATE_FAILED', '成员记录写入失败（' + errCode(err) + '），请稍后重试')
  }

  return ok({ roomId: roomId, roomNo: roomNo, roomName: roomName, status: 0, nickName: nickName })
}

/** 按房间号加入 */
actions.joinRoom = async (event, openid) => {
  const roomNo = cleanText(event.roomNo, 6)
  if (!/^\d{6}$/.test(roomNo)) return bad('INVALID_ROOM_NO', '请输入 6 位数字房间号')

  let room = null
  try {
    room = await findRoomByNo(roomNo)
  } catch (err) {
    if (isCollectionMissing(err)) return bad('COLLECTION_MISSING', COLLECTION_HINT)
    return bad('DB_ERROR', '房间查询失败（' + errCode(err) + '），请稍后重试')
  }
  if (!room) return bad('ROOM_NOT_FOUND', '房间号不存在，请核对后重试')

  const settled = await settle(room)
  room = settled.room

  const existing = await findMember(room._id, openid)
  const nickName = cleanText(event.nickName, LIMIT.nick)
  const avatarUrl = String(event.avatarUrl || '').slice(0, 512)

  if (existing) {
    // 已在房间里：同步最新昵称头像，不重复插入
    const patch = {}
    if (nickName && nickName !== existing.nickName) patch.nickName = nickName
    if (avatarUrl && avatarUrl !== existing.avatarUrl) patch.avatarUrl = avatarUrl
    if (Object.keys(patch).length) {
      try {
        await db.collection(COL_MEMBERS).doc(existing._id).update({ data: patch })
      } catch (err) {}
    }
    return ok({
      roomId: room._id,
      roomNo: room.roomNo,
      roomName: room.roomName,
      status: room.status,
      nickName: patch.nickName || existing.nickName || nickName
    })
  }

  if (Number(room.status) === 1) {
    // 已结束的房间也允许看，只是不能记分
    return ok({
      roomId: room._id,
      roomNo: room.roomNo,
      roomName: room.roomName,
      status: 1,
      joined: false,
      closed: true,
      nickName: ''
    })
  }

  const finalNick = nickName || randomNick()

  try {
    await db.collection(COL_MEMBERS).add({
      data: {
        roomId: room._id,
        openid: openid,
        nickName: finalNick,
        avatarUrl: avatarUrl,
        currentScore: 0,
        joinTime: new Date()
      }
    })
  } catch (err) {
    return bad('MEMBER_CREATE_FAILED', '加入房间失败（' + errCode(err) + '），请稍后重试')
  }

  return ok({
    roomId: room._id,
    roomNo: room.roomNo,
    roomName: room.roomName,
    status: room.status,
    nickName: finalNick
  })
}

/** 房间详情：房间 + 成员 + 身份 */
actions.roomDetail = async (event, openid) => {
  const roomId = String(event.roomId || '')
  if (!roomId) return bad('INVALID_PARAM', '房间参数缺失')

  let room = null
  try {
    room = await loadRoom(roomId)
  } catch (err) {
    return bad('COLLECTION_MISSING', COLLECTION_HINT)
  }
  if (!room) return bad('ROOM_NOT_FOUND', '房间不存在或已被删除')

  const settled = await settle(room)
  room = settled.room

  let members = []
  try {
    members = await loadMembers(roomId)
  } catch (err) {
    return bad('DB_ERROR', '成员读取失败（' + errCode(err) + '），请检查数据库配置')
  }

  const isCreator = room.creatorOpenid === openid
  const isMember = members.some((m) => m.openid === openid)
  if (!isMember && !isCreator) {
    return bad('NOT_MEMBER', '你还不在这个房间里，请先用房间号加入')
  }

  // 汇总失败时保持库里的分数，绝不能清成 0
  let scoreMap = null
  try {
    scoreMap = await tallyScores(roomId)
  } catch (err) {
    scoreMap = null
  }

  return ok({
    openid: openid,
    isCreator: isCreator,
    isMember: isMember,
    isClosed: Number(room.status) === 1,
    autoClosed: settled.autoClosed,
    serverTime: Date.now(),
    room: roomView(room),
    members: scoreMap ? await syncScores(members, scoreMap) : members.map(memberView)
  })
}

/** 流水：分页（倒序）或全量（正序） */
actions.listLogs = async (event, openid) => {
  const roomId = String(event.roomId || '')
  if (!roomId) return bad('INVALID_PARAM', '房间参数缺失')

  const member = await findMember(roomId, openid)
  if (!member) return bad('NOT_MEMBER', '你还不在这个房间里，请先加入')

  try {
    if (event.all) {
      const logs = []
      let skip = 0
      while (logs.length < MAX_EXPORT) {
        const res = await db
          .collection(COL_LOGS)
          .where({ roomId: roomId })
          .orderBy('createTime', 'asc')
          .skip(skip)
          .limit(PAGE_MAX)
          .get()
        const rows = (res && res.data) || []
        logs.push.apply(logs, rows)
        if (rows.length < PAGE_MAX) break
        skip += PAGE_MAX
      }
      return ok({ logs: logs, hasMore: false, total: logs.length })
    }

    const size = Math.min(Math.max(Number(event.size) || 20, 1), PAGE_MAX)
    // 游标分页：skip 在有新记录插入时会漂移导致漏读，改用「早于某时刻」
    const before = Number(event.before) || 0
    const where = { roomId: roomId }
    if (before > 0) where.createTime = _.lte(new Date(before))

    const res = await db
      .collection(COL_LOGS)
      .where(where)
      .orderBy('createTime', 'desc')
      .limit(size + 1)
      .get()

    const rows = (res && res.data) || []
    const hasMore = rows.length > size
    return ok({ logs: hasMore ? rows.slice(0, size) : rows, hasMore: hasMore })
  } catch (err) {
    if (isCollectionMissing(err)) return bad('COLLECTION_MISSING', COLLECTION_HINT)
    return bad('DB_ERROR', '流水读取失败（' + errCode(err) + '），请稍后重试')
  }
}

/** 我参与的房间 */
actions.myRooms = async (event, openid) => {
  let members = []
  try {
    const res = await db
      .collection(COL_MEMBERS)
      .where({ openid: openid })
      .orderBy('joinTime', 'desc')
      .limit(PAGE_MAX)
      .get()
    members = (res && res.data) || []
  } catch (err) {
    if (isCollectionMissing(err)) return bad('COLLECTION_MISSING', COLLECTION_HINT)
    return bad('DB_ERROR', '房间列表读取失败，请稍后重试')
  }

  if (!members.length) return ok({ list: [], serverTime: Date.now() })

  const roomIds = members.map((m) => m.roomId).filter(Boolean)
  const chunks = []
  for (let i = 0; i < roomIds.length; i += 20) chunks.push(roomIds.slice(i, i + 20))

  let rooms = []
  try {
    const groups = await Promise.all(
      chunks.map((ids) =>
        db
          .collection(COL_ROOMS)
          .where({ _id: _.in(ids) })
          .limit(20)
          .get()
          .then((r) => (r && r.data) || [])
          .catch(() => [])
      )
    )
    groups.forEach((g) => {
      rooms = rooms.concat(g)
    })
  } catch (err) {
    rooms = []
  }

  const roomMap = {}
  rooms.forEach((r) => {
    roomMap[r._id] = r
  })

  const list = []
  let settled = 0
  for (const m of members) {
    const room = roomMap[m.roomId]
    if (!room) continue
    // 列表页也要顺手结算，否则首页会一直显示「进行中」
    if (Number(room.status) !== 1 && settled < 30) {
      settled++
      const result = await settle(room)
      roomMap[room._id] = result.room
    }
    const current = roomMap[room._id]
    list.push({
      member: memberView(m),
      room: roomView(current)
    })
  }

  // 分数以流水为准，列表与房间页才不会对不上
  for (let i = 0; i < list.length; i += 5) {
    await Promise.all(
      list.slice(i, i + 5).map((item) =>
        tallyScores(item.room._id)
          .then((map) => {
            item.member.currentScore = map[item.member.openid] || 0
          })
          .catch(() => {})
      )
    )
  }

  return ok({ list: list, serverTime: Date.now() })
}

/** 记一笔：分数变更只在服务端做 */
actions.addTransfer = async (event, openid) => {
  const roomId = String(event.roomId || '')
  const fromOpenid = String(event.fromOpenid || '')
  const toOpenid = String(event.toOpenid || '')
  const score = Number(event.score)

  if (!roomId) return bad('INVALID_ROOM', '房间信息缺失，请返回重进')
  if (!fromOpenid || !toOpenid) return bad('INVALID_MEMBER', '请选择转出人和接收人')
  if (fromOpenid === toOpenid) return bad('SAME_MEMBER', '转出人和接收人不能是同一人')
  if (!Number.isInteger(score) || score <= 0) return bad('INVALID_SCORE', '请输入大于 0 的整数分数')
  if (score > LIMIT.score) return bad('SCORE_TOO_LARGE', '单次分数不能超过 ' + LIMIT.score)

  let room = null
  try {
    room = await loadRoom(roomId)
  } catch (err) {
    return bad('COLLECTION_MISSING', COLLECTION_HINT)
  }
  if (!room) return bad('ROOM_NOT_FOUND', '房间不存在或已被删除')

  const settled = await settle(room)
  if (Number(settled.room.status) === 1) {
    if (settled.autoClosed) {
      return bad(
        'ROOM_EXPIRED',
        '房间已超过 ' + settled.schedule.hours + ' 小时没有新记录，自动结束记分。如需继续，请新建一个房间。'
      )
    }
    return bad('ROOM_CLOSED', '房间已结束记分，不能再新增记录')
  }

  const members = await loadMembers(roomId)
  if (!members.some((m) => m.openid === openid)) {
    return bad('NOT_MEMBER', '你不在该房间中，请先加入房间')
  }

  const fromMember = members.filter((m) => m.openid === fromOpenid)[0]
  const toMember = members.filter((m) => m.openid === toOpenid)[0]
  if (!fromMember || !toMember) return bad('MEMBER_NOT_FOUND', '成员已不在房间中，请刷新后重试')
  // 只能记自己名下转出的分数，不提供代记
  if (fromOpenid !== openid) return bad('FORBIDDEN_FROM', '只能记录自己转出的分数')

  const now = new Date()
  const logDoc = {
    roomId: roomId,
    fromOpenid: fromOpenid,
    fromName: fromMember.nickName || '成员',
    toOpenid: toOpenid,
    toName: toMember.nickName || '成员',
    score: score,
    createTime: now
  }

  // 房间活跃时间往后顺延：只要还在记，就不会被自动结束
  const schedulePatch = {
    lastActiveTime: now,
    expireAt: new Date(now.getTime() + settled.schedule.hours * HOUR_MS)
  }

  try {
    const logId = await db.runTransaction(async (transaction) => {
      const fresh = await transaction.collection(COL_ROOMS).doc(roomId).get()
      if (!fresh.data || Number(fresh.data.status) === 1) throw new Error('ROOM_CLOSED')

      await transaction
        .collection(COL_MEMBERS)
        .doc(fromMember._id)
        .update({ data: { currentScore: _.inc(-score) } })
      await transaction
        .collection(COL_MEMBERS)
        .doc(toMember._id)
        .update({ data: { currentScore: _.inc(score) } })
      await transaction.collection(COL_ROOMS).doc(roomId).update({ data: schedulePatch })
      const added = await transaction.collection(COL_LOGS).add({ data: logDoc })
      return added._id
    })
    return ok({ logId: logId })
  } catch (err) {
    if (err && err.message === 'ROOM_CLOSED') {
      return bad('ROOM_CLOSED', '房间已结束记分，不能再新增记录')
    }

    // 事务不可用时的兜底：逐步写入，任一步失败都把已改的分数补回去
    let step = 0
    try {
      await db
        .collection(COL_MEMBERS)
        .doc(fromMember._id)
        .update({ data: { currentScore: _.inc(-score) } })
      step = 1

      await db
        .collection(COL_MEMBERS)
        .doc(toMember._id)
        .update({ data: { currentScore: _.inc(score) } })
      step = 2

      await db.collection(COL_ROOMS).doc(roomId).update({ data: schedulePatch })
      step = 3

      const added = await db.collection(COL_LOGS).add({ data: logDoc })
      return ok({ logId: added._id })
    } catch (err2) {
      if (step >= 2) {
        try {
          await db
            .collection(COL_MEMBERS)
            .doc(toMember._id)
            .update({ data: { currentScore: _.inc(-score) } })
        } catch (e) {}
      }
      if (step >= 1) {
        try {
          await db
            .collection(COL_MEMBERS)
            .doc(fromMember._id)
            .update({ data: { currentScore: _.inc(score) } })
        } catch (e) {}
      }
      return bad('WRITE_FAILED', '记录提交失败，请重试')
    }
  }
}

/** 结束房间（创建人） */
/** 退出房间（非创建人）：只移除自己的成员身份，历史流水保留 */
actions.leaveRoom = async (event, openid) => {
  const roomId = String(event.roomId || '')
  if (!roomId) return bad('INVALID_ROOM', '房间信息缺失')

  let room = null
  try {
    room = await loadRoom(roomId)
  } catch (err) {
    return bad('COLLECTION_MISSING', COLLECTION_HINT)
  }
  if (!room) return bad('ROOM_NOT_FOUND', '房间不存在或已被删除')
  if (room.creatorOpenid === openid) {
    return bad('CREATOR_CANNOT_LEAVE', '房主不能退出房间，请选择结束计分')
  }

  const member = await findMember(roomId, openid)
  if (!member) return ok({ removed: 0 })

  await db.collection(COL_MEMBERS).doc(member._id).remove()
  return ok({ removed: 1 })
}

/** 移出成员（创建人）：只移除成员身份，历史流水保留 */
actions.kickMember = async (event, openid) => {
  const roomId = String(event.roomId || '')
  const targetOpenid = String(event.openid || '')
  if (!roomId || !targetOpenid) return bad('INVALID_PARAM', '参数缺失')

  let room = null
  try {
    room = await loadRoom(roomId)
  } catch (err) {
    return bad('COLLECTION_MISSING', COLLECTION_HINT)
  }
  if (!room) return bad('ROOM_NOT_FOUND', '房间不存在或已被删除')
  if (room.creatorOpenid !== openid) return bad('NOT_CREATOR', '只有房间创建人可以移出成员')
  if (targetOpenid === openid) return bad('CANNOT_KICK_SELF', '不能移出自己')
  if (Number(room.status) === 1) return bad('ROOM_CLOSED', '房间已结束，不能再移出成员')

  const member = await findMember(roomId, targetOpenid)
  if (!member) return ok({ removed: 0 })

  await db.collection(COL_MEMBERS).doc(member._id).remove()
  return ok({ removed: 1 })
}

actions.closeRoom = async (event, openid) => {
  const roomId = String(event.roomId || '')
  if (!roomId) return bad('INVALID_ROOM', '房间信息缺失')

  let room = null
  try {
    room = await loadRoom(roomId)
  } catch (err) {
    return bad('COLLECTION_MISSING', COLLECTION_HINT)
  }
  if (!room) return bad('ROOM_NOT_FOUND', '房间不存在或已被删除')
  if (room.creatorOpenid !== openid) return bad('NOT_CREATOR', '只有房间创建人可以结束房间')
  if (Number(room.status) === 1) {
    return ok({ roomId: roomId, status: 1, closeTime: room.closeTime, closeReason: room.closeReason || '' })
  }

  const closeTime = new Date()
  await db.collection(COL_ROOMS).doc(roomId).update({
    data: { status: 1, closeTime: closeTime, closeReason: 'manual' }
  })
  return ok({ roomId: roomId, status: 1, closeTime: closeTime, closeReason: 'manual' })
}

/** 删除房间（创建人，且已结束） */
actions.deleteRoom = async (event, openid) => {
  const roomId = String(event.roomId || '')
  if (!roomId) return bad('INVALID_ROOM', '房间信息缺失')

  let room = null
  try {
    room = await loadRoom(roomId)
  } catch (err) {
    return bad('COLLECTION_MISSING', COLLECTION_HINT)
  }
  if (!room) return bad('ROOM_NOT_FOUND', '房间不存在或已删除')
  if (room.creatorOpenid !== openid) return bad('NOT_CREATOR', '只有房间创建人可以删除房间')
  if (Number(room.status) !== 1) return bad('ROOM_NOT_CLOSED', '请先结束房间，再删除房间数据')

  try {
    await db.collection(COL_LOGS).where({ roomId: roomId }).remove()
  } catch (err) {}
  try {
    await db.collection(COL_MEMBERS).where({ roomId: roomId }).remove()
  } catch (err) {}
  await db.collection(COL_ROOMS).doc(roomId).remove()

  return ok({ roomId: roomId })
}

/** 昵称头像同步到我加入的所有房间 */
actions.updateProfile = async (event, openid) => {
  const nickName = cleanText(event.nickName, LIMIT.nick)
  if (!nickName) return bad('NICKNAME_REQUIRED', '昵称不能为空')

  const avatarUrl = String(event.avatarUrl || '').slice(0, 512)
  try {
    const res = await db
      .collection(COL_MEMBERS)
      .where({ openid: openid })
      .update({ data: { nickName: nickName, avatarUrl: avatarUrl } })
    return ok({ updated: (res && res.stats && res.stats.updated) || 0 })
  } catch (err) {
    return bad('UPDATE_FAILED', '资料同步失败')
  }
}

/** 房间小程序码（可选能力，失败不影响主流程） */
actions.getRoomQr = async (event) => {
  const roomNo = cleanText(event.roomNo, 6)
  if (!/^\d{6}$/.test(roomNo)) return bad('INVALID_ROOM_NO', '房间号格式不正确')

  const room = await findRoomByNo(roomNo)
  if (!room) return bad('ROOM_NOT_FOUND', '房间不存在')

  const envVersion = ['release', 'trial', 'develop'].indexOf(event.envVersion) > -1 ? event.envVersion : 'release'

  try {
    const codeRes = await cloud.openapi.wxacode.getUnlimited({
      scene: roomNo,
      page: 'pages/room/room',
      width: 280,
      autoColor: false,
      isHyaline: false,
      checkPath: false,
      envVersion: envVersion
    })
    const uploaded = await cloud.uploadFile({
      cloudPath: 'room-qr/' + roomNo + '-' + envVersion + '.png',
      fileContent: codeRes.buffer
    })
    return ok({ fileID: uploaded.fileID })
  } catch (err) {
    return bad('QR_FAILED', '小程序码暂时无法生成（需要小程序已有线上版本），可直接分享房间号邀请好友')
  }
}

/* ---------------- 入口 ---------------- */

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID
  if (!openid) return bad('NO_OPENID', '未获取到用户身份，请重新进入小程序')

  const action = String((event && event.action) || '')
  const handler = actions[action]
  if (!handler) return bad('UNKNOWN_ACTION', '未知操作：' + action)

  try {
    return await handler(event || {}, openid)
  } catch (err) {
    if (isCollectionMissing(err) || (err && err.message === 'COLLECTION_MISSING')) {
      return bad('COLLECTION_MISSING', COLLECTION_HINT)
    }
    return bad('INTERNAL_ERROR', '服务异常（' + errCode(err) + '），请稍后重试')
  }
}
