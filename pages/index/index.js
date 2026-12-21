const app = getApp()
const api = require('../../utils/api')
const util = require('../../utils/util')

// 房间列表每页条数：不超过 10 条全部展示，超过才分页
const PAGE = 10

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'live', label: '进行中' },
  { key: 'closed', label: '已结束' }
]

Page({
  data: {
    profile: null,

    greeting: '你好',
    dateText: '',
    filters: FILTERS.map((f) => ({ key: f.key, label: f.label, count: 0 })),
    filter: 'all',

    roomNoInput: '',
    joining: false,

    createShow: false,
    roomNameInput: '',
    creating: false,

    rooms: [],
    counts: { all: 0, live: 0, closed: 0 },
    page: 1,
    pageCount: 1,
    paging: false,
    emptyTitle: '还没有房间',
    emptyDesc: '创建一个记分房间，把好友拉进来一起记录',

    roomsLoading: true,
    roomsError: '',

    consentShow: false
  },

  onLoad(options) {
    const cached = app.globalData.profile || wx.getStorageSync('sc_profile') || null
    const profile = cached && cached.nickName ? cached : null

    this.setData({
      profile: profile,
      greeting: this.greetingText(),
      dateText: this.todayText(),
      consentShow: wx.getStorageSync('sc_consent') !== '1'
    })

    const roomNo = this.roomNoFromOptions(options)
    if (roomNo) {
      wx.navigateTo({ url: '/pages/room/room?roomNo=' + roomNo })
    }

    this.boot()
  },

  onShow() {
    this.syncTabBar()
    this.setTabBar(!(this.data.createShow || this.data.consentShow))
    const profile = app.globalData.profile
    this.setData({
      profile: profile && profile.nickName ? profile : null,
      greeting: this.greetingText(),
      dateText: this.todayText()
    })
    if (this._loaded) this.loadRooms()
  },

  onPullDownRefresh() {
    this.loadRooms(() => wx.stopPullDownRefresh())
  },

  onShareAppMessage() {
    return { title: '记分本 · 朋友娱乐记分，只记录不结算', path: '/pages/index/index' }
  },

  onHide() {
    this.setTabBar(true)
  },

  syncTabBar() {
    if (typeof this.getTabBar === 'function') {
      const bar = this.getTabBar()
      if (bar) bar.setData({ selected: 0 })
    }
  },

  // 弹层要盖住底部导航，先把导航收起来
  setTabBar(visible) {
    if (typeof this.getTabBar !== 'function') return
    const bar = this.getTabBar()
    if (bar) bar.setData({ hidden: !visible })
  },

  greetingText() {
    const hour = new Date().getHours()
    if (hour < 6) return '夜深了'
    if (hour < 11) return '早上好'
    if (hour < 14) return '中午好'
    if (hour < 18) return '下午好'
    return '晚上好'
  },

  todayText() {
    const d = new Date()
    return d.getFullYear() + '.' + util.pad2(d.getMonth() + 1) + '.' + util.pad2(d.getDate())
  },

  /* ---------------- 启动 ---------------- */

  roomNoFromOptions(options) {
    if (!options) return ''
    const raw = options.scene ? decodeURIComponent(options.scene) : options.roomNo
    const code = util.digitsOnly(raw)
    return code.length === 6 ? code : ''
  },

  onTapScan() {
    wx.scanCode({
      success: (res) => {
        const roomNo = this.roomNoFromScan(res)
        if (!roomNo) {
          util.toast('没有识别到房间号')
          return
        }
        wx.navigateTo({ url: '/pages/room/room?roomNo=' + roomNo })
      }
    })
  },

  roomNoFromScan(res) {
    const data = (res && (res.path || res.result)) || ''
    const hit = String(data).match(/(\d{6})/)
    return hit ? hit[1] : ''
  },

  boot() {
    if (this.data.consentShow || this._booted) return
    this._booted = true

    wx.showNavigationBarLoading()
    app
      .ensureOpenid()
      .then(() => {
        wx.hideNavigationBarLoading()
        this.loadRooms()
      })
      .catch((err) => {
        wx.hideNavigationBarLoading()
        this.setData({
          roomsLoading: false,
          roomsError: (err && err.message) || '云环境初始化失败，请检查云开发是否已开通'
        })
      })
  },

  onAgreeConsent() {
    wx.setStorageSync('sc_consent', '1')
    this.setTabBar(true)
    this.setData({ consentShow: false })
    this.boot()
  },

  onTapPrivacy() {
    wx.navigateTo({ url: '/pages/privacy/privacy' })
  },

  onTapHelp() {
    wx.navigateTo({ url: '/pages/help/help' })
  },

  /* ---------------- 房间列表 ---------------- */

  loadRooms(done) {
    if (!app.globalData.openid) {
      this.setData({ roomsLoading: false })
      if (done) done()
      return
    }

    if (!this.data.rooms.length) this.setData({ roomsLoading: true })
    this.setData({ roomsError: '' })

    api.myRooms().then((res) => {
      this._loaded = true
      if (res.error) {
        this.setData({ roomsLoading: false, roomsError: res.error })
        if (done) done()
        return
      }

      const rooms = (res.list || [])
        .map((item) => {
          const room = item.room || {}
          const member = item.member || {}
          const closed = Number(room.status) === 1
          const score = Number(member.currentScore) || 0
          return {
            roomId: room._id,
            roomName: room.roomName || '好友记分房',
            roomNo: room.roomNo || '',
            status: Number(room.status) || 0,
            statusText: closed ? '已结束' : '进行中',
            statusClass: closed ? 'chip-closed' : 'chip-live',
            scoreText: util.scoreText(score),
            scoreClass: util.scoreClass(score),
            timeText: util.formatRelative(room.createTime),
            sortTs: util.toDate(room.createTime).getTime()
          }
        })
        .sort((a, b) => {
          if (a.status !== b.status) return a.status - b.status
          return b.sortTs - a.sortTs
        })

      this._allRooms = rooms
      const counts = {
        all: rooms.length,
        live: rooms.filter((r) => r.status === 0).length,
        closed: rooms.filter((r) => r.status === 1).length
      }
      this.setData({
        roomsLoading: false,
        counts: counts,
        filters: FILTERS.map((f) => ({ key: f.key, label: f.label, count: counts[f.key] || 0 }))
      })
      this.applyFilter(this.data.filter)
      if (done) done()
    })
  },

  applyFilter(filter, page) {
    const all = this._allRooms || []
    let list = all
    if (filter === 'live') list = all.filter((r) => r.status === 0)
    if (filter === 'closed') list = all.filter((r) => r.status === 1)

    let emptyTitle = '还没有房间'
    let emptyDesc = '创建一个记分房间，把好友拉进来一起记录'
    if (all.length > 0 && filter === 'live') {
      emptyTitle = '没有进行中的房间'
      emptyDesc = '可以新建一个，或切到「已结束」翻看历史'
    }
    if (all.length > 0 && filter === 'closed') {
      emptyTitle = '还没有已结束的房间'
      emptyDesc = '房间结束记分后会出现在这里'
    }

    const pageCount = Math.max(1, Math.ceil(list.length / PAGE))
    const current = Math.min(Math.max(Number(page) || 1, 1), pageCount)
    const paging = list.length > PAGE

    this.setData({
      filter: filter,
      rooms: paging ? list.slice((current - 1) * PAGE, current * PAGE) : list,
      page: current,
      pageCount: pageCount,
      paging: paging,
      emptyTitle: emptyTitle,
      emptyDesc: emptyDesc
    })
  },

  onTapFilter(e) {
    if (this.data.roomsLoading) return
    const filter = e.currentTarget.dataset.f
    if (!filter || filter === this.data.filter) return
    this.applyFilter(filter, 1)
  },

  onTapPage(e) {
    const page = Number(e.currentTarget.dataset.page)
    if (!page || page === this.data.page) return
    if (page < 1 || page > this.data.pageCount) return
    this.applyFilter(this.data.filter, page)
    wx.pageScrollTo({ selector: '#rooms', duration: 240 })
  },

  onRetryRooms() {
    this.setData({ roomsLoading: true, roomsError: '' })
    this.loadRooms()
  },

  onTapRoom(e) {
    const roomId = e.currentTarget.dataset.roomid
    if (roomId) wx.navigateTo({ url: '/pages/room/room?roomId=' + roomId })
  },

  /* ---------------- 创建 ---------------- */

  onTapCreate() {
    if (this.data.creating) return
    if (this.data.consentShow) {
      util.toast('请先阅读并同意使用说明')
      return
    }
    this.openCreate()
  },

  openCreate() {
    this.setTabBar(false)
    this.setData({ createShow: true, roomNameInput: '' })
  },

  onCloseCreate() {
    if (this.data.creating) return
    this.setTabBar(true)
    this.setData({ createShow: false })
  },

  onRoomNameInput(e) {
    this.setData({ roomNameInput: String(e.detail.value || '').slice(0, 20) })
  },

  onCreateConfirm() {
    if (this.data.creating) return

    const profile = this.data.profile || {}
    this.setData({ creating: true })

    api
      .createRoom({
        nickName: profile.nickName || '',
        avatarUrl: profile.avatarUrl || '',
        roomName: this.data.roomNameInput
      })
      .then((res) => {
        this.setData({ creating: false })
        if (res.error) {
          util.alert(res.error, '无法创建房间')
          return
        }
        this.rememberName(res.data)
        this.setData({ createShow: false })
        wx.navigateTo({ url: '/pages/room/room?roomId=' + res.data.roomId })
      })
  },

  rememberName(data) {
    const profile = this.data.profile || {}
    const nickName = (data && data.nickName) || ''
    if (profile.nickName || !nickName) return
    const next = { nickName: nickName, avatarUrl: profile.avatarUrl || '' }
    app.setProfile(next)
    this.setData({ profile: next })
  },

  /* ---------------- 加入 ---------------- */

  onRoomNoInput(e) {
    const value = util.digitsOnly(e.detail.value).slice(0, 6)
    this.setData({ roomNoInput: value })
    return value
  },

  onTapJoin() {
    if (this.data.joining) return
    if (this.data.consentShow) {
      util.toast('请先阅读并同意使用说明')
      return
    }
    this.tryJoin(this.data.roomNoInput)
  },

  tryJoin(roomNo) {
    const code = util.digitsOnly(roomNo)
    if (code.length !== 6) {
      util.toast('请输入 6 位数字房间号')
      return
    }
    this.doJoin(code)
  },

  doJoin(roomNo) {
    const profile = this.data.profile || {}
    this.setData({ joining: true })

    api
      .joinRoom({
        roomNo: roomNo,
        nickName: profile.nickName || '',
        avatarUrl: profile.avatarUrl || ''
      })
      .then((res) => {
        this.setData({ joining: false })
        if (res.error) {
          util.alert(res.error, '无法加入房间')
          return
        }
        this.rememberName(res.data)
        this.setData({ roomNoInput: '' })
        wx.navigateTo({ url: '/pages/room/room?roomId=' + res.data.roomId })
      })
  },

  /* ---------------- 头像昵称 ---------------- */

  noop() {}
})
