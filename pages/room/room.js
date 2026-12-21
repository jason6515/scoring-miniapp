const app = getApp()
const api = require('../../utils/api')
const util = require('../../utils/util')
const config = require('../../config')

const PAGE = api.PAGE_SIZE

function memberView(member, myOpenid) {
  const nickName = member.nickName || '成员'
  const score = Number(member.currentScore) || 0
  return {
    _id: member._id,
    openid: member.openid,
    nickName: nickName,
    avatarUrl: member.avatarUrl || '',
    score: score,
    scoreText: util.scoreText(score),
    scoreClass: util.scoreClass(score),
    isMe: member.openid === myOpenid
  }
}

Page({
  data: {
    statusBar: 20,
    navHeight: 64,

    roomId: '',
    room: null,
    members: [],
    targets: [],
    logs: [],
    loading: true,
    error: '',
    logsLoading: false,
    hasMore: false,
    scrollIntoView: '',
    refreshing: false,

    myOpenid: '',
    isCreator: false,
    isClosed: false,
    canOperate: false,

    profileShow: false,

    // 记一笔
    sheetShow: false,
    kbShift: 0,
    fromOpenid: '',
    toOpenid: '',
    toName: '',
    scoreInput: '',
    submitting: false,
    scoreFocus: false,

    // 房间设置
    settingsShow: false,
    memberShow: false,
    kicking: false,

    // 通用确认卡片（踢人 / 结束房间 / 删除房间）
    confirmShow: false,
    confirmTitle: '',
    confirmDesc: '',
    confirmOk: '',
    leaveShow: false,

    // 邀请
    inviteShow: false,
    qrFileID: '',
    qrLoading: false,
    qrError: ''
  },

  onLoad(options) {
    this._raw = []
    this._oldestMs = 0
    this._scrollNext = true

    // 自定义导航：状态栏高度 + 44px
    const sys = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
    const statusBar = Number(sys && sys.statusBarHeight) || 20
    this.setData({ statusBar: statusBar, navHeight: statusBar + 44 })

    // 键盘弹起时把居中卡片往上抬，避免输入框被挡住
    this._kbHandler = (res) => this.onKeyboard(res && res.height)
    if (wx.onKeyboardHeightChange) wx.onKeyboardHeightChange(this._kbHandler)

    const roomId = (options && options.roomId) || ''
    if (roomId) {
      this.setData({ roomId: roomId })
      this.reload()
      return
    }

    const roomNo = this.roomNoFromOptions(options)
    if (roomNo) {
      this.joinByNo(roomNo)
      return
    }

    this.setData({ loading: false, error: '房间信息缺失，请返回首页重新进入' })
  },

  roomNoFromOptions(options) {
    if (!options) return ''
    const raw = options.scene ? decodeURIComponent(options.scene) : options.roomNo
    const code = util.digitsOnly(raw)
    return code.length === 6 ? code : ''
  },

  joinByNo(roomNo) {
    const profile = app.globalData.profile || {}
    api
      .joinRoom({
        roomNo: roomNo,
        nickName: profile.nickName || '',
        avatarUrl: profile.avatarUrl || ''
      })
      .then((res) => {
        if (res.error) {
          this.setData({ loading: false, error: res.error })
          return
        }
        const data = res.data || {}
        if (!profile.nickName && data.nickName) {
          app.setProfile({ nickName: data.nickName, avatarUrl: '' })
        }
        this.setData({ roomId: data.roomId })
        this.reload()
      })
      .catch((err) => {
        this.setData({ loading: false, error: (err && err.message) || '加入房间失败' })
      })
  },

  onShow() {
    if (this._entered && this.data.roomId && !this.data.loading) {
      this._scrollNext = false
      this.reload(true)
    }
    this._entered = true
  },

  onUnload() {
    if (this._kbHandler && wx.offKeyboardHeightChange) {
      wx.offKeyboardHeightChange(this._kbHandler)
      this._kbHandler = null
    }
  },

  onShareAppMessage() {
    const room = this.data.room || {}
    if (!room.roomNo) return { title: '记分本 · 朋友娱乐记分工具', path: '/pages/index/index' }
    return {
      title: '邀请你加入「' + room.roomName + '」一起记分（房间号 ' + room.roomNo + '）',
      path: '/pages/room/room?roomNo=' + room.roomNo
    }
  },

  reload(silent, done) {
    const roomId = this.data.roomId
    if (!roomId) return

    api.roomDetail(roomId).then((res) => {
      if (res.error) {
        this.setData({ loading: false, error: res.error })
        if (done) done()
        return
      }

      const detail = res.data || {}
      const room = detail.room || {}
      const members = detail.members || []
      const myOpenid = detail.openid || ''
      const isClosed = !!detail.isClosed

      this._members = members

      this.setData({
        loading: false,
        error: '',
        myOpenid: myOpenid,
        isCreator: !!detail.isCreator,
        isClosed: isClosed,
        canOperate: !isClosed && !!detail.isMember,
        members: members.map((m) => memberView(m, myOpenid)),
        targets: members
          .filter((m) => m.openid !== myOpenid)
          .map((m) => memberView(m, myOpenid)),
        room: {
          roomId: room._id,
          roomNo: room.roomNo || '',
          roomName: room.roomName || '好友记分房',
          status: room.status,
          statusText: isClosed ? '已结束' : '进行中',
          statusClass: isClosed ? 'chip-closed' : 'chip-live',
          createTimeText: util.formatDateTime(room.createTime),
          closeTimeText: room.closeTime ? util.formatDateTime(room.closeTime) : '',
          closeReason: room.closeReason || '',
          memberCount: members.length
        }
      })

      this.loadLogs(true, () => {
        if (done) done()
      })
    })
  },

  loadLogs(reset, done) {
    if (this.data.logsLoading) return

    // 游标分页：只取早于当前最早一条的记录，翻页期间有人插入也不会漏
    const before = reset ? 0 : this._oldestMs || 0
    const token = (this._logToken || 0) + 1
    this._logToken = token
    const keep = (this._raw || []).length

    this.setData({ logsLoading: true })

    api.logs(this.data.roomId, before, PAGE).then((res) => {
      if (token !== this._logToken) return
      if (res.error) {
        this.setData({ logsLoading: false })
        util.toast(res.error)
        if (done) done()
        return
      }

      const desc = res.logs || []
      const asc = desc.slice().reverse()

      const seen = {}
      ;(this._raw || []).forEach((row) => {
        seen[row._id] = true
      })
      const fresh = asc.filter((row) => !seen[row._id])
      this._raw = reset ? asc : fresh.concat(this._raw || [])

      const head = this._raw[0]
      this._oldestMs = head ? util.toDate(head.createTime).getTime() : 0
      const added = this._raw.length - keep

      this.setData(
        {
          logs: this.renderStream(),
          hasMore: !!res.hasMore,
          logsLoading: false
        },
        () => {
          if (reset) {
            if (this._scrollNext) {
              this._scrollNext = false
              this.scrollToBottom()
            }
          } else if (added > 0) {
            // 更早的记录插在顶部，把原来第一条钉回原位，视线不跳
            this.setData({ scrollIntoView: 'msg-' + added })
          }
          if (done) done()
        }
      )
    })
  },

  renderStream() {
    const me = this.data.myOpenid
    const info = {}
    ;(this._members || []).forEach((m) => {
      info[m.openid] = m
    })

    return (this._raw || []).map((row) => {
      const from = info[row.fromOpenid] || {}
      const to = info[row.toOpenid] || {}

      return {
        _id: row._id,
        timeText: util.formatDateTime(row.createTime),
        fromName: from.nickName || row.fromName || '成员',
        fromAvatar: from.avatarUrl || '',
        toName: to.nickName || row.toName || '成员',
        isMe: row.fromOpenid === me,
        score: Number(row.score) || 0
      }
    })
  },

  scrollToBottom() {
    const total = this.data.logs.length
    if (!total) return
    this.setData({ scrollIntoView: 'msg-' + (total - 1) })
  },

  onLoadEarlier() {
    if (!this.data.hasMore || this.data.logsLoading) return
    this.loadLogs(false)
  },

  // 流水区下拉：还有更早就接着往上翻，否则刷新房间信息
  onRefresh() {
    if (this.data.refreshing) return
    // 正在加载时直接收尾，避免刷新圈一直转
    if (this.data.logsLoading) return
    this.setData({ refreshing: true })

    const stop = () => this.setData({ refreshing: false })

    if (this.data.hasMore) {
      this.loadLogs(false, stop)
      return
    }
    this._scrollNext = false
    this.reload(true, stop)
  },

  onTapBack() {
    // 房间进行中才需要确认；已结束或数据还没回来就直接走
    if (this.data.room && !this.data.isClosed) {
      this.setData({ leaveShow: true })
      return
    }
    this.leaveRoom()
  },

  onCancelLeave() {
    this.setData({ leaveShow: false })
  },

  onLeaveKeep() {
    this.setData({ leaveShow: false })
    this.leaveRoom()
  },

  // 非房主：退出房间（移除成员身份，流水保留）
  onLeaveQuit() {
    if (this._leaving) return
    this._leaving = true
    wx.showLoading({ title: '处理中', mask: true })
    api.leaveRoom(this.data.roomId).then((res) => {
      wx.hideLoading()
      this._leaving = false
      this.setData({ leaveShow: false })
      if (res.error) {
        util.toast(res.error)
        return
      }
      util.toast('已退出房间')
      setTimeout(() => this.leaveRoom(), 500)
    })
  },

  onLeaveEnd() {
    if (this._leaving) return
    this._leaving = true
    wx.showLoading({ title: '处理中', mask: true })
    api.closeRoom(this.data.roomId).then((res) => {
      wx.hideLoading()
      this._leaving = false
      this.setData({ leaveShow: false })
      if (res.error) {
        util.toast(res.error)
        return
      }
      util.toast('房间已结束')
      setTimeout(() => this.leaveRoom(), 400)
    })
  },

  leaveRoom() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack()
      return
    }
    wx.reLaunch({ url: '/pages/index/index' })
  },

  onRetry() {
    this.setData({ loading: true, error: '' })
    this.reload()
  },

  onBackHome() {
    wx.reLaunch({ url: '/pages/index/index' })
  },

  openSheet(toHint) {
    if (this.data.isClosed) {
      util.toast('房间已结束，只能查看记录')
      return
    }
    if (!this.data.canOperate) {
      util.toast('你不在该房间中，无法记分')
      return
    }
    if (this.data.targets.length < 1) {
      util.toast('先邀请一位好友加入')
      return
    }

    const me = this.data.myOpenid
    const others = this.data.targets
    const preset = others.filter((m) => m.openid === toHint)[0]
      ? toHint
      : others.length === 1
      ? others[0].openid
      : ''

    const target = others.filter((m) => m.openid === preset)[0]

    this.setData({
      sheetShow: true,
      fromOpenid: me,
      toOpenid: preset,
      toName: target ? target.nickName : '',
      scoreInput: '',
      scoreFocus: true
    })
  },

  onTapMember(e) {
    const openid = e.currentTarget.dataset.openid
    if (openid && openid === this.data.myOpenid) {
      this.setData({ profileShow: true })
      return
    }
    this.openSheet(openid)
  },

  onProfileClose() {
    this.setData({ profileShow: false })
  },

  onProfileSaved(e) {
    const profile = (e && e.detail) || {}
    this.setData({ profileShow: false })
    api
      .updateProfile({ nickName: profile.nickName, avatarUrl: profile.avatarUrl || '' })
      .then((res) => {
        if (res.error) util.toast('已保存，房间内同步失败')
        this.reload(true)
      })
  },

  onOpenSheet() {
    this.openSheet('')
  },

  onPickTo(e) {
    const openid = e.currentTarget.dataset.openid
    if (!openid) return
    const member = (this.data.targets || []).filter((m) => m.openid === openid)[0]
    this.setData({ toOpenid: openid, toName: member ? member.nickName : '' })
  },

  onScoreInput(e) {
    const value = util.digitsOnly(e.detail.value).slice(0, 5)
    this.setData({ scoreInput: value })
    return value
  },

  onCloseSheet() {
    if (this.data.submitting) return
    this.setData({ sheetShow: false, scoreFocus: false, kbShift: 0 })
  },

  onKeyboard(height) {
    const kb = Number(height) || 0
    if (!this.data.sheetShow) {
      if (this.data.kbShift) this.setData({ kbShift: 0 })
      return
    }
    if (!kb) {
      this.setData({ kbShift: 0 })
      return
    }
    const win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
    const screenH = Number(win && (win.screenHeight || win.windowHeight)) || 700
    // 卡片中心上移半个键盘高度，上限不超过屏幕三成
    const shift = Math.min(Math.round(kb * 0.5), Math.round(screenH * 0.3))
    this.setData({ kbShift: shift })
  },

  onSubmitTransfer() {
    if (this.data.submitting) return

    const { roomId, fromOpenid, toOpenid, scoreInput, members } = this.data
    const from = members.filter((m) => m.openid === fromOpenid)[0]

    if (!from) {
      util.toast('请选择转出人')
      return
    }
    if (!toOpenid) {
      util.toast('请选择接收人')
      return
    }

    const score = Number(scoreInput)
    if (!scoreInput || !Number.isInteger(score) || score <= 0) {
      util.toast('请输入大于 0 的整数分数')
      return
    }
    if (score > config.maxScore) {
      util.toast('单次分数不能超过 ' + config.maxScore)
      return
    }

    this.setData({ submitting: true, scoreFocus: false })

    api
      .transfer({
        roomId: roomId,
        fromOpenid: fromOpenid,
        toOpenid: toOpenid,
        score: score
      })
      .then((res) => {
        this.setData({ submitting: false })
        if (res.error) {
          util.alert(res.error, '记录失败')
          return
        }
        this.setData({ sheetShow: false, scoreInput: '' })
        wx.showToast({ title: '已记录', icon: 'success', duration: 1000 })
        this._scrollNext = true
        this.reload(true)
      })
  },

  onOpenSettings() {
    this.setData({ settingsShow: true })
  },

  onCloseSettings() {
    this.setData({ settingsShow: false })
  },

  onOpenMembers() {
    this.setData({ settingsShow: false, memberShow: true })
  },

  onCloseMembers() {
    if (this.data.kicking) return
    this.setData({ memberShow: false })
  },

  onKick(e) {
    const openid = e.currentTarget.dataset.openid
    const name = e.currentTarget.dataset.name || '该成员'
    if (!openid || this.data.kicking) return

    this.openConfirm({
      title: '移出成员',
      desc: '把「' + name + '」移出房间？他不再出现在成员栏，历史流水与分数统计仍保留。',
      ok: '移出',
      onOk: () => {
        this.setData({ kicking: true })
        wx.showLoading({ title: '处理中', mask: true })
        api.kickMember(this.data.roomId, openid).then((r) => {
          wx.hideLoading()
          this.setData({ kicking: false })
          if (r.error) {
            util.toast(r.error)
            return
          }
          this.setData({ memberShow: false })
          util.toast('已移出')
          this.reload(true)
        })
      }
    })
  },

  openConfirm(opts) {
    this._confirmCb = (opts && opts.onOk) || null
    this.setData({
      confirmShow: true,
      confirmTitle: (opts && opts.title) || '',
      confirmDesc: (opts && opts.desc) || '',
      confirmOk: (opts && opts.ok) || '确认'
    })
  },

  onConfirmCancel() {
    this._confirmCb = null
    this.setData({ confirmShow: false })
  },

  onConfirmOk() {
    const cb = this._confirmCb
    this._confirmCb = null
    this.setData({ confirmShow: false })
    if (cb) cb()
  },

  onTapClose() {
    if (!this.data.isCreator) return

    this.openConfirm({
      title: '结束本次记分',
      desc: '结束后不能再新增记录，成员只能查看流水与导出。已记录的内容会永久保留。',
      ok: '结束记分',
      onOk: () => {
        wx.showLoading({ title: '处理中', mask: true })
        api.closeRoom(this.data.roomId).then((r) => {
          wx.hideLoading()
          if (r.error) {
            util.toast(r.error)
            return
          }
          this.setData({ settingsShow: false })
          util.toast('房间已结束')
          this.reload(true)
        })
      }
    })
  },

  onTapDelete() {
    if (!this.data.isCreator) return
    if (!this.data.isClosed) {
      util.toast('请先结束房间')
      return
    }

    this.openConfirm({
      title: '删除房间数据',
      desc: '将永久删除本房间的全部成员与记分流水，删除后不可恢复。',
      ok: '永久删除',
      onOk: () => {
        wx.showLoading({ title: '删除中', mask: true })
        api.deleteRoom(this.data.roomId).then((r) => {
          wx.hideLoading()
          if (r.error) {
            util.toast(r.error)
            return
          }
          wx.showToast({ title: '已删除', icon: 'success', duration: 1000 })
          setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 800)
        })
      }
    })
  },

  onTapInvite() {
    this.setData({ inviteShow: true })
    if (!this.data.qrFileID && !this.data.qrError && !this.data.qrLoading) this.loadQr()
  },

  onCloseInvite() {
    this.setData({ inviteShow: false })
  },

  loadQr() {
    const room = this.data.room
    if (!room || !room.roomNo) return

    this.setData({ qrLoading: true, qrError: '' })
    api.roomQr(room.roomNo).then((res) => {
      if (res.error) {
        this.setData({ qrLoading: false, qrError: res.error })
        return
      }
      this.setData({ qrLoading: false, qrFileID: (res.data && res.data.fileID) || '' })
    })
  },

  onCopyRoomNo() {
    const room = this.data.room
    if (!room || !room.roomNo) return
    wx.setClipboardData({
      data: String(room.roomNo),
      success: () => util.toast('房间号已复制')
    })
  },

  onTapExport() {
    wx.navigateTo({ url: '/pages/export/export?roomId=' + this.data.roomId })
  },

  noop() {}
})
