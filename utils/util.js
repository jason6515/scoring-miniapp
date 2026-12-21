const config = require('../config')

function pad2(n) {
  return n < 10 ? '0' + n : '' + n
}

/**
 * 兼容 Date / 时间戳 / ISO 字符串 的日期转换
 * 云函数返回的 Date 会被序列化成 "2026-12-03T02:00:00.000Z"，
 * 这里必须按 UTC 语义解析，不能把 T 换成空格，否则会整体偏移 8 小时。
 */
function toDate(value) {
  if (!value) return new Date()
  if (value instanceof Date) return isNaN(value.getTime()) ? new Date() : value
  if (typeof value === 'number') return new Date(value)

  const text = String(value)
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const iso = new Date(text)
    if (!isNaN(iso.getTime())) return iso
  }

  const parsed = new Date(text.replace(/-/g, '/'))
  if (!isNaN(parsed.getTime())) return parsed
  const fallback = new Date(text)
  return isNaN(fallback.getTime()) ? new Date() : fallback
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** 2026-12-01 14:05 */
function formatDateTime(value) {
  const d = toDate(value)
  return (
    d.getFullYear() + '.' + (d.getMonth() + 1) + '.' + d.getDate() +
    ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
  )
}

/** 14:05，非当天补上日期 */
function formatLogTime(value) {
  const d = toDate(value)
  if (startOfDay(d) === startOfDay(new Date())) return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

/** 相对时间：刚刚 / 5 分钟前 / 3 小时前 / 12-01 */
function formatRelative(value) {
  const d = toDate(value)
  const diff = Date.now() - d.getTime()
  if (diff < 0) return formatLogTime(value)
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return min + ' 分钟前'
  const hour = Math.floor(min / 60)
  if (hour < 24) return hour + ' 小时前'
  const day = Math.floor(hour / 24)
  if (day < 7) return day + ' 天前'
  return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

/** 取昵称首字（兼容 emoji 与英文） */
function initialOf(name) {
  const text = String(name || '').trim()
  if (!text) return '?'
  const chars = Array.from(text)
  return (chars[0] || '?').toUpperCase()
}

// 头像占位色：低饱和墨调土色，和纸本底色相处得稳
const AVATAR_COLORS = ['#5F6B4E', '#7A5C46', '#4E6172', '#7C4B45', '#5A5F6B', '#6E5A45', '#48625A', '#6B5468']

/** 根据昵称稳定生成头像底色 */
function colorOf(name) {
  const text = String(name || '')
  let sum = 0
  for (let i = 0; i < text.length; i++) sum += text.charCodeAt(i)
  return AVATAR_COLORS[sum % AVATAR_COLORS.length]
}

/** 分数文本：+120 / -60 / 0 */
function scoreText(score) {
  const value = Number(score) || 0
  return value > 0 ? '+' + value : String(value)
}

function scoreClass(score) {
  const value = Number(score) || 0
  if (value > 0) return 'score-pos'
  if (value < 0) return 'score-neg'
  return 'score-zero'
}

function toast(title, icon) {
  wx.showToast({ title: String(title || ''), icon: icon || 'none', duration: 2000 })
}

/**
 * 错误提示：短消息用 toast，长消息（含操作指引）用弹窗，
 * 否则「集合未创建」这类要照着做的提示会被 toast 截断成看不懂的几个字。
 */
function alert(message, title) {
  const text = String(message || '操作失败，请重试')
  if (text.length <= 16) {
    toast(text)
    return
  }
  wx.showModal({ title: title || '操作未完成', content: text, showCancel: false, confirmText: '知道了' })
}

/** 只保留数字 */
function digitsOnly(text) {
  return String(text || '').replace(/[^0-9]/g, '')
}

module.exports = {
  pad2,
  toDate,
  formatDateTime,
  formatLogTime,
  formatRelative,
  initialOf,
  colorOf,
  scoreText,
  scoreClass,
  toast,
  alert,
  digitsOnly,
  maxScore: config.maxScore
}
