const api = require('../../utils/api')
const util = require('../../utils/util')

const DISCLAIMER =
  '说明：本记录仅为朋友娱乐记分备查，分数无任何现金价值，不能折算、兑换、结算、变现，禁止用于赌博。流水只增不改、不可删除。'

function wrapText(ctx, text, maxWidth, fontSize) {
  ctx.font = '400 ' + fontSize + 'px sans-serif'
  const out = []
  let current = ''
  const chars = Array.from(String(text || ''))
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    if (ch === '\n') {
      out.push(current)
      current = ''
      continue
    }
    const test = current + ch
    if (ctx.measureText(test).width > maxWidth && current) {
      out.push(current)
      current = ch
    } else {
      current = test
    }
  }
  if (current) out.push(current)
  return out.length ? out : ['']
}

Page({
  data: {
    roomId: '',
    room: null,
    members: [],
    logs: [],
    loading: true,
    error: '',
    summaryText: '',
    savingImage: false
  },

  onLoad(options) {
    const roomId = (options && options.roomId) || ''
    if (!roomId) {
      this.setData({ loading: false, error: '房间信息缺失，请返回房间重试' })
      return
    }
    this.setData({ roomId: roomId })
    this.loadAll()
  },

  loadAll() {
    const roomId = this.data.roomId

    api
      .roomDetail(roomId)
      .then((res) => {
        if (res.error) {
          this.setData({ loading: false, error: res.error })
          return null
        }
        const detail = res.data || {}
        const room = detail.room || null
        if (!room) {
          this.setData({ loading: false, error: '房间不存在或已被删除' })
          return null
        }
        return api.allLogs(roomId).then((logsRes) => {
          this.applyData(room, detail.members || [], logsRes.logs || [])
        })
      })
      .catch(() => {
        this.setData({ loading: false, error: '数据加载失败，请返回房间重试' })
      })
  },

  applyData(room, members, rawLogs) {
    const isClosed = room.status === 1
    const roomView = {
      roomId: room._id,
      roomNo: room.roomNo || '',
      roomName: room.roomName || '好友记分房',
      status: room.status,
      statusText: isClosed ? '已结束' : '进行中',
      statusClass: isClosed ? 'chip-closed' : 'chip-live',
      createTimeText: util.formatDateTime(room.createTime),
      closeTimeText: room.closeTime ? util.formatDateTime(room.closeTime) : '',
      closeReasonText:
        room.closeReason === 'auto' ? '闲置超时，自动结束' : room.closeReason === 'manual' ? '创建人手动结束' : ''
    }

    // 名字按 openid 取当前昵称，成员改名后导出与页面一致
    const nameOf = {}
    members.forEach((m) => {
      nameOf[m.openid] = m.nickName || '成员'
    })

    const memberViews = members.map((m) => {
      const nickName = m.nickName || '成员'
      const score = Number(m.currentScore) || 0
      return {
        _id: m._id,
        nickName: nickName,
        avatarUrl: m.avatarUrl || '',
        scoreText: util.scoreText(score),
        scoreClass: util.scoreClass(score)
      }
    })

    const logViews = rawLogs.map((row, index) => ({
      _id: row._id || 'log_' + index,
      index: index + 1,
      timeText: util.formatDateTime(row.createTime),
      fromName: nameOf[row.fromOpenid] || row.fromName || '成员',
      toName: nameOf[row.toOpenid] || row.toName || '成员',
      score: Number(row.score) || 0
    }))

    this.setData({
      loading: false,
      error: '',
      room: roomView,
      members: memberViews,
      logs: logViews,
      summaryText: this.buildSummary(roomView, members, rawLogs)
    })
  },

  buildSummary(roomView, members, rawLogs) {
    const nameOf = {}
    members.forEach((m) => {
      nameOf[m.openid] = m.nickName || '成员'
    })

    const lines = []
    lines.push('【记分记录单】')
    lines.push('房间：' + roomView.roomName + '（房间号 ' + roomView.roomNo + '）')
    lines.push('创建时间：' + roomView.createTimeText)
    lines.push(
      '房间状态：' +
        (roomView.status === 1
          ? '已结束' +
            (roomView.closeTimeText ? '（' + roomView.closeTimeText + '）' : '') +
            (roomView.closeReasonText ? '，' + roomView.closeReasonText : '')
          : '进行中')
    )
    lines.push('成员人数：' + members.length + ' 人　流水条数：' + rawLogs.length + ' 条')
    lines.push('')

    lines.push('—— 成员最终分数 ——')
    if (!members.length) {
      lines.push('（暂无成员）')
    } else {
      members.forEach((m) => {
        lines.push((m.nickName || '成员') + '：' + util.scoreText(m.currentScore))
      })
    }
    lines.push('')

    lines.push('—— 全部流水（按时间正序）——')
    if (!rawLogs.length) {
      lines.push('（暂无记录）')
    } else {
      rawLogs.forEach((row, i) => {
        let line =
          i +
          1 +
          '. ' +
          util.formatDateTime(row.createTime) +
          '　' +
          (nameOf[row.fromOpenid] || row.fromName || '成员') +
          ' → ' +
          (nameOf[row.toOpenid] || row.toName || '成员') +
          '　' +
          (Number(row.score) || 0)
        lines.push(line)
      })
    }

    lines.push('')
    lines.push(DISCLAIMER)
    return lines.join('\n')
  },

  /* ---------- 复制 ---------- */

  onCopyAll() {
    const text = this.data.summaryText
    if (!text) {
      util.toast('暂无可复制的内容')
      return
    }
    wx.setClipboardData({
      data: text,
      success: () => util.toast('记录单已复制，可粘贴到聊天或备忘')
    })
  },

  /* ---------- 生成图片 ---------- */

  onSaveImage() {
    if (this.data.savingImage) return
    if (!this.data.room) return

    this.setData({ savingImage: true })
    wx.showLoading({ title: '生成中', mask: true })

    setTimeout(() => {
      this.drawImage()
        .then((path) => {
          wx.hideLoading()
          this.setData({ savingImage: false })
          this.saveToAlbum(path)
        })
        .catch(() => {
          wx.hideLoading()
          this.setData({ savingImage: false })
          util.toast('图片生成失败，可改用复制文本')
        })
    }, 120)
  },

  drawImage() {
    const room = this.data.room
    const members = this.data.members
    const logs = this.data.logs

    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .select('#exportCanvas')
        .fields({ node: true, size: true })
        .exec((res) => {
          try {
            const item = res && res[0]
            if (!item || !item.node) {
              reject(new Error('canvas not found'))
              return
            }

            const canvas = item.node
            const dpr = 2
            const W = 375
            const PAD = 24
            const INNER = W - PAD * 2
            const MAX_H = 3400

            const style = {
              title: { size: 20, weight: '700', color: '#111113', lh: 30, top: 0 },
              sub: { size: 12, weight: '400', color: '#8e8e93', lh: 19, top: 0 },
              head: { size: 12, weight: '600', color: '#111113', lh: 25, top: 16 },
              body: { size: 12, weight: '400', color: '#48484a', lh: 19, top: 0 },
              note: { size: 10.5, weight: '400', color: '#c7c7cc', lh: 17, top: 10 }
            }

            canvas.width = W * dpr
            canvas.height = 200
            const measureCtx = canvas.getContext('2d')

            const raw = []
            const push = (text, key) => raw.push({ text: text, key: key })

            push(room.roomName, 'title')
            push('房间号 ' + room.roomNo + ' · ' + room.statusText, 'sub')
            push('创建时间 ' + room.createTimeText, 'sub')
            if (room.closeTimeText) {
              push('结束时间 ' + room.closeTimeText + (room.closeReasonText ? '（' + room.closeReasonText + '）' : ''), 'sub')
            }
            push('成员 ' + members.length + ' 人 · 流水 ' + logs.length + ' 条', 'sub')

            push('成员最终分数', 'head')
            if (!members.length) {
              push('（暂无成员）', 'body')
            } else {
              members.forEach((m) => {
                push(m.nickName + '　' + m.scoreText, 'body')
              })
            }

            push('全部流水', 'head')
            if (!logs.length) {
              push('（暂无记录）', 'body')
            } else {
              logs.forEach((l) => {
                push(
                  l.index + '. ' + l.timeText + '　' + l.fromName + ' → ' + l.toName + '　' + l.score,
                  'body'
                )
              })
            }

            push(DISCLAIMER, 'note')

            // 逐行排版（长行自动折行）
            const drawList = []
            raw.forEach((line) => {
              const st = style[line.key]
              const wrapped = wrapText(measureCtx, line.text, INNER, st.size)
              wrapped.forEach((text, i) => {
                drawList.push({ text: text, st: st, top: i === 0 ? st.top : 0 })
              })
            })

            // 高度超限时裁剪末尾流水
            let truncated = false
            const calcHeight = () => {
              let h = PAD
              drawList.forEach((d) => {
                h += d.top + d.st.lh
              })
              return h + PAD
            }
            while (calcHeight() > MAX_H && drawList.length > 16) {
              drawList.pop()
              truncated = true
            }
            if (truncated) {
              drawList.push({
                text: '……内容过长，已省略部分流水，完整明细请使用「复制文本」',
                st: style.note,
                top: 10
              })
            }

            const H = Math.ceil(calcHeight())
            canvas.width = W * dpr
            canvas.height = H * dpr
            const ctx = canvas.getContext('2d')
            ctx.scale(dpr, dpr)

            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, W, H)

            // 顶部墨线
            ctx.fillStyle = '#111113'
            ctx.fillRect(0, 0, W, 3)

            let y = PAD
            drawList.forEach((d) => {
              y += d.top
              ctx.fillStyle = d.st.color
              ctx.font = d.st.weight + ' ' + d.st.size + 'px -apple-system, "PingFang SC", sans-serif'
              ctx.textBaseline = 'top'
              ctx.fillText(d.text, PAD, y)
              y += d.st.lh
            })

            wx.canvasToTempFilePath({
              canvas: canvas,
              fileType: 'png',
              success: (r) => resolve(r.tempFilePath),
              fail: () => reject(new Error('export failed'))
            })
          } catch (err) {
            reject(err)
          }
        })
    })
  },

  saveToAlbum(filePath) {
    wx.saveImageToPhotosAlbum({
      filePath: filePath,
      success: () => {
        wx.showModal({
          title: '已保存到相册',
          content: '可直接把这张记录单图片发给朋友或存档。',
          showCancel: false,
          confirmText: '知道了'
        })
      },
      fail: (err) => {
        const msg = String((err && err.errMsg) || '')
        if (msg.indexOf('auth') > -1 || msg.indexOf('deny') > -1 || msg.indexOf('permission') > -1) {
          wx.showModal({
            title: '需要相册权限',
            content: '请在设置中允许「保存到相册」，之后可重新生成图片。',
            confirmText: '去设置',
            success: (r) => {
              if (r.confirm) wx.openSetting()
            }
          })
          return
        }
        util.toast('保存失败，可改用复制文本')
      }
    })
  },

  onBack() {
    wx.navigateBack({
      fail: () => wx.reLaunch({ url: '/pages/index/index' })
    })
  }
})
